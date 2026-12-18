import { describe, expect, test } from "bun:test";
import { createTestClient } from "../setup.js";
import { expectData } from "../support/api-result.js";

// setup.ts sets the default timeout only for the first E2E file Bun loads.
const TEST_TIMEOUT_MS = 30_000;

describe("Settings update errors from the running Listmonk", () => {
	test("names the mistyped key and saves nothing", async () => {
		const client = createTestClient();
		const before = expectData(
			await client.settings.get(),
			"Read settings before the update",
		);

		// Neither release can decode a number into `app.from_email`, so it
		// refuses the update before saving anything or restarting.
		const result = await client.settings.update({
			body: { "app.from_email": 42 },
		});

		if (!("error" in result)) {
			throw new Error("Expected Listmonk to refuse the update");
		}
		expect(result.response?.status).toBe(400);
		const { message } = result.error as { message?: unknown };
		// Listmonk 6.2 names the key itself. Listmonk 7 answers a bare
		// "Bad Request", and the client appends what to change.
		expect(typeof message).toBe("string");
		expect(String(message)).toContain("app.from_email");

		const after = expectData(
			await client.settings.get(),
			"Read settings after the update",
		);
		expect(after["app.from_email"]).toEqual(before["app.from_email"]);
	}, TEST_TIMEOUT_MS);
});
