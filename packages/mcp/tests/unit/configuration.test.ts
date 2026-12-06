import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { resolveListmonkConfiguration } from "@listmonk-ops/common";
import { createListmonkMCPServer } from "../../src/server";

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

test("MCP observes token-file rotation between calls and does not reuse an old token after read failure", async () => {
	const home = await mkdtemp(join(tmpdir(), "mcp-token-rotation-"));
	directories.push(home);
	const tokenFile = join(home, "token");
	await writeFile(tokenFile, "first");
	const previousTransactionalStore = process.env.LISTMONK_OPS_TRANSACTIONAL_STORE;
	process.env.LISTMONK_OPS_TRANSACTIONAL_STORE = join(home, "transactional.json");
	let expectedToken = "first";
	let authenticatedCalls = 0;
	const backend = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			if (new URL(request.url).pathname === "/health") return Response.json({ data: true });
			authenticatedCalls++;
			if (request.headers.get("authorization") !== `token test:${expectedToken}`) return Response.json({ message: "rejected" }, { status: 403 });
			return Response.json({ version: "6.2.0" });
		},
	});
	try {
		const resolved = await resolveListmonkConfiguration({ homeDirectory: home, env: {}, baseUrl: `http://127.0.0.1:${backend.port}/api`, username: "test", tokenFile });
		const server = createListmonkMCPServer({
			baseUrl: resolved.summary.baseUrl,
			username: resolved.summary.username,
			apiToken: "unused-fallback",
			credentialProvider: resolved.readCredential,
			configuration: resolved.summary,
			auditStorePath: join(home, "operation-audit.json"),
		});
		const request = {
			method: "tools/call" as const,
			params: { name: "listmonk_status", arguments: {} },
		};
		const first = await server.callTool(request);
		expect(first.structuredContent).toMatchObject({
			readiness: { listmonk: true },
		});
		expectedToken = "second";
		await writeFile(`${tokenFile}.new`, expectedToken);
		await rename(`${tokenFile}.new`, tokenFile);
		const second = await server.callTool(request);
		expect(second.structuredContent).toMatchObject({
			readiness: { listmonk: true },
		});
		expect(authenticatedCalls).toBe(2);
		await rm(tokenFile);
		// Status reports the unreadable credential instead of failing or reusing the old token.
		const missing = await server.callTool(request);
		expect(missing.isError).not.toBe(true);
		expect(missing.structuredContent).toMatchObject({
			target: { auth: "none" },
			listmonk: {
				credentials_configured: false,
				credential_error:
					"The token file set by --token-file could not be opened (ENOENT: file does not exist)",
			},
			readiness: { listmonk: false },
			next_actions: [{ command: "listmonk_status", mode: "read" }],
		});
		expect(JSON.stringify(missing)).not.toContain(tokenFile);
		expect(authenticatedCalls).toBe(2);
		// Tools that call Listmonk fail before sending a request.
		const lists = await server.callTool({ method: "tools/call", params: { name: "listmonk_get_lists", arguments: {} } });
		expect(lists.isError).toBe(true);
		expect(JSON.stringify(lists.content)).toContain(
			"The configured Listmonk API credential cannot be used. The token file set by --token-file could not be opened (ENOENT: file does not exist).",
		);
		expect(JSON.stringify(lists)).not.toContain(tokenFile);
		expect(authenticatedCalls).toBe(2);
		const metadata = await server.callTool({ method: "tools/call", params: { name: "listmonk_capabilities", arguments: {} } });
		expect(metadata.isError).not.toBe(true);
		const config = await server.callTool({ method: "tools/call", params: { name: "listmonk_config", arguments: {} } });
		expect(config.structuredContent).toEqual(resolved.summary);
		expect(JSON.stringify(config)).not.toContain("unused-fallback");
		const records = await server.callTool({ method: "tools/call", params: { name: "listmonk_transactional_records", arguments: {} } });
		expect(records.structuredContent).toMatchObject({ records: [], total: 0 });
		const reconcile = await server.callTool({ method: "tools/call", params: { name: "listmonk_reconcile_transactional", arguments: { key: "missing", expected_revision: "missing", decision: "accepted", reason: "Verified delivery in provider logs", confirm: true } } });
		expect(reconcile.isError).toBe(true);
		expect(JSON.stringify(reconcile)).toContain("not found");
		expect(authenticatedCalls).toBe(2);
	} finally {
		await backend.stop(true);
		if (previousTransactionalStore === undefined) delete process.env.LISTMONK_OPS_TRANSACTIONAL_STORE;
		else process.env.LISTMONK_OPS_TRANSACTIONAL_STORE = previousTransactionalStore;
	}
});

