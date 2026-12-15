import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { createPostgresOutboundWebhookRepository } from "../src/outbound-webhook-postgres";
import {
	createOutboundWebhookEndpoint,
	dispatchOutboundWebhooks,
	enqueueOutboundWebhookEvent,
	listOutboundWebhookDeliveries,
	pruneOutboundWebhookDeliveries,
	reconcileOutboundWebhookDeliveries,
	type OutboundWebhookRepository,
	updateOutboundWebhookEndpoint,
} from "../src/outbound-webhooks";
import { fetchStub } from "./support/fetch-stub";
import { assertInboundEventIdentity } from "./support/inbound-event-identity";

const databaseUrl =
	process.env.LISTMONK_OPS_TEST_WEBHOOK_DATABASE_URL?.trim();
const postgresTest = databaseUrl ? test : test.skip;
const repositories: OutboundWebhookRepository[] = [];
const deliveryIds = new Set<string>();
const endpointIds = new Set<string>();

async function cleanup(): Promise<void> {
	if (!databaseUrl) {
		return;
	}
	const sql = postgres(databaseUrl, { max: 1, prepare: false });
	try {
		if (deliveryIds.size > 0) {
			for (const id of deliveryIds) {
				await sql`
					DELETE FROM listmonk_ops.webhook_deliveries
					WHERE id = ${id}
				`;
			}
		}
		if (endpointIds.size > 0) {
			for (const id of endpointIds) {
				await sql`
					DELETE FROM listmonk_ops.webhook_endpoints
					WHERE id = ${id}
				`;
			}
		}
	} finally {
		await sql.end({ timeout: 5 });
	}
}

beforeAll(async () => {
	if (!databaseUrl) {
		return;
	}
	const repository = createPostgresOutboundWebhookRepository({
		connectionString: databaseUrl,
		maxConnections: 2,
	});
	repositories.push(repository);
	await repository.listEndpoints();
	const sql = postgres(databaseUrl, { max: 1, prepare: false });
	try {
		await sql`
			TRUNCATE TABLE
				listmonk_ops.webhook_deliveries,
				listmonk_ops.webhook_endpoints,
				listmonk_ops.webhook_workers
		`;
	} finally {
		await sql.end({ timeout: 5 });
	}
});

afterAll(async () => {
	await cleanup();
	await Promise.all(repositories.map((repository) => repository.close?.()));
});

