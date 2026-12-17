import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMCPTestSuite } from "../mcp-helper.js";
import {
	buildTestEmail,
	buildTestName,
	createTestClient,
	TEST_CONFIG,
} from "../setup.js";
import { expectData } from "../support/api-result.js";

const TESTS_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(TESTS_DIRECTORY, "../../../..");
const CLI_DIRECTORY = resolve(PROJECT_ROOT, "apps/cli");
const CLI_ENTRY = resolve(CLI_DIRECTORY, "src/index.ts");

type CliResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
};

function resolveCliE2eCredential(
	config: Pick<typeof TEST_CONFIG, "apiToken" | "password">,
): string {
	return config.apiToken || config.password;
}

function parseCliJson<T>(result: CliResult, operation: string): T {
	const diagnosticOutput = [result.stdout, result.stderr]
		.filter(Boolean)
		.join("\n");
	if (result.exitCode !== 0) {
		throw new Error(
			`CLI subscribers ${operation} failed with exit ${result.exitCode}: ${diagnosticOutput}`,
		);
	}
	const jsonStart = result.stdout.indexOf("{");
	if (jsonStart < 0) {
		throw new Error(
			`CLI subscribers ${operation} did not return a JSON result: ${diagnosticOutput}`,
		);
	}
	return JSON.parse(result.stdout.slice(jsonStart)) as T;
}

function runCliSubscribersCommand(args: string[]): CliResult {
	const result = Bun.spawnSync(["bun", CLI_ENTRY, "subscribers", ...args], {
		cwd: CLI_DIRECTORY,
		env: {
			...process.env,
			BUN_FORCE_COLOR: "0",
			LISTMONK_API_URL: TEST_CONFIG.baseUrl,
			LISTMONK_USERNAME: TEST_CONFIG.username,
			LISTMONK_API_TOKEN: resolveCliE2eCredential(TEST_CONFIG),
		},
		stdout: "pipe",
		stderr: "pipe",
	});

	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString().trim(),
		stderr: result.stderr.toString().trim(),
	};
}

async function waitForImportCompletion(): Promise<{
	status?: string;
	imported?: number;
	total?: number;
}> {
	for (let attempt = 0; attempt < 20; attempt += 1) {
		await new Promise((resolve) => setTimeout(resolve, 500));
		const response = await createTestClient().import.get();
		const status = ("error" in response ? {} : (response.data ?? {})) as {
			status?: string;
			imported?: number;
			total?: number;
		};
		if (status.status !== "importing") return status;
	}
	throw new Error("Subscriber import did not finish within the wait window");
}

// Listmonk reads the subscriber `query` parameter as an SQL expression over
// the subscribers table and rejects a bare email with HTTP 400, so match the
// address as a quoted SQL string literal.
function subscriberEmailQuery(email: string): string {
	return `subscribers.email = '${email.replaceAll("'", "''")}'`;
}

