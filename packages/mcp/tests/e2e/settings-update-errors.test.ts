import { describe, expect, test } from "bun:test";
import { createTestClient } from "../setup.js";
import { expectData } from "../support/api-result.js";

// setup.ts sets the default timeout only for the first E2E file Bun loads.
const TEST_TIMEOUT_MS = 30_000;

/**
 * A settings document as an update body. Listmonk masks each stored secret
 * with "•" when it reads settings and keeps the stored secret when an update
 * sends it empty, so the masks go back empty instead of as the secret.
 */
function withoutSecretMasks(value: unknown): unknown {
	if (typeof value === "string") return /^•+$/.test(value) ? "" : value;
	if (Array.isArray(value)) return value.map(withoutSecretMasks);
	if (value !== null && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value).map(([key, entry]) => [
				key,
				withoutSecretMasks(entry),
			]),
		);
	}
	return value;
}

describe("Settings update errors from the running Listmonk", () => {
	test("names the mistyped key and saves nothing", async () => {
		const client = createTestClient();
		const before = expectData(
			await client.settings.get(),
			"Read settings before the update",
		);

		// Neither release can decode a number into `app.from_email`, so it
		// refuses the update before saving anything or restarting. Listmonk 7
		// would also refuse this partial document when it validates it.
		const result = await client.settings.update({
			body: { "app.from_email": 42 },
		});

		if (!("error" in result)) {
			// Listmonk saves every key of an update, so this one reset every
			// setting it left out. Put back what can be put back before failing.
			expectData(
				await client.settings.update({
					body: withoutSecretMasks(before) as Record<string, unknown>,
				}),
				"Listmonk accepted the update, so putting the settings back",
			);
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
		expect(after).toEqual(before);
	}, TEST_TIMEOUT_MS);
});
