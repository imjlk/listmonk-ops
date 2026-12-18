import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createListmonkMCPServer } from "../../src/server";
import type { CallToolResult } from "../../src/types/mcp";
import { TEST_CONFIG } from "../setup";
import { textContent } from "../support/tool-result";

const directory = await mkdtemp(
	join(tmpdir(), "listmonk-ops-provider-parity-"),
);
const configPath = join(directory, "providers.json");
const projectRoot = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../..",
);
const cliEntry = resolve(projectRoot, "apps/cli/src/index.ts");

await writeFile(
	configPath,
	JSON.stringify({
		schema_version: 1,
		profiles: [
			{
				id: "local-mailpit",
				kind: "smtp",
				messenger: "email",
				sending_domain: "example.com",
				from_email: "listmonk@example.com",
				smtp_hosts: ["mailpit"],
				webhook_source: "mailpit",
			},
		],
	}),
	"utf8",
);

const NATIVE_BOUNCE_SOURCES = ["ses", "sendgrid", "azure"] as const;
const nativeBounceConfigPath = join(directory, "native-bounce-providers.json");
// setup.ts's `setDefaultTimeout` applies only in the first test file that
// imports it, so a test here that needs more than Bun's 5 s says so.
const TEST_TIMEOUT_MS = 30_000;

await writeFile(
	nativeBounceConfigPath,
	JSON.stringify({
		schema_version: 1,
		profiles: NATIVE_BOUNCE_SOURCES.map((source) => ({
			id: `local-${source}-bounces`,
			kind: "smtp",
			messenger: "email",
			sending_domain: "example.com",
			smtp_hosts: ["mailpit"],
			webhook_source: source,
		})),
	}),
	"utf8",
);

function credential(): string {
	return TEST_CONFIG.apiToken || TEST_CONFIG.password;
}

function parseCliResult<T>(result: Bun.ReadableSyncSubprocess): T {
	const stdout = result.stdout.toString().trim();
	const stderr = result.stderr.toString().trim();
	if (result.exitCode !== 0) {
		throw new Error(
			`Provider CLI failed with exit ${result.exitCode}: ${stdout}\n${stderr}`,
		);
	}
	const start = stdout.indexOf("{");
	if (start < 0) {
		throw new Error(
			`Provider CLI returned no JSON object: ${stdout}\n${stderr}`,
		);
	}
	return JSON.parse(stdout.slice(start)) as T;
}

function parseMcpResult<T>(result: CallToolResult): T {
	if (result.isError) {
		throw new Error(textContent(result) ?? "Provider MCP call failed");
	}
	return result.structuredContent as T;
}

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