test("published MCP and CLI load the same profile and expose the same secret-free sources", async () => {
	const home = await mkdtemp(join(tmpdir(), "profile-adapter-parity-"));
	directories.push(home);
	const configFile = join(home, "profiles.json");
	await writeFile(join(home, "token"), "profile-secret");
	await writeFile(configFile, JSON.stringify({ schemaVersion: 1, profiles: { selected: { baseUrl: "http://127.0.0.1:1/api", username: "profile-user", tokenFile: "token" } } }));
	const projectRoot = resolve(
		dirname(fileURLToPath(import.meta.url)),
		"../../../..",
	);
	const env = {
		...process.env,
		HOME: home,
		LISTMONK_API_URL: "https://wrong.test",
		LISTMONK_API_TOKEN: "wrong-secret",
		LISTMONK_USERNAME: "wrong-user",
	};
	// With HOME replaced, a version-manager shim found as `bun` on PATH (for
	// example mise) cannot read its trust state, so both run the Bun running this.
	const child = Bun.spawn(
		[
			process.execPath,
			"src/index.ts",
			"config",
			"show",
			"--config",
			configFile,
			"--profile",
			"selected",
			"--format=json",
		],
		{ cwd: join(projectRoot, "apps/cli"), env, stdout: "pipe", stderr: "pipe" },
	);
	const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	expect(code).toBe(0);
	expect(stderr).toBe("");
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [
			"./bin/listmonk-mcp.js",
			"--stdio",
			"--config",
			configFile,
			"--profile=selected",
		],
		cwd: join(projectRoot, "packages/mcp"),
		env,
		stderr: "pipe",
	});
	const client = new Client({ name: "profile-parity", version: "1.0.0" });
	try {
		await client.connect(transport);
		const result = await client.callTool({ name: "listmonk_config", arguments: {} });
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toEqual(JSON.parse(stdout));
		expect(JSON.stringify(result)).not.toContain("profile-secret");
		expect(JSON.stringify(result)).not.toContain("wrong-secret");
	} finally {
		await client.close();
	}
});

