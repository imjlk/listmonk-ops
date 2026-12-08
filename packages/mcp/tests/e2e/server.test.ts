import { describe, expect, test } from "bun:test";
import { createMCPTestSuite } from "../mcp-helper.js";
import { buildTestName } from "../setup.js";
import { expectTextContent } from "../support/tool-result.js";

type ListPage = {
	results: Array<{ id: number }>;
	total: number;
	page: number;
	per_page: number;
};

describe("MCP Server Integration", () => {
	const { client, utils } = createMCPTestSuite();

	test("should list all available tools", async () => {
		const tools = await client.listTools();

		expect(tools).toBeDefined();
		expect(Array.isArray(tools.tools)).toBe(true);
		expect(tools.tools.length).toBeGreaterThan(0);

		// Check for key tool categories
		const toolNames = (tools.tools as Array<{ name: string }>).map(
			(tool) => tool.name,
		);

		// Lists tools
		expect(toolNames).toContain("listmonk_get_lists");
		expect(toolNames).toContain("listmonk_create_list");
		expect(toolNames).toContain("listmonk_update_list");
		expect(toolNames).toContain("listmonk_delete_list");

		// Campaign tools
		expect(toolNames).toContain("listmonk_get_campaigns");
		expect(toolNames).toContain("listmonk_create_campaign");
		expect(toolNames).toContain("listmonk_delete_campaign");

		// Subscriber tools
		expect(toolNames).toContain("listmonk_get_subscribers");
		expect(toolNames).toContain("listmonk_create_subscriber");
		expect(toolNames).toContain("listmonk_update_subscriber");
		expect(toolNames).toContain("listmonk_delete_subscriber");
		expect(toolNames).toContain("listmonk_blocklist_subscribers");
		expect(toolNames).toContain("listmonk_send_optin");
		expect(toolNames).not.toContain("listmonk_delete_subscribers_by_query");
		expect(toolNames).not.toContain("listmonk_blocklist_subscribers_by_query");
		expect(toolNames).not.toContain("listmonk_send_subscriber_optin");

		// Template tools
		expect(toolNames).toContain("listmonk_get_templates");
		expect(toolNames).toContain("listmonk_create_template");
		expect(toolNames).toContain("listmonk_update_template");
		expect(toolNames).toContain("listmonk_delete_template");
		expect(toolNames).toContain("listmonk_set_default_template");

		// Settings tools
		expect(toolNames).toContain("listmonk_health_check");
		expect(toolNames).toContain("listmonk_get_settings");
		expect(toolNames).not.toContain("listmonk_update_settings");
		expect(toolNames).toContain("listmonk_get_dashboard_counts");
		expect(toolNames).toContain("listmonk_get_dashboard_charts");
		expect(toolNames).toContain("listmonk_get_logs");
		expect(toolNames).toContain("listmonk_reload_app");

		// Agent discovery and readiness tools
		expect(toolNames).toContain("listmonk_schema_search");
		expect(toolNames).toContain("listmonk_schema_describe");
		expect(toolNames).toContain("listmonk_list_playbooks");
		expect(toolNames).toContain("listmonk_playbook_get");
		expect(toolNames).toContain("listmonk_capabilities");
		expect(toolNames).toContain("listmonk_prime");
		expect(toolNames).toContain("listmonk_status");

		// Media tools
		expect(toolNames).toContain("listmonk_get_media");
		expect(toolNames).toContain("listmonk_get_media_file");
		expect(toolNames).toContain("listmonk_delete_media");

		// Bounce tools
		expect(toolNames).toContain("listmonk_get_bounces");
		expect(toolNames).toContain("listmonk_delete_bounce");
		expect(toolNames).toContain("listmonk_prune_bounces");

			// Transactional tools
			expect(toolNames).toContain("listmonk_send_transactional");
			expect(toolNames).toContain("listmonk_transactional_records");
			expect(toolNames).toContain("listmonk_reconcile_transactional");
			expect(toolNames).not.toContain("listmonk_get_transactional_message");

		// Ops tools
		expect(toolNames).toContain("listmonk_ops_preflight");
		expect(toolNames).toContain("listmonk_ops_deliverability_guard");
		expect(toolNames).toContain("listmonk_ops_subscriber_hygiene");
		expect(toolNames).toContain("listmonk_ops_segment_drift");
		expect(toolNames).toContain("listmonk_ops_template_registry_sync");
		expect(toolNames).toContain("listmonk_ops_template_registry_history");
		expect(toolNames).toContain("listmonk_ops_template_registry_promote");
		expect(toolNames).toContain("listmonk_ops_template_registry_rollback");
		expect(toolNames).toContain("listmonk_ops_daily_digest");

		// A/B test tools
		expect(toolNames).toContain("listmonk_abtest_list");
		expect(toolNames).toContain("listmonk_abtest_get");
		expect(toolNames).toContain("listmonk_abtest_create");
		expect(toolNames).toContain("listmonk_abtest_analyze");
		expect(toolNames).toContain("listmonk_abtest_launch");
		expect(toolNames).toContain("listmonk_abtest_stop");
		expect(toolNames).toContain("listmonk_abtest_delete");
		expect(toolNames).toContain("listmonk_abtest_recommend_sample_size");
		expect(toolNames).toContain("listmonk_abtest_deploy_winner");
	});

	test("should expose health and dashboard tools", async () => {
		const healthResult = await client.callTool("listmonk_health_check", {});
		const health = utils.assertSuccess<boolean>(
			healthResult,
			"Health check tool failed",
		);
		expect(health).toBe(true);

		const countsResult = await client.callTool(
			"listmonk_get_dashboard_counts",
			{},
		);
		const counts = utils.assertSuccess<Record<string, unknown>>(
			countsResult,
			"Dashboard counts tool failed",
		);
		expect(counts).toBeDefined();
		expect(typeof counts).toBe("object");
	});

	test("should provide server information", async () => {
		const info = await client.getServerInfo();

		expect(info).toHaveProperty("name");
		expect(info).toHaveProperty("version");
		expect(info.name).toBe("listmonk-mcp-server");
	});

	test("should handle unknown tool calls", async () => {
		const result = await client.callTool("non_existent_tool", {});

		utils.assertError(result, "Unknown tool");
	});

	test("should handle malformed requests", async () => {
		// Test with missing arguments object
		const result = await client.callTool("listmonk_get_lists");

		// Should still work (arguments are optional for this tool)
		utils.assertSuccess(result, "Failed to handle request without arguments");
	});

		test("should maintain client state across calls", async () => {
			// Create a list
			const listName = buildTestName("state-list");
		const createResult = await client.callTool("listmonk_create_list", {
			name: listName,
			type: "private",
		});

		const createdList = utils.assertSuccess<{
			list?: { id?: number };
		}>(createResult, "Failed to create list");
		const listId = createdList.list?.id ?? 0;
		expect(listId).toBeGreaterThan(0);

		// Update it
		const updateResult = await client.callTool("listmonk_update_list", {
			id: listId.toString(),
			name: `${listName}-updated`,
			confirm: true,
		});

		utils.assertSuccess(updateResult, "Failed to update list");

		// Get it and verify the update persisted
		const getResult = await client.callTool("listmonk_get_list", {
			id: listId.toString(),
		});

		const updatedList = utils.assertSuccess<{ name?: string }>(
			getResult,
			"Failed to get updated list",
		);
		expect(updatedList.name).toBe(`${listName}-updated`);

		// Clean up
		await client.callTool("listmonk_delete_list", {
			id: listId.toString(),
			confirm: true,
		});
	});

	test("should handle concurrent requests", async () => {
		// Make multiple concurrent requests
		const promises = [
			client.callTool("listmonk_get_lists", { page: 1, per_page: 5 }),
			client.callTool("listmonk_get_campaigns", { page: 1, per_page: 5 }),
			client.callTool("listmonk_get_subscribers", { page: 1, per_page: 5 }),
			client.callTool("listmonk_get_templates", { page: 1, per_page: 5 }),
		];

		const results = await Promise.all(promises);

		// All requests should succeed
		for (const result of results) {
			utils.assertSuccess(result, "Concurrent request failed");
		}
	});

	test("should validate required parameters", async () => {
		// Test various tools with missing required parameters
		const testCases = [
			{
				tool: "listmonk_get_list",
				args: {},
				expectedError: "Missing required parameter: id",
			},
			{
				tool: "listmonk_create_list",
				args: {},
				expectedError: "Missing required parameter: name",
			},
			{
				tool: "listmonk_create_subscriber",
				args: { name: "Test" },
				expectedError: "Missing required parameter: email",
			},
			{
				tool: "listmonk_create_campaign",
				args: { name: "Test" },
				expectedError: "Missing required parameter",
			},
		];

		for (const testCase of testCases) {
			const result = await client.callTool(testCase.tool, testCase.args);
			utils.assertError(result, testCase.expectedError);
		}
	});

	test("should handle pagination properly", async () => {
		// Test pagination with lists
		const page1Result = await client.callTool("listmonk_get_lists", {
			page: 1,
			per_page: 1,
		});

		const page1Data = utils.assertSuccess<ListPage>(
			page1Result,
			"Failed to get page 1",
		);
		expect(page1Data).toHaveProperty("results");
		expect(page1Data).toHaveProperty("total");
		expect(page1Data).toHaveProperty("page");
		expect(page1Data).toHaveProperty("per_page");

		if (page1Data.total > 1) {
			const page2Result = await client.callTool("listmonk_get_lists", {
				page: 2,
				per_page: 1,
			});

			const page2Data = utils.assertSuccess<ListPage>(
				page2Result,
				"Failed to get page 2",
			);
			expect(page2Data.page).toBe(2);

			// Results should be different (assuming we have more than 1 list)
			if (page1Data.results.length > 0 && page2Data.results.length > 0) {
				expect(page1Data.results[0]?.id).not.toBe(page2Data.results[0]?.id);
			}
		}
	});

	test("should handle API errors gracefully", async () => {
		// Try to get a non-existent resource
		const result = await client.callTool("listmonk_get_list", {
			id: "999999", // Assuming this ID doesn't exist
		});

		// Just verify it returns an error (message format doesn't matter)
		expect(result.isError).toBe(true);
		expect(result.content).toBeDefined();
		expect(result.content.length).toBeGreaterThan(0);
		expect(expectTextContent(result)).toContain("Error:");
	});
});
