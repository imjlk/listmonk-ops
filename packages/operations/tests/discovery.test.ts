import { describe, expect, test } from "bun:test";
import {
	campaignOperationCatalog,
	composeOperationCatalogs,
	controlCapabilitiesOperation,
	describeListmonkCredentialSetup,
	discoveryOperationCatalog,
	invokeControlCapabilitiesOperation,
	invokeControlPrimeOperation,
	invokeControlStatusOperation,
	invokePlaybookGetOperation,
	invokePlaybookListOperation,
	invokeSpecDescribeOperation,
	invokeSpecSearchOperation,
	listOperationCatalog,
	subscriberOperationCatalog,
} from "../src";

const catalog = composeOperationCatalogs([
	listOperationCatalog,
	subscriberOperationCatalog,
	campaignOperationCatalog,
	discoveryOperationCatalog,
]);

const context = { catalog };

describe("agent discovery operations", () => {
	test("searches by intent and exposes agent safety guidance", async () => {
		const result = await invokeSpecSearchOperation(context, {
			query: "schedule campaign",
			limit: 5,
		});

		expect(result.total).toBeGreaterThan(0);
		expect(result.results[0]).toMatchObject({
			id: "campaigns.schedule",
			coverage: "described",
			resource: "campaign",
			verb: "schedule",
			safety: {
				read_only: false,
				destructive: true,
				confirmation_required: true,
				audit_required: true,
			},
		});
		expect(result.results[0]?.use_when.length).toBeGreaterThan(0);
	});

	test("scopes search to a known family and rejects an unknown one", async () => {
		const scoped = await invokeSpecSearchOperation(context, {
			query: "*",
			family: " lists ",
			limit: 100,
		});
		expect(scoped.total).toBeGreaterThan(0);
		expect(scoped.results.every((result) => result.family === "lists")).toBe(
			true,
		);

		await expect(
			invokeSpecSearchOperation(context, {
				query: "schedule campaign",
				family: "campaign",
			}),
		).rejects.toThrow('Unknown operation family "campaign"');
	});

	test("describes every public operation by ID or MCP name", async () => {
		const described = await invokeSpecDescribeOperation(context, {
			operation: "listmonk_schedule_campaign",
		});
		expect(described.operation).not.toHaveProperty("score");
		expect(described.operation).toMatchObject({
			id: "campaigns.schedule",
			coverage: "described",
			spec: {
				retry: {
					kind: "reconcile",
					reconcileWith: "campaigns.get",
				},
			},
		});

		const stableDiscovery = await invokeSpecDescribeOperation(context, {
			operation: "specs.search",
		});
		expect(stableDiscovery.operation).toMatchObject({
			id: "specs.search",
			stability: "stable",
		});

		const standalone = await invokeSpecDescribeOperation(context, {
			operation: "listmonk_create_subscriber",
		});
		expect(standalone.operation).toMatchObject({
			coverage: "described",
			stability: "stable",
			spec: {
				resource: "subscriber",
				contract: {
					input: { source: "typescript" },
					output: { source: "typescript" },
				},
			},
		});
		expect(standalone.operation).not.toHaveProperty("migration");

		await expect(
			invokeSpecDescribeOperation(context, { operation: "missing.operation" }),
		).rejects.toThrow("Unknown operation");
	});

	test("returns typed playbooks with their referenced operations", async () => {
		const listed = await invokePlaybookListOperation(context, {});
		expect(listed.playbooks).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: "campaign.safe-start",
					step_count: 4,
				}),
			]),
		);

		const result = await invokePlaybookGetOperation(context, {
			id: "campaign.safe-start",
		});
		expect(result.operations.map(({ operation }) => operation.id)).toEqual([
			"campaigns.get",
			"ops.campaign.preflight",
			"campaigns.start",
			"campaigns.get",
		]);
		expect(result.operations[2]?.approval).toBe("human");
		expect(result.playbook).toHaveProperty("recovery_operation");
		expect(result.playbook).not.toHaveProperty("recoveryOperation");
		expect(result.playbook.steps[1]).toHaveProperty("depends_on");

		const specOnly = await invokePlaybookGetOperation(
			{ catalog: composeOperationCatalogs([discoveryOperationCatalog]) },
			{ id: "campaign.safe-start" },
		);
		expect(
			specOnly.operations.find(
				({ operation }) => operation.id === "campaigns.start",
			)?.operation.safety,
		).toMatchObject({
			destructive: true,
			confirmation_required: true,
		});
	});

	test("summarizes capabilities and primes an agent without live credentials", async () => {
		const capabilities = await invokeControlCapabilitiesOperation(context, {});
		expect(capabilities.operations).toBe(catalog.entries.length);
		expect(capabilities.families).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: "discovery",
					operations: 8,
					described: 8,
				}),
			]),
		);

		const prime = await invokeControlPrimeOperation(context, {
			goal: "schedule campaign",
			limit: 1,
		});
		expect(prime.recommended_operations[0]?.id).toBe("campaigns.schedule");
		expect(prime.recommended_playbooks).toHaveLength(1);
		expect(prime.guidance).toEqual(
			expect.arrayContaining([
				expect.stringContaining("control.status"),
				expect.stringContaining("confirmation"),
			]),
		);

		const defaultPrime = await invokeControlPrimeOperation(context, {
			limit: 3,
		});
		expect(
			defaultPrime.recommended_operations.map(({ id }) => id),
		).toEqual(["control.status", "specs.search", "playbooks.list"]);
	});

	test("reports runtime and live readiness while keeping health failures structured", async () => {
		const ready = await invokeControlStatusOperation(
			{
				...context,
				surface: "cli",
				version: "test",
				runtime: { platform: "test" },
				target: { url: "http://127.0.0.1:9000/api", auth: "token" },
				probeReadiness: async () => ({
					connectivity: "reachable", health: { state: "ok" }, authentication: { state: "ok" }, permissions: [],
				}),
			},
			{},
		);
		expect(ready).toMatchObject({
			surface: "cli",
			listmonk: { configured: true, reachable: true },
			readiness: { catalog: true, specs: true, listmonk: true },
		});

		const sanitized = await invokeControlStatusOperation(
			{
				...context,
				surface: "cli",
				version: "test",
				runtime: { platform: "test" },
				target: {
					url: "https://inline-user:inline-password@example.com/api",
					auth: "token",
				},
			},
			{},
		);
		expect(sanitized.target).toEqual({
			url: "https://example.com/api",
			auth: "token",
		});

		const invalidTarget = await invokeControlStatusOperation(
			{
				...context,
				surface: "cli",
				version: "test",
				runtime: { platform: "test" },
				target: {
					url: "https://inline-user:inline-password@invalid host",
					auth: "token",
				},
			},
			{},
		);
		expect(invalidTarget.target).toEqual({
			url: "[invalid URL]",
			auth: "token",
		});

		const unavailable = await invokeControlStatusOperation(
			{
				...context,
				surface: "mcp",
				version: "test",
				runtime: { node: "test" },
				probeListmonk: async () => {
					throw new Error("connection refused");
				},
			},
			{},
		);
		expect(unavailable.listmonk).toMatchObject({
			configured: false,
			reachable: false,
			health_error: "Listmonk readiness probe failed",
		});

		const probeOnly = await invokeControlStatusOperation(
			{
				...context,
				surface: "mcp",
				version: "test",
				runtime: { node: "test" },
				probeListmonk: async () => true,
			},
			{},
		);
		expect(probeOnly).toMatchObject({
			listmonk: {
				configured: false,
				reachable: true,
			},
			readiness: {
				listmonk: false,
			},
		});
	});

	test("publishes object schemas and read-only MCP metadata", () => {
		expect(controlCapabilitiesOperation.inputJsonSchema.type).toBe("object");
		expect(controlCapabilitiesOperation.outputJsonSchema.type).toBe("object");
		expect(controlCapabilitiesOperation.safety).toEqual({
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: false,
		});
	});
});

