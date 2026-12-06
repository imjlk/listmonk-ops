import { Socket } from "node:net";
import postgres, { type ParsedOptions, type Sql } from "postgres";
import {
	connectionStringDecodes,
	createRuntimePostgresClientOptions,
	POSTGRES_CONNECTION_STRING_HINT,
} from "./postgres-client-options";
import {
	OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION,
	SEQUENCE_POSTGRES_SCHEMA_VERSION,
} from "./postgres-schema-versions";

/**
 * Read-only Postgres foundation for inspection paths (ops health, sequence
 * simulation). Unlike the runtime repositories, nothing here ever runs the
 * schema bootstrap: no DDL, no row writes, no advisory locks. Every read runs
 * inside `BEGIN READ ONLY` with transaction-local statement and lock
 * timeouts, so Postgres itself rejects a table write even if a query is
 * wrong. READ ONLY does not stop every side effect (session advisory locks,
 * session settings, notifications, other connections), so each statement is
 * also checked by a guard that follows the Postgres lexer and refuses
 * anything but one SELECT/WITH statement before it is sent, and statements
 * use the extended query protocol, where Postgres refuses a string holding
 * more than one command. Errors are reduced to fixed codes and messages:
 * neither the connection string nor server error text escapes.
 */

export type PostgresReadOnlySchemaComponent = "sequences" | "webhooks";

export type PostgresReadOnlySchemaState =
	| "ok"
	| "schema_missing"
	| "schema_outdated"
	| "schema_unsupported";

export type PostgresReadOnlyErrorCode =
	| "configuration_invalid"
	| "postgres_unreachable"
	| "postgres_auth_failed"
	| "postgres_timeout"
	| "postgres_permission_denied"
	| "postgres_read_only_violation"
	| "postgres_read_failed";

export type PostgresReadOnlyInspectionState =
	| PostgresReadOnlySchemaState
	| PostgresReadOnlyErrorCode;

const errorMessages: Record<PostgresReadOnlyErrorCode, string> = {
	configuration_invalid: `Postgres connection string was rejected: ${POSTGRES_CONNECTION_STRING_HINT}`,
	postgres_unreachable: "Postgres could not be reached or the connection closed",
	postgres_auth_failed: "Postgres rejected the configured credentials",
	postgres_timeout:
		"Postgres read-only inspection exceeded its statement or lock timeout or its overall deadline",
	postgres_permission_denied:
		"The configured Postgres role cannot read the listmonk-ops schema",
	postgres_read_only_violation:
		"A statement attempted to write inside a read-only inspection transaction",
	postgres_read_failed: "Postgres read-only inspection failed",
};

/** Sanitized error: a fixed message per code; the original error is not retained. */
export class PostgresReadOnlyError extends Error {
	readonly code: PostgresReadOnlyErrorCode;
	readonly sqlState?: string;
	constructor(code: PostgresReadOnlyErrorCode, sqlState?: string) {
		super(errorMessages[code]);
		this.name = "PostgresReadOnlyError";
		this.code = code;
		if (sqlState !== undefined) this.sqlState = sqlState;
	}
}

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
/**
 * Statement and lock timeouts, and the session-ending idle-in-transaction
 * (25P03) and transaction (25P04) timeouts, which postgres.js reports as the
 * server's error rather than as a closed connection.
 */
const TIMEOUT_SQLSTATES = new Set(["57014", "55P03", "25P03", "25P04"]);
/** postgres.js's own timers, which a URL can turn on with `query_timeout` or `queue_timeout`. */
const CLIENT_TIMEOUT_CODES = new Set(["QUERY_TIMEOUT", "QUEUE_TIMEOUT"]);
const UNREACHABLE_CODES = new Set([
	"ECONNREFUSED",
	"ECONNRESET",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"ENOTFOUND",
	"EAI_AGAIN",
	"EPIPE",
	"ETIMEDOUT",
	"CONNECT_TIMEOUT",
	"CONNECTION_CLOSED",
	"CONNECTION_ENDED",
	"CONNECTION_DESTROYED",
]);

/**
 * Map a driver/server error to a fixed code. Only the SQLSTATE (a five
 * character class code) is kept; messages, hosts and parameters are dropped.
 */
