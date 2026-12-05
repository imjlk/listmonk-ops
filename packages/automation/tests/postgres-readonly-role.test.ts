import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { createPostgresOutboundWebhookRepository } from "../src/outbound-webhook-postgres";
import {
	createOutboundWebhookEndpoint,
	enqueueOutboundWebhookEvent,
} from "../src/outbound-webhooks";
import {
	collectOpsHealth,
	type OpsHealthContext,
	opsHealthInputSchema,
} from "../src/ops-health";
import {
	assertPostgresReadOnlyStatement,
	classifyPostgresReadOnlyError,
	createPostgresReadOnlyClient,
} from "../src/postgres-readonly";
import { invokeSequenceSimulateOperation } from "../src/sequence-operations";
import { createPostgresSequenceRepository } from "../src/sequence-postgres";
import type { SequenceSimulationSource } from "../src/sequence-runtime";
import {
	createSequenceDefinition,
	createSequenceEnrollment,
	type SequenceStep,
} from "../src/sequences";

const createdAt = new Date("2026-01-01T00:00:00.000Z");
const at = "2026-01-02T00:00:00.000Z";
const input = opsHealthInputSchema.parse({ at });
const definitionId = "11111111-1111-4111-8111-111111111111";
const enrollmentId = "22222222-2222-4222-8222-222222222222";
const steps: SequenceStep[] = [
	{
		id: "check",
		type: "condition",
		path: "tier",
		operator: "equals",
		value: "pro",
		onTrue: "wait",
		onFalse: "stop",
	},
	{ id: "wait", type: "wait", durationSeconds: 60 },
	{ id: "send", type: "send", templateId: 3, consentListIds: [7] },
	{ id: "stop", type: "stop" },
];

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

function assertSafeIdent(name: string): string {
	if (!/^[a-z][a-z0-9_]{0,62}$/.test(name)) {
		throw new Error(`Refusing to interpolate unsafe identifier ${name}`);
	}
	return name;
}

function quoteLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

function connectionUrlForRole(
	baseUrl: string,
	role: string,
	password: string,
): string {
	const url = new URL(baseUrl);
	url.username = role;
	url.password = password;
	return url.toString();
}

function expectSanitized(value: unknown, secrets: readonly string[]): void {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	// The CI superuser password ("listmonk") also appears in product names, so
	// assert on the URL itself, the scheme separator, the throwaway database
	// name, and each role's unique password — never the shared "listmonk" word.
	expect(text).not.toContain("://");
	for (const secret of secrets) {
		expect(text).not.toContain(secret);
	}
}

class Rollback extends Error {
	constructor() {
		super("rollback");
		this.name = "Rollback";
	}
}

