import postgres, { type Notice, type Sql } from "postgres";

/** How to fix a connection string the driver rejected. Each surface that reports one puts its own prefix in front, so the wording lives here once. */
export const POSTGRES_CONNECTION_STRING_HINT =
	"use a valid postgres:// or postgresql:// URL with options the driver accepts and readable sslrootcert, sslcert and sslkey files, and percent-encode a literal % in the user name, password or host as %25";

/** Pool limits that each runtime Postgres repository resolves and validates. */
export interface RuntimePostgresPoolOptions {
	max: number;
	idle_timeout: number;
	connect_timeout: number;
}

/**
 * Drop server notices instead of letting postgres.js print them with its
 * default `console.log` handler. Idempotent `CREATE ... IF NOT EXISTS` schema
 * DDL emits one notice per existing object, and the runtime repositories run
 * inside the MCP stdio server and CLI machine-output modes, whose stdout must
 * carry only protocol or result data.
 */
export function discardPostgresNotice(_notice: Notice): void {}

/**
 * Client options shared by the runtime Postgres repositories. Notices never
 * reach stdout, and named prepared statements stay disabled so
 * transaction-mode poolers such as PgBouncer can multiplex connections.
 */
export function createRuntimePostgresClientOptions(
	pool: RuntimePostgresPoolOptions,
) {
	return {
		...pool,
		prepare: false,
		onnotice: discardPostgresNotice,
	};
}

/**
 * Whether a connection string is a URL whose user name, password and host
 * percent-decode. postgres.js uses a component that fails to decode as
 * written, so a raw `%` (for example the password `50%off`) would reach the
 * server, and `%41` would silently become `A`. Rejecting it keeps one rule,
 * the one libpq applies: a literal `%` is written `%25`.
 */
export function connectionStringDecodes(connectionString: string): boolean {
	try {
		const url = new URL(connectionString);
		decodeURIComponent(url.username);
		decodeURIComponent(url.password);
		decodeURIComponent(url.hostname);
		return true;
	} catch {
		return false;
	}
}

/**
 * Create a runtime repository's postgres.js client. postgres.js parses the
 * URL and its query options here, without network I/O, and reads the files
 * that `sslrootcert`, `sslcert` and `sslkey` name. A string, option or file
 * it rejects, and a string that does not percent-decode, fails with the hint
 * instead of the driver's message, which can repeat the rejected value.
 */
export function createRuntimePostgresClient(
	store: "Sequence" | "Webhook",
	connectionString: string,
	clientOptions: ReturnType<typeof createRuntimePostgresClientOptions>,
): Sql {
	const rejected = () =>
		new TypeError(
			`${store} Postgres connection string was rejected: ${POSTGRES_CONNECTION_STRING_HINT}`,
		);
	if (!connectionStringDecodes(connectionString)) throw rejected();
	try {
		return postgres(connectionString, clientOptions);
	} catch {
		throw rejected();
	}
}
