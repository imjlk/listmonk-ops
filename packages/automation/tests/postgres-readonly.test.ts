import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTlsServer, TLSSocket } from "node:tls";
import postgres, { type Sql } from "postgres";
import { createPostgresOutboundWebhookRepository } from "../src/outbound-webhook-postgres";
import {
	assertPostgresReadOnlyStatement,
	classifyPostgresReadOnlyError,
	createPostgresJsReadOnlyTransactionRunner,
	createPostgresReadOnlyClient,
	createPostgresReadOnlyClientFromRunner,
	createTrackedSocketFactory,
	inspectPostgresReadOnlySchema,
	inspectPostgresReadOnlySchemaInTransaction,
	inspectPostgresRuntimeSchemaForReads,
	POSTGRES_READ_ONLY_SCHEMAS,
	PostgresReadOnlyError,
	type PostgresReadOnlyErrorCode,
	type PostgresReadOnlySchemaComponent,
	type PostgresReadOnlyTransactionRunner,
	PostgresRuntimeSchemaError,
} from "../src/postgres-readonly";
import { createPostgresSequenceRepository } from "../src/sequence-postgres";

type Parameters = readonly (string | number | boolean | null)[];
type Call = { text: string; parameters: Parameters };

const WRITE_OR_DDL =
	/\b(insert|update|delete|merge|create|alter|drop|truncate|grant|revoke|lock|pg_advisory\w*|pg_try_advisory\w*)\b/i;

/** Fake runner: records every statement and answers schema queries from an in-memory catalog. */
function fakeRunner(catalog: {
	relations: ReadonlySet<string>;
	versions: Partial<Record<string, string | null>>;
	fail?: Error;
}) {
	const calls: Call[] = [];
	const modes: string[] = [];
	let ended = false;
	const runner: PostgresReadOnlyTransactionRunner = {
		async begin(mode, callback) {
			modes.push(mode);
			return callback(async (text, parameters) => {
				calls.push({ text, parameters });
				if (catalog.fail !== undefined) throw catalog.fail;
				if (text.startsWith("SELECT set_config")) return [{}];
				if (text.includes("to_regclass")) {
					const row: Record<string, boolean> = {};
					parameters.forEach((name, index) => {
						row[`r${index}`] = catalog.relations.has(String(name));
					});
					return [row];
				}
				const table = /FROM (\S+) WHERE key = 'schema_version'/.exec(text)?.[1];
				if (table) {
					const value = catalog.versions[table];
					return value === undefined ? [] : [{ value }];
				}
				throw new Error(`unexpected statement ${text}`);
			});
		},
		async end() {
			ended = true;
		},
	};
	return { runner, calls, modes, ended: () => ended };
}

function allRelations(component: PostgresReadOnlySchemaComponent): Set<string> {
	const schema = POSTGRES_READ_ONLY_SCHEMAS[component];
	return new Set([schema.metaTable, ...schema.requiredRelations]);
}

/**
 * Loopback fake, not a database: answer any startup message with a trust
 * login, then never answer another message or close, like a hung backend or
 * pooler. Records "startup" for a protocol 3.0 startup message, then the type
 * of each later message.
 */
function answerLoginThenStall(stream: Socket, received: string[]): void {
	let started = false;
	stream.on("error", () => {});
	stream.on("data", (chunk: Buffer) => {
		if (started) {
			received.push(String.fromCharCode(chunk[0] ?? 0));
			return;
		}
		started = true;
		received.push(chunk.length >= 8 && chunk.readInt32BE(4) === 196_608 ? "startup" : "other");
		stream.write(
			Buffer.from([
				...[0x52, 0, 0, 0, 8, 0, 0, 0, 0], // AuthenticationOk
				...[0x4b, 0, 0, 0, 12, 0, 0, 0, 1, 0, 0, 0, 2], // BackendKeyData
				...[0x5a, 0, 0, 0, 5, 0x49], // ReadyForQuery, idle
			]),
		);
	});
}

/**
 * Deadline for a child read against a fake that stalls after login. It leaves
 * room for the login and BEGIN, TLS handshake included, on a busy CI runner,
 * so the fake has seen them by the time the read times out.
 */
const STALLED_READ_DEADLINE_MS = 1_000;

/**
 * A loopback port that nothing listens on: bound once, then closed. Another
 * process could take it in between, a window too short to matter here.
 */
async function unusedPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	await new Promise((resolve) => server.close(resolve));
	return port;
}

/** Resolves once the socket has closed, whether or not it failed first. */
function closed(socket: Socket): Promise<void> {
	return new Promise((resolve) => socket.once("close", () => resolve()));
}

/**
 * Run one read with the postgres.js-backed client in a child process, which
 * prints the outcome and must then exit by itself. A child still running
 * after 10 s is killed and reported as lingering.
 */
async function readInChild(connectionString: string, deadlineMs: number) {
	const moduleUrl = new URL(
		"../src/postgres-readonly.ts",
		import.meta.url,
	).href;
	const script = `
		const { createPostgresReadOnlyClient } = await import(${JSON.stringify(moduleUrl)});
		const client = createPostgresReadOnlyClient({ connectionString: ${JSON.stringify(connectionString)}, deadlineMs: ${deadlineMs} });
		const started = performance.now();
		const outcome = await client
			.readOnly((transaction) => transaction.query("SELECT 1 AS one"))
			.then(() => "read", (error) => error.code);
		const elapsedMs = Math.round(performance.now() - started);
		await client.close();
		console.log(JSON.stringify({ outcome, elapsedMs }));
	`;
	// The child ignores this machine's libpq environment and falls back to
	// port 1, never 5432: should postgres.js stop honouring a URL's query
	// `host` or `port`, a read fails instead of reaching a real local server.
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !name.startsWith("PG")),
	);
	const child = Bun.spawn([process.execPath, "-e", script], {
		env: { ...env, PGPORT: "1" },
		stdout: "pipe",
		stderr: "pipe",
	});
	try {
		const exited = await Promise.race([
			child.exited,
			Bun.sleep(10_000).then(() => "lingered" as const),
		]);
		if (exited === "lingered") child.kill();
		const [stdout, stderr] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
		]);
		let printed: { outcome?: string; elapsedMs?: number } = {};
		try {
			printed = JSON.parse(stdout);
		} catch {
			// Reported through `outcome` below.
		}
		return {
			exited,
			outcome: printed.outcome ?? stdout.trim(),
			elapsedMs: printed.elapsedMs,
			stderr,
		};
	} finally {
		child.kill();
	}
}