export function classifyPostgresReadOnlyError(
	error: unknown,
): PostgresReadOnlyError {
	if (error instanceof PostgresReadOnlyError) return error;
	const code =
		typeof error === "object" && error !== null && "code" in error
			? String((error as { code?: unknown }).code ?? "")
			: "";
	const sqlState = SQLSTATE_PATTERN.test(code) ? code : undefined;
	if (
		(sqlState !== undefined && TIMEOUT_SQLSTATES.has(sqlState)) ||
		CLIENT_TIMEOUT_CODES.has(code)
	) {
		return new PostgresReadOnlyError("postgres_timeout", sqlState);
	}
	if (sqlState === "25006") {
		return new PostgresReadOnlyError("postgres_read_only_violation", sqlState);
	}
	if (sqlState === "42501") {
		return new PostgresReadOnlyError("postgres_permission_denied", sqlState);
	}
	if (sqlState?.startsWith("28")) {
		return new PostgresReadOnlyError("postgres_auth_failed", sqlState);
	}
	if (
		sqlState?.startsWith("08") ||
		sqlState === "57P01" ||
		sqlState === "57P02" ||
		sqlState === "57P03" ||
		sqlState === "3D000" ||
		UNREACHABLE_CODES.has(code)
	) {
		return new PostgresReadOnlyError("postgres_unreachable", sqlState);
	}
	return new PostgresReadOnlyError("postgres_read_failed", sqlState);
}

/** One read-only transaction. Only single SELECT/WITH statements are accepted. */
export interface PostgresReadOnlyTransaction {
	query<Row extends Record<string, unknown>>(
		text: string,
		parameters?: readonly (string | number | boolean | null)[],
	): Promise<Row[]>;
}

/**
 * `read only` uses Postgres' default isolation (each statement sees its own
 * snapshot). `isolation level repeatable read read only` makes every
 * statement in the transaction observe one snapshot, so counts and sampled
 * rows from several tables agree with each other.
 */
export type PostgresReadOnlyTransactionMode =
	| "read only"
	| "isolation level repeatable read read only";

export interface PostgresReadOnlyOptions {
	/** Read every statement from one consistent snapshot (REPEATABLE READ). */
	consistentSnapshot?: boolean;
}

export interface PostgresReadOnlyClient {
	readonly kind: "postgres-read-only";
	/** Run `read` in one `BEGIN READ ONLY` transaction; errors are sanitized. */
	readOnly<T>(
		read: (transaction: PostgresReadOnlyTransaction) => Promise<T>,
		options?: PostgresReadOnlyOptions,
	): Promise<T>;
	close(): Promise<void>;
}

/** Low-level runner seam: begin a read-only transaction and run raw statements. */
export interface PostgresReadOnlyTransactionRunner {
	begin<T>(
		mode: PostgresReadOnlyTransactionMode,
		callback: (
			execute: (
				text: string,
				parameters: readonly (string | number | boolean | null)[],
			) => Promise<Record<string, unknown>[]>,
		) => Promise<T>,
	): Promise<T>;
	/**
	 * Close the connections. With `force`, close at once and reject in-flight
	 * queries instead of waiting for them, for a read that missed its deadline.
	 */
	end(options?: { force?: boolean }): Promise<void>;
}

export interface PostgresReadOnlyTimeouts {
	statementTimeoutMs: number;
	lockTimeoutMs: number;
	/**
	 * Client-side bound on one whole `readOnly` unit: connecting, BEGIN, every
	 * statement and COMMIT. postgres.js stops its connect timer once login
	 * completes and has no per-query timer, and `statement_timeout` only helps
	 * while the server can still answer, so a connection that dies after login
	 * would otherwise hang the read. On expiry the client is force-closed and
	 * the read fails with `postgres_timeout`.
	 */
	deadlineMs: number;
}

export const DEFAULT_POSTGRES_READ_ONLY_TIMEOUTS: Readonly<PostgresReadOnlyTimeouts> =
	{ statementTimeoutMs: 5000, lockTimeoutMs: 1000, deadlineMs: 30_000 };

const MAX_TIMEOUT_MS = 60_000;

function resolveTimeout(value: number | undefined, fallback: number, label: string): number {
	const resolved = value ?? fallback;
	if (!Number.isInteger(resolved) || resolved <= 0 || resolved > MAX_TIMEOUT_MS) {
		throw new RangeError(
			`${label} must be an integer between 1 and ${MAX_TIMEOUT_MS}`,
		);
	}
	return resolved;
}

/**
 * Keywords of statements and clauses that write, lock rows, control the
 * transaction or change settings. They are matched only outside quotes: a
 * quoted identifier such as `"update"` is never a keyword.
 */
const FORBIDDEN_KEYWORD =
	/\b(insert|update|delete|merge|upsert|create|alter|drop|truncate|grant|revoke|comment|copy|lock|vacuum|analyze|reindex|cluster|refresh|listen|notify|call|do|execute|prepare|set|reset|commit|rollback|savepoint|abort|into|for\s+(no\s+key\s+)?update|for\s+(key\s+)?share)\b/i;

