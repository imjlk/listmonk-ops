import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestClient, TEST_CONFIG } from "../setup.js";

const PROJECT_ROOT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../..",
);
const SCRIPT = resolve(PROJECT_ROOT, "scripts/test-tx-template.ts");

function runCommand(args: string[], env: Record<string, string> = {}) {
	const result = Bun.spawnSync(["bun", SCRIPT, ...args], {
		cwd: PROJECT_ROOT,
		env: {
			...process.env,
			LISTMONK_API_URL: TEST_CONFIG.baseUrl,
			LISTMONK_USERNAME: TEST_CONFIG.username,
			LISTMONK_API_TOKEN: TEST_CONFIG.apiToken || "",
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	return {
		exitCode: result.exitCode,
		output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
	};
}

async function temporaryTemplateNames(): Promise<string[]> {
	const response = await createTestClient().template.list({
		query: { no_body: true },
	});
	if ("error" in response && response.error !== undefined) throw new Error("Template list failed");
	return (response.data?.results ?? [])
		.map((template) => template.name ?? "")
		.filter((name) => name.startsWith("listmonk-ops-tx-test-"));
}

describe("test:tx-template against the loopback stack", () => {
	test("renders sample data, reports mismatches and leaves no temporary template", async () => {
		if (!TEST_CONFIG.apiToken) throw new Error("test:tx-template requires a Listmonk API token");
		const directory = await mkdtemp(join(tmpdir(), "listmonk-ops-tx-template-"));
		try {
			const manifestPath = join(directory, "templates.json");
			await writeFile(
				manifestPath,
				JSON.stringify({
					schema_version: 1,
					templates: [{ name: "Welcome", type: "tx", subject: "Welcome", body: "<p>Hello {{ .Tx.Data.name }}</p>" }],
				}),
			);
			const good = join(directory, "good.json");
			await writeFile(good, JSON.stringify({ data: { name: "Sam" }, expect: { subject: "Welcome", html_contains: "Hello Sam" } }));
			const wrong = join(directory, "wrong.json");
			await writeFile(wrong, JSON.stringify({ data: { name: "Sam" }, expect: { subject: "Welcome", html_contains: "Hello Alex" } }));
			const before = await temporaryTemplateNames();

			const passed = runCommand(["--manifest-file", manifestPath, "--name", "Welcome", "--fixture", good]);
			expect(passed.output).toContain("PASS");
			expect(passed.exitCode).toBe(0);
			expect(passed.output).not.toContain("Hello Sam");

			const mismatched = runCommand(["--manifest-file", manifestPath, "--name", "Welcome", "--fixture", wrong]);
			expect(mismatched.exitCode).toBe(5);
			expect(mismatched.output).toContain("HTML lacks expect.html_contains[0]");
			expect(mismatched.output).not.toContain("Hello");

			const remote = runCommand(
				["--manifest-file", manifestPath, "--name", "Welcome", "--fixture", good],
				{ MAILPIT_API_URL: "http://mailpit.example.com/api/v1", LISTMONK_E2E_ALLOW_REMOTE: "1" },
			);
			expect(remote.exitCode).toBe(1);
			expect(remote.output).toContain("only the loopback");

			expect(await temporaryTemplateNames()).toEqual(before);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
});