describe("read-only Postgres statement guard", () => {
	test("accepts single SELECT/WITH statements and quoted write words", () => {
		for (const text of [
			"SELECT 1",
			"  with x AS (SELECT 1) SELECT * FROM x",
			"SELECT value FROM listmonk_ops.sequence_runtime_meta WHERE key = 'update delete'",
			'SELECT "update" FROM t;',
			"SELECT updated_at, last_update_id FROM t",
			"SELECT 'it''s -- not a comment; nor /* this */' AS v -- trailing comment",
			"SELECT 1 /* nested /* comment */ still */ AS one",
			"SELECT CASE WHEN $1 = 'a' THEN 1 ELSE 0 END",
			"SELECT $1::int + $2 AS total",
			"SELECT 1 -- a comment ends at a carriage return\r",
			"SELECT 'é$x' AS v, \"é\" FROM t",
			'SELECT "status", "into_column" FROM t',
			"SELECT txid_current_if_assigned()::text AS xid, (SELECT count(*)::int FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'advisory') AS advisory",
			// Reading whether the transaction has an ID, or the snapshot, assigns none.
			"SELECT pg_current_xact_id_if_assigned()::text AS xid, txid_current_snapshot()::text AS snapshot",
		]) {
			expect(() => assertPostgresReadOnlyStatement(text)).not.toThrow();
		}
	});

	test("follows Postgres lexer rules and refuses quoted function names, SELECT INTO and side-effect functions", () => {
		for (const text of [
			// Postgres ends a `--` comment at \r too, so the rest is a second statement.
			"SELECT 1 --\r; COMMIT; DELETE FROM listmonk_ops.webhook_deliveries",
			"SELECT 1 --\r, pg_advisory_lock(1)",
			// A dollar-quote tag may start with a non-ASCII letter; the quote hides the `'`.
			"SELECT $é$'$é$ AS a, pg_advisory_lock(1) AS b, $é$'$é$ AS c",
			"SELECT $é$1$é$ AS v",
			// Quoted function names still call the function.
			'SELECT "pg_advisory_lock"(1)',
			"SELECT \"set_config\"('search_path', 'public', false)",
			"SELECT pg_catalog.\"pg_notify\"('channel', 'payload')",
			"SELECT \"NEXTVAL\"('s')",
			// Unicode-escaped identifiers can spell any name.
			"SELECT U&\"pg\\005fnotify\"('channel', 'payload')",
			"SELECT u&\"nextval\"('s')",
			// SELECT … INTO creates a table.
			"SELECT * INTO stolen FROM listmonk_ops.webhook_endpoints",
			// Side effects READ ONLY does not stop, or SQL text the guard cannot see.
			"SELECT pg_notify('channel', 'payload')",
			"SELECT pg_terminate_backend(1)",
			"SELECT pg_cancel_backend(1)",
			"SELECT dblink_exec('dbname=listmonk', 'DELETE FROM listmonk_ops.webhook_deliveries')",
			"SELECT * FROM dblink('dbname=listmonk', 'SELECT 1') AS t(a int)",
			"SELECT lo_unlink(1)",
			"SELECT lo_import('/etc/hosts')",
			"SELECT query_to_xml('SELECT pg_advisory_lock(1)', true, true, '')",
			"SELECT * FROM ts_stat('SELECT 1')",
			"SELECT pg_reload_conf()",
			"SELECT pg_stat_reset()",
			"SELECT pg_drop_replication_slot('slot')",
			"SELECT pg_file_write('file', 'data', false)",
			// READ ONLY still assigns a transaction ID to these.
			"SELECT txid_current()",
			"SELECT pg_current_xact_id()",
			'SELECT "txid_current"()',
		]) {
			expect(() => assertPostgresReadOnlyStatement(text), JSON.stringify(text)).toThrow(
				PostgresReadOnlyError,
			);
		}
	});

	test("rejects writes, DDL, row/advisory locks, settings and multiple statements", () => {
		for (const text of [
			"INSERT INTO t VALUES (1)",
			"UPDATE t SET a = 1",
			"WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d",
			"CREATE TABLE t (a int)",
			"SELECT * FROM t FOR UPDATE",
			"SELECT * FROM t FOR NO KEY UPDATE",
			"SELECT * FROM t FOR SHARE",
			"SELECT pg_advisory_xact_lock(1)",
			"SELECT pg_try_advisory_lock(1)",
			"SELECT set_config('statement_timeout', '0', false)",
			"SELECT nextval('s')",
			"SELECT 1; DROP TABLE t",
			"SET statement_timeout = 0",
			"/* SELECT */ DELETE FROM t",
			"SELECT 'x--'; COMMIT; DELETE FROM t",
			"SELECT 'x/*'; DELETE FROM t; SELECT '*/'",
			"SELECT 'a'';'; DELETE FROM t",
			"SELECT E'\\''; DELETE FROM t --'",
			"SELECT $$;$$; DELETE FROM t",
			"SELECT $tag$x$tag$",
			"SELECT 'unterminated",
			"SELECT 1 /* unterminated",
			"SELECT 1 /* outer /* inner */ still comment ; DELETE */ ; DELETE FROM t",
			'SELECT "a; DELETE FROM t',
		]) {
			expect(() => assertPostgresReadOnlyStatement(text), text).toThrow(
				PostgresReadOnlyError,
			);
		}
	});
});