describe("Postgres outbound webhook repository", () => {
	postgresTest(
		"coordinates workers, fences stale leases, recovers crashes, and prunes history",
		async () => {
			if (!databaseUrl) {
				throw new Error("Postgres integration database is unavailable");
			}
			const first = repositories[0]!;
			const second = createPostgresOutboundWebhookRepository({
				connectionString: databaseUrl,
				maxConnections: 2,
			});
			repositories.push(second);
			const endpoint = await createOutboundWebhookEndpoint(
				{
					name: `postgres-worker-${randomUUID()}`,
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES",
					eventFilters: ["operation.*"],
				},
				{ repository: first },
			);
			endpointIds.add(endpoint.id);
			const concurrentName = `postgres-worker-updated-${randomUUID()}`;
			await Promise.all([
				updateOutboundWebhookEndpoint(
					endpoint.id,
					{ name: concurrentName },
					{
						repository: first,
						now: new Date("2026-07-28T23:59:58.000Z"),
					},
				),
				updateOutboundWebhookEndpoint(
					endpoint.id,
					{ timeoutMs: 12_345 },
					{
						repository: second,
						now: new Date("2026-07-28T23:59:59.000Z"),
					},
				),
			]);
			expect(await first.getEndpoint(endpoint.id)).toMatchObject({
				name: concurrentName,
				timeoutMs: 12_345,
			});
			const initialAt = new Date("2026-07-29T00:00:00.000Z");
			for (let index = 0; index < 8; index += 1) {
				const enqueued = await enqueueOutboundWebhookEvent(
					{
						id: randomUUID(),
						type: "operation.succeeded",
						source: "operation",
						correlationId: `postgres-worker-${index}`,
						data: {},
					},
					{ repository: first, now: initialAt },
				);
				for (const id of enqueued.deliveryIds) {
					deliveryIds.add(id);
				}
			}

			const [firstClaims, secondClaims] = await Promise.all([
				first.claimDeliveries({
					limit: 4,
					now: initialAt,
					leaseMs: 1_000,
				}),
				second.claimDeliveries({
					limit: 4,
					now: initialAt,
					leaseMs: 1_000,
				}),
			]);
			expect(firstClaims).toHaveLength(4);
			expect(secondClaims).toHaveLength(4);
			expect(
				new Set(
					[...firstClaims, ...secondClaims].map(
						(claimed) => claimed.delivery.id,
					),
				).size,
			).toBe(8);
			await first.upsertWorker({
				id: randomUUID(),
				status: "stopped",
				startedAt: "2026-06-01T00:00:00.000Z",
				heartbeatAt: "2026-06-01T00:00:01.000Z",
				stoppedAt: "2026-06-01T00:00:01.000Z",
			});
			await first.upsertWorker({
				id: randomUUID(),
				status: "running",
				startedAt: "2026-06-01T00:00:00.000Z",
				heartbeatAt: "2026-06-01T00:00:01.000Z",
			});
			const staleWorkerId = randomUUID();
			await first.upsertWorker({
				id: staleWorkerId,
				status: "running",
				startedAt: "2026-07-28T23:59:58.000Z",
				heartbeatAt: "2026-07-28T23:59:58.000Z",
			});
			expect(
				await first.getRuntimeHealth({
					now: new Date("2026-07-29T00:00:02.000Z"),
					workerStaleMs: 1_000,
				}),
			).toMatchObject({
				healthy: false,
				deliveries: { due: 8 },
				workers: { running: 0, stale: 1 },
			});
			await first.upsertWorker({
				id: randomUUID(),
				status: "running",
				startedAt: "2026-07-29T00:00:01.500Z",
				heartbeatAt: "2026-07-29T00:00:01.500Z",
			});
			expect(
				await first.getRuntimeHealth({
					now: new Date("2026-07-29T00:00:02.000Z"),
					workerStaleMs: 1_000,
				}),
			).toMatchObject({
				healthy: true,
				deliveries: { due: 8 },
				workers: { running: 1, stale: 1, stopped: 0 },
			});

			const stale = firstClaims[0]!;
			const reclaimed = await second.claimDeliveries({
				limit: 1,
				now: new Date("2026-07-29T00:00:02.000Z"),
				leaseMs: 1_000,
				deliveryIds: [stale.delivery.id],
			});
			expect(reclaimed).toHaveLength(1);
			await expect(
				first.completeDelivery(
					stale.delivery,
					{ success: true, retryable: false, statusCode: 204 },
					stale.endpoint,
					{
						now: new Date("2026-07-29T00:00:02.100Z"),
						baseRetryDelayMs: 1_000,
					},
				),
			).rejects.toThrow("lease is no longer owned");
			await second.completeDelivery(
				reclaimed[0]!.delivery,
				{ success: true, retryable: false, statusCode: 204 },
				reclaimed[0]!.endpoint,
				{
					now: new Date("2026-07-29T00:00:02.100Z"),
					baseRetryDelayMs: 1_000,
				},
			);

			expect(
				await reconcileOutboundWebhookDeliveries({
					repository: first,
					now: new Date("2026-07-29T00:00:02.100Z"),
					limit: 20,
				}),
			).toMatchObject({
				scanned: 7,
				recovered: 7,
				exhausted: 0,
			});
			expect(
				await listOutboundWebhookDeliveries({
					repository: second,
					status: "retry",
					limit: 20,
				}),
			).toHaveLength(7);

			expect(
				await pruneOutboundWebhookDeliveries({
					repository: first,
					before: new Date("2026-07-30T00:00:00.000Z"),
					limit: 20,
				}),
			).toMatchObject({ eligible: 1, deleted: 1 });

			const attemptLimitedEndpoint =
				await createOutboundWebhookEndpoint(
					{
						name: `postgres-attempt-limit-${randomUUID()}`,
						url: "https://8.8.8.8/hooks",
						secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES_LIMIT",
						eventFilters: ["operation.*"],
						maxAttempts: 1,
					},
					{ repository: first },
				);
			endpointIds.add(attemptLimitedEndpoint.id);
			const limitedEnqueue = await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [attemptLimitedEndpoint.id],
					now: initialAt,
				},
			);
			limitedEnqueue.deliveryIds.forEach((id) => deliveryIds.add(id));
			await first.claimDeliveries({
				limit: 1,
				deliveryIds: limitedEnqueue.deliveryIds,
				now: initialAt,
				leaseMs: 1_000,
			});
			expect(
				await reconcileOutboundWebhookDeliveries({
					repository: second,
					now: new Date("2026-07-29T00:00:02.000Z"),
					limit: 20,
				}),
			).toMatchObject({ recovered: 0, exhausted: 1 });
			expect(
				await listOutboundWebhookDeliveries({
					repository: first,
					endpointId: attemptLimitedEndpoint.id,
					limit: 20,
				}),
			).toMatchObject([
				{
					status: "exhausted",
					attemptCount: 1,
					lastError: expect.stringContaining("Maximum delivery attempts"),
				},
			]);

			const concurrencyEvent = await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [endpoint.id],
					now: initialAt,
				},
			);
			concurrencyEvent.deliveryIds.forEach((id) => deliveryIds.add(id));
			const [concurrencyClaim] = await first.claimDeliveries({
				limit: 1,
				deliveryIds: concurrencyEvent.deliveryIds,
				now: initialAt,
				leaseMs: 1_000,
			});
			await first.completeDelivery(
				concurrencyClaim!.delivery,
				{ success: true, retryable: false, statusCode: 204 },
				concurrencyClaim!.endpoint,
				{ now: initialAt, baseRetryDelayMs: 1_000 },
			);
			const concurrentEnqueue = enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [endpoint.id],
					now: initialAt,
				},
			);
			const concurrentPrune = pruneOutboundWebhookDeliveries({
				repository: second,
				before: new Date("2026-07-30T00:00:00.000Z"),
				limit: 20,
			});
			const [enqueueResult, pruneResult] = await Promise.all([
				concurrentEnqueue,
				concurrentPrune,
			]);
			enqueueResult.deliveryIds.forEach((id) => deliveryIds.add(id));
			expect(enqueueResult.queuedDeliveries).toBe(1);
			expect(pruneResult.deleted).toBeGreaterThanOrEqual(1);

			const circuitEndpoint = await createOutboundWebhookEndpoint(
				{
					name: `postgres-circuit-${randomUUID()}`,
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES_CIRCUIT",
					eventFilters: ["operation.*"],
					circuitFailureThreshold: 1,
				},
				{ repository: first },
			);
			endpointIds.add(circuitEndpoint.id);
			const failedCircuitEvent = await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [circuitEndpoint.id],
					now: initialAt,
				},
			);
			failedCircuitEvent.deliveryIds.forEach((id) => deliveryIds.add(id));
			expect(
				await dispatchOutboundWebhooks({
					store: { repository: first },
					deliveryIds: failedCircuitEvent.deliveryIds,
					now: initialAt,
					fetcher: fetchStub(async () => new Response(null, { status: 500 })),
					resolveSecret: () => "secret",
				}),
			).toMatchObject({ exhausted: 0, retried: 1 });
			const probeEvent = await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [circuitEndpoint.id],
					now: initialAt,
				},
			);
			probeEvent.deliveryIds.forEach((id) => deliveryIds.add(id));
			expect(
				await dispatchOutboundWebhooks({
					store: { repository: first },
					deliveryIds: probeEvent.deliveryIds,
					now: initialAt,
					fetcher: fetchStub(async () => new Response(null, { status: 204 })),
					resolveSecret: () => "secret",
				}),
			).toMatchObject({ claimed: 0 });
			const openedReset = await first.resetEndpointCircuit(
				circuitEndpoint.id,
				new Date("2026-07-29T00:00:03.000Z"),
			);
			expect(openedReset).toMatchObject({
				endpointId: circuitEndpoint.id,
				consecutiveFailures: 0,
				circuitState: "closed",
				lastFailureAt: initialAt.toISOString(),
			});
			expect(
				await dispatchOutboundWebhooks({
					store: { repository: first },
					deliveryIds: probeEvent.deliveryIds,
					bypassCircuitBreaker: true,
					now: initialAt,
					fetcher: fetchStub(async () => new Response(null, { status: 204 })),
					resolveSecret: () => "secret",
				}),
			).toMatchObject({ claimed: 1, succeeded: 1 });
			const closedReset = await first.resetEndpointCircuit(
				circuitEndpoint.id,
				new Date("2026-07-30T00:00:00.000Z"),
			);
			expect(closedReset).toMatchObject({
				endpointId: circuitEndpoint.id,
				consecutiveFailures: 0,
				circuitState: "closed",
				lastFailureAt: initialAt.toISOString(),
				lastSuccessAt: initialAt.toISOString(),
			});
			expect(
				await first.resetEndpointCircuit(
					circuitEndpoint.id,
					new Date("2026-07-31T00:00:00.000Z"),
				),
			).toEqual(closedReset);
			expect(await first.getEndpoint(circuitEndpoint.id)).toMatchObject({
				updatedAt: circuitEndpoint.updatedAt,
			});

			const disabledEndpoint = await createOutboundWebhookEndpoint(
				{
					name: `postgres-disabled-${randomUUID()}`,
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES_DISABLED",
					eventFilters: ["operation.*"],
					circuitFailureThreshold: 1,
				},
				{ repository: first },
			);
			endpointIds.add(disabledEndpoint.id);
			const disabledEvent = await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					data: {},
				},
				{
					repository: first,
					endpointIds: [disabledEndpoint.id],
					now: initialAt,
				},
			);
			disabledEvent.deliveryIds.forEach((id) => deliveryIds.add(id));
			await updateOutboundWebhookEndpoint(
				disabledEndpoint.id,
				{ enabled: false },
				{ repository: first, now: initialAt },
			);
			expect(
				await dispatchOutboundWebhooks({
					store: { repository: first },
					deliveryIds: disabledEvent.deliveryIds,
					now: initialAt,
					resolveSecret: () => "secret",
				}),
			).toMatchObject({ claimed: 1, exhausted: 1 });
			expect(
				await first.getRuntimeHealth({
					now: initialAt,
					workerStaleMs: 1_000,
				}),
			).toMatchObject({ endpoints: { circuitOpen: 0 } });
		},
	);

	postgresTest(
		"migrates an existing v1 schema to the current version under the initialization lock",
		async () => {
			if (!databaseUrl) {
				throw new Error("Postgres integration database is unavailable");
			}
			const sql = postgres(databaseUrl, { max: 1, prepare: false });
			try {
				await sql`
					TRUNCATE TABLE
						listmonk_ops.webhook_deliveries,
						listmonk_ops.webhook_endpoints,
						listmonk_ops.webhook_workers
				`;
				await sql`DROP TABLE IF EXISTS listmonk_ops.webhook_workers`;
				await sql`
					ALTER TABLE listmonk_ops.webhook_endpoints
						DROP COLUMN IF EXISTS circuit_failure_threshold,
						DROP COLUMN IF EXISTS circuit_cooldown_ms,
						DROP COLUMN IF EXISTS consecutive_failures,
						DROP COLUMN IF EXISTS circuit_state,
						DROP COLUMN IF EXISTS circuit_opened_at,
						DROP COLUMN IF EXISTS circuit_open_until,
						DROP COLUMN IF EXISTS last_failure_at,
						DROP COLUMN IF EXISTS last_success_at
				`;
				await sql`
					UPDATE listmonk_ops.webhook_runtime_meta
					SET value = '1'
					WHERE key = 'schema_version'
				`;
			} finally {
				await sql.end({ timeout: 5 });
			}

			const migrated = createPostgresOutboundWebhookRepository({
				connectionString: databaseUrl,
				maxConnections: 1,
			});
			repositories.push(migrated);
			const healthOptions = { now: new Date(), workerStaleMs: 90_000 };
			// Health only reads: it reports the outdated schema and leaves it as is.
			await expect(migrated.getRuntimeHealth(healthOptions)).rejects.toMatchObject({
				name: "PostgresRuntimeSchemaError",
				code: "schema_outdated",
				observedVersion: 1,
			});
			// The repository's other methods migrate before they touch the store.
			expect(await migrated.listEndpoints()).toEqual([]);
			expect(await migrated.getRuntimeHealth(healthOptions)).toMatchObject({
				store: "postgres",
				schemaVersion: 3,
			});
			const verify = postgres(databaseUrl, { max: 1, prepare: false });
			try {
				const versions = await verify<{ value: string }[]>`
					SELECT value
					FROM listmonk_ops.webhook_runtime_meta
					WHERE key = 'schema_version'
				`;
				expect(versions[0]?.value).toBe("3");
				const columns = await verify<{ column_name: string }[]>`
					SELECT column_name
					FROM information_schema.columns
					WHERE table_schema = 'listmonk_ops'
						AND table_name = 'webhook_endpoints'
						AND column_name = 'circuit_state'
				`;
				expect(columns).toHaveLength(1);
			} finally {
				await verify.end({ timeout: 5 });
			}
		},
	);

	postgresTest(
		"backfills existing endpoint bounds before adding database constraints",
		async () => {
			if (!databaseUrl) {
				throw new Error("Postgres integration database is unavailable");
			}
			const endpointId = randomUUID();
			endpointIds.add(endpointId);
			const sql = postgres(databaseUrl, { max: 1, prepare: false });
			try {
				await sql`
					TRUNCATE TABLE
						listmonk_ops.webhook_deliveries,
						listmonk_ops.webhook_endpoints,
						listmonk_ops.webhook_workers
				`;
				await sql`
					ALTER TABLE listmonk_ops.webhook_endpoints
						DROP CONSTRAINT IF EXISTS webhook_endpoints_timeout_ms_check,
						DROP CONSTRAINT IF EXISTS webhook_endpoints_max_attempts_check,
						DROP CONSTRAINT IF EXISTS webhook_endpoints_circuit_failure_threshold_check,
						DROP CONSTRAINT IF EXISTS webhook_endpoints_circuit_cooldown_ms_check
				`;
				await sql`
					INSERT INTO listmonk_ops.webhook_endpoints (
						id, name, name_key, url, secret_ref, event_filters, enabled,
						timeout_ms, max_attempts, circuit_failure_threshold,
						circuit_cooldown_ms, created_at, updated_at
					)
					VALUES (
						${endpointId},
						'legacy-out-of-range',
						'legacy-out-of-range',
						'https://8.8.8.8/hooks',
						'LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES',
						${sql.json(["operation.*"])},
						true,
						50,
						20,
						200,
						500,
						now(),
						now()
					)
				`;
				await sql`
					UPDATE listmonk_ops.webhook_runtime_meta
					SET value = '2'
					WHERE key = 'schema_version'
				`;
			} finally {
				await sql.end({ timeout: 5 });
			}

			const migrated = createPostgresOutboundWebhookRepository({
				connectionString: databaseUrl,
				maxConnections: 1,
			});
			repositories.push(migrated);
			expect(await migrated.getEndpoint(endpointId)).toMatchObject({
				timeoutMs: 100,
				maxAttempts: 12,
				circuitFailureThreshold: 100,
				circuitCooldownMs: 1_000,
			});

			const verify = postgres(databaseUrl, { max: 1, prepare: false });
			try {
				const constraints = await verify<{ conname: string }[]>`
					SELECT conname
					FROM pg_constraint
					WHERE conrelid = 'listmonk_ops.webhook_endpoints'::regclass
						AND conname IN (
							'webhook_endpoints_timeout_ms_check',
							'webhook_endpoints_max_attempts_check',
							'webhook_endpoints_circuit_failure_threshold_check',
							'webhook_endpoints_circuit_cooldown_ms_check'
						)
					ORDER BY conname
				`;
				expect(constraints.map(({ conname }) => conname)).toEqual([
					"webhook_endpoints_circuit_cooldown_ms_check",
					"webhook_endpoints_circuit_failure_threshold_check",
					"webhook_endpoints_max_attempts_check",
					"webhook_endpoints_timeout_ms_check",
				]);
			} finally {
				await verify.end({ timeout: 5 });
			}
		},
	);
	postgresTest(
		"keeps colliding inbound event pairs apart and honors verified legacy records",
		async () => {
			if (!databaseUrl) {
				throw new Error("Postgres integration database is unavailable");
			}
			const repository = repositories[0]!;
			const endpoint = await createOutboundWebhookEndpoint(
				{
					name: `postgres-inbound-identity-${randomUUID()}`,
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES",
					eventFilters: ["delivery.*"],
				},
				{ repository },
			);
			endpointIds.add(endpoint.id);
			const queued = await assertInboundEventIdentity(
				{ repository },
				endpoint.id,
				`pg-${randomUUID().slice(0, 8)}-`,
			);
			for (const id of queued) {
				deliveryIds.add(id);
			}
			// Other enabled endpoints that match delivery events may also have
			// received deliveries; record them for cleanup.
			for (const delivery of await listOutboundWebhookDeliveries({ repository, limit: 500 })) {
				deliveryIds.add(delivery.id);
			}
			await updateOutboundWebhookEndpoint(endpoint.id, { enabled: false }, { repository });
		},
	);
});
