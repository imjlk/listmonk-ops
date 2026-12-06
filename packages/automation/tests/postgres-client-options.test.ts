import { describe, expect, spyOn, test } from "bun:test";
import {
	createPostgresOutboundWebhookClientOptions,
	createPostgresOutboundWebhookRepository,
} from "../src/outbound-webhook-postgres";
import {
	createRuntimePostgresClientOptions,
	discardPostgresNotice,
} from "../src/postgres-client-options";
import {
	createPostgresSequenceClientOptions,
	createPostgresSequenceRepository,
} from "../src/sequence-postgres";

describe("runtime Postgres client options", () => {
	test("disable named prepared statements and print no notices", () => {
		const options = createRuntimePostgresClientOptions({
			max: 2,
			idle_timeout: 30,
			connect_timeout: 5,
		});
		expect(options).toEqual({
			max: 2,
			idle_timeout: 30,
			connect_timeout: 5,
			prepare: false,
			onnotice: discardPostgresNotice,
		});

		const log = spyOn(console, "log").mockImplementation(() => undefined);
		const write = spyOn(process.stdout, "write").mockImplementation(
			() => true,
		);
		try {
			options.onnotice({
				severity: "NOTICE",
				code: "42P06",
				message: 'schema "listmonk_ops" already exists, skipping',
			});
			expect(log).not.toHaveBeenCalled();
			expect(write).not.toHaveBeenCalled();
		} finally {
			log.mockRestore();
			write.mockRestore();
		}
	});

	test("sequence runtime applies them with validated pool defaults", () => {
		expect(createPostgresSequenceClientOptions({})).toEqual({
			max: 5,
			idle_timeout: 20,
			connect_timeout: 10,
			prepare: false,
			onnotice: discardPostgresNotice,
		});
		expect(
			createPostgresSequenceClientOptions({
				maxConnections: 2,
				idleTimeoutSeconds: 60,
				connectTimeoutSeconds: 30,
			}),
		).toMatchObject({ max: 2, idle_timeout: 60, connect_timeout: 30 });
		expect(() =>
			createPostgresSequenceClientOptions({ maxConnections: 0 }),
		).toThrow("maxConnections must be between 1 and 50");
	});

	test("webhook runtime applies them with validated pool defaults", () => {
		expect(createPostgresOutboundWebhookClientOptions({})).toEqual({
			max: 5,
			idle_timeout: 20,
			connect_timeout: 10,
			prepare: false,
			onnotice: discardPostgresNotice,
		});
		expect(() =>
			createPostgresOutboundWebhookClientOptions({ maxConnections: 21 }),
		).toThrow("Webhook Postgres max connections must be between 1 and 20");
	});

	test("runtime repositories reject a connection string that does not percent-decode or that postgres.js rejects with a %25 hint, without echoing it", async () => {
		const repositories = [
			[
				"Sequence",
				(connectionString: string) =>
					createPostgresSequenceRepository({ connectionString }),
			],
			[
				"Webhook",
				(connectionString: string) =>
					createPostgresOutboundWebhookRepository({ connectionString }),
			],
		] as const;
		for (const [label, create] of repositories) {
			for (const connectionString of [
				// A user name, password or host that does not percent-decode, which
				// postgres.js would use as written.
				"postgres://u:hunter2-50%off@db.invalid/private",
				"postgres://u:hunter2-50%@db.invalid/private",
				"postgres://hunter2%zz:pw@db.invalid/private",
				"postgres://u:pw@hunter2%zz.invalid/private",
				// Any other synchronous postgres.js option failure gets the same hint,
				// as does a certificate file it cannot read while creating the client.
				"postgres://u:hunter2@db.invalid/private?target_session_attrs=hunter2",
				"postgres://u:hunter2@db.invalid/private?sslrootcert=/nonexistent-listmonk-ops/hunter2.pem",
			]) {
				let caught: unknown;
				try {
					create(connectionString);
				} catch (error) {
					caught = error;
				}
				expect(caught, connectionString).toBeInstanceOf(TypeError);
				const message = (caught as Error).message;
				expect(message).toStartWith(
					`${label} Postgres connection string was rejected: `,
				);
				expect(message).toContain("as %25");
				const serialized = `${message} ${JSON.stringify(caught)} ${String((caught as Error).stack)}`;
				expect(serialized).not.toContain("hunter2");
				expect(serialized).not.toContain("db.invalid");
			}
			// A percent-encoded % is valid, and creating the repository performs no I/O.
			await create("postgres://user:50%25off@127.0.0.1:1/private").close?.();
		}
	});
});
