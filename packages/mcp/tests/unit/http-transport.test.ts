import { describe, expect, spyOn, test } from "bun:test";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { connect } from "node:net";
import {
	createListmonkMCPServer,
	MCP_HTTP_MAX_REQUEST_BODY_BYTES,
} from "../../src/server.js";

type ServerConfig = Parameters<typeof createListmonkMCPServer>[0];

function createServer(overrides: Partial<ServerConfig> = {}) {
	return createListmonkMCPServer({
		baseUrl: "http://127.0.0.1:9000/api",
		username: "api-admin",
		apiToken: "listmonk-test-token",
		...overrides,
	});
}

function listToolsRequest(
	server: ReturnType<typeof createServer>,
	headers: HeadersInit = {},
) {
	const requestHeaders = new Headers(headers);
	requestHeaders.set("Content-Type", "application/json");
	return server.getApp().request("http://localhost/tools/list", {
		method: "POST",
		headers: requestHeaders,
		body: JSON.stringify({ method: "tools/list" }),
	});
}

function postJson(
	server: ReturnType<typeof createServer>,
	path: string,
	body: unknown,
	headers: HeadersInit = {},
) {
	const requestHeaders = new Headers(headers);
	requestHeaders.set("Accept", "application/json, text/event-stream");
	requestHeaders.set("Content-Type", "application/json");
	return server.getApp().request(`http://localhost${path}`, {
		method: "POST",
		headers: requestHeaders,
		body: JSON.stringify(body),
	});
}

function sendRawHttpRequest(
	port: number | undefined,
	request: string,
): Promise<string> {
	if (port === undefined) {
		return Promise.reject(new Error("Listener has no TCP port"));
	}
	return new Promise((resolve, reject) => {
		const socket = connect(port, "127.0.0.1");
		let response = "";
		socket.setEncoding("utf8");
		socket.on("data", (chunk) => {
			response += chunk;
		});
		socket.on("end", () => resolve(response));
		socket.on("error", reject);
		socket.write(request);
	});
}

const catalogToolCall = {
	jsonrpc: "2.0",
	id: 1,
	method: "tools/call",
	params: { name: "listmonk_list_operations", arguments: {} },
};
const legacyCatalogToolCall = {
	method: "tools/call",
	params: { name: "listmonk_list_operations", arguments: {} },
};

