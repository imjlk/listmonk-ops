import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { createPostgresOutboundWebhookRepository } from "../src/outbound-webhook-postgres";
import {
	createOutboundWebhookEndpoint,
	OutboundWebhookNotFoundError,
	type OutboundWebhookRepository,
} from "../src/outbound-webhooks";
import { PostgresRuntimeSchemaError } from "../src/postgres-readonly";
import {
	OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION,
	SEQUENCE_POSTGRES_SCHEMA_VERSION,
} from "../src/postgres-schema-versions";
import { createPostgresSequenceRepository } from "../src/sequence-postgres";
import {
	createSequenceDefinition,
	SequenceNotFoundError,
	type SequenceRepository,
} from "../src/sequences";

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
const healthOptions = { now: new Date(), workerStaleMs: 90_000 };

describe("runtime store reads never create or migrate the Postgres schema", () => {
	// A throwaway database keeps these schema changes away from the shared
	// listmonk_ops schema used by the other real-Postgres integration tests.
	const databaseName = `listmonk_ops_reads_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
	let admin: Sql | undefined;
	let direct: Sql | undefined;
	let isolatedUrl = "";
	const opened: { close?(): Promise<void> }[] = [];

	// Each repository stands for a separate process: none shares the schema
	// setup state of another.
	function sequences(): SequenceRepository {
		const repository = createPostgresSequenceRepository({
			connectionString: isolatedUrl,
			maxConnections: 1,
		});
		opened.push(repository);
		return repository;
	}

	function webhooks(): OutboundWebhookRepository {
		const repository = createPostgresOutboundWebhookRepository({
			connectionString: isolatedUrl,
			maxConnections: 1,
		});
		opened.push(repository);
		return repository;
	}

	async function relationExists(name: string): Promise<boolean> {
		const [row] = await direct!<{ present: boolean }[]>`
			SELECT to_regclass(${name}) IS NOT NULL AS present
		`;
		return row?.present === true;
	}

	async function schemaExists(): Promise<boolean> {
		const [row] = await direct!<{ present: boolean }[]>`
			SELECT to_regnamespace('listmonk_ops') IS NOT NULL AS present
		`;
		return row?.present === true;
	}

	async function storedVersions() {
		const [row] = await direct!<{ sequence: string; webhook: string }[]>`
			SELECT
				(SELECT value FROM listmonk_ops.sequence_runtime_meta WHERE key = 'schema_version') AS sequence,
				(SELECT value FROM listmonk_ops.webhook_runtime_meta WHERE key = 'schema_version') AS webhook
		`;
		return row;
	}

	async function setStoredVersions(version: string): Promise<void> {
		await direct!`UPDATE listmonk_ops.sequence_runtime_meta SET value = ${version} WHERE key = 'schema_version'`;
		await direct!`UPDATE listmonk_ops.webhook_runtime_meta SET value = ${version} WHERE key = 'schema_version'`;
	}

	/** Create the current schema the way the runtime does: before a write. */
	async function setUpCurrentSchema(): Promise<void> {
		await sequences().listDefinitions();
		await webhooks().listEndpoints();
	}

	async function closeOpened(): Promise<void> {
		await Promise.all(opened.splice(0).map((repository) => repository.close?.()));
	}

	beforeAll(async () => {
		if (!databaseUrl) return;
		admin = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => {} });
		await admin.unsafe(`CREATE DATABASE ${databaseName}`);
		const url = new URL(databaseUrl);
		url.pathname = `/${databaseName}`;
		isolatedUrl = url.toString();
		direct = postgres(isolatedUrl, { max: 1, prepare: false, onnotice: () => {} });
	});

	beforeEach(async () => {
		if (!direct) return;
		await direct`DROP SCHEMA IF EXISTS listmonk_ops CASCADE`;
	});

	afterEach(closeOpened);

	afterAll(async () => {
		await closeOpened();
		await direct?.end({ timeout: 5 });
		if (!admin) return;
		try {
			await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
		} finally {
			await admin.end({ timeout: 5 });
		}
	});

	postgresTest(
		"reads and health on an empty database find nothing and create nothing",
		async () => {
			const sequenceRepository = sequences();
			const sequenceReads = sequenceRepository.forReads!();
			expect(await sequenceReads.listDefinitions()).toEqual([]);
			expect(await sequenceReads.listEnrollments()).toEqual([]);
			await expect(sequenceReads.getDefinition(randomUUID())).rejects.toBeInstanceOf(
				SequenceNotFoundError,
			);
			await expect(sequenceReads.getEnrollment(randomUUID())).rejects.toBeInstanceOf(
				SequenceNotFoundError,
			);
			expect(await sequenceRepository.getRuntimeHealth(healthOptions)).toMatchObject({
				store: "postgres",
				schemaVersion: SEQUENCE_POSTGRES_SCHEMA_VERSION,
				definitions: { total: 0 },
				enrollments: { pending: 0, due: 0 },
				workers: { running: 0 },
			});

			const webhookRepository = webhooks();
			const webhookReads = webhookRepository.forReads!();
			expect(await webhookReads.listEndpoints()).toEqual([]);
			expect(await webhookReads.listDeliveries({})).toEqual([]);
			await expect(webhookReads.getEndpoint(randomUUID())).rejects.toBeInstanceOf(
				OutboundWebhookNotFoundError,
			);
			expect(await webhookRepository.getRuntimeHealth(healthOptions)).toMatchObject({
				store: "postgres",
				schemaVersion: OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION,
				endpoints: { total: 0 },
				deliveries: { pending: 0, due: 0 },
				workers: { running: 0 },
			});

			expect(await schemaExists()).toBe(false);
		},
	);

	postgresTest(
		"an empty-store answer is not kept: reads see what another process stores later",
		async () => {
			const sequenceReader = sequences();
			const sequenceReads = sequenceReader.forReads!();
			const webhookReader = webhooks();
			const webhookReads = webhookReader.forReads!();
			expect(await sequenceReads.listDefinitions()).toEqual([]);
			expect(await webhookReads.listEndpoints()).toEqual([]);
			expect(await schemaExists()).toBe(false);

			// Another process sets the schema up as it stores its first records.
			const definition = await sequences().createDefinition(
				createSequenceDefinition(
					{ name: "Stored later", steps: [{ id: "stop", type: "stop" }] },
					new Date(),
				),
			);
			const endpoint = await createOutboundWebhookEndpoint(
				{
					name: "stored-later",
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_STORED_LATER",
					eventFilters: ["operation.*"],
				},
				{ repository: webhooks() },
			);

			expect(
				(await sequenceReads.listDefinitions()).map((stored) => stored.id),
			).toEqual([definition.id]);
			expect((await sequenceReads.getDefinition(definition.id)).id).toBe(
				definition.id,
			);
			expect(
				await sequenceReader.getRuntimeHealth(healthOptions),
			).toMatchObject({ definitions: { total: 1 } });
			expect(
				(await webhookReads.listEndpoints()).map((stored) => stored.id),
			).toEqual([endpoint.id]);
			expect((await webhookReads.getEndpoint(endpoint.id)).id).toBe(
				endpoint.id,
			);
			expect(
				await webhookReader.getRuntimeHealth(healthOptions),
			).toMatchObject({ endpoints: { total: 1 } });
		},
	);

	postgresTest(
		"an outdated schema fails reads and keeps its version until the runtime writes",
		async () => {
			await setUpCurrentSchema();
			await setStoredVersions("2");

			const sequenceRepository = sequences();
			const sequenceError = await sequenceRepository
				.forReads!()
				.listDefinitions()
				.catch((caught: unknown) => caught);
			expect(sequenceError).toBeInstanceOf(PostgresRuntimeSchemaError);
			expect(sequenceError).toMatchObject({
				code: "schema_outdated",
				component: "sequences",
				observedVersion: 2,
				expectedVersion: SEQUENCE_POSTGRES_SCHEMA_VERSION,
			});
			await expect(sequenceRepository.getRuntimeHealth(healthOptions)).rejects.toMatchObject({
				code: "schema_outdated",
			});

			const webhookRepository = webhooks();
			const webhookError = await webhookRepository
				.forReads!()
				.listDeliveries({})
				.catch((caught: unknown) => caught);
			expect(webhookError).toBeInstanceOf(PostgresRuntimeSchemaError);
			expect(webhookError).toMatchObject({
				code: "schema_outdated",
				component: "webhooks",
				observedVersion: 2,
				expectedVersion: OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION,
			});
			await expect(webhookRepository.getRuntimeHealth(healthOptions)).rejects.toMatchObject({
				code: "schema_outdated",
			});
			expect(await storedVersions()).toEqual({ sequence: "2", webhook: "2" });

			// The runtime's own methods still migrate before they touch the store,
			// and reads in the same process follow.
			await sequenceRepository.listDefinitions();
			await webhookRepository.listEndpoints();
			expect(await storedVersions()).toEqual({
				sequence: String(SEQUENCE_POSTGRES_SCHEMA_VERSION),
				webhook: String(OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION),
			});
			expect(await sequenceRepository.forReads!().listDefinitions()).toEqual([]);
			expect(await webhookRepository.getRuntimeHealth(healthOptions)).toMatchObject({
				endpoints: { total: 0 },
			});
		},
	);

	postgresTest("a newer schema fails reads as unsupported", async () => {
		await setUpCurrentSchema();
		await setStoredVersions("99");

		await expect(sequences().forReads!().listEnrollments()).rejects.toMatchObject({
			name: "PostgresRuntimeSchemaError",
			code: "schema_unsupported",
			observedVersion: 99,
		});
		await expect(webhooks().forReads!().listEndpoints()).rejects.toMatchObject({
			name: "PostgresRuntimeSchemaError",
			code: "schema_unsupported",
			observedVersion: 99,
		});
		expect(await storedVersions()).toEqual({ sequence: "99", webhook: "99" });
	});

	postgresTest(
		"an incomplete schema fails reads and health, naming what is missing, and is not repaired",
		async () => {
			await setUpCurrentSchema();
			await direct!`DROP TABLE listmonk_ops.sequence_workers`;
			await direct!`DROP TABLE listmonk_ops.webhook_workers`;

			await expect(sequences().getRuntimeHealth(healthOptions)).rejects.toMatchObject({
				code: "schema_missing",
				missingRelations: ["listmonk_ops.sequence_workers"],
			});
			await expect(webhooks().getRuntimeHealth(healthOptions)).rejects.toMatchObject({
				code: "schema_missing",
				missingRelations: ["listmonk_ops.webhook_workers"],
			});
			expect(await relationExists("listmonk_ops.sequence_workers")).toBe(false);
			expect(await relationExists("listmonk_ops.webhook_workers")).toBe(false);
		},
	);
});