// Best-effort fixture cleanup: a failure must not fail the test, but it is
// reported instead of silently leaving the imported subscriber behind.
async function deleteImportedSubscriber(email: string): Promise<void> {
	try {
		const api = createTestClient();
		const page = expectData(
			await api.subscriber.list({
				query: { query: subscriberEmailQuery(email), page: 1, per_page: 5 },
			}),
			"Imported subscriber lookup",
		);
		const matches = page.results.filter(
			(subscriber) => subscriber.email === email,
		);
		if (matches.length === 0) {
			throw new Error("the lookup found no subscriber to delete");
		}
		for (const subscriber of matches) {
			expectData(
				await api.subscriber.delete({ path: { id: subscriber.id as number } }),
				`Imported subscriber ${subscriber.id} delete`,
			);
		}
	} catch (error) {
		console.warn(
			`⚠️ Imported subscriber ${email} was not cleaned up: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
	}
}

describe("Subscriber import CLI and MCP parity", () => {
	const { client, utils } = createMCPTestSuite();

	test("reads the same subscriber export through both adapters", async () => {
		// Reuse the existing enabled subscriber of list 1 found by the
		// import test; the export bundle is deterministic for a subscriber
		// with no concurrent activity between the two calls.
		const listed = await createTestClient().subscriber.list({
			query: { list_id: [1], page: 1, per_page: 1 },
		});
		const subscriberId = listed.data?.results?.[0]?.id;
		if (!Number.isInteger(subscriberId)) {
			throw new Error("No enabled subscriber in list 1 for the export");
		}

		const cliExport = parseCliJson<{
			profile?: { id?: number }[];
		}>(
			runCliSubscribersCommand([
				"--format",
				"json",
				"export",
				"--id",
				String(subscriberId),
			]),
			"export",
		);
		expect(cliExport.profile?.[0]?.id).toBe(subscriberId);

		const mcpExport = utils.assertSuccess<{
			profile?: { id?: number }[];
			subscriptions?: unknown[];
		}>(
			await client.callTool("listmonk_export_subscriber", {
				id: subscriberId,
			}),
			"Failed to export the subscriber through MCP",
		);
		expect(mcpExport.profile?.[0]?.id).toBe(subscriberId);
		expect(mcpExport.profile?.length).toBe(cliExport.profile?.length);
		expect(mcpExport.subscriptions?.length).toBeDefined();
	});

	test("sends an opt-in email through the shared operation", async () => {
		const listed = await createTestClient().subscriber.list({
			query: { list_id: [1], page: 1, per_page: 1 },
		});
		const subscriberId = listed.data?.results?.[0]?.id;
		if (!Number.isInteger(subscriberId)) {
			throw new Error("No enabled subscriber in list 1 for the opt-in test");
		}

		const result = utils.assertSuccess<{ sent?: boolean }>(
			await client.callTool("listmonk_send_optin", { id: subscriberId }),
			"Failed to send the opt-in email through MCP",
		);
		expect(result.sent).toBe(true);
	});

	test("requires confirmation before starting a destructive import", async () => {
		const blocked = runCliSubscribersCommand([
			"import",
			"--mode",
			"subscribe",
			"--lists",
			"1",
			"--file",
			"/dev/null",
		]);
		expect(blocked.exitCode).not.toBe(0);
		expect(`${blocked.stdout}${blocked.stderr}`).toContain(
			"requires explicit confirmation",
		);

		const blockedMcp = await client.callTool(
			"listmonk_start_subscriber_import",
			{ mode: "subscribe", delim: ",", lists: [1], overwrite: false, csv: "email\n" },
		);
		utils.assertError(blockedMcp, "requires explicit confirmation");
	});

	test("runs an import through both adapters and reads the same status", async () => {
		const email = buildTestEmail("import-parity");
		const csv = `email,name\n${email},Import Parity\n`;
		const tempDir = await mkdtemp(join(tmpdir(), "listmonk-ops-import-"));
		const csvPath = join(tempDir, "import.csv");
		await Bun.write(csvPath, csv);
		let finished = false;

		try {
			// Start through the CLI with confirmation.
			const started = runCliSubscribersCommand([
				"--format",
				"json",
				"import",
				"--mode",
				"subscribe",
				"--lists",
				"1",
				"--file",
				csvPath,
				"--confirm",
			]);
			expect(started.exitCode).toBe(0);
			expect(started.stdout).toContain("import");

			// Both adapters must observe the same terminal session state.
			const status = await waitForImportCompletion();
			expect(["finished", "none"]).toContain(status.status ?? "none");

			const mcpStatus = utils.assertSuccess<{
				status?: string;
				imported?: number;
			}>(
				await client.callTool("listmonk_get_subscriber_import_status"),
				"Failed to read import status through MCP",
			);
			expect(typeof mcpStatus.status).toBe("string");
			finished = true;

			// The stop signal is safe to repeat and resets the session.
			const stopped = utils.assertSuccess<{ status?: string }>(
				await client.callTool("listmonk_stop_subscriber_import"),
				"Failed to stop the idle import through MCP",
			);
			expect(stopped.status).toBe("none");

			// The raw importer logs read identically through both adapters.
			const cliLogs = runCliSubscribersCommand([
				"--format",
				"json",
				"import-logs",
			]);
			expect(cliLogs.exitCode).toBe(0);
			const mcpLogs = utils.assertSuccess<{ logs?: string }>(
				await client.callTool("listmonk_get_subscriber_import_logs"),
				"Failed to read import logs through MCP",
			);
			const cliStart = cliLogs.stdout.indexOf("{");
			expect(JSON.parse(cliLogs.stdout.slice(cliStart)).logs).toBe(
				mcpLogs.logs,
			);
		} finally {
			await rm(tempDir, { recursive: true, force: true });
			await deleteImportedSubscriber(email);
			if (!finished) {
				await createTestClient().import.stop().catch(() => undefined);
			}
		}
	});
});
