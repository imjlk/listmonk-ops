import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadStoredAbTests } from "@listmonk-ops/abtest";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import { handleAbTestTools } from "../../src/handlers/abtest.js";
import { expectTextContent } from "../support/tool-result.js";

let tempDir: string | undefined;
let previousStorePath: string | undefined;
let previousSilentEnv: string | undefined;

afterEach(async () => {
	if (previousStorePath === undefined) {
		delete process.env.LISTMONK_OPS_ABTEST_STORE;
	} else {
		process.env.LISTMONK_OPS_ABTEST_STORE = previousStorePath;
	}
	previousStorePath = undefined;
	if (previousSilentEnv === undefined) {
		delete process.env.LISTMONK_OPS_ABTEST_SILENT;
	} else {
		process.env.LISTMONK_OPS_ABTEST_SILENT = previousSilentEnv;
	}
	previousSilentEnv = undefined;

	if (tempDir) {
		await rm(tempDir, { recursive: true, force: true });
		tempDir = undefined;
	}
});

describe("mcp abtest persistence", () => {
	test("failed A/B test creation does not persist store state", async () => {
		tempDir = await mkdtemp(join(tmpdir(), "listmonk-ops-mcp-unit-"));
		const storePath = join(tempDir, "abtests.json");
		previousStorePath = process.env.LISTMONK_OPS_ABTEST_STORE;
		previousSilentEnv = process.env.LISTMONK_OPS_ABTEST_SILENT;
		process.env.LISTMONK_OPS_ABTEST_STORE = storePath;
		process.env.LISTMONK_OPS_ABTEST_SILENT = "1";

		const client = {
			list: {
				// The audience resolver reads the source list's opt-in mode.
				getById: async () => ({
					data: { id: 1, optin: "single", subscriber_count: 1000 },
				}),
			},
			subscriber: {
				// The audience resolver paginates /subscribers by list_id.
				// Return one enabled subscriber with a deliverable source-list
				// membership so provisioning proceeds to the campaign create
				// step, which is where this test injects its failure.
				list: async () => ({
					data: {
						results: [
							{
								id: 1,
								uuid: "unit-test-uuid-1",
								email: "unit@test",
								status: "enabled",
								lists: [{ id: 1, subscription_status: "unconfirmed" }],
							},
						],
						total: 1,
						per_page: 500,
						page: 1,
					},
				}),
			},
			campaign: {
				list: async () => ({ data: { results: [] } }),
				create: async () => ({ error: "campaign creation failed" }),
			},
		} as unknown as ListmonkClient;

		const result = await handleAbTestTools(
			{
				method: "tools/call",
				params: {
					name: "listmonk_abtest_create",
					arguments: {
						name: "Unit Test Failure",
						lists: [1],
						variants: [
							{
								name: "A",
								percentage: 50,
								campaign_config: {
									subject: "Subject A",
									body: "Body A",
								},
							},
							{
								name: "B",
								percentage: 50,
								campaign_config: {
									subject: "Subject B",
									body: "Body B",
								},
							},
						],
					},
				},
			},
			client,
		);

		expect(result.isError).toBe(true);
		expect(expectTextContent(result)).toContain("campaign creation failed");
		// Intent-first creation persists the resumable intent (replay key and
		// payload) even when provisioning fails, so a retry resumes it.
		expect(existsSync(storePath)).toBe(true);
		const persisted = await loadStoredAbTests();
		expect(persisted).toHaveLength(1);
		expect(persisted[0]?.status).toBe("draft");
		expect(persisted[0]?.provisionedAt).toBeUndefined();
		expect(persisted[0]?.pendingCreate).toBeDefined();
	});
});
