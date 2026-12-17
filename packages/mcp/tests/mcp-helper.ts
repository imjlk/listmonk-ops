import { createListmonkMCPServer } from "../src/server.js";
import type { CallToolRequest, CallToolResult } from "../src/types/mcp.js";
import {
	buildTestEmail,
	buildTestName,
	createTestClient,
	TEST_CONFIG,
} from "./setup.js";
import { type FixtureTracker, trackFixtures } from "./support/fixtures.js";
import { textContent } from "./support/tool-result.js";

const MCP_TEST_VERBOSE = process.env.MCP_TEST_VERBOSE === "1";

/**
 * MCP Test Client - simulates how an MCP client would call tools
 */
export class MCPTestClient {
	private server: ReturnType<typeof createListmonkMCPServer>;

	constructor() {
		this.server = createListmonkMCPServer({
			baseUrl: TEST_CONFIG.baseUrl,
			username: TEST_CONFIG.username,
			password: TEST_CONFIG.password,
			apiToken: TEST_CONFIG.apiToken,
		});
	}

	/**
	 * Call an MCP tool with given arguments
	 */
	async callTool(
		toolName: string,
		args: Record<string, unknown> = {},
	): Promise<CallToolResult> {
		const request: CallToolRequest = {
			method: "tools/call",
			params: {
				name: toolName,
				arguments: args,
			},
		};

		try {
			const result = await this.server.callTool(request);
			if (MCP_TEST_VERBOSE) {
				console.log(
					`🔧 Tool ${toolName} result:`,
					JSON.stringify(result, null, 2),
				);
			}
			return result;
		} catch (error) {
			console.error(`❌ Tool ${toolName} error:`, error);
			return {
				content: [{ type: "text", text: `Error calling tool: ${error}` }],
				isError: true,
			};
		}
	}

	/**
	 * List available tools
	 */
	async listTools() {
		try {
			const request = {
				method: "tools/list" as const,
			};
			const result = await this.server.listTools(request);
			console.log(`📋 Available tools: ${result.tools?.length || 0}`);
			return result;
		} catch (error) {
			console.error(`❌ Error listing tools:`, error);
			throw error;
		}
	}

	/**
	 * Get server info
	 */
	async getServerInfo() {
		return {
			name: "listmonk-mcp-server",
			version: "0.1.0",
		};
	}
}

/**
 * Test utilities for MCP operations. The fixtures that the create helpers
 * make are tracked for deletion.
 */
export class MCPTestUtils {
	constructor(
		private client: MCPTestClient,
		private fixtures: FixtureTracker,
	) {}

	/**
	 * Assert that a tool call was successful
	 */
	assertSuccess<T = unknown>(result: CallToolResult, message?: string): T {
		if (result.isError) {
			const errorText = textContent(result) || "Unknown error";
			throw new Error(message ? `${message}: ${errorText}` : errorText);
		}

		const contentText = textContent(result);
		if (!contentText) {
			throw new Error("No content in successful result");
		}

		try {
			return JSON.parse(contentText);
		} catch {
			// Return as string if not JSON
			return contentText as T;
		}
	}

	/**
	 * Assert that a tool call failed with expected error
	 */
	assertError(result: CallToolResult, expectedMessage?: string): string {
		if (!result.isError) {
			throw new Error("Expected error but got success");
		}

		const errorText = textContent(result) || "";
		if (expectedMessage && !errorText.includes(expectedMessage)) {
			throw new Error(
				`Expected error message to contain "${expectedMessage}" but got: ${errorText}`,
			);
		}

		return errorText;
	}

	/**
	 * Create a test list
	 */
	async createTestList(name?: string) {
		const result = await this.client.callTool("listmonk_create_list", {
			name: name || buildTestName("list"),
			type: "private",
			description: "Managed by MCP E2E tests",
		});
		const output = this.assertSuccess(result, "Failed to create test list") as {
			list?: unknown;
		};
		// The create result wraps the list record with a created flag.
		const list = (output.list ?? output) as Record<string, unknown>;
		this.fixtures.track("list", list.id);
		return list;
	}

	/**
	 * Create a test subscriber
	 */
	async createTestSubscriber(email?: string, name?: string) {
		const result = await this.client.callTool("listmonk_create_subscriber", {
			email: email || buildTestEmail("subscriber"),
			name: name || buildTestName("subscriber"),
			status: "enabled",
		});
		const output = this.assertSuccess(
			result,
			"Failed to create test subscriber",
		) as {
			subscriber?: unknown;
		};
		// The create result wraps the subscriber record with a created flag.
		const subscriber = (output.subscriber ?? output) as Record<string, unknown>;
		this.fixtures.track("subscriber", subscriber.id);
		return subscriber;
	}

	/**
	 * Create a test template
	 */
	async createTestTemplate(name?: string) {
		const result = await this.client.callTool("listmonk_create_template", {
			name: name || buildTestName("template"),
			body: "<h1>Test Template</h1><p>This is a test template created by E2E tests.</p>",
			type: "campaign",
			subject: "Test Template Subject",
		});

		const output = this.assertSuccess(
			result,
			"Failed to create test template",
		) as {
			template?: unknown;
		};
		// The create result wraps the template record with a created flag.
		const template = (output.template ?? output) as Record<string, unknown>;
		this.fixtures.track("template", template.id);
		return template;
	}

	/**
	 * Wait for a condition to be true
	 */
	async waitFor(
		condition: () => Promise<boolean>,
		timeout: number = 10000,
		interval: number = 500,
	): Promise<void> {
		const start = Date.now();

		while (Date.now() - start < timeout) {
			if (await condition()) {
				return;
			}
			await new Promise((resolve) => setTimeout(resolve, interval));
		}

		throw new Error(`Condition not met within ${timeout}ms`);
	}
}

/**
 * Create a test client and utils. The fixtures that the utils create, and
 * those a test passes to `fixtures.track`, are deleted after the tests of the
 * describe block (or file) that calls this.
 */
export function createMCPTestSuite() {
	const client = new MCPTestClient();
	const fixtures = trackFixtures(createTestClient());
	const utils = new MCPTestUtils(client, fixtures);

	return { client, utils, fixtures };
}