describe("Provider CLI and MCP parity", () => {
	test("shares configured profiles and local Listmonk SMTP inspection", async () => {
		const previousPath = process.env.LISTMONK_OPS_PROVIDER_CONFIG;
		process.env.LISTMONK_OPS_PROVIDER_CONFIG = configPath;
		try {
			const cliList = parseCliResult<{
				configured: boolean;
				profiles: Array<Record<string, unknown>>;
			}>(
				Bun.spawnSync(
					[
						"bun",
						cliEntry,
						"--format",
						"json",
						"providers",
						"list",
					],
					{
						cwd: projectRoot,
						env: {
							...process.env,
							BUN_FORCE_COLOR: "0",
							LISTMONK_OPS_PROVIDER_CONFIG: configPath,
						},
						stdout: "pipe",
						stderr: "pipe",
					},
				),
			);
			const cliStatus = parseCliResult<{
				provider: Record<string, unknown>;
				listmonk?: Record<string, unknown>;
				checks: Array<{ id: string; status: string }>;
			}>(
				Bun.spawnSync(
					[
						"bun",
						cliEntry,
						"--format",
						"json",
						"providers",
						"status",
						"--provider-id",
						"local-mailpit",
					],
					{
						cwd: projectRoot,
						env: {
							...process.env,
							BUN_FORCE_COLOR: "0",
							LISTMONK_API_URL: TEST_CONFIG.baseUrl,
							LISTMONK_USERNAME: TEST_CONFIG.username,
							LISTMONK_API_TOKEN: credential(),
							LISTMONK_OPS_PROVIDER_CONFIG: configPath,
						},
						stdout: "pipe",
						stderr: "pipe",
					},
				),
			);

			const server = createListmonkMCPServer({
				baseUrl: TEST_CONFIG.baseUrl,
				username: TEST_CONFIG.username,
				password: TEST_CONFIG.password,
				apiToken: TEST_CONFIG.apiToken,
				auditStorePath: join(directory, "audit.json"),
			});
			const mcpList = parseMcpResult<typeof cliList>(
				await server.callTool({
					method: "tools/call",
					params: {
						name: "listmonk_providers_list",
						arguments: {},
					},
				}),
			);
			const mcpStatus = parseMcpResult<typeof cliStatus>(
				await server.callTool({
					method: "tools/call",
					params: {
						name: "listmonk_providers_status",
						arguments: { provider_id: "local-mailpit" },
					},
				}),
			);

			expect(mcpList).toEqual(cliList);
			expect(mcpStatus.provider).toEqual(cliStatus.provider);
			expect(mcpStatus.listmonk).toEqual(cliStatus.listmonk);
			expect(mcpStatus.checks).toEqual(cliStatus.checks);
			expect(mcpStatus.listmonk).toMatchObject({
				smtp_configured: true,
				smtp_enabled: true,
			});
		} finally {
			if (previousPath === undefined) {
				delete process.env.LISTMONK_OPS_PROVIDER_CONFIG;
			} else {
				process.env.LISTMONK_OPS_PROVIDER_CONFIG = previousPath;
			}
		}
	});

	test.each([...NATIVE_BOUNCE_SOURCES])(
		"reads the native %s bounce switch of the running Listmonk release",
		async (source) => {
			const previousPath = process.env.LISTMONK_OPS_PROVIDER_CONFIG;
			process.env.LISTMONK_OPS_PROVIDER_CONFIG = nativeBounceConfigPath;
			try {
				const server = createListmonkMCPServer({
					baseUrl: TEST_CONFIG.baseUrl,
					username: TEST_CONFIG.username,
					password: TEST_CONFIG.password,
					apiToken: TEST_CONFIG.apiToken,
					auditStorePath: join(directory, `native-bounce-${source}-audit.json`),
				});
				const providerId = `local-${source}-bounces`;
				type Status = {
					listmonk?: Record<string, unknown>;
					checks: Array<{ id: string; status: string }>;
				};
				const cliStatus = parseCliResult<Status>(
					Bun.spawnSync(
						[
							"bun",
							cliEntry,
							"--format",
							"json",
							"providers",
							"status",
							"--provider-id",
							providerId,
						],
						{
							cwd: projectRoot,
							env: {
								...process.env,
								BUN_FORCE_COLOR: "0",
								LISTMONK_API_URL: TEST_CONFIG.baseUrl,
								LISTMONK_USERNAME: TEST_CONFIG.username,
								LISTMONK_API_TOKEN: credential(),
								LISTMONK_OPS_PROVIDER_CONFIG: nativeBounceConfigPath,
							},
							stdout: "pipe",
							stderr: "pipe",
						},
					),
				);
				const mcpStatus = parseMcpResult<Status>(
					await server.callTool({
						method: "tools/call",
						params: {
							name: "listmonk_providers_status",
							arguments: { provider_id: providerId },
						},
					}),
				);

				expect(mcpStatus.listmonk).toEqual(cliStatus.listmonk);
				expect(mcpStatus.checks).toEqual(cliStatus.checks);
				// Listmonk 6.2 stores the SES and SendGrid switches as flat keys
				// and Listmonk 7 as objects; either way one is read.
				expect(typeof cliStatus.listmonk?.provider_bounce_enabled).toBe(
					"boolean",
				);
				const bounceCheck = cliStatus.checks.find(
					({ id }) => id === `listmonk.bounce-provider.${source}`,
				);
				expect(bounceCheck?.status).toBeOneOf(["pass", "warn", "fail"]);
			} finally {
				if (previousPath === undefined) {
					delete process.env.LISTMONK_OPS_PROVIDER_CONFIG;
				} else {
					process.env.LISTMONK_OPS_PROVIDER_CONFIG = previousPath;
				}
			}
		},
		TEST_TIMEOUT_MS,
	);
});
