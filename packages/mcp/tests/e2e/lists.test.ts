import { describe, expect, test } from "bun:test";
import { createMCPTestSuite } from "../mcp-helper.js";
import { buildTestName } from "../setup.js";

describe("Lists MCP Tools", () => {
	const { client, utils, fixtures } = createMCPTestSuite();
	let testListId: number;

	test("should list all lists", async () => {
		const result = await client.callTool("listmonk_get_lists", {
			page: 1,
			per_page: 10,
		});

		const data = utils.assertSuccess<{ results?: unknown }>(
			result,
			"Failed to get lists",
		);
		expect(data).toHaveProperty("results");
		expect(Array.isArray(data.results)).toBe(true);
		expect(result.structuredContent).toEqual(data);
	});

	test("should create a new list", async () => {
		const listName = buildTestName("list");

		const result = await client.callTool("listmonk_create_list", {
			name: listName,
			type: "private",
			optin: "single",
			description: "Test list for E2E testing",
			tags: ["test", "e2e"],
		});

		const output = utils.assertSuccess<{
			list?: { id?: number; name?: string; type?: string; optin?: string };
			created?: boolean;
		}>(result, "Failed to create list");
		testListId = fixtures.track("list", output.list?.id);

		expect(output.created).toBe(true);
		expect(output.list).toHaveProperty("id");
		expect(output.list?.name).toBe(listName);
		expect(output.list?.type).toBe("private");
		expect(output.list?.optin).toBe("single");
	});

	test("should replay an identical keyed create without duplicating", async () => {
		const listName = buildTestName("keyed-list");
		const idempotencyKey = `e2e:${listName}`;
		const request = {
			name: listName,
			type: "private",
			optin: "single",
			description: "Keyed create E2E fixture",
			idempotency_key: idempotencyKey,
		};

		const first = utils.assertSuccess<{
			list?: { id?: number };
			created?: boolean;
		}>(
			await client.callTool("listmonk_create_list", request),
			"Failed to run the first keyed create",
		);
		fixtures.track("list", first.list?.id);
		expect(first.created).toBe(true);
		expect(first.list?.id).toBeGreaterThan(0);

		const retried = utils.assertSuccess<{
			list?: { id?: number };
			created?: boolean;
		}>(
			await client.callTool("listmonk_create_list", request),
			"Failed to replay the keyed create",
		);
		expect(retried.created).toBe(false);
		expect(retried.list?.id).toBe(first.list?.id);

		// A different payload under the same key is rejected.
		const conflicting = await client.callTool("listmonk_create_list", {
			...request,
			name: `${listName}-conflict`,
		});
		utils.assertError(conflicting, "different create request");
	});

	test("should get a specific list by ID", async () => {
		// First create a list
		const createdList = await utils.createTestList();
		testListId = (createdList as { id: number }).id;

		// Then get it by ID
		const result = await client.callTool("listmonk_get_list", {
			id: testListId.toString(),
		});

		const retrievedList = utils.assertSuccess<Record<string, unknown>>(
			result,
			"Failed to get list by ID",
		);

		expect(retrievedList.id).toBe(testListId);
		expect(retrievedList.name).toBe(createdList.name);
	});

	test("should update an existing list", async () => {
		// First create a list
		const createdList = await utils.createTestList();
		testListId = (createdList as { id: number }).id;

		const updatedName = buildTestName("updated-list");

		const result = await client.callTool("listmonk_update_list", {
			id: testListId.toString(),
			name: updatedName,
			description: "Updated description",
			type: "public",
			confirm: true,
		});

		utils.assertSuccess(result, "Failed to update list");
		expect(result.structuredContent).toMatchObject({
			id: testListId,
			name: updatedName,
		});

		// Verify the update
		const getResult = await client.callTool("listmonk_get_list", {
			id: testListId.toString(),
		});

		const updatedList = utils.assertSuccess<{ name?: string; type?: string }>(
			getResult,
		);
		expect(updatedList.name).toBe(updatedName);
		expect(updatedList.type).toBe("public");
	});

	test("should delete a list", async () => {
		// First create a list
		const createdList = await utils.createTestList();
		testListId = (createdList as { id: number }).id;

		// Delete it
		const result = await client.callTool("listmonk_delete_list", {
			id: testListId.toString(),
			confirm: true,
		});

		utils.assertSuccess(result, "Failed to delete list");
		fixtures.release("list", testListId);

		// Just verify the delete operation succeeded - no need to test error message format
		expect(result.isError).toBeFalsy();
		expect(result.structuredContent).toEqual({
			id: testListId,
			deleted: true,
		});
	});

	test("should reject unsupported dry-run input before deleting a list", async () => {
		const createdList = await utils.createTestList();
		const listId = (createdList as { id: number }).id;

		try {
			const result = await client.callTool("listmonk_delete_list", {
				id: listId.toString(),
				confirm: true,
				dry_run: "true",
			});

			utils.assertError(result, "Operation lists.delete does not support dry_run");

			const getResult = await client.callTool("listmonk_get_list", {
				id: listId.toString(),
			});
			expect(utils.assertSuccess<{ id: number }>(getResult).id).toBe(listId);
		} finally {
			await client.callTool("listmonk_delete_list", {
				id: listId.toString(),
				confirm: true,
			});
		}
	});

	test("should handle validation errors", async () => {
		// Test missing required fields
		const result = await client.callTool("listmonk_create_list", {
			// Missing name
			type: "private",
		});

		utils.assertError(result, "Missing required parameter: name");
	});
});