/**
 * Functions whose effects READ ONLY does not stop or that outlive the
 * transaction, plus functions that run SQL text the guard cannot inspect.
 * Matched in bare words and in quoted identifiers, because a quoted function
 * name such as `"pg_advisory_lock"(1)` still calls the function.
 */
const FORBIDDEN_FUNCTION_NAMES = [
	// Sequences, session settings, and transaction IDs, which READ ONLY still
	// assigns (the `_if_assigned` variants only read one).
	"nextval",
	"setval",
	"set_config",
	"txid_current",
	"pg_current_xact_id",
	// Advisory locks, which a session holds beyond the transaction.
	"pg_advisory\\w*",
	"pg_try_advisory\\w*",
	// Notifications and signals to other sessions.
	"pg_notify",
	"pg_cancel_backend",
	"pg_terminate_backend",
	// Server administration, WAL, replication and statistics.
	"pg_reload_conf",
	"pg_rotate_logfile\\w*",
	"pg_promote",
	"pg_switch_wal",
	"pg_create_restore_point",
	"pg_backup_\\w+",
	"pg_start_backup",
	"pg_stop_backup",
	"pg_wal_replay_\\w+",
	"pg_log_backend_memory_contexts",
	"pg_logical_emit_message",
	"pg_\\w*replication_\\w+",
	"pg_logical_slot_\\w+",
	"pg_stat_reset\\w*",
	"pg_stat_statements_reset",
	"pg_(?:clear|restore)_\\w+_stats",
	"pg_import_system_collations",
	// Server file writes (adminpack) and large objects.
	"pg_file_\\w+",
	"lo_\\w+",
	"lowrite",
	// Other connections, or SQL text run outside the guard.
	"dblink\\w*",
	"query_to_xml\\w*",
	"ts_stat",
];
const FORBIDDEN_FUNCTION = new RegExp(
	`\\b(?:${FORBIDDEN_FUNCTION_NAMES.join("|")})\\b`,
	"i",
);

/**
 * Characters that start a dollar-quote tag after `$` in the Postgres lexer
 * (`dolq_start`, which includes every non-ASCII character), plus `$` for
 * `$$`. A digit is not one of them, so positional `$1` parameters stay valid.
 */
const DOLLAR_QUOTE_TAG_START = /[A-Za-z_$\u0080-\uffff]/;

function readOnlyViolation(): never {
	throw new PostgresReadOnlyError("postgres_read_only_violation");
}

interface MaskedPostgresStatement {
	/** Statement text with literals, quoted identifiers and comments neutralized. */
	text: string;
	/** Each quoted identifier's contents, with doubled quotes collapsed. */
	quotedIdentifiers: string[];
}

/**
 * Mask SQL in one left-to-right pass that follows the Postgres lexer: string
 * literals become `''`, quoted identifiers `""` and comments a space, so a
 * `--` or `;` inside a literal cannot hide the rest of the statement (and vice
 * versa). As in Postgres, a `--` comment ends at `\n` or `\r`. Quoted
 * identifier contents are returned for the function denylist. Constructs
 * whose boundaries or contents need more context are refused: backslash
 * escapes (E'' strings), dollar-quoted strings (`$$` or `$tag$`, whose tag may
 * contain non-ASCII letters), Unicode-escaped identifiers (`U&"…"`, which can
 * spell any name) and unterminated literals, identifiers or comments.
 */
