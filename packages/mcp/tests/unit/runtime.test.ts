import { afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	bunCommand,
	isolatedProcessOptions,
} from "../support/isolated-process.js";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LOOPBACK_RUNTIME_ARGS = [
	"--listmonk-url",
	"http://127.0.0.1:9000/api",
	"--listmonk-username",
	"api-admin",
	"--listmonk-api-token",
	"dummy-token",
	"--host",
	"127.0.0.1",
];
const runningProcesses: Bun.Subprocess[] = [];

const MCP_BIN = resolve(PACKAGE_ROOT, "bin/listmonk-mcp.js");
const isolatedHomes: string[] = [];

/** Working directory and environment of a server the developer's setup cannot reach. */
function runtimeOptions(settings: Record<string, string> = {}) {
	const home = mkdtempSync(join(tmpdir(), "listmonk-ops-mcp-runtime-home-"));
	isolatedHomes.push(home);
	return isolatedProcessOptions(home, settings);
}

function reservePort(): number {
	const server = Bun.serve({
		port: 0,
		fetch() {
			return new Response("ok");
		},
	});
	const { port } = server;
	void server.stop(true);
	if (port === undefined) {
		throw new Error("Bun.serve did not report a TCP port to reserve");
	}
	return port;
}

async function waitForHealth(url: string, timeoutMs = 5000): Promise<void> {
	const start = Date.now();

	while (Date.now() - start < timeoutMs) {
		try {
			const response = await fetch(url);
			if (response.ok) {
				return;
			}
		} catch {
			// Server not ready yet.
		}

		await Bun.sleep(100);
	}

	throw new Error(`Timed out waiting for MCP health endpoint at ${url}`);
}

afterEach(async () => {
	while (runningProcesses.length > 0) {
		const proc = runningProcesses.pop();
		if (!proc) {
			continue;
		}

		proc.kill();
		await proc.exited;
	}
	// Remove the homes only after their servers exit: Windows refuses to
	// delete a directory that a running process uses as its working directory.
	for (const home of isolatedHomes.splice(0)) {
		rmSync(home, { recursive: true, force: true });
	}
});