describe("documented read-only Postgres role against a real database", () => {
	// Cluster-wide LOGIN roles need unique names, and a throwaway database
	// keeps grants isolated from the shared listmonk_ops schema used by the
	// other real-Postgres integration tests.
	const suffix = randomUUID().replaceAll("-", "").slice(0, 16);
	const databaseName = assertSafeIdent(`listmonk_ops_role_${suffix}`);
	const documentedRole = assertSafeIdent(`listmonk_ops_doc_${suffix}`);
	const deniedRole = assertSafeIdent(`listmonk_ops_denied_${suffix}`);
	const writerRole = assertSafeIdent(`listmonk_ops_writer_${suffix}`);
	const documentedPassword = `doc_pw_${suffix}`;
	const deniedPassword = `denied_pw_${suffix}`;
	const writerPassword = `writer_pw_${suffix}`;
	const roleNames = [documentedRole, deniedRole, writerRole];

	let admin: Sql | undefined;
	let isolatedUrl = "";
	let direct: Sql | undefined;
	let documentedUrl = "";
	let deniedUrl = "";
	let writerUrl = "";

	async function snapshot(sql: Sql) {
		const namespaces = await sql<{ name: string }[]>`
			SELECT nspname AS name FROM pg_namespace WHERE nspname = 'listmonk_ops'
		`;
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
		return { namespaces, relations, rows };
	}

	beforeAll(async () => {
		if (!databaseUrl) return;
		admin = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => {} });
		await admin.unsafe(`CREATE DATABASE ${databaseName}`);
		const url = new URL(databaseUrl);
		url.pathname = `/${databaseName}`;
		isolatedUrl = url.toString();
		direct = postgres(isolatedUrl, { max: 1, prepare: false, onnotice: () => {} });

		const sequences = createPostgresSequenceRepository({
			connectionString: isolatedUrl,
			maxConnections: 1,
		});
		const webhooks = createPostgresOutboundWebhookRepository({
			connectionString: isolatedUrl,
			maxConnections: 1,
		});
		try {
			const definition = createSequenceDefinition(
				{ id: definitionId, name: "Role-grant fixture", steps },
				createdAt,
			);
			await sequences.createDefinition(definition);
			await sequences.createEnrollment(
				createSequenceEnrollment(
					definition,
					{
						id: enrollmentId,
						sequenceId: definitionId,
						subscriberId: 777,
						context: { tier: "pro", email: "private@example.test" },
					},
					createdAt,
				),
			);
			await createOutboundWebhookEndpoint(
				{
					name: `role-grant-${suffix}`,
					url: "https://8.8.8.8/hooks",
					secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_POSTGRES",
					eventFilters: ["operation.*"],
				},
				{ repository: webhooks },
			);
			await enqueueOutboundWebhookEvent(
				{
					id: randomUUID(),
					type: "operation.succeeded",
					source: "operation",
					correlationId: "role-grant",
					data: {},
				},
				{ repository: webhooks, now: createdAt },
			);
		} finally {
			await sequences.close?.();
			await webhooks.close?.();
		}

		// Roles are cluster-wide. Create them after the schema and seed exist so
		// GRANT SELECT ON ALL TABLES matches the documented post-bootstrap
		// workflow in the README.
		for (const [role, password] of [
			[documentedRole, documentedPassword],
			[deniedRole, deniedPassword],
			[writerRole, writerPassword],
		] as const) {
			await admin.unsafe(
				`CREATE ROLE ${role} LOGIN PASSWORD ${quoteLiteral(password)}`,
			);
		}

		// (a) Exactly the documented grants: USAGE on the schema and SELECT on
		// existing tables. CONNECT is left to the default PUBLIC privilege.
		await direct.unsafe(
			`GRANT USAGE ON SCHEMA listmonk_ops TO ${documentedRole}`,
		);
		await direct.unsafe(
			`GRANT SELECT ON ALL TABLES IN SCHEMA listmonk_ops TO ${documentedRole}`,
		);

		// (b) LOGIN only — no USAGE and no SELECT.

		// (c) Documented read grants plus INSERT/UPDATE, so a write would
		// succeed without the read-only transaction and statement guard.
		await direct.unsafe(`GRANT USAGE ON SCHEMA listmonk_ops TO ${writerRole}`);
		await direct.unsafe(
			`GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA listmonk_ops TO ${writerRole}`,
		);

		documentedUrl = connectionUrlForRole(
			isolatedUrl,
			documentedRole,
			documentedPassword,
		);
		deniedUrl = connectionUrlForRole(isolatedUrl, deniedRole, deniedPassword);
		writerUrl = connectionUrlForRole(isolatedUrl, writerRole, writerPassword);
	});

	afterAll(async () => {
		await direct?.end({ timeout: 5 });
		if (!admin) return;
		try {
			await admin.unsafe(
				`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`,
			);
		} finally {
			// DROP ROLE after the database (and any leftover sessions) are gone.
			for (const role of roleNames) {
				try {
					await admin.unsafe(`DROP ROLE IF EXISTS ${role}`);
				} catch {
					// Keep trying the remaining roles so one failure cannot leak others.
				}
			}
			await admin.end({ timeout: 5 });
		}
	});

	const documentedHealthContext = (): OpsHealthContext => ({
		sequenceSource: { kind: "postgres", databaseUrl: documentedUrl },
		webhookSource: { kind: "postgres", databaseUrl: documentedUrl },
	});
	const deniedHealthContext = (): OpsHealthContext => ({
		sequenceSource: { kind: "postgres", databaseUrl: deniedUrl },
		webhookSource: { kind: "postgres", databaseUrl: deniedUrl },
	});
	const documentedSimulationSource = (): SequenceSimulationSource => ({
		kind: "postgres",
		databaseUrl: documentedUrl,
	});
	const deniedSimulationSource = (): SequenceSimulationSource => ({
		kind: "postgres",
		databaseUrl: deniedUrl,
	});

	const leakSecrets = () => [
		isolatedUrl,
		documentedUrl,
		deniedUrl,
		writerUrl,
		documentedPassword,
		deniedPassword,
		writerPassword,
		databaseName,
	];

	postgresTest(
		"a role with exactly the documented USAGE and SELECT grants can inspect seeded health and simulate a sequence",
		async () => {
			const before = await snapshot(direct!);
			expect(before.relations.length).toBeGreaterThan(0);

			const report = await collectOpsHealth(documentedHealthContext(), input);
			const [sequenceComponent, webhookComponent] = report.components;
			expect(sequenceComponent).toMatchObject({
				backend: "postgres",
				availability: "available",
				complete: true,
			});
			expect(sequenceComponent?.findings.map((finding) => finding.code)).not.toContain(
				"postgres_permission_denied",
			);
			expect(webhookComponent).toMatchObject({
				backend: "postgres",
				availability: "available",
				complete: true,
			});
			expect(webhookComponent?.findings.map((finding) => finding.code)).not.toContain(
				"postgres_permission_denied",
			);

			const simulated = await invokeSequenceSimulateOperation(
				{ simulationSource: documentedSimulationSource() },
				{ id: definitionId, at },
			);
			expect(simulated.outcome).toBe("completed_path");

			expect(await snapshot(direct!)).toEqual(before);
			expectSanitized(report, leakSecrets());
			expectSanitized(simulated, leakSecrets());
		},
	);

	postgresTest(
		"a role without USAGE or SELECT is reported as postgres_permission_denied without leaking the connection",
		async () => {
			const report = await collectOpsHealth(deniedHealthContext(), input);
			expect(report.check_passed).toBe(false);
			for (const component of report.components) {
				expect(component).toMatchObject({
					backend: "postgres",
					availability: "unavailable",
				});
				expect(component.findings.some((finding) => finding.code === "postgres_permission_denied")).toBe(
					true,
				);
			}
			expectSanitized(report, leakSecrets());

			const error = await invokeSequenceSimulateOperation(
				{ simulationSource: deniedSimulationSource() },
				{ id: definitionId, at },
			).catch((caught: unknown) => caught);
			expect(String((error as Error).message)).toContain(
				"(postgres_permission_denied)",
			);
			expectSanitized(error instanceof Error ? error.message : error, leakSecrets());
		},
	);

	postgresTest(
		"a role granted INSERT and UPDATE still cannot write through the read-only reader or a READ ONLY transaction",
		async () => {
			const writer = postgres(writerUrl, {
				max: 1,
				prepare: false,
				onnotice: () => {},
			});
			const client = createPostgresReadOnlyClient({
				connectionString: writerUrl,
				maxConnections: 1,
			});
			try {
				// The grants are real: a read-write transaction can UPDATE. Roll it
				// back so later assertions still see the seeded snapshot.
				try {
					await writer.begin(async (transaction) => {
						await transaction.unsafe(
							"UPDATE listmonk_ops.sequence_runtime_meta SET value = value",
						);
						throw new Rollback();
					});
					throw new Error("expected the writer-role UPDATE to reach rollback");
				} catch (error) {
					expect(error).toBeInstanceOf(Rollback);
				}

				try {
					assertPostgresReadOnlyStatement(
						"UPDATE listmonk_ops.sequence_runtime_meta SET value = value",
					);
					throw new Error("expected the statement guard to reject UPDATE");
				} catch (error) {
					expect(error).toMatchObject({ code: "postgres_read_only_violation" });
				}

				await expect(
					client.readOnly((transaction) =>
						transaction.query(
							"UPDATE listmonk_ops.sequence_runtime_meta SET value = value",
						),
					),
				).rejects.toMatchObject({ code: "postgres_read_only_violation" });

				// The database itself enforces read-only mode, independent of the statement guard.
				let failure: unknown;
				try {
					await writer.begin("read only", (transaction) =>
						transaction.unsafe(
							"UPDATE listmonk_ops.sequence_runtime_meta SET value = value",
						),
					);
				} catch (error) {
					failure = error;
				}
				expect(classifyPostgresReadOnlyError(failure).code).toBe(
					"postgres_read_only_violation",
				);
			} finally {
				await client.close();
				await writer.end({ timeout: 5 });
			}
		},
	);
});