function maskPostgresStatement(text: string): MaskedPostgresStatement {
	let masked = "";
	const quotedIdentifiers: string[] = [];
	let index = 0;
	while (index < text.length) {
		const char = text[index]!;
		const next = text[index + 1];
		if (char === "'" || char === '"') {
			if (
				char === '"' &&
				/^[uU]&$/.test(text.slice(Math.max(0, index - 2), index))
			) {
				readOnlyViolation();
			}
			let cursor = index + 1;
			let contents = "";
			for (;;) {
				if (cursor >= text.length) readOnlyViolation();
				const current = text[cursor]!;
				if (current === "\\" && char === "'") readOnlyViolation();
				if (current === char) {
					if (text[cursor + 1] === char) {
						contents += char;
						cursor += 2;
						continue;
					}
					break;
				}
				contents += current;
				cursor += 1;
			}
			if (char === '"') quotedIdentifiers.push(contents);
			masked += char === "'" ? "''" : '""';
			index = cursor + 1;
		} else if (char === "-" && next === "-") {
			let cursor = index + 2;
			while (
				cursor < text.length &&
				text[cursor] !== "\n" &&
				text[cursor] !== "\r"
			) {
				cursor += 1;
			}
			masked += " ";
			index = cursor;
		} else if (char === "/" && next === "*") {
			// Postgres block comments nest.
			let depth = 1;
			let cursor = index + 2;
			while (depth > 0) {
				if (cursor >= text.length) readOnlyViolation();
				if (text[cursor] === "/" && text[cursor + 1] === "*") {
					depth += 1;
					cursor += 2;
				} else if (text[cursor] === "*" && text[cursor + 1] === "/") {
					depth -= 1;
					cursor += 2;
				} else {
					cursor += 1;
				}
			}
			masked += " ";
			index = cursor;
		} else if (
			char === "$" &&
			next !== undefined &&
			DOLLAR_QUOTE_TAG_START.test(next)
		) {
			// `$tag$...$tag$` or `$$...$$`; positional `$1` parameters are allowed.
			readOnlyViolation();
		} else {
			masked += char;
			index += 1;
		}
	}
	return { text: masked, quotedIdentifiers };
}

/**
 * Defense in depth on top of `BEGIN READ ONLY`: accept one SELECT/WITH
 * statement without write keywords, `SELECT … INTO`, transaction control, row
 * locks, session settings or side-effect functions (advisory locks,
 * notifications, signals, other connections, large objects, server files),
 * whether a function name is bare or quoted. Statements are code-owned
 * constants with bound parameters, so a refusal is a programming error, not
 * user input.
 */
export function assertPostgresReadOnlyStatement(text: string): void {
	const masked = maskPostgresStatement(text);
	const statement = masked.text.trim();
	if (!/^(select|with)\b/i.test(statement)) readOnlyViolation();
	if (statement.replace(/;\s*$/, "").includes(";")) readOnlyViolation();
	if (FORBIDDEN_KEYWORD.test(statement) || FORBIDDEN_FUNCTION.test(statement)) {
		readOnlyViolation();
	}
	if (
		masked.quotedIdentifiers.some((identifier) =>
			FORBIDDEN_FUNCTION.test(identifier),
		)
	) {
		readOnlyViolation();
	}
}

/**
 * Build a read-only client over an injected runner. Timeouts are applied with
 * transaction-local `set_config(..., true)` so they never leak to pooled
 * sessions and no connection startup parameters are required (poolers such as
 * PgBouncer may reject unknown startup parameters). Each `readOnly` call is
 * also raced against `deadlineMs`: a read still running then is abandoned,
 * the runner is force-closed and the call fails with `postgres_timeout`, as
 * does every later read on the same client.
 */
export function createPostgresReadOnlyClientFromRunner(
	runner: PostgresReadOnlyTransactionRunner,
	timeouts: Partial<PostgresReadOnlyTimeouts> = {},
): PostgresReadOnlyClient {
	const statementTimeoutMs = resolveTimeout(
		timeouts.statementTimeoutMs,
		DEFAULT_POSTGRES_READ_ONLY_TIMEOUTS.statementTimeoutMs,
		"statementTimeoutMs",
	);
	const lockTimeoutMs = resolveTimeout(
		timeouts.lockTimeoutMs,
		DEFAULT_POSTGRES_READ_ONLY_TIMEOUTS.lockTimeoutMs,
		"lockTimeoutMs",
	);
	const deadlineMs = resolveTimeout(
		timeouts.deadlineMs,
		DEFAULT_POSTGRES_READ_ONLY_TIMEOUTS.deadlineMs,
		"deadlineMs",
	);
	let forceClosed = false;
	/** Start a forced close once; never wait for it, since the connection may be dead. */
	function forceClose(): void {
		if (forceClosed) return;
		forceClosed = true;
		try {
			runner.end({ force: true }).catch(() => undefined);
		} catch {
			// A runner that throws synchronously has nothing left to close.
		}
	}
	return {
		kind: "postgres-read-only",
		async readOnly(read, options = {}) {
			// A missed deadline ended the connections; report that, not the ended client.
			if (forceClosed) throw new PostgresReadOnlyError("postgres_timeout");
			const mode: PostgresReadOnlyTransactionMode = options.consistentSnapshot
				? "isolation level repeatable read read only"
				: "read only";
			const work = Promise.resolve().then(() =>
				runner.begin(mode, async (execute) => {
					await execute(
						"SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true), set_config('idle_in_transaction_session_timeout', $1, true)",
						[`${statementTimeoutMs}ms`, `${lockTimeoutMs}ms`],
					);
					return read({
						async query<Row extends Record<string, unknown>>(
							text: string,
							parameters: readonly (string | number | boolean | null)[] = [],
						) {
							assertPostgresReadOnlyStatement(text);
							return (await execute(text, parameters)) as Row[];
						},
					});
				}),
			);
			let timer: ReturnType<typeof setTimeout> | undefined;
			const deadline = new Promise<never>((_, reject) => {
				timer = setTimeout(() => {
					forceClose();
					reject(new PostgresReadOnlyError("postgres_timeout"));
				}, deadlineMs);
			});
			try {
				return await Promise.race([work, deadline]);
			} catch (error) {
				throw classifyPostgresReadOnlyError(error);
			} finally {
				clearTimeout(timer);
				// A read abandoned at the deadline settles later, if ever; never as an unhandled rejection.
				work.catch(() => undefined);
			}
		},
		async close() {
			// A forced close is already under way; waiting on a dead connection would hang.
			if (forceClosed) return;
			try {
				await runner.end();
			} catch (error) {
				throw classifyPostgresReadOnlyError(error);
			}
		},
	};
}