describe("mcp runtime entrypoint", () => {
	test("published bin prints help through Bun", async () => {
		const proc = Bun.spawn({
			cmd: bunCommand(MCP_BIN, ["--help"]),
			stdout: "pipe",
			stderr: "pipe",
			...runtimeOptions(),
		});

		const exitCode = await proc.exited;
		const stdout = await new Response(proc.stdout).text();
		const stderr = await new Response(proc.stderr).text();

		expect(exitCode).toBe(0);
		expect(stderr).toBe("");
		expect(stdout).toContain("Usage:");
		expect(stdout).toContain("listmonk-mcp");
		expect(stdout).toContain("--stdio");
	});

	test("published bin starts successfully with minimal Bun runtime config", async () => {
		const port = reservePort();
		const proc = Bun.spawn({
			cmd: [
				process.execPath,
				"--no-env-file",
				MCP_BIN,
				"--listmonk-api-url",
				"http://127.0.0.1:9000/api",
				"--listmonk-username",
				"api-admin",
				"--listmonk-api-token",
				"dummy-token",
				"--host",
				"127.0.0.1",
				"--port",
				String(port),
			],
			stdout: "pipe",
			stderr: "pipe",
			...runtimeOptions(),
		});
		runningProcesses.push(proc);

		await waitForHealth(`http://127.0.0.1:${port}/health`);

		const response = await fetch(`http://127.0.0.1:${port}/health`);
		const payload = await response.json();

		expect(response.ok).toBe(true);
		expect(payload).toMatchObject({ status: "ok" });

		const streamResponse = await fetch(`http://127.0.0.1:${port}/mcp`);
		expect(streamResponse.status).toBe(405);
		expect(streamResponse.headers.get("Allow")).toBe("POST");

		const transport = new StreamableHTTPClientTransport(
			new URL(`http://127.0.0.1:${port}/mcp`),
		);
		const client = new Client({
			name: "listmonk-ops-http-test",
			version: "1.0.0",
		});
		try {
			await client.connect(transport);
			const tools = await client.listTools();
			expect(tools.tools).toHaveLength(145);
			expect(tools.tools.map((tool) => tool.name)).toContain(
				"listmonk_list_operations",
			);
			const catalogResult = await client.callTool({
				name: "listmonk_list_operations",
				arguments: { family: "transactional" },
			});
			expect(catalogResult.isError).not.toBe(true);
		} finally {
			await client.close();
		}

		const legacyResponse = await fetch(
			`http://127.0.0.1:${port}/tools/list`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ method: "tools/list" }),
			},
		);
		const legacyTools = await legacyResponse.json();
		expect(legacyResponse.ok).toBe(true);
			expect(legacyTools.tools).toHaveLength(145);
	});

	test("published bin applies HTTP bearer authentication", async () => {
		const port = reservePort();
		const proc = Bun.spawn({
			cmd: [
				process.execPath,
				"--no-env-file",
				MCP_BIN,
				"--listmonk-url",
				"http://127.0.0.1:9000/api",
				"--listmonk-username",
				"api-admin",
				"--listmonk-api-token",
				"dummy-token",
				"--host",
				"127.0.0.1",
				"--port",
				String(port),
			],
			stdout: "pipe",
			stderr: "pipe",
			...runtimeOptions({ MCP_HTTP_AUTH_TOKEN: "runtime-http-secret" }),
		});
		runningProcesses.push(proc);

		await waitForHealth(`http://127.0.0.1:${port}/health`);
		const unauthenticated = await fetch(
			`http://127.0.0.1:${port}/tools/list`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ method: "tools/list" }),
			},
		);
		expect(unauthenticated.status).toBe(401);

		const authenticated = await fetch(
			`http://127.0.0.1:${port}/tools/list`,
			{
				method: "POST",
				headers: {
					Authorization: "Bearer runtime-http-secret",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ method: "tools/list" }),
			},
		);
		expect(authenticated.status).toBe(200);
	});

	test("published bin reports usage errors without a stack trace", async () => {
		const cases: {
			args: string[];
			env: Record<string, string>;
			message: string;
		}[] = [
			{ args: ["--bogus"], env: {}, message: "Unknown MCP option: --bogus" },
			{
				args: ["--listmonk-api-tokn=secret-value"],
				env: {},
				message: "Unknown MCP option: --listmonk-api-tokn",
			},
			{ args: ["--port", "abc"], env: {}, message: "Invalid --port: abc" },
			{
				args: ["--transport", "sse"],
				env: {},
				message: "Invalid --transport: sse",
			},
			{
				args: LOOPBACK_RUNTIME_ARGS,
				env: { MCP_SERVER_PORT: "abc" },
				message: "Invalid MCP_SERVER_PORT: abc",
			},
			{
				args: LOOPBACK_RUNTIME_ARGS,
				env: { MCP_SERVER_PORT: "0" },
				message: "Invalid MCP_SERVER_PORT: 0",
			},
		];
		await Promise.all(
			cases.map(async ({ args, env, message }) => {
				const proc = Bun.spawn({
					cmd: bunCommand(MCP_BIN, args),
					stdout: "pipe",
					stderr: "pipe",
					...runtimeOptions(env),
				});
				runningProcesses.push(proc);
				const [exitCode, stdout, stderr] = await Promise.all([
					proc.exited,
					new Response(proc.stdout).text(),
					new Response(proc.stderr).text(),
				]);

				expect({ message, exitCode, stdout }).toEqual({
					message,
					exitCode: 1,
					stdout: "",
				});
				expect(stderr).toContain(`❌ ${message}`);
				expect(stderr).toContain("Run `listmonk-mcp --help` for usage.");
				expect(stderr).not.toContain("Unhandled error");
				expect(stderr).not.toMatch(/^\s+at /m);
				expect(stderr).not.toContain("secret-value");
			}),
		);
	}, 20_000);

	test("published bin listens on a valid MCP_SERVER_PORT", async () => {
		const port = reservePort();
		const proc = Bun.spawn({
			cmd: bunCommand(MCP_BIN, LOOPBACK_RUNTIME_ARGS),
			stdout: "pipe",
			stderr: "pipe",
			...runtimeOptions({ MCP_SERVER_PORT: ` ${port} ` }),
		});
		runningProcesses.push(proc);

		await waitForHealth(`http://127.0.0.1:${port}/health`);
	});

	test("published bin serves MCP over stdio", async () => {
		const transport = new StdioClientTransport({
			command: process.execPath,
			args: [
				"--no-env-file",
				MCP_BIN,
				"--stdio",
				"--listmonk-url",
				"http://127.0.0.1:9000/api",
				"--listmonk-username",
				"api-admin",
				"--listmonk-api-token",
				"dummy-token",
			],
			stderr: "pipe",
			// stdio ignores HTTP listener settings, even invalid ones.
			...runtimeOptions({
				MCP_HTTP_ALLOWED_HOSTS: "mcp.example.com",
				MCP_SERVER_PORT: "not-a-port",
			}),
		});
		const client = new Client({
			name: "listmonk-ops-stdio-test",
			version: "1.0.0",
		});

		try {
			await client.connect(transport);
			const tools = await client.listTools();
			expect(tools.tools).toHaveLength(145);
			expect(tools.tools.map((tool) => tool.name)).toContain(
				"listmonk_list_operations",
			);
			const catalogResult = await client.callTool({
				name: "listmonk_list_operations",
				arguments: { family: "transactional" },
			});
			expect(catalogResult.isError).not.toBe(true);
		} finally {
			await client.close();
		}
	});

	test("published bin keeps stdio stdout JSON-RPC only while A/B create reports diagnostics", async () => {
		const stateDirectory = await mkdtemp(
			join(tmpdir(), "listmonk-ops-mcp-stdio-"),
		);
		const listmonk = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				const url = new URL(request.url);
				if (url.pathname === "/api/lists/1") {
					return Response.json({
						data: { id: 1, name: "Source", optin: "single" },
					});
				}
				if (url.pathname === "/api/subscribers") {
					const results = Array.from({ length: 40 }, (_, index) => ({
						id: index + 1,
						uuid: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
						email: `subscriber-${index + 1}@example.test`,
						status: "enabled",
						lists: [{ id: 1, subscription_status: "confirmed" }],
					}));
					return Response.json({
						data: { results, total: results.length, per_page: 500, page: 1 },
					});
				}
				if (url.pathname === "/api/campaigns" && request.method === "GET") {
					return Response.json({
						data: { results: [], total: 0, per_page: 20, page: 1 },
					});
				}
				// Provisioning fails after the statistical diagnostics are reported.
				return Response.json({ message: "stubbed failure" }, { status: 500 });
			},
		});
		const options = isolatedProcessOptions(stateDirectory, {
			LISTMONK_OPS_DATA_DIR: join(stateDirectory, "data"),
			LISTMONK_OPS_ABTEST_STORE: join(stateDirectory, "abtests.json"),
			LISTMONK_OPS_AUDIT_STORE: join(stateDirectory, "audit.json"),
			LISTMONK_OPS_WEBHOOK_STORE: join(stateDirectory, "webhooks.json"),
			LISTMONK_OPS_SEQUENCE_STORE: join(stateDirectory, "sequences.json"),
			LISTMONK_OPS_WEBHOOK_DATABASE_URL: "",
			LISTMONK_OPS_SEQUENCE_DATABASE_URL: "",
		});
		// With HOME replaced, a version-manager shim found as `bun` on PATH (for
		// example mise) cannot read its trust state, so run the Bun running this.
		const proc = Bun.spawn({
			cmd: [
				process.execPath,
				"--no-env-file",
				MCP_BIN,
				"--stdio",
				"--listmonk-url",
				`http://127.0.0.1:${listmonk.port}/api`,
				"--listmonk-username",
				"api-admin",
				"--listmonk-api-token",
				"dummy-token",
			],
			...options,
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});
		runningProcesses.push(proc);
		const send = (message: unknown) => {
			void proc.stdin.write(`${JSON.stringify(message)}\n`);
			void proc.stdin.flush();
		};
		const reader = proc.stdout.getReader();
		const decoder = new TextDecoder();
		let stdout = "";
		try {
			send({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: {
					protocolVersion: LATEST_PROTOCOL_VERSION,
					capabilities: {},
					clientInfo: { name: "listmonk-ops-stdout-test", version: "1.0.0" },
				},
			});
			send({ jsonrpc: "2.0", method: "notifications/initialized" });
			send({
				jsonrpc: "2.0",
				id: 2,
				method: "tools/call",
				params: {
					name: "listmonk_abtest_create",
					arguments: {
						name: "Stdout hygiene",
						lists: [1],
						confirm: true,
						variants: [
							{
								name: "A",
								percentage: 50,
								campaign_config: { subject: "A", body: "A" },
							},
							{
								name: "B",
								percentage: 50,
								campaign_config: { subject: "B", body: "B" },
							},
						],
					},
				},
			});
			while (!/"id":2[,}]/.test(stdout)) {
				const chunk = await reader.read();
				if (chunk.done) break;
				stdout += decoder.decode(chunk.value, { stream: true });
			}
		} finally {
			proc.kill();
			await proc.exited;
			await listmonk.stop(true);
			await rm(stateDirectory, { recursive: true, force: true });
		}
		for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
			stdout += decoder.decode(chunk.value, { stream: true });
		}
		const stderr = await new Response(proc.stderr).text();

		const lines = stdout.split("\n").filter((line) => line.trim() !== "");
		const nonProtocolLines = lines.filter((line) => {
			try {
				return JSON.parse(line).jsonrpc !== "2.0";
			} catch {
				return true;
			}
		});
		expect(nonProtocolLines).toEqual([]);
		expect(lines.map((line) => JSON.parse(line).id)).toEqual([1, 2]);
		expect(stderr).toContain("📊 Statistical Summary:");
	}, 30_000);
});