describe("MCP HTTP transport boundary", () => {
	test("rejects untrusted hosts and origins while reflecting loopback CORS", async () => {
		const server = createServer();
		const untrustedHost = await server
			.getApp()
			.request("http://mcp.attacker.example/tools/list", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ method: "tools/list" }),
			});
		expect(untrustedHost.status).toBe(403);
		expect(await untrustedHost.json()).toEqual({ error: "Forbidden host" });

		const userinfoHost = await server
			.getApp()
			.request("http://127.0.0.1/health", {
				headers: { Host: "attacker.example@127.0.0.1" },
			});
		expect(userinfoHost.status).toBe(403);
		expect(await userinfoHost.json()).toEqual({ error: "Forbidden host" });

		const untrustedOrigin = await listToolsRequest(server, {
			Origin: "https://attacker.example",
		});
		expect(untrustedOrigin.status).toBe(403);
		expect(await untrustedOrigin.json()).toEqual({
			error: "Forbidden origin",
		});

		const loopbackOrigin = "http://127.0.0.1:5173";
		const allowed = await listToolsRequest(server, { Origin: loopbackOrigin });
		expect(allowed.status).toBe(200);
			expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(
			loopbackOrigin,
		);

		const remoteServer = createServer({
			httpAuthToken: "http-test-secret",
			allowedHttpHosts: ["mcp.example.com"],
			allowedHttpOrigins: ["https://app.example.com"],
		});
		const remoteAllowed = await remoteServer
			.getApp()
			.request("http://mcp.example.com/tools/list", {
				method: "POST",
				headers: {
					Authorization: "Bearer http-test-secret",
					"Content-Type": "application/json",
					Origin: "https://app.example.com",
				},
				body: JSON.stringify({ method: "tools/list" }),
			});
		expect(remoteAllowed.status).toBe(200);
	});

	test("protects tool endpoints with an optional bearer token", async () => {
		const server = createServer({ httpAuthToken: "http-test-secret" });
		const health = await server.getApp().request("http://localhost/health");
		expect(health.status).toBe(200);

		const missing = await listToolsRequest(server);
		expect(missing.status).toBe(401);
		expect(missing.headers.get("WWW-Authenticate")).toBe(
			'Bearer realm="listmonk-ops-mcp"',
		);

		const invalid = await listToolsRequest(server, {
			Authorization: "Bearer wrong-secret",
		});
		expect(invalid.status).toBe(401);
		const futureToolRoute = await server
			.getApp()
			.request("http://localhost/tools/future");
		expect(futureToolRoute.status).toBe(401);

		const authorized = await listToolsRequest(server, {
			Authorization: "Bearer http-test-secret",
		});
		expect(authorized.status).toBe(200);
		expect((await authorized.json()).tools).toHaveLength(145);
	});

	test("keeps only health, root, and CORS preflights public when a token is set", async () => {
		const server = createServer({ httpAuthToken: "http-test-secret" });
		const app = server.getApp();
		for (const [method, path] of [
			["GET", "/health"],
			["HEAD", "/health"],
			["GET", "/"],
		] as const) {
			const response = await app.request(`http://localhost${path}`, {
				method,
			});
			expect({ method, path, status: response.status }).toEqual({
				method,
				path,
				status: 200,
			});
		}

		const preflight = await app.request("http://localhost/mcp", {
			method: "OPTIONS",
			headers: {
				"Access-Control-Request-Headers": "authorization,content-type",
				"Access-Control-Request-Method": "POST",
				Origin: "http://127.0.0.1:5173",
			},
		});
		expect(preflight.status).toBe(204);
		expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(
			"http://127.0.0.1:5173",
		);

		for (const path of ["/health", "/", "/health/", "/unknown"]) {
			const response = await postJson(server, path, {});
			expect({ path, status: response.status }).toEqual({
				path,
				status: 401,
			});
		}
	});

	test("authorizes the decoded path the router matches", async () => {
		const server = createServer({ httpAuthToken: "http-test-secret" });
		const callTool = spyOn(server, "callTool");
		const attempts = [
			["/%6Dcp", catalogToolCall],
			["/m%63p", catalogToolCall],
			["/%6dcp", catalogToolCall],
			["/%256Dcp", catalogToolCall],
			["/MCP", catalogToolCall],
			["/mcp/", catalogToolCall],
			["/%74ools/call", legacyCatalogToolCall],
			["/tools/%63all", legacyCatalogToolCall],
			["/%2574ools/call", legacyCatalogToolCall],
			["/Tools/call", legacyCatalogToolCall],
			["/tools/call/", legacyCatalogToolCall],
			["/%74ools/list", { method: "tools/list" }],
		] as const;
		for (const [path, body] of attempts) {
			const response = await postJson(server, path, body);
			expect({ path, status: response.status }).toEqual({
				path,
				status: 401,
			});
			expect(response.headers.get("WWW-Authenticate")).toBe(
				'Bearer realm="listmonk-ops-mcp"',
			);
		}
		expect(callTool).not.toHaveBeenCalled();

		// Authorized, the same encoded paths reach the tool handlers, so the
		// rejections above come from authentication rather than routing.
		const authorization = { Authorization: "Bearer http-test-secret" };
		const encodedMcp = await postJson(
			server,
			"/%6Dcp",
			catalogToolCall,
			authorization,
		);
		expect(encodedMcp.status).toBe(200);
		const encodedLegacy = await postJson(
			server,
			"/%74ools/call",
			legacyCatalogToolCall,
			authorization,
		);
		expect(encodedLegacy.status).toBe(200);
		expect(callTool).toHaveBeenCalledTimes(2);
	});

	test("authorizes decoded paths over a loopback socket", async () => {
		const server = createServer({ httpAuthToken: "http-test-secret" });
		const listener = await server.listen(0, "127.0.0.1");
		try {
			for (const [path, body] of [
				["/%6Dcp", catalogToolCall],
				["/m%63p", catalogToolCall],
				["/%74ools/call", legacyCatalogToolCall],
				["/%74ools/list", { method: "tools/list" }],
			] as const) {
				const response = await fetch(
					`http://127.0.0.1:${listener.port}${path}`,
					{
						method: "POST",
						headers: {
							Accept: "application/json, text/event-stream",
							"Content-Type": "application/json",
						},
						body: JSON.stringify(body),
					},
				);
				expect({ path, status: response.status }).toEqual({
					path,
					status: 401,
				});
			}
		} finally {
			await listener.stop(true);
		}
	});

	test("rejects a Host-less HTTP/1.0 request without throwing", async () => {
		const server = createServer();
		const listener = await server.listen(0, "127.0.0.1");
		// Without Host, Bun exposes a relative request URL.
		const consoleError = spyOn(console, "error").mockImplementation(() => {});
		try {
			const response = await sendRawHttpRequest(
				listener.port,
				"GET /health HTTP/1.0\r\n\r\n",
			);
			expect(response).toStartWith("HTTP/1.1 403");
			expect(response).toContain('{"error":"Forbidden host"}');
			expect(consoleError).not.toHaveBeenCalled();
		} finally {
			consoleError.mockRestore();
			await listener.stop(true);
		}
	});

	test("rejects malformed legacy REST bodies with a concise 400", async () => {
		const server = createServer();
		const app = server.getApp();
		const callTool = spyOn(server, "callTool");
		const consoleError = spyOn(console, "error").mockImplementation(() => {});
		try {
			for (const [path, body] of [
				["/tools/call", "{not json"],
				["/tools/call", ""],
				["/tools/list", "{not json"],
			] as const) {
				const response = await app.request(`http://localhost${path}`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body,
				});
				expect({ path, body, status: response.status }).toEqual({
					path,
					body,
					status: 400,
				});
				expect(await response.json()).toEqual({
					error: "Invalid JSON request body",
				});
			}

			for (const body of [
				{ method: "tools/call" },
				{ method: "tools/call", params: null },
				{ params: { arguments: {} } },
				{ params: { name: 42 } },
				{ params: { name: "listmonk_list_operations", arguments: [] } },
				[],
				null,
			]) {
				const response = await postJson(server, "/tools/call", body);
				expect({ body, status: response.status }).toEqual({
					body,
					status: 400,
				});
				expect(await response.json()).toEqual({
					error:
						"Invalid tools/call request: params.name must be a string; params.arguments, if present, must be an object",
				});
			}
			expect(callTool).not.toHaveBeenCalled();
			expect(consoleError).not.toHaveBeenCalled();
		} finally {
			consoleError.mockRestore();
		}

		// Existing clients may omit `method`; well-formed calls still run.
		const valid = await postJson(server, "/tools/call", {
			params: {
				name: "listmonk_list_operations",
				arguments: { family: "transactional" },
			},
		});
		expect(valid.status).toBe(200);
		expect((await valid.json()).isError).not.toBe(true);
		expect(callTool).toHaveBeenCalledTimes(1);
	});

	test("serves a stateless MCP initialize request and closes the request server", async () => {
		const server = createServer();
		const getResponse = await server.getApp().request("http://localhost/mcp");
		expect(getResponse.status).toBe(405);
		expect(getResponse.headers.get("Allow")).toBe("POST");

		const initializeResponse = await server
			.getApp()
			.request("http://localhost/mcp", {
				method: "POST",
				headers: {
					Accept: "application/json, text/event-stream",
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "initialize",
					params: {
						protocolVersion: LATEST_PROTOCOL_VERSION,
						capabilities: {},
						clientInfo: { name: "http-contract-test", version: "1.0.0" },
					},
				}),
			});

		expect(initializeResponse.status).toBe(200);
		expect(await initializeResponse.json()).toMatchObject({
			jsonrpc: "2.0",
			id: 1,
			result: {
				protocolVersion: LATEST_PROTOCOL_VERSION,
				serverInfo: { name: "listmonk-ops" },
			},
		});
	});

	test("starts and stops on loopback and rejects unsafe remote binding", async () => {
		const server = createServer();
		const listener = await server.listen(0, "127.0.0.1");
		try {
			const response = await fetch(
				`http://127.0.0.1:${listener.port}/health`,
			);
			expect(response.status).toBe(200);
		} finally {
			await listener.stop(true);
		}

		await expect(server.listen(0, "0.0.0.0")).rejects.toThrow(
			"MCP_HTTP_AUTH_TOKEN",
		);
		await expect(
			createServer({ httpAuthToken: "http-test-secret" }).listen(
				0,
				"0.0.0.0",
			),
		).rejects.toThrow(
			"MCP_HTTP_ALLOWED_HOSTS and MCP_HTTP_ALLOWED_ORIGINS",
		);

		const remoteServer = createServer({
			httpAuthToken: "http-test-secret",
			allowedHttpHosts: ["mcp.example.com"],
			allowedHttpOrigins: ["https://app.example.com"],
		});
		const remoteListener = await remoteServer.listen(0, "0.0.0.0");
		await remoteListener.stop(true);
	});
	test("accepts a maximum-size media upload body and refuses larger bodies with 413", async () => {
		const server = createServer();
		const request = (padding: number) =>
			postJson(server, "/mcp", {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
				params: { padding: "a".repeat(padding) },
			});

		// A 10 MiB media file is about 14 MiB of base64 inside the JSON-RPC body,
		// above the MCP SDK's 4 MiB default.
		const maxMediaBase64 = Math.ceil((10 * 1024 * 1024 * 4) / 3);
		const accepted = await request(maxMediaBase64);
		expect(accepted.status).not.toBe(413);

		const refused = await request(17 * 1024 * 1024);
		expect(refused.status).toBe(413);
	});

	test("applies the /mcp body limit to the legacy REST endpoints", async () => {
		const limit = MCP_HTTP_MAX_REQUEST_BODY_BYTES;
		const envelopes: Record<string, (padding: string) => unknown> = {
			"/mcp": (padding) => ({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { padding } }),
			"/tools/list": (padding) => ({ method: "tools/list", padding }),
			"/tools/call": (padding) => ({ ...legacyCatalogToolCall, padding }),
		};
		/** A JSON body of exactly `bytes` bytes for `path`. */
		const sizedBody = (path: string, bytes: number) => {
			const envelope = envelopes[path]!;
			const padding = bytes - JSON.stringify(envelope("")).length;
			return JSON.stringify(envelope("a".repeat(padding)));
		};
		/** Declared bodies carry Content-Length; streamed bodies are counted as they arrive. */
		const send = (server: ReturnType<typeof createServer>, path: string, body: string, mode: "declared" | "streamed", headers: Record<string, string> = {}) =>
			server.getApp().request(`http://localhost${path}`, {
				method: "POST",
				headers: {
					Accept: "application/json, text/event-stream",
					"Content-Type": "application/json",
					...(mode === "declared" ? { "Content-Length": String(body.length) } : {}),
					...headers,
				},
				body,
			});

		const server = createServer();
		const callTool = spyOn(server, "callTool");
		for (const path of ["/tools/list", "/tools/call"]) {
			for (const mode of ["declared", "streamed"] as const) {
				const refused = await send(server, path, sizedBody(path, limit + 1), mode);
				expect({ path, mode, status: refused.status }).toEqual({ path, mode, status: 413 });
				expect(await refused.json()).toEqual({
					error: `Payload Too Large: Request body must not exceed ${limit} bytes`,
				});
			}
		}
		expect(callTool).not.toHaveBeenCalled();

		// The same byte count that /mcp accepts is accepted by both legacy endpoints.
		for (const path of ["/mcp", "/tools/list", "/tools/call"]) {
			const accepted = await send(server, path, sizedBody(path, limit), "streamed");
			expect({ path, status: accepted.status }).toEqual({ path, status: 200 });
		}
		// Only the legacy tools/call runs a tool.
		expect(callTool).toHaveBeenCalledTimes(1);
		const refusedByMcp = await send(server, "/mcp", sizedBody("/mcp", limit + 1), "streamed");
		expect(refusedByMcp.status).toBe(413);

		// Bearer authentication still answers first, without reading the body.
		const protectedServer = createServer({ httpAuthToken: "http-test-secret" });
		const unauthenticated = await send(protectedServer, "/tools/call", sizedBody("/tools/call", limit + 1), "declared");
		expect(unauthenticated.status).toBe(401);
		const authenticated = await send(protectedServer, "/tools/call", sizedBody("/tools/call", limit + 1), "declared", {
			Authorization: "Bearer http-test-secret",
		});
		expect(authenticated.status).toBe(413);
	});
});