export interface PostgresReadOnlyClientOptions extends Partial<PostgresReadOnlyTimeouts> {
	connectionString: string;
	maxConnections?: number;
	idleTimeoutSeconds?: number;
	connectTimeoutSeconds?: number;
}

function resolvePoolValue(value: number | undefined, fallback: number, label: string, maximum: number): number {
	const resolved = value ?? fallback;
	if (!Number.isInteger(resolved) || resolved <= 0 || resolved > maximum) {
		throw new RangeError(`${label} must be between 1 and ${maximum}`);
	}
	return resolved;
}

/** Validate without echoing the value: a malformed URL may still contain a password. */
function assertReadOnlyConnectionString(value: string): string {
	const trimmed = value.trim();
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new PostgresReadOnlyError("configuration_invalid");
	}
	if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
		throw new PostgresReadOnlyError("configuration_invalid");
	}
	// A raw `%` in the user name, password or host (for example the password
	// `50%off`) is a configuration error, not a failed read: the runtime
	// repositories reject the same string.
	if (!connectionStringDecodes(trimmed)) {
		throw new PostgresReadOnlyError("configuration_invalid");
	}
	return trimmed;
}

/**
 * Options for every statement the read-only runner sends. postgres.js sends
 * an `unsafe()` call without parameters over the simple query protocol, which
 * runs several `;`-separated commands, so a statement the guard misjudged
 * could end the READ ONLY transaction and write. `simple: false` forces the
 * extended protocol, where Postgres itself refuses a string holding more than
 * one command. `prepare` stays off as in the runtime client options.
 */
const EXTENDED_PROTOCOL_QUERY_OPTIONS = {
	prepare: false,
	simple: false,
} satisfies postgres.UnsafeQueryOptions;

/**
 * Run read-only transactions on a postgres.js client, one statement per
 * extended-protocol query. A graceful end waits up to 5 s for running
 * queries and then destroys the connections; a forced end (`timeout: 0`)
 * destroys them at once. Neither destroys a socket that is still connecting:
 * postgres.js leaves it to its connect timeout, which would keep a CLI
 * process alive that long. Once postgres.js has ended, every socket in
 * `sockets` still open is destroyed. Destroying them any earlier could make
 * postgres.js reconnect for a query it still holds.
 */
export function createPostgresJsReadOnlyTransactionRunner(
	sql: Sql,
	sockets: ReadonlySet<Socket> = new Set(),
): PostgresReadOnlyTransactionRunner {
	return {
		async begin(mode, callback) {
			// Return the callback's result in a one-element tuple: postgres.js
			// awaits each element of an array a transaction returns, so a bare
			// array result would come back as a copy.
			const [result] = await sql.begin(mode, async (transaction) => [
				await callback(
					async (text, parameters) =>
						(await transaction.unsafe(
							text,
							[...parameters],
							EXTENDED_PROTOCOL_QUERY_OPTIONS,
						)) as unknown as Record<string, unknown>[],
				),
			] as const);
			return result;
		},
		async end(options) {
			try {
				await sql.end({ timeout: options?.force ? 0 : 5 });
			} finally {
				for (const socket of sockets) socket.destroy();
			}
		},
	};
}

/**
 * A socket closed without an error before it connected: only the runner
 * destroys one, once postgres.js has ended. postgres.js's own code for that
 * is final, where `CONNECTION_CLOSED` would make it retry the connect.
 */