describe("status readiness policy", () => {
	const statusContext = { ...context, surface: "cli" as const, version: "test", runtime: {}, target: { url: "https://example.test/api", auth: "token" as const } };
	test("keeps configured for a resolved URL and adds credential next_actions when auth is missing", async () => {
		const missing = await invokeControlStatusOperation({
			...statusContext,
			target: { url: "https://example.test/api", auth: "none" },
		}, {});
		expect(missing.listmonk.configured).toBe(true);
		expect(missing.listmonk.credentials_configured).toBe(false);
		expect(missing.target?.auth).toBe("none");
		expect(missing.next_actions).toEqual([
			{
				command: "listmonk-cli status --check",
				mode: "read",
				reason: expect.stringContaining("LISTMONK_API_TOKEN"),
			},
		]);
		expect(missing.next_actions?.[0]?.reason).toContain("LISTMONK_API_URL");
		expect(missing.next_actions?.[0]?.reason).toContain("LISTMONK_USERNAME");
		expect(missing.next_actions?.[0]?.reason).toContain("LISTMONK_API_TOKEN_FILE");
		expect(missing.next_actions?.[0]?.reason).toContain("status --check");

		const mcpMissing = await invokeControlStatusOperation({
			...statusContext,
			surface: "mcp",
			target: { url: "https://example.test/api", auth: "none" },
		}, {});
		expect(mcpMissing.listmonk.credentials_configured).toBe(false);
		expect(mcpMissing.next_actions?.[0]?.command).toBe("listmonk_status");
		expect(mcpMissing.next_actions?.[0]?.reason).toContain("LISTMONK_API_TOKEN");

		const noTarget = await invokeControlStatusOperation({
			...context,
			surface: "cli",
			version: "test",
			runtime: {},
		}, {});
		expect(noTarget.listmonk.configured).toBe(false);
		expect(noTarget.listmonk.credentials_configured).toBe(false);
		expect(noTarget.next_actions?.[0]?.command).toBe("listmonk-cli status --check");

		const ready = await invokeControlStatusOperation({
			...statusContext,
			probeReadiness: async () => ({
				connectivity: "reachable",
				health: { state: "ok" },
				authentication: { state: "ok" },
				permissions: [],
			}),
		}, {});
		expect(ready.listmonk.configured).toBe(true);
		expect(ready.listmonk.credentials_configured).toBe(true);
		expect(ready).not.toHaveProperty("next_actions");
	});
	test("reports an unusable credential with its sanitized reason and the setup hint for each surface", async () => {
		const credentialError =
			"The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)";
		const probed: (readonly string[])[] = [];
		const unreadable = await invokeControlStatusOperation({
			...statusContext,
			target: { url: "https://example.test/api", auth: "none", credentialError },
			probeReadiness: async (resources) => {
				probed.push(resources);
				return {
					connectivity: "reachable",
					health: { state: "ok" },
					authentication: { state: "not_checked" },
					permissions: [],
				};
			},
		}, {});
		expect(probed).toEqual([[]]);
		expect(unreadable.target?.auth).toBe("none");
		expect(unreadable.listmonk).toMatchObject({
			configured: true,
			credentials_configured: false,
			credential_error: credentialError,
			connectivity: "reachable",
		});
		expect(unreadable.readiness.listmonk).toBe(false);
		expect(unreadable.next_actions).toEqual([
			{
				command: "listmonk-cli status --check",
				mode: "read",
				reason: describeListmonkCredentialSetup("cli", credentialError),
			},
		]);
		expect(unreadable.next_actions?.[0]?.reason).toBe(
			`The configured Listmonk API credential cannot be used. ${credentialError}. Fix it, or set LISTMONK_API_TOKEN or LISTMONK_API_TOKEN_FILE (or a connection profile), then rerun listmonk-cli status --check. Without --check, status still prints a report and exits 0.`,
		);

		const mcp = await invokeControlStatusOperation({
			...statusContext,
			surface: "mcp",
			target: { url: "https://example.test/api", auth: "none", credentialError },
		}, {});
		expect(mcp.listmonk.credential_error).toBe(credentialError);
		expect(mcp.next_actions).toEqual([
			{
				command: "listmonk_status",
				mode: "read",
				reason: describeListmonkCredentialSetup("mcp", credentialError),
			},
		]);
		expect(mcp.next_actions?.[0]?.reason).toContain(credentialError);
		expect(mcp.next_actions?.[0]?.reason).toContain("read again on every call");

		// A reported error wins over an adapter that still claims a token.
		const inconsistent = await invokeControlStatusOperation({
			...statusContext,
			target: { url: "https://example.test/api", auth: "token", credentialError },
		}, {});
		expect(inconsistent.listmonk.credentials_configured).toBe(false);
		expect(inconsistent.next_actions).toHaveLength(1);

		// A blank reason is no reason: the credential state comes from auth alone.
		const blank = await invokeControlStatusOperation({
			...statusContext,
			target: { url: "https://example.test/api", auth: "none", credentialError: " " },
		}, {});
		expect(blank.listmonk).not.toHaveProperty("credential_error");
		expect(blank.next_actions?.[0]?.reason).toBe(describeListmonkCredentialSetup("cli"));
	});
	test("names the settings to configure when no credential exists on either surface", () => {
		for (const surface of ["cli", "mcp"] as const) {
			const guidance = describeListmonkCredentialSetup(surface);
			expect(guidance).toStartWith("No Listmonk API credential is configured.");
			for (const setting of ["LISTMONK_API_URL", "LISTMONK_USERNAME", "LISTMONK_API_TOKEN", "LISTMONK_API_TOKEN_FILE"]) {
				expect(guidance).toContain(setting);
			}
		}
		expect(describeListmonkCredentialSetup("cli")).toContain("listmonk-cli status --check");
		expect(describeListmonkCredentialSetup("mcp")).toContain("restart the server, then run listmonk_status");
	});
	test("does not infer authentication from a legacy public health probe", async () => {
		const status = await invokeControlStatusOperation({ ...statusContext, probeListmonk: async () => true }, {});
		expect(status.listmonk.reachable).toBe(true);
		expect(status.listmonk.authentication.state).toBe("not_checked");
		expect(status.readiness.listmonk).toBe(false);
	});
	test("requires affirmative access for every selected collection", async () => {
		for (const state of ["ok", "denied", "unavailable", "not_checked"] as const) {
			const status = await invokeControlStatusOperation({
				...statusContext,
				probeReadiness: async (resources) => ({
					connectivity: "reachable", health: { state: "ok" }, authentication: { state: "ok" },
					permissions: resources.map((resource) => ({ resource, state })),
				}),
			}, { permissions: ["subscribers"] });
			expect(status.listmonk.authentication.state).toBe("ok");
			expect(status.readiness.listmonk).toBe(state === "ok");
		}
	});
	test("sanitizes URL query credentials and rejects unsupported checks before probing", async () => {
		const status = await invokeControlStatusOperation({ ...statusContext, target: { url: "https://user:secret@example.test/api?token=secret#secret", auth: "token" } }, {});
		expect(status.target?.url).toBe("https://example.test/api");
		let called = false;
		await expect(invokeControlStatusOperation({ ...statusContext, probeListmonk: async () => { called = true; return true; } }, { permissions: ["../settings"] })).rejects.toThrow();
		expect(called).toBe(false);
	});
});
