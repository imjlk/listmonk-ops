import type { ListmonkClient } from "@listmonk-ops/openapi";
import { describe, expect, test } from "bun:test";
import {
	handleOpsTools,
	createOpsToolsHandler,
	isOpsToolName,
	opsTools,
} from "../../src/handlers/ops.js";
import type { CallToolRequest } from "../../src/types/mcp.js";
import { expectTextContent } from "../support/tool-result.js";

function request(
	name: string,
	args: Record<string, unknown> = {},
): CallToolRequest {
	return {
		method: "tools/call",
		params: { name, arguments: args },
	};
}

describe("ops operation MCP adapter", () => {
	test("publishes registry metadata for every ops tool", () => {
		expect(opsTools).toHaveLength(11);
		expect(isOpsToolName("listmonk_ops_preflight")).toBe(true);
		expect(isOpsToolName("listmonk_ops_preflight_extra")).toBe(false);

		const preflight = opsTools.find(
			(tool) => tool.name === "listmonk_ops_preflight",
		);
		expect(preflight?.title).toBe("Run campaign preflight");
		expect(preflight?.inputSchema.required).toEqual(["campaign_id"]);
		expect(preflight?.outputSchema?.type).toBe("object");
		expect(preflight?.annotations).toMatchObject({
		readOnlyHint: true,
		destructiveHint: false,
	});

		const guard = opsTools.find(
			(tool) => tool.name === "listmonk_ops_deliverability_guard",
		);
		expect(guard?.annotations).toMatchObject({
			destructiveHint: true,
			idempotentHint: true,
		});
		expect(guard?.inputSchema.required).toEqual(["campaign_id", "confirm"]);
		expect(guard?.inputSchema.properties?.confirm).toMatchObject({
			type: "boolean",
			const: true,
		});
	});

	test("invokes the shared preflight and returns structured output", async () => {
		const client = {
			campaign: {
				preview: async () => ({ data: '<p>Campaign</p><a href="https://newsletter.test/subscription/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000">Leave list</a>' }),
				getById: async () => ({
					data: {
						id: 42,
						name: "Welcome",
						updated_at: "2026-01-01T00:00:00Z",
						status: "draft",
						subject: "Hello",
						body: "Unsubscribe",
						lists: [{ id: 7 }],
					},
				}),
			},
			list: {
				getById: async () => ({
					data: { id: 7, name: "Audience", subscriber_count: 10 },
				}),
			},
			template: {
				getById: async () => ({ data: { id: 3 } }),
			},
		} as unknown as ListmonkClient;

		const result = await handleOpsTools(
			request("listmonk_ops_preflight", { campaign_id: "42" }),
			client,
		);

		expect(result.isError).toBeFalsy();
		expect(result.structuredContent?.campaignId).toBe(42);
		expect(expectTextContent(result)).toContain('"campaignId": 42');
	});

	test("returns shared input and unknown-tool errors", async () => {
		const invalid = await handleOpsTools(
			request("listmonk_ops_deliverability_guard", {
				campaign_id: 42,
				bounce_threshold: null,
			}),
			{} as ListmonkClient,
		);
		expect(invalid.isError).toBe(true);
		expect(expectTextContent(invalid)).toContain(
			"Missing required parameter: bounce_threshold",
		);

		const unknown = await handleOpsTools(
			request("listmonk_ops_unknown"),
			{} as ListmonkClient,
		);
		expect(unknown.isError).toBe(true);
		expect(expectTextContent(unknown)).toContain(
			"Unknown tool: listmonk_ops_unknown",
		);
	});
});

test("campaign review is an unconfirmed read-only tool returning shared structured evidence", async () => {
  const client = {
   campaign: {
    getById: async () => ({ data: { id: 42, uuid: "review-uuid", updated_at: "r1", subject: "Hello", body: "Body", status: "draft", lists: [{ id: 7 }] } }),
    preview: async () => ({ data: "<p>Review</p>" }),
   },
   list: { getById: async () => ({ data: { id: 7, name: "Audience", subscriber_count: 10 } }) },
  } as unknown as ListmonkClient;
  const tool = opsTools.find((entry) => entry.name === "listmonk_ops_campaign_review");
  expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
  expect(tool?.inputSchema.required).toEqual(["campaign_id"]);
  const result = await handleOpsTools(request("listmonk_ops_campaign_review", { campaign_id: 42 }), client);
  expect(result.isError).not.toBe(true);
  expect(result.structuredContent).toMatchObject({ snapshot: { version: 1, campaign_id: 42 }, preview: { trusted: false }, comparison: { compared: false } });
 });
test("campaign review reports a deleted target list as a warning instead of a tool error", async () => {
	// Listmonk 6.2 keeps a deleted target list's name with a null ID.
	const client = {
		campaign: {
			getById: async () => ({ data: { id: 42, uuid: "review-uuid", updated_at: "r1", subject: "Hello", body: "Body", status: "draft", lists: [{ id: 7 }, { id: null, name: "Retired list" }] } }),
			preview: async () => ({ data: "<p>Review</p>" }),
		},
		list: { getById: async () => ({ data: { id: 7, name: "Audience", subscriber_count: 10 } }) },
	} as unknown as ListmonkClient;
	const result = await handleOpsTools(request("listmonk_ops_campaign_review", { campaign_id: 42 }), client);
	expect(result.isError).not.toBe(true);
	const review = result.structuredContent as {
		snapshot: { lists: unknown[] };
		preflight: { checks: unknown[] };
	};
	expect(review.snapshot.lists).toEqual([{ id: 7, name: "Audience", subscriber_count: 10 }]);
	expect(review.preflight.checks).toContainEqual({
		id: "review_deleted_list",
		level: "warn",
		message: 'Target list "Retired list" was deleted and is excluded from the audience estimate',
	});
});
test("health MCP is read-only, structured and does not consult the remote client", async () => {
	const handler = createOpsToolsHandler({
		sequenceSource: { kind: "postgres", databaseUrl: "not-a-postgres-url" },
		webhookSource: { kind: "conflict" },
	});
	const client = new Proxy({}, { get() { throw new Error("Remote access forbidden"); } }) as ListmonkClient;
	const result = await handler(request("listmonk_ops_health", { at: "2026-11-07T00:00:00Z" }), client);
	expect(result.isError).toBeFalsy();
	expect(result.structuredContent).toMatchObject({
		severity: "unknown",
		check_passed: false,
		complete: false,
	});
	expect(opsTools.find((tool) => tool.name === "listmonk_ops_health")?.annotations).toMatchObject(
		{ readOnlyHint: true, destructiveHint: false, openWorldHint: false },
	);
});