describe("MCP over stdio without a usable Listmonk credential", () => {
	const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

	/** The test environment without inherited Listmonk, store, or MCP HTTP settings. */
	function isolatedEnvironment(home: string, settings: Record<string, string>): Record<string, string> {
		const env: Record<string, string> = {};
		for (const [name, value] of Object.entries(process.env)) {
			if (value !== undefined && !name.startsWith("LISTMONK_") && !name.startsWith("MCP_")) env[name] = value;
		}
		return { ...env, HOME: home, ...settings };
	}

	function startListmonkMock() {
		const requests: { path: string; authorization: string | null }[] = [];
		const listmonk = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				const path = new URL(request.url).pathname;
				requests.push({ path, authorization: request.headers.get("authorization") });
				if (path === "/health") return Response.json({ data: true });
				return Response.json({ data: { results: [], total: 0, per_page: 20, page: 1 } });
			},
		});
		return { listmonk, requests, url: `http://127.0.0.1:${listmonk.port}/api` };
	}

	async function connect(home: string, args: string[], settings: Record<string, string>) {
		// With HOME replaced, a version-manager shim found as `bun` on PATH (for
		// example mise) cannot read its trust state, so run the Bun running this.
		const transport = new StdioClientTransport({
			command: process.execPath,
			args: ["./bin/listmonk-mcp.js", "--stdio", ...args],
			cwd: packageRoot,
			env: isolatedEnvironment(home, settings),
			stderr: "pipe",
		});
		const logs = { stderr: "" };
		transport.stderr?.on("data", (chunk: Buffer) => {
			logs.stderr += chunk.toString("utf8");
		});
		const client = new Client({ name: "no-credential", version: "1.0.0" });
		await client.connect(transport);
		return { client, logs };
	}

	test("starts without a token, guides setup through listmonk_status, and fails Listmonk tools before any request", async () => {
		const home = await mkdtemp(join(tmpdir(), "mcp-no-credential-"));
		directories.push(home);
		const { listmonk, requests, url } = startListmonkMock();
		try {
			const { client, logs } = await connect(home, [], { LISTMONK_API_URL: url, LISTMONK_USERNAME: "api-admin" });
			try {
				const status = await client.callTool({ name: "listmonk_status", arguments: {} });
				expect(status.isError).not.toBe(true);
				expect(status.structuredContent).toMatchObject({
					target: { auth: "none" },
					listmonk: {
						configured: true,
						credentials_configured: false,
						connectivity: "reachable",
						authentication: { state: "not_checked" },
					},
					readiness: { listmonk: false },
					next_actions: [{ command: "listmonk_status", mode: "read" }],
				});
				expect(status.structuredContent?.listmonk).not.toHaveProperty("credential_error");
				const reason = JSON.stringify(status.structuredContent?.next_actions);
				for (const setting of ["LISTMONK_API_URL", "LISTMONK_USERNAME", "LISTMONK_API_TOKEN", "LISTMONK_API_TOKEN_FILE"]) {
					expect(reason).toContain(setting);
				}
				// Status probes public health only, without a credential.
				expect(requests).toEqual([{ path: "/health", authorization: null }]);

				const lists = await client.callTool({ name: "listmonk_get_lists", arguments: {} });
				expect(lists.isError).toBe(true);
				const message = JSON.stringify(lists.content);
				expect(message).toContain("No Listmonk API credential is configured.");
				expect(message).toContain("LISTMONK_API_TOKEN_FILE");
				expect(message).toContain("then run listmonk_status");
				expect(requests).toHaveLength(1);

				// Tools that never call Listmonk keep working.
				const config = await client.callTool({ name: "listmonk_config", arguments: {} });
				expect(config.isError).not.toBe(true);
				expect(config.structuredContent).toMatchObject({ authentication: { kind: "none" } });
				for (const [name, args] of [
					["listmonk_list_operations", { family: "transactional" }],
					["listmonk_webhooks_list", {}],
					["listmonk_sequences_simulate", { at: "2026-01-01T00:00:00Z", steps: [{ id: "done", type: "stop" }] }],
				] as const) {
					const local = await client.callTool({ name, arguments: args });
					expect({ name, isError: local.isError === true, content: local.isError ? local.content : undefined }).toEqual({ name, isError: false, content: undefined });
				}
				expect(requests).toHaveLength(1);
			} finally {
				await client.close();
			}
			expect(logs.stderr).toContain("Starting without a usable Listmonk API credential");
			expect(logs.stderr).toContain("No Listmonk API credential is configured.");
		} finally {
			await listmonk.stop(true);
		}
	});

	test("starts with a missing token file, reports it by source, and uses the file once it appears", async () => {
		const home = await mkdtemp(join(tmpdir(), "mcp-missing-token-file-"));
		directories.push(home);
		const tokenFile = join(home, "token");
		const { listmonk, requests, url } = startListmonkMock();
		try {
			const { client, logs } = await connect(home, ["--token-file", tokenFile], { LISTMONK_API_URL: url, LISTMONK_USERNAME: "api-admin" });
			const reason = "The token file set by --token-file could not be opened (ENOENT: file does not exist)";
			try {
				const status = await client.callTool({ name: "listmonk_status", arguments: {} });
				expect(status.isError).not.toBe(true);
				expect(status.structuredContent).toMatchObject({
					target: { auth: "none" },
					listmonk: { credentials_configured: false, credential_error: reason },
					next_actions: [{ command: "listmonk_status", mode: "read" }],
				});
				expect(JSON.stringify(status)).not.toContain(tokenFile);

				const failed = await client.callTool({ name: "listmonk_get_lists", arguments: {} });
				expect(failed.isError).toBe(true);
				expect(JSON.stringify(failed.content)).toContain(`The configured Listmonk API credential cannot be used. ${reason}.`);
				expect(JSON.stringify(failed)).not.toContain(tokenFile);
				expect(requests.every(({ authorization }) => authorization === null)).toBe(true);
				const requestsBeforeRecovery = requests.length;

				// The token file is read again on every call, so no restart is needed.
				await writeFile(tokenFile, "recovered-token\n");
				const lists = await client.callTool({ name: "listmonk_get_lists", arguments: {} });
				expect(lists.isError).not.toBe(true);
				expect(requests.length).toBeGreaterThan(requestsBeforeRecovery);
				expect(requests.at(-1)?.authorization).toBe("token api-admin:recovered-token");
			} finally {
				await client.close();
			}
			expect(logs.stderr).toContain("Starting without a usable Listmonk API credential");
			expect(logs.stderr).toContain(reason);
		} finally {
			await listmonk.stop(true);
		}
	});
});