function destroyedBeforeConnecting(): Error {
	return Object.assign(
		new Error("The socket was destroyed before it connected"),
		{
			code: "CONNECTION_DESTROYED",
		},
	);
}

/**
 * Open each connection's socket for postgres.js and remember it until it
 * closes, so the runner can destroy every socket still open once postgres.js
 * has ended, including one still connecting. postgres.js calls this for each
 * connection attempt with that attempt's host and port, or with
 * `options.path` set for a Unix socket, and waits for the returned promise.
 * It then runs TLS and its protocol on the socket as on its own. Its connect
 * timeout still fails the attempt, but it cannot destroy a socket it has not
 * received, so one still connecting stays open until it connects or fails, or
 * the runner ends. TLS wraps the socket, so destroying the tracked socket also
 * closes the TLS connection.
 */
export function createTrackedSocketFactory(
	sockets: Set<Socket>,
): (
	options: Pick<ParsedOptions, "path">,
	host: string,
	port: number,
) => Promise<Socket> {
	return (options, host, port) =>
		new Promise((resolve, reject) => {
			const socket = new Socket();
			sockets.add(socket);
			socket.once("close", () => {
				sockets.delete(socket);
				reject(destroyedBeforeConnecting());
			});
			// Stays attached after the connect, so an error on this socket once
			// TLS has wrapped it, or any other late error, is never unhandled.
			socket.on("error", reject);
			socket.once("connect", () => {
				socket.setNoDelay(true);
				resolve(socket);
			});
			try {
				if (options.path) socket.connect(options.path);
				else socket.connect(port, host);
			} catch (error) {
				// Bun can reject an unusable address synchronously.
				socket.destroy(
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		});
}

/**
 * Create a postgres.js-backed read-only client. Connecting is lazy; creating
 * the client performs no network I/O. It shares the runtime client options
 * (notices discarded, no named prepared statements), adds no startup
 * parameters and skips postgres.js's array-type lookup. It opens every
 * socket itself, so closing the client, forced or not, never leaves one open.
 */
export function createPostgresReadOnlyClient(
	options: PostgresReadOnlyClientOptions,
): PostgresReadOnlyClient {
	const connectionString = assertReadOnlyConnectionString(
		options.connectionString,
	);
	const sockets = new Set<Socket>();
	const clientOptions = {
		...createRuntimePostgresClientOptions({
			max: resolvePoolValue(options.maxConnections, 2, "maxConnections", 10),
			idle_timeout: resolvePoolValue(
				options.idleTimeoutSeconds,
				10,
				"idleTimeoutSeconds",
				600,
			),
			connect_timeout: resolvePoolValue(
				options.connectTimeoutSeconds,
				10,
				"connectTimeoutSeconds",
				120,
			),
		}),
		// The reader selects only built-in types. Without this, a column of any
		// other type would make postgres.js send its own catalog query, which
		// the statement guard never sees.
		fetch_types: false,
		// postgres.js 4.2 types its socket as `SocketLike`, whose
		// `end(data?: Uint8Array)` no `net.Socket` overload matches on its own,
		// although `net.Socket` accepts every call postgres.js makes.
		socket: createTrackedSocketFactory(sockets) as NonNullable<
			postgres.Options["socket"]
		>,
	};
	let sql: Sql;
	try {
		sql = postgres(connectionString, clientOptions);
	} catch {
		// postgres.js parses the URL and its query options here, without
		// network I/O, and reads the certificate files the URL names. Any
		// failure is a configuration error; its message is not kept.
		throw new PostgresReadOnlyError("configuration_invalid");
	}
	return createPostgresReadOnlyClientFromRunner(
		createPostgresJsReadOnlyTransactionRunner(sql, sockets),
		options,
	);
}

export interface PostgresReadOnlySchemaDefinition {
	component: PostgresReadOnlySchemaComponent;
	metaTable: string;
	requiredRelations: readonly string[];
	expectedVersion: number;
}

/** Relations created by each runtime repository's bootstrap at its current version. */
export const POSTGRES_READ_ONLY_SCHEMAS: Readonly<
	Record<PostgresReadOnlySchemaComponent, PostgresReadOnlySchemaDefinition>
> = {
	sequences: {
		component: "sequences",
		metaTable: "listmonk_ops.sequence_runtime_meta",
		requiredRelations: [
			"listmonk_ops.sequence_definitions",
			"listmonk_ops.sequence_enrollments",
			"listmonk_ops.sequence_workers",
			"listmonk_ops.sequence_idempotency_records",
			"listmonk_ops.sequence_idempotency_reconciliations",
		],
		expectedVersion: SEQUENCE_POSTGRES_SCHEMA_VERSION,
	},
	webhooks: {
		component: "webhooks",
		metaTable: "listmonk_ops.webhook_runtime_meta",
		requiredRelations: [
			"listmonk_ops.webhook_endpoints",
			"listmonk_ops.webhook_deliveries",
			"listmonk_ops.webhook_workers",
		],
		expectedVersion: OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION,
	},
};

export interface PostgresReadOnlySchemaInspection {
	component: PostgresReadOnlySchemaComponent;
	state: PostgresReadOnlyInspectionState;
	expected_version: number;
	/** Stored version when it is a non-negative integer, otherwise null. */
	observed_version: number | null;
	/** Required relations absent from the database (code-owned names only). */
	missing_relations: string[];
}

/**
 * What classifying a schema inside a transaction finds. Connection, timeout
 * and permission failures reject instead of becoming a state.
 */
export type PostgresReadOnlySchemaFinding = PostgresReadOnlySchemaInspection & {
	state: PostgresReadOnlySchemaState;
};

/**
 * Classify the schema inside an existing read-only transaction. Uses
 * `to_regclass` (no error for missing objects) and reads the version row;
 * never creates, migrates or locks anything.
 *
 * - `schema_missing`: no meta table, no version row, or a required relation is absent.
 * - `schema_outdated`: stored version is lower than this code expects; the
 *   runtime repository would migrate it, inspection must not.
 * - `schema_unsupported`: stored version is newer or not an integer.
 */
export async function inspectPostgresReadOnlySchemaInTransaction(
	transaction: PostgresReadOnlyTransaction,
	component: PostgresReadOnlySchemaComponent,
): Promise<PostgresReadOnlySchemaFinding> {
	const definition = POSTGRES_READ_ONLY_SCHEMAS[component];
	const relations = [definition.metaTable, ...definition.requiredRelations];
	const columns = relations
		.map((_, index) => `to_regclass($${index + 1}) IS NOT NULL AS r${index}`)
		.join(", ");
	const presenceRows = await transaction.query<Record<string, boolean>>(
		`SELECT ${columns}`,
		relations,
	);
	const presence = presenceRows[0] ?? {};
	const missing = relations.filter(
		(_, index) => presence[`r${index}`] !== true,
	);
	const result = (
		state: PostgresReadOnlySchemaState,
		observed: number | null,
		missingRelations: string[] = [],
	): PostgresReadOnlySchemaFinding => ({
		component,
		state,
		expected_version: definition.expectedVersion,
		observed_version: observed,
		missing_relations: missingRelations,
	});
	if (missing.includes(definition.metaTable)) {
		return result("schema_missing", null, missing);
	}
	const versionRows = await transaction.query<{ value: unknown }>(
		`SELECT value FROM ${definition.metaTable} WHERE key = 'schema_version'`,
	);
	const raw = versionRows[0]?.value;
	if (raw === undefined || raw === null) {
		return result("schema_missing", null, missing);
	}
	const text = String(raw).trim();
	const observed = /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
	if (!Number.isInteger(observed)) return result("schema_unsupported", null, missing);
	if (observed > definition.expectedVersion) return result("schema_unsupported", observed, missing);
	if (observed < definition.expectedVersion) return result("schema_outdated", observed, missing);
	if (missing.length > 0) return result("schema_missing", observed, missing);
	return result("ok", observed);
}

/**
 * Inspect one component's schema in its own read-only transaction. Never
 * throws for connection, timeout or permission failures: they become the
 * inspection state so callers can report them as `unknown` evidence.
 */
export async function inspectPostgresReadOnlySchema(
	client: PostgresReadOnlyClient,
	component: PostgresReadOnlySchemaComponent,
): Promise<PostgresReadOnlySchemaInspection> {
	try {
		return await client.readOnly((transaction) =>
			inspectPostgresReadOnlySchemaInTransaction(transaction, component),
		);
	} catch (error) {
		return {
			component,
			state: classifyPostgresReadOnlyError(error).code,
			expected_version: POSTGRES_READ_ONLY_SCHEMAS[component].expectedVersion,
			observed_version: null,
			missing_relations: [],
		};
	}
}

/** Why a runtime store's reads cannot run against the schema as it is. */
export type PostgresRuntimeSchemaErrorCode = Exclude<
	PostgresReadOnlySchemaState,
	"ok"
>;

const RUNTIME_SCHEMA_LABELS: Readonly<
	Record<PostgresReadOnlySchemaComponent, string>
> = {
	sequences: "sequence",
	webhooks: "outbound webhook",
};

/** What a runtime store's read found wrong with the schema. */
export interface PostgresRuntimeSchemaProblem {
	readonly code: PostgresRuntimeSchemaErrorCode;
	readonly component: PostgresReadOnlySchemaComponent;
	readonly expectedVersion: number;
	/** Stored version when it is a non-negative integer, otherwise null. */
	readonly observedVersion: number | null;
	/** Required relations absent from the database. */
	readonly missingRelations: readonly string[];
}

function describeRuntimeSchemaProblem(
	problem: PostgresRuntimeSchemaProblem,
): string {
	const label = RUNTIME_SCHEMA_LABELS[problem.component];
	const subject = `The listmonk-ops ${label} schema in this database`;
	const expected = problem.expectedVersion;
	const observed = problem.observedVersion;
	switch (problem.code) {
		case "schema_missing": {
			const missing = problem.missingRelations;
			if (missing.length === 0) {
				return `${subject} records no schema version. Reads never create or migrate the schema.`;
			}
			return `${subject} is incomplete: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing. Reads never create or migrate the schema.`;
		}
		case "schema_outdated":
			return `${subject} is at version ${observed}, but this release expects version ${expected}. Reads never migrate the schema; the ${label} runtime migrates it the next time it writes, for example when a worker starts.`;
		case "schema_unsupported":
			return observed === null
				? `${subject} records a schema version that is not a whole number. Use a listmonk-ops release that supports it.`
				: `${subject} is at version ${observed}, newer than the version ${expected} this release supports. Use a listmonk-ops release that supports it.`;
	}
}

/**
 * A runtime store's read found a Postgres schema it cannot read as it is:
 * older or newer than this release, or only partly present. Reads never
 * create, migrate or repair the schema.
 */
export class PostgresRuntimeSchemaError
	extends Error
	implements PostgresRuntimeSchemaProblem
{
	readonly code: PostgresRuntimeSchemaErrorCode;
	readonly component: PostgresReadOnlySchemaComponent;
	readonly expectedVersion: number;
	readonly observedVersion: number | null;
	readonly missingRelations: readonly string[];

	constructor(problem: PostgresRuntimeSchemaProblem) {
		super(describeRuntimeSchemaProblem(problem));
		this.name = "PostgresRuntimeSchemaError";
		this.code = problem.code;
		this.component = problem.component;
		this.expectedVersion = problem.expectedVersion;
		this.observedVersion = problem.observedVersion;
		this.missingRelations = [...problem.missingRelations];
	}
}

/**
 * Decide, over a runtime store's own connection, whether its reads can run
 * without creating or migrating anything. Resolves true when the schema
 * matches this release, and false when none of the component's relations
 * exist, which means nothing has been stored yet. Throws a
 * PostgresRuntimeSchemaError when the schema is outdated, newer than this
 * release, or only partly present.
 */
export async function inspectPostgresRuntimeSchemaForReads(
	sql: Sql,
	component: PostgresReadOnlySchemaComponent,
): Promise<boolean> {
	const schema = POSTGRES_READ_ONLY_SCHEMAS[component];
	const statements: PostgresReadOnlyTransaction = {
		query: <Row extends Record<string, unknown>>(
			text: string,
			parameters: readonly (string | number | boolean | null)[] = [],
		) => sql.unsafe<Row[]>(text, [...parameters]),
	};
	let inspection = await inspectPostgresReadOnlySchemaInTransaction(
		statements,
		component,
	);
	// Unlike ops health, the relation check and the version read do not share
	// a snapshot here. A migration that commits between them shows its new
	// version with its new tables still missing, so look once more before
	// reporting them missing.
	if (
		inspection.state === "schema_missing" &&
		inspection.observed_version === schema.expectedVersion
	) {
		inspection = await inspectPostgresReadOnlySchemaInTransaction(
			statements,
			component,
		);
	}
	if (inspection.state === "ok") return true;
	// Nothing has been stored yet only when the meta table and every required
	// relation are absent. Any other set of missing relations is a partial
	// schema and fails.
	const everyRelation = [schema.metaTable, ...schema.requiredRelations];
	if (
		inspection.state === "schema_missing" &&
		inspection.missing_relations.length === everyRelation.length
	) {
		return false;
	}
	throw new PostgresRuntimeSchemaError({
		code: inspection.state,
		component,
		expectedVersion: inspection.expected_version,
		observedVersion: inspection.observed_version,
		missingRelations: inspection.missing_relations,
	});
}