describe("read-only Postgres client over an injected runner", () => {
	test("begins read only, sets transaction-local timeouts first and never writes", async () => {
		const fake = fakeRunner({
			relations: allRelations("sequences"),
			versions: { "listmonk_ops.sequence_runtime_meta": "3" },
		});
		const client = createPostgresReadOnlyClientFromRunner(fake.runner, {
			statementTimeoutMs: 2500,
			lockTimeoutMs: 400,
		});
		const inspection = await inspectPostgresReadOnlySchema(client, "sequences");
		expect(inspection).toEqual({
			component: "sequences",
			state: "ok",
			expected_version: 3,
			observed_version: 3,
			missing_relations: [],
		});
		expect(fake.modes).toEqual(["read only"]);
		expect(fake.calls[0]?.text).toContain("set_config('statement_timeout', $1, true)");
		expect(fake.calls[0]?.text).toContain("set_config('lock_timeout', $2, true)");
		expect(fake.calls[0]?.parameters).toEqual(["2500ms", "400ms"]);
		for (const call of fake.calls) {
			expect(call.text, call.text).not.toMatch(WRITE_OR_DDL);
			expect(call.text).not.toMatch(/\bset_config\([^)]*false\)/i);
		}
		await client.close();
		expect(fake.ended()).toBe(true);
	});

	test("maps meta table, version row and required relations to schema states", async () => {
		const cases: Array<{
			component: PostgresReadOnlySchemaComponent;
			relations: Set<string>;
			version?: string | null;
			expected: Record<string, unknown>;
		}> = [
			{
				component: "sequences",
				relations: new Set(),
				expected: { state: "schema_missing", observed_version: null },
			},
			{
				component: "webhooks",
				relations: new Set(["listmonk_ops.webhook_runtime_meta"]),
				expected: { state: "schema_missing", observed_version: null },
			},
			{
				component: "webhooks",
				relations: allRelations("webhooks"),
				version: "2",
				expected: { state: "schema_outdated", observed_version: 2, expected_version: 3 },
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: "4",
				expected: { state: "schema_unsupported", observed_version: 4 },
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: "three",
				expected: { state: "schema_unsupported", observed_version: null },
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: null,
				expected: { state: "schema_missing", observed_version: null },
			},
			{
				component: "webhooks",
				relations: new Set(
					[...allRelations("webhooks")].filter(
						(name) => name !== "listmonk_ops.webhook_workers",
					),
				),
				version: "3",
				expected: {
					state: "schema_missing",
					observed_version: 3,
					missing_relations: ["listmonk_ops.webhook_workers"],
				},
			},
		];
		for (const entry of cases) {
			const meta = POSTGRES_READ_ONLY_SCHEMAS[entry.component].metaTable;
			const fake = fakeRunner({
				relations: entry.relations,
				versions: entry.version === undefined ? {} : { [meta]: entry.version },
			});
			const client = createPostgresReadOnlyClientFromRunner(fake.runner);
			expect(await inspectPostgresReadOnlySchema(client, entry.component)).toMatchObject({
				component: entry.component,
				...entry.expected,
			});
			// A missing meta table is never queried, so absent schemas cause no errors.
			if (!entry.relations.has(meta)) {
				expect(fake.calls.some((call) => call.text.includes(`FROM ${meta}`))).toBe(false);
			}
		}
	});

	test("classifies failures into fixed codes without leaking error text", async () => {
		const secret = "postgres://user:hunter2@db.internal:5432/private";
		expect(classifyPostgresReadOnlyError("not an error").code).toBe("postgres_read_failed");
		const cases: Array<[Error, PostgresReadOnlyErrorCode]> = [
			[Object.assign(new Error(`canceled ${secret}`), { code: "57014" }), "postgres_timeout"],
			[Object.assign(new Error(secret), { code: "55P03" }), "postgres_timeout"],
			// The server ends the session at its idle-in-transaction or transaction timeout.
			[Object.assign(new Error(secret), { code: "25P03" }), "postgres_timeout"],
			[Object.assign(new Error(secret), { code: "25P04" }), "postgres_timeout"],
			// postgres.js's own timers, which `query_timeout` and `queue_timeout` in a URL turn on.
			[Object.assign(new Error(secret), { code: "QUERY_TIMEOUT" }), "postgres_timeout"],
			[Object.assign(new Error(secret), { code: "QUEUE_TIMEOUT" }), "postgres_timeout"],
			[Object.assign(new Error(secret), { code: "25006" }), "postgres_read_only_violation"],
			[Object.assign(new Error(secret), { code: "42501" }), "postgres_permission_denied"],
			[Object.assign(new Error(secret), { code: "28P01" }), "postgres_auth_failed"],
			[Object.assign(new Error(secret), { code: "08006" }), "postgres_unreachable"],
			[Object.assign(new Error(secret), { code: "ECONNREFUSED" }), "postgres_unreachable"],
			[Object.assign(new Error(secret), { code: "CONNECT_TIMEOUT" }), "postgres_unreachable"],
			[Object.assign(new Error(secret), { code: "CONNECTION_DESTROYED" }), "postgres_unreachable"],
			[new Error(secret), "postgres_read_failed"],
		];
		for (const [failure, code] of cases) {
			const classified = classifyPostgresReadOnlyError(failure);
			expect(classified.code).toBe(code);
			const serialized = `${classified.message} ${JSON.stringify(classified)} ${String(classified.stack)}`;
			expect(serialized).not.toContain("hunter2");
			expect(serialized).not.toContain("db.internal");
			expect("cause" in classified).toBe(false);

			const fake = fakeRunner({ relations: new Set(), versions: {}, fail: failure });
			const inspection = await inspectPostgresReadOnlySchema(
				createPostgresReadOnlyClientFromRunner(fake.runner),
				"webhooks",
			);
			expect(inspection.state).toBe(code);
			expect(JSON.stringify(inspection)).not.toContain("hunter2");
		}
	});

	test("a callback statement that is not read-only is refused before reaching Postgres", async () => {
		const fake = fakeRunner({ relations: new Set(), versions: {} });
		const client = createPostgresReadOnlyClientFromRunner(fake.runner);
		await expect(
			client.readOnly((transaction) =>
				transaction.query("UPDATE listmonk_ops.sequence_runtime_meta SET value = '9'"),
			),
		).rejects.toMatchObject({ code: "postgres_read_only_violation" });
		expect(fake.calls.map((call) => call.text)).toEqual([
			expect.stringContaining("set_config"),
		]);
	});

	test("the postgres.js runner sends every statement over the extended protocol", async () => {
		const calls: { text: string; parameters: unknown[]; options: unknown }[] = [];
		const modes: string[] = [];
		const endOptions: unknown[] = [];
		const answer = [{ one: 1 }];
		const sql = {
			async begin(mode: string, callback: (transaction: unknown) => Promise<unknown>) {
				modes.push(mode);
				const result = await callback({
					async unsafe(text: string, parameters: unknown[], options: unknown) {
						calls.push({ text, parameters, options });
						return text.startsWith("SELECT set_config") ? [{}] : answer;
					},
				});
				// Like postgres.js, which awaits each element of an array result.
				return Array.isArray(result) ? Promise.all(result) : result;
			},
			async end(options: unknown) {
				endOptions.push(options);
			},
		};
		const client = createPostgresReadOnlyClientFromRunner(
			createPostgresJsReadOnlyTransactionRunner(sql as unknown as Sql),
		);
		const rows = await client.readOnly(
			(transaction) => transaction.query("SELECT 1 AS one"),
			{ consistentSnapshot: true },
		);
		// The read's own result comes back, not a copy postgres.js made of it.
		expect(rows).toBe(answer);
		expect(modes).toEqual(["isolation level repeatable read read only"]);
		// A parameterless query would otherwise use the simple protocol, which runs several commands.
		expect(calls.map((call) => [call.text, call.parameters.length, call.options])).toEqual([
			[expect.stringContaining("set_config"), 2, expect.objectContaining({ simple: false })],
			["SELECT 1 AS one", 0, expect.objectContaining({ simple: false })],
		]);
		await client.close();
		expect(endOptions).toEqual([{ timeout: 5 }]);
		// A forced end asks postgres.js to reject running queries at once.
		await createPostgresJsReadOnlyTransactionRunner(sql as unknown as Sql).end({ force: true });
		expect(endOptions).toEqual([{ timeout: 5 }, { timeout: 0 }]);
	});

	test("the postgres.js runner destroys its sockets only once postgres.js has ended, even if ending fails", async () => {
		const events: string[] = [];
		const socket = (name: string) => ({ destroy: () => events.push(`destroy ${name}`) });
		const sockets = new Set([socket("a"), socket("b")]) as unknown as Set<Socket>;
		let fail = false;
		const sql = {
			async end(options: { timeout: number }) {
				events.push(`end ${options.timeout} started`);
				await Bun.sleep(5);
				events.push(`end ${options.timeout} finished`);
				if (fail) throw new Error("end failed");
			},
		};
		const runner = createPostgresJsReadOnlyTransactionRunner(sql as unknown as Sql, sockets);
		await runner.end({ force: true });
		expect(events).toEqual(["end 0 started", "end 0 finished", "destroy a", "destroy b"]);
		events.length = 0;
		fail = true;
		await expect(runner.end()).rejects.toThrow("end failed");
		expect(events).toEqual(["end 5 started", "end 5 finished", "destroy a", "destroy b"]);
	});

	test("the reader's socket factory connects each attempt's TCP host and port, or the Unix socket path, and forgets a socket once it closes", async () => {
		const sockets = new Set<Socket>();
		const connect = createTrackedSocketFactory(sockets);
		const accepted: Socket[] = [];
		let acceptedOverUnix!: () => void;
		const overUnixAccepted = new Promise<void>((resolve) => {
			acceptedOverUnix = resolve;
		});
		const tcp = createServer((socket) => accepted.push(socket));
		const unix = createServer((socket) => {
			accepted.push(socket);
			acceptedOverUnix();
		});
		// A short prefix keeps the socket path within the Unix socket length limit.
		const directory = await mkdtemp(join(tmpdir(), "lo-pg-"));
		try {
			const path = join(directory, ".s.PGSQL.1");
			await new Promise<void>((resolve) => tcp.listen(0, "127.0.0.1", resolve));
			await new Promise<void>((resolve) => unix.listen(path, resolve));
			const { port } = tcp.address() as AddressInfo;
			const overTcp = await connect({ path: false }, "127.0.0.1", port);
			expect(overTcp.remotePort).toBe(port);
			// postgres.js passes no host with a Unix socket path. Were the path
			// ignored, port 1 would be refused instead of reaching any service.
			const overUnix = await connect({ path }, null as unknown as string, 1);
			await overUnixAccepted;
			expect(
				[...sockets].map((socket) =>
					socket === overTcp ? "tcp" : socket === overUnix ? "unix" : "other",
				),
			).toEqual(["tcp", "unix"]);
			for (const socket of [overTcp, overUnix]) {
				const socketClosed = closed(socket);
				socket.destroy();
				await socketClosed;
			}
			expect(sockets.size).toBe(0);
		} finally {
			for (const socket of accepted) socket.destroy();
			await new Promise((resolve) => tcp.close(resolve));
			await new Promise((resolve) => unix.close(resolve));
			await rm(directory, { recursive: true, force: true });
		}
	});

	test("the reader's socket factory fails a refused connect and a socket destroyed while connecting, and forgets both", async () => {
		const sockets = new Set<Socket>();
		const connect = createTrackedSocketFactory(sockets);
		const refused = connect({ path: false }, "127.0.0.1", await unusedPort());
		const [refusedSocket] = sockets;
		const refusedClosed = closed(refusedSocket as Socket);
		await expect(refused).rejects.toMatchObject({ code: "ECONNREFUSED" });
		await refusedClosed;
		expect(sockets.size).toBe(0);

		// The runner destroys every socket still open once postgres.js has
		// ended, including one postgres.js is still waiting for. Its error code
		// is final for postgres.js, which retries a closed connection.
		const accepted: Socket[] = [];
		const server = createServer((socket) => accepted.push(socket));
		try {
			await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
			const { port } = server.address() as AddressInfo;
			const pending = connect({ path: false }, "127.0.0.1", port);
			expect(sockets.size).toBe(1);
			for (const socket of sockets) socket.destroy();
			await expect(pending).rejects.toMatchObject({ code: "CONNECTION_DESTROYED" });
			expect(sockets.size).toBe(0);
		} finally {
			for (const socket of accepted) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
		}
	});

	test("with several hosts, the reader's sockets reach the next host after a refused one, and the process exits on its own", async () => {
		const held: Socket[] = [];
		const received: string[] = [];
		const server = createServer({ allowHalfOpen: true }, (socket) => {
			held.push(socket);
			answerLoginThenStall(socket, received);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		try {
			// As in libpq, `port` in the query lists one port per host: ports in
			// the authority (`a:1,b:2`) do not form a valid URL.
			const child = await readInChild(
				`postgres://reader:not-a-password@127.0.0.1,127.0.0.1/none?port=${await unusedPort()},${port}&sslmode=disable`,
				STALLED_READ_DEADLINE_MS,
			);
			expect({ exited: child.exited, outcome: child.outcome }, child.stderr).toEqual({
				exited: 0,
				outcome: "postgres_timeout",
			});
			expect(child.stderr).not.toContain(String(port));
			expect(received.slice(0, 2)).toEqual(["startup", "Q"]);
		} finally {
			for (const socket of held) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
		}
	}, 20_000);

	test("a Unix socket directory in the host query parameter connects through the reader's socket, and the process exits on its own", async () => {
		const held: Socket[] = [];
		const received: string[] = [];
		const server = createServer({ allowHalfOpen: true }, (socket) => {
			held.push(socket);
			answerLoginThenStall(socket, received);
		});
		const directory = await mkdtemp(join(tmpdir(), "lo-pg-"));
		try {
			await new Promise<void>((resolve) => server.listen(join(directory, ".s.PGSQL.1"), resolve));
			// postgres.js takes the target from `host` and `port` in the query,
			// as libpq does, and connects to <directory>/.s.PGSQL.<port>. Port 1
			// keeps a TCP fallback from reaching any service.
			const child = await readInChild(
				`postgres://reader:not-a-password@localhost/none?host=${encodeURIComponent(directory)}&port=1&sslmode=disable`,
				STALLED_READ_DEADLINE_MS,
			);
			expect({ exited: child.exited, outcome: child.outcome }, child.stderr).toEqual({
				exited: 0,
				outcome: "postgres_timeout",
			});
			expect(child.stderr).not.toContain(directory);
			expect(received.slice(0, 2)).toEqual(["startup", "Q"]);
		} finally {
			for (const socket of held) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
			await rm(directory, { recursive: true, force: true });
		}
	}, 20_000);

	test("a read that outlives its deadline is force-closed and fails with postgres_timeout", async () => {
		const ends: unknown[] = [];
		const statements: string[] = [];
		let begins = 0;
		// Login and BEGIN succeed, then the connection stops answering; closing it never finishes either.
		const runner: PostgresReadOnlyTransactionRunner = {
			begin: (_mode, callback) => {
				begins += 1;
				return callback(async (text) => {
					statements.push(text);
					return text.startsWith("SELECT set_config") ? [{}] : new Promise<never>(() => {});
				});
			},
			end: (options) => {
				ends.push(options);
				return new Promise<never>(() => {});
			},
		};
		const client = createPostgresReadOnlyClientFromRunner(runner, { deadlineMs: 25 });
		const started = performance.now();
		await expect(
			client.readOnly((transaction) => transaction.query("SELECT 1 AS one")),
		).rejects.toMatchObject({ code: "postgres_timeout" });
		expect(performance.now() - started).toBeLessThan(2000);
		expect(statements).toEqual([expect.stringContaining("set_config"), "SELECT 1 AS one"]);
		expect(ends).toEqual([{ force: true }]);
		// A later read on the force-closed client fails the same way at once, without the runner.
		await expect(
			client.readOnly((transaction) => transaction.query("SELECT 2 AS two")),
		).rejects.toMatchObject({ code: "postgres_timeout" });
		expect(begins).toBe(1);
		// close() after a forced close must not wait on the dead connection or close it again.
		await client.close();
		expect(ends).toEqual([{ force: true }]);
	});

	test("a postgres.js client stalled right after login times out, and its process exits on its own without an unhandled rejection", async () => {
		const held: Socket[] = [];
		const received: string[] = [];
		const server = createServer({ allowHalfOpen: true }, (socket) => {
			held.push(socket);
			answerLoginThenStall(socket, received);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const { port } = server.address() as AddressInfo;
		try {
			// A socket the forced close left open would keep the child running; a
			// query postgres.js issued for itself (such as a type lookup)
			// and nothing awaits would end it with an unhandled rejection whose
			// error names the host and port.
			const child = await readInChild(
				`postgres://reader:not-a-password@127.0.0.1:${port}/none?sslmode=disable`,
				STALLED_READ_DEADLINE_MS,
			);
			expect({ exited: child.exited, outcome: child.outcome }, child.stderr).toEqual({
				exited: 0,
				outcome: "postgres_timeout",
			});
			expect(child.stderr).not.toContain(String(port));
			// The reader's own socket carried the login both ways and then BEGIN.
			expect(received.slice(0, 2)).toEqual(["startup", "Q"]);
		} finally {
			for (const socket of held) socket.destroy();
			await new Promise((resolve) => server.close(resolve));
		}
	}, 20_000);

	// openssl makes a throwaway self-signed certificate, so no key is committed.
	// CI's Postgres step requires every reader test, so there a missing openssl
	// fails this test instead of skipping it.
	const openssl = Bun.which("openssl");
	const requireReaderTests = process.env.LISTMONK_OPS_REQUIRE_POSTGRES_TESTS === "1";
	test.skipIf(openssl === null && !requireReaderTests)(
		"over TLS, negotiated either way, a client stalled after login also times out and its process exits on its own",
		async () => {
			if (openssl === null) {
				throw new Error(
					"LISTMONK_OPS_REQUIRE_POSTGRES_TESTS=1 but openssl is not on PATH, so the TLS reader test cannot run",
				);
			}
			// postgres.js wraps the reader's socket in TLS itself, after an
			// SSLRequest or at once with direct negotiation, and removes its own
			// listeners from it; destroying that socket must still end the TLS
			// connection.
			const directory = await mkdtemp(join(tmpdir(), "listmonk-ops-readonly-tls-"));
			try {
				const keyPath = join(directory, "key.pem");
				const certPath = join(directory, "cert.pem");
				const generated = Bun.spawnSync(
					[`${openssl}`, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-days", "1", "-keyout", keyPath, "-out", certPath],
					{ stdout: "ignore", stderr: "pipe" },
				);
				if (generated.exitCode !== 0) {
					throw new Error(`openssl failed: ${generated.stderr.toString()}`);
				}
				const tls = { key: await readFile(keyPath), cert: await readFile(certPath) };
				for (const negotiation of ["sslrequest", "direct"] as const) {
					const held: Socket[] = [];
					const received: string[] = [];
					const server =
						negotiation === "direct"
							? createTlsServer({ ...tls, ALPNProtocols: ["postgresql"], allowHalfOpen: true }, (secure) => {
									held.push(secure);
									answerLoginThenStall(secure, received);
								})
							: createServer({ allowHalfOpen: true }, (socket) => {
									held.push(socket);
									socket.on("error", () => {});
									socket.once("data", (chunk: Buffer) => {
										received.push(chunk.length >= 8 && chunk.readInt32BE(4) === 80_877_103 ? "sslrequest" : "other");
										socket.write("S");
										const secure = new TLSSocket(socket, { ...tls, isServer: true });
										held.push(secure);
										answerLoginThenStall(secure, received);
									});
								});
					await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
					const { port } = server.address() as AddressInfo;
					try {
						const query = negotiation === "direct" ? "sslmode=require&sslnegotiation=direct" : "sslmode=require";
						const child = await readInChild(
							`postgres://reader:not-a-password@127.0.0.1:${port}/none?${query}`,
							STALLED_READ_DEADLINE_MS,
						);
						expect({ negotiation, exited: child.exited, outcome: child.outcome }, child.stderr).toEqual({
							negotiation,
							exited: 0,
							outcome: "postgres_timeout",
						});
						// The fake answers only over TLS, so a login proves the handshake.
						expect(received.slice(0, negotiation === "direct" ? 2 : 3)).toEqual(
							negotiation === "direct" ? ["startup", "Q"] : ["sslrequest", "startup", "Q"],
						);
					} finally {
						for (const socket of held) socket.destroy();
						await new Promise((resolve) => server.close(resolve));
					}
				}
			} finally {
				await rm(directory, { recursive: true, force: true });
			}
		},
		30_000,
	);

	test("a connect that fails at once fails the read at once without an unhandled error", async () => {
		// Port 0 is never served, so the connect fails locally at once (Bun can
		// even throw synchronously). postgres.js reads `:0` in the authority as
		// its default port, so the query sets it.
		const child = await readInChild(
			"postgres://reader:not-a-password@127.0.0.1/none?port=0&sslmode=disable",
			5_000,
		);
		expect({ exited: child.exited, outcome: child.outcome }, child.stderr).toEqual({
			exited: 0,
			outcome: expect.stringMatching(/^postgres_(unreachable|read_failed)$/),
		});
		expect(child.elapsedMs).toBeLessThan(2_000);
		expect(child.stderr).not.toContain("127.0.0.1");
	}, 20_000);

	test("a read that finishes before its deadline closes gracefully and never forces", async () => {
		const ends: unknown[] = [];
		const fake = fakeRunner({
			relations: allRelations("webhooks"),
			versions: { "listmonk_ops.webhook_runtime_meta": "3" },
		});
		const client = createPostgresReadOnlyClientFromRunner(
			{ begin: fake.runner.begin, end: async (options) => { ends.push(options); } },
			{ deadlineMs: 50 },
		);
		expect((await inspectPostgresReadOnlySchema(client, "webhooks")).state).toBe("ok");
		await Bun.sleep(80);
		expect(ends).toEqual([]);
		await client.close();
		expect(ends).toEqual([undefined]);
	});

	test("postgres.js chooses the simple protocol for a parameterless unsafe() unless simple is false", async () => {
		// Pins the library behavior the runner relies on. Building queries without awaiting them performs no I/O.
		const sql = postgres("postgres://user:not-a-password@127.0.0.1:1/none", {
			max: 1,
			prepare: false,
			onnotice: () => {},
		});
		const options = (query: unknown) => (query as { options: { simple?: boolean } }).options;
		try {
			expect(options(sql.unsafe("SELECT 1")).simple).toBe(true);
			expect(options(sql.unsafe("SELECT $1::int", [1])).simple).toBe(false);
			expect(
				options(sql.unsafe("SELECT 1", [], { prepare: false, simple: false })).simple,
			).toBe(false);
		} finally {
			await sql.end({ timeout: 0 });
		}
	});

	test("rejects invalid timeouts and connection strings without echoing them", () => {
		const fake = fakeRunner({ relations: new Set(), versions: {} });
		expect(() => createPostgresReadOnlyClientFromRunner(fake.runner, { statementTimeoutMs: 0 })).toThrow(RangeError);
		expect(() => createPostgresReadOnlyClientFromRunner(fake.runner, { lockTimeoutMs: 60_001 })).toThrow(RangeError);
		expect(() => createPostgresReadOnlyClientFromRunner(fake.runner, { deadlineMs: 0 })).toThrow(RangeError);
		expect(() => createPostgresReadOnlyClientFromRunner(fake.runner, { deadlineMs: 60_001 })).toThrow(RangeError);
		for (const connectionString of [
			"mysql://u:hunter2@h/db",
			"not a url hunter2",
			// A user name, password or host that does not percent-decode, which
			// postgres.js would use as written.
			"postgres://u:hunter2-50%off@db.invalid/private",
			"postgres://u:hunter2-50%@db.invalid/private",
			"postgres://hunter2%zz:pw@db.invalid/private",
			"postgres://u:pw@hunter2%zz.invalid/private",
			// Any other synchronous postgres.js option failure is also a configuration
			// error, as is a certificate file it cannot read while creating the client.
			"postgres://u:hunter2@db.invalid/private?target_session_attrs=hunter2",
			"postgres://u:hunter2@db.invalid/private?sslrootcert=/nonexistent-listmonk-ops/hunter2.pem",
		]) {
			let caught: unknown;
			try {
				createPostgresReadOnlyClient({ connectionString });
			} catch (error) {
				caught = error;
			}
			expect(caught, connectionString).toBeInstanceOf(PostgresReadOnlyError);
			expect((caught as PostgresReadOnlyError).code).toBe("configuration_invalid");
			const serialized = `${(caught as Error).message} ${JSON.stringify(caught)} ${String((caught as Error).stack)}`;
			expect(serialized).not.toContain("hunter2");
			expect(serialized).not.toContain("db.invalid");
		}
	});

	test("a percent-encoded % in the password is a valid connection string and creating the client performs no I/O", async () => {
		const client = createPostgresReadOnlyClient({
			connectionString: "postgres://user:50%25off@127.0.0.1:1/private",
		});
		await client.close();
	});
});

/** A runtime store's own client, answering schema queries through {@link fakeRunner}. */
function fakeStoreSql(catalog: {
	relations: ReadonlySet<string>;
	versions: Partial<Record<string, string | null>>;
}) {
	const fake = fakeRunner(catalog);
	const sql = {
		unsafe: (text: string, parameters: Parameters = []) =>
			fake.runner.begin("read only", (execute) => execute(text, parameters)),
	} as unknown as Sql;
	return { sql, calls: fake.calls };
}

describe("runtime store read gate over the store's own connection", () => {
	test("reads run against a current schema, find nothing without one, and fail on any other with a fixed message", async () => {
		const withoutRelation = (
			component: PostgresReadOnlySchemaComponent,
			...names: string[]
		) => new Set([...allRelations(component)].filter((name) => !names.includes(name)));
		const cases: Array<{
			component: PostgresReadOnlySchemaComponent;
			relations: Set<string>;
			version?: string | null;
			expected: boolean | Record<string, unknown>;
		}> = [
			{ component: "sequences", relations: allRelations("sequences"), version: "3", expected: true },
			{ component: "webhooks", relations: new Set(), expected: false },
			{
				component: "webhooks",
				relations: allRelations("webhooks"),
				version: "2",
				expected: {
					code: "schema_outdated",
					observedVersion: 2,
					expectedVersion: 3,
					message:
						"The listmonk-ops outbound webhook schema in this database is at version 2, but this release expects version 3. Reads never migrate the schema; the outbound webhook runtime migrates it the next time it writes, for example when a worker starts.",
				},
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: "4",
				expected: {
					code: "schema_unsupported",
					observedVersion: 4,
					message:
						"The listmonk-ops sequence schema in this database is at version 4, newer than the version 3 this release supports. Use a listmonk-ops release that supports it.",
				},
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: "three",
				expected: {
					code: "schema_unsupported",
					observedVersion: null,
					message:
						"The listmonk-ops sequence schema in this database records a schema version that is not a whole number. Use a listmonk-ops release that supports it.",
				},
			},
			{
				component: "sequences",
				relations: allRelations("sequences"),
				version: null,
				expected: {
					code: "schema_missing",
					missingRelations: [],
					message:
						"The listmonk-ops sequence schema in this database records no schema version. Reads never create or migrate the schema.",
				},
			},
			{
				component: "webhooks",
				relations: withoutRelation("webhooks", "listmonk_ops.webhook_workers"),
				version: "3",
				expected: {
					code: "schema_missing",
					missingRelations: ["listmonk_ops.webhook_workers"],
					message:
						"The listmonk-ops outbound webhook schema in this database is incomplete: listmonk_ops.webhook_workers is missing. Reads never create or migrate the schema.",
				},
			},
			{
				// Tables without the meta table are a partial schema, not an empty one.
				component: "sequences",
				relations: withoutRelation(
					"sequences",
					"listmonk_ops.sequence_runtime_meta",
					"listmonk_ops.sequence_workers",
				),
				expected: {
					code: "schema_missing",
					missingRelations: [
						"listmonk_ops.sequence_runtime_meta",
						"listmonk_ops.sequence_workers",
					],
					message:
						"The listmonk-ops sequence schema in this database is incomplete: listmonk_ops.sequence_runtime_meta, listmonk_ops.sequence_workers are missing. Reads never create or migrate the schema.",
				},
			},
		];
		for (const entry of cases) {
			const meta = POSTGRES_READ_ONLY_SCHEMAS[entry.component].metaTable;
			const { sql, calls } = fakeStoreSql({
				relations: entry.relations,
				versions: entry.version === undefined ? {} : { [meta]: entry.version },
			});
			const label = `${entry.component} ${entry.version ?? "no version"} with ${entry.relations.size} relations`;
			if (typeof entry.expected === "boolean") {
				expect(await inspectPostgresRuntimeSchemaForReads(sql, entry.component), label).toBe(
					entry.expected,
				);
			} else {
				const caught = await inspectPostgresRuntimeSchemaForReads(sql, entry.component).catch(
					(error: unknown) => error,
				);
				expect(caught, label).toBeInstanceOf(PostgresRuntimeSchemaError);
				expect(caught, label).toMatchObject({
					name: "PostgresRuntimeSchemaError",
					component: entry.component,
					...entry.expected,
				});
			}
			expect(calls.length, label).toBeGreaterThan(0);
			expect(calls.filter((call) => WRITE_OR_DDL.test(call.text)), label).toEqual([]);
		}
	});

	test("looks again when a migration commits between the relation check and the version read", async () => {
		const added = "listmonk_ops.webhook_workers";
		let relations: ReadonlySet<string> = new Set(
			[...allRelations("webhooks")].filter((name) => name !== added),
		);
		const statements: string[] = [];
		const sql = {
			unsafe: async (text: string, parameters: readonly unknown[] = []) => {
				statements.push(text);
				if (text.includes("to_regclass")) {
					return [
						Object.fromEntries(
							parameters.map((name, index) => [`r${index}`, relations.has(String(name))]),
						),
					];
				}
				// The migration that adds the table and stores the new version
				// commits after the relation check, before this read.
				relations = allRelations("webhooks");
				return [{ value: String(POSTGRES_READ_ONLY_SCHEMAS.webhooks.expectedVersion) }];
			},
		} as unknown as Sql;

		expect(await inspectPostgresRuntimeSchemaForReads(sql, "webhooks")).toBe(true);
		expect(statements.filter((text) => text.includes("to_regclass"))).toHaveLength(2);

		// A table that is still missing on the second look is reported.
		const stillMissing = fakeStoreSql({
			relations: new Set([...allRelations("webhooks")].filter((name) => name !== added)),
			versions: {
				[POSTGRES_READ_ONLY_SCHEMAS.webhooks.metaTable]: String(
					POSTGRES_READ_ONLY_SCHEMAS.webhooks.expectedVersion,
				),
			},
		});
		await expect(
			inspectPostgresRuntimeSchemaForReads(stillMissing.sql, "webhooks"),
		).rejects.toMatchObject({ code: "schema_missing", missingRelations: [added] });
		expect(stillMissing.calls.filter((call) => call.text.includes("to_regclass"))).toHaveLength(2);
	});
});

const databaseUrl =
	process.env.LISTMONK_OPS_TEST_SEQUENCE_DATABASE_URL?.trim() ||
	process.env.LISTMONK_OPS_TEST_WEBHOOK_DATABASE_URL?.trim();
// CI sets this so a missing database URL fails instead of silently skipping.
if (process.env.LISTMONK_OPS_REQUIRE_POSTGRES_TESTS === "1" && !databaseUrl) {
	throw new Error(
		"LISTMONK_OPS_REQUIRE_POSTGRES_TESTS=1 but no LISTMONK_OPS_TEST_*_DATABASE_URL is set",
	);
}
const postgresTest = databaseUrl ? test : test.skip;

describe("read-only Postgres inspection against a real database", () => {
	// A throwaway database keeps the fresh/missing-schema cases isolated from
	// the shared listmonk_ops schema the runtime integration tests use.
	const databaseName = `listmonk_ops_ro_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
	let admin: Sql | undefined;
	let isolatedUrl = "";
	let direct: Sql | undefined;

	beforeAll(async () => {
		if (!databaseUrl) return;
		admin = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => {} });
		await admin.unsafe(`CREATE DATABASE ${databaseName}`);
		const url = new URL(databaseUrl);
		url.pathname = `/${databaseName}`;
		isolatedUrl = url.toString();
		direct = postgres(isolatedUrl, { max: 1, prepare: false, onnotice: () => {} });
	});

	afterAll(async () => {
		await direct?.end({ timeout: 5 });
		if (admin) {
			await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
			await admin.end({ timeout: 5 });
		}
	});

	async function snapshot(sql: Sql) {
		const relations = await sql<{ name: string; kind: string; oid: string }[]>`
			SELECT c.relname AS name, c.relkind::text AS kind, c.oid::text AS oid
			FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = 'listmonk_ops'
			ORDER BY c.relname
		`;
		const rows: Record<string, string> = {};
		for (const relation of relations.filter((entry) => entry.kind === "r")) {
			const [row] = await sql.unsafe(
				`SELECT coalesce(md5(string_agg(t.xmin::text || ':' || t::text, ',' ORDER BY t::text)), '') AS hash FROM listmonk_ops.${relation.name} t`,
			);
			rows[relation.name] = String(row?.hash);
		}
		const triggers = await sql<{ name: string }[]>`
			SELECT tgname AS name FROM pg_trigger t
			JOIN pg_class c ON c.oid = t.tgrelid
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = 'listmonk_ops' AND NOT t.tgisinternal
			ORDER BY tgname
		`;
		return { relations, rows, triggers };
	}

	async function inspectBoth() {
		const client = createPostgresReadOnlyClient({ connectionString: isolatedUrl, maxConnections: 1 });
		try {
			return {
				sequences: await inspectPostgresReadOnlySchema(client, "sequences"),
				webhooks: await inspectPostgresReadOnlySchema(client, "webhooks"),
			};
		} finally {
			await client.close();
		}
	}

	postgresTest("a fresh database is schema_missing and inspection creates nothing", async () => {
		const result = await inspectBoth();
		expect(result.sequences.state).toBe("schema_missing");
		expect(result.webhooks.state).toBe("schema_missing");
		const schemas = await direct!<{ count: number }[]>`
			SELECT count(*)::int AS count FROM pg_namespace WHERE nspname = 'listmonk_ops'
		`;
		expect(schemas[0]?.count).toBe(0);
	});

	postgresTest("bootstrapped schemas are ok and inspection changes no rows, relations or triggers", async () => {
		const sequences = createPostgresSequenceRepository({ connectionString: isolatedUrl, maxConnections: 1 });
		const webhooks = createPostgresOutboundWebhookRepository({ connectionString: isolatedUrl, maxConnections: 1 });
		try {
			await sequences.listDefinitions();
			await webhooks.listEndpoints();
		} finally {
			await sequences.close?.();
			await webhooks.close?.();
		}
		const before = await snapshot(direct!);
		expect(before.relations.length).toBeGreaterThan(0);
		const result = await inspectBoth();
		expect(result.sequences).toEqual({
			component: "sequences",
			state: "ok",
			expected_version: POSTGRES_READ_ONLY_SCHEMAS.sequences.expectedVersion,
			observed_version: POSTGRES_READ_ONLY_SCHEMAS.sequences.expectedVersion,
			missing_relations: [],
		});
		expect(result.webhooks.state).toBe("ok");
		expect(await snapshot(direct!)).toEqual(before);
	});

	postgresTest("inspection holds no transaction ID or advisory lock, and Postgres rejects writes in the reader transaction", async () => {
		const client = createPostgresReadOnlyClient({ connectionString: isolatedUrl, maxConnections: 1 });
		const writer = createPostgresReadOnlyClientFromRunner({
			begin: (mode, callback) =>
				direct!.begin(mode, (transaction) =>
					callback(async (text, parameters) =>
						(await transaction.unsafe(text, [...parameters] as never[])) as unknown as Record<string, unknown>[],
					),
				) as postgres.Leasing<never>,
			end: async () => {},
		});
		try {
			const probe = await client.readOnly(async (transaction) => {
				for (const component of ["sequences", "webhooks"] as const) {
					expect((await inspectPostgresReadOnlySchemaInTransaction(transaction, component)).state).toBe("ok");
				}
				const [row] = await transaction.query<{ xid: string | null; advisory: number; read_only: string; statement_timeout: string; lock_timeout: string }>(
					"SELECT txid_current_if_assigned()::text AS xid, (SELECT count(*)::int FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'advisory') AS advisory, current_setting('transaction_read_only') AS read_only, current_setting('statement_timeout') AS statement_timeout, current_setting('lock_timeout') AS lock_timeout",
				);
				return row;
			});
			expect(probe).toEqual({ xid: null, advisory: 0, read_only: "on", statement_timeout: "5s", lock_timeout: "1s" });

			// The database itself enforces read-only mode, independent of the statement guard.
			const [{ read_only: outside } = { read_only: "" }] = await direct!<{ read_only: string }[]>`
				SELECT current_setting('transaction_read_only') AS read_only
			`;
			expect(outside).toBe("off");
			let failure: unknown;
			try {
				await direct!.begin("read only", (transaction) =>
					transaction.unsafe("UPDATE listmonk_ops.sequence_runtime_meta SET value = value"),
				);
			} catch (error) {
				failure = error;
			}
			expect(classifyPostgresReadOnlyError(failure).code).toBe("postgres_read_only_violation");
			await expect(
				writer.readOnly((transaction) => transaction.query("SELECT pg_advisory_xact_lock(1)")),
			).rejects.toMatchObject({ code: "postgres_read_only_violation" });
		} finally {
			await client.close();
		}
	});

	postgresTest("statement timeouts are reported as postgres_timeout", async () => {
		const client = createPostgresReadOnlyClient({
			connectionString: isolatedUrl,
			maxConnections: 1,
			statementTimeoutMs: 50,
		});
		try {
			await expect(
				client.readOnly((transaction) => transaction.query("SELECT pg_sleep(2)")),
			).rejects.toMatchObject({ code: "postgres_timeout" });
		} finally {
			await client.close();
		}
	});

	postgresTest("version mismatches and missing relations are classified without migrating", async () => {
		await direct!`UPDATE listmonk_ops.sequence_runtime_meta SET value = '2' WHERE key = 'schema_version'`;
		await direct!`UPDATE listmonk_ops.webhook_runtime_meta SET value = '99' WHERE key = 'schema_version'`;
		let result = await inspectBoth();
		expect(result.sequences).toMatchObject({ state: "schema_outdated", observed_version: 2 });
		expect(result.webhooks).toMatchObject({ state: "schema_unsupported", observed_version: 99 });
		const versions = await direct!<{ value: string }[]>`
			SELECT value FROM listmonk_ops.sequence_runtime_meta WHERE key = 'schema_version'
		`;
		expect(versions[0]?.value).toBe("2");

		await direct!`UPDATE listmonk_ops.sequence_runtime_meta SET value = '3' WHERE key = 'schema_version'`;
		await direct!`UPDATE listmonk_ops.webhook_runtime_meta SET value = '3' WHERE key = 'schema_version'`;
		await direct!`DROP TABLE listmonk_ops.webhook_workers`;
		result = await inspectBoth();
		expect(result.sequences.state).toBe("ok");
		expect(result.webhooks).toMatchObject({
			state: "schema_missing",
			observed_version: 3,
			missing_relations: ["listmonk_ops.webhook_workers"],
		});
	});

	postgresTest("unreachable servers are classified without leaking the connection string", async () => {
		const url = new URL(isolatedUrl);
		url.port = "1";
		url.password = "hunter2-not-real";
		const client = createPostgresReadOnlyClient({
			connectionString: url.toString(),
			maxConnections: 1,
			connectTimeoutSeconds: 2,
		});
		try {
			const inspection = await inspectPostgresReadOnlySchema(client, "sequences");
			expect(inspection.state).toBe("postgres_unreachable");
			expect(JSON.stringify(inspection)).not.toContain("hunter2");
		} finally {
			await client.close();
		}
	});
});
