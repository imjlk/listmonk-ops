import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import { createListmonkMCPServer } from "../../src/server.js";
import {
	expandMcpTemplateManifestFiles,
	MAX_MCP_TEMPLATE_FILE_BYTES,
	MCP_TEMPLATE_ROOT_ENV,
	McpTemplateFileError,
	resolveMcpTemplateRoot,
} from "../../src/template-manifest-files.js";

const directories: string[] = [];
let previousEnv: string | undefined;

beforeEach(() => {
	previousEnv = process.env[MCP_TEMPLATE_ROOT_ENV];
	delete process.env[MCP_TEMPLATE_ROOT_ENV];
});

afterEach(async () => {
	if (previousEnv === undefined) delete process.env[MCP_TEMPLATE_ROOT_ENV];
	else process.env[MCP_TEMPLATE_ROOT_ENV] = previousEnv;
	await Promise.all(
		directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
	);
});

async function tempDir(prefix: string): Promise<string> {
	const path = await mkdtemp(join(tmpdir(), prefix));
	directories.push(path);
	return path;
}

async function fixture(): Promise<{ base: string; root: string }> {
	const base = await tempDir("mcp-template-root-");
	const root = join(base, "templates");
	await mkdir(join(root, "html"), { recursive: true });
	await writeFile(join(root, "html", "welcome.html"), "<p>Hello</p>\n");
	await writeFile(join(root, "source.txt"), "source {{ .Tx.Data.name }}");
	await writeFile(join(base, "secret.html"), "outside");
	return { base, root };
}

function manifest(entry: Record<string, unknown>) {
	return {
		schema_version: 1,
		templates: [{ name: "Welcome", type: "tx", subject: "Welcome", ...entry }],
	};
}

async function failure(
	promise: Promise<unknown>,
): Promise<McpTemplateFileError> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof McpTemplateFileError) return error;
		throw error;
	}
	throw new Error("expected failure");
}

describe("MCP template root configuration", () => {
	test("is disabled unless a root is configured", () => {
		expect(resolveMcpTemplateRoot(undefined, {})).toBeUndefined();
		expect(
			resolveMcpTemplateRoot(undefined, { [MCP_TEMPLATE_ROOT_ENV]: "  " }),
		).toBeUndefined();
	});

	test("rejects a configured root that is missing or not a directory", async () => {
		const { root } = await fixture();
		expect(() => resolveMcpTemplateRoot(join(root, "missing"), {})).toThrow(
			"templateRoot must name an existing directory",
		);
		expect(() =>
			resolveMcpTemplateRoot(undefined, {
				[MCP_TEMPLATE_ROOT_ENV]: join(root, "html", "welcome.html"),
			}),
		).toThrow("LISTMONK_MCP_TEMPLATE_ROOT must name an existing directory");
	});

	test("the explicit option wins over the environment", async () => {
		const { root } = await fixture();
		expect(
			resolveMcpTemplateRoot(root, { [MCP_TEMPLATE_ROOT_ENV]: "/nonexistent" }),
		).toBe(resolveMcpTemplateRoot(root, {}));
	});
});

describe("expandMcpTemplateManifestFiles", () => {
	test("leaves manifests without file references unchanged, even when disabled", async () => {
		const input = manifest({ body: "<p>inline</p>" });
		expect(await expandMcpTemplateManifestFiles(input, undefined)).toBe(input);
	});

	test("fails with a typed error explaining how to enable the feature", async () => {
		const error = await failure(
			expandMcpTemplateManifestFiles(
				manifest({ body_file: "html/welcome.html" }),
				undefined,
			),
		);
		expect(error.code).toBe("template_files_disabled");
		expect(error.message).toContain(MCP_TEMPLATE_ROOT_ENV);
		expect(error.message).toContain("templateRoot");
	});

	test("loads body_file and body_source_file relative to the root, byte for byte", async () => {
		const { root } = await fixture();
		const resolved = resolveMcpTemplateRoot(root, {});
		expect(
			await expandMcpTemplateManifestFiles(
				manifest({
					body_file: "html/welcome.html",
					body_source_file: "./source.txt",
				}),
				resolved,
			),
		).toEqual(
			manifest({
				body: "<p>Hello</p>\n",
				body_source: "source {{ .Tx.Data.name }}",
			}),
		);
	});

	test("accepts an absolute path inside the root", async () => {
		const { root } = await fixture();
		const result = (await expandMcpTemplateManifestFiles(
			manifest({ body_file: join(root, "html", "welcome.html") }),
			resolveMcpTemplateRoot(root, {}),
		)) as { templates: { body: string }[] };
		expect(result.templates[0]?.body).toBe("<p>Hello</p>\n");
	});

	test("rejects .., absolute paths outside the root and symlink escapes", async () => {
		const { base, root } = await fixture();
		await symlink(join(base, "secret.html"), join(root, "link.html"));
		await symlink(base, join(root, "outdir"));
		const resolved = resolveMcpTemplateRoot(root, {});
		for (const reference of [
			"../secret.html",
			"html/../../secret.html",
			join(base, "secret.html"),
			"link.html",
			"outdir/secret.html",
		]) {
			const error = await failure(
				expandMcpTemplateManifestFiles(manifest({ body_file: reference }), resolved),
			);
			expect(error.code).toBe("template_file_rejected");
			expect(error.message).toContain("must stay inside the MCP template root");
			expect(error.message).not.toContain("outside\n");
		}
	});

	test("rejects non-regular files, invalid UTF-8, both fields and oversized files", async () => {
		const { root } = await fixture();
		await writeFile(join(root, "bad.html"), Buffer.from([0xff, 0xfe, 0x41]));
		await writeFile(
			join(root, "big.html"),
			"a".repeat(MAX_MCP_TEMPLATE_FILE_BYTES + 1),
		);
		const resolved = resolveMcpTemplateRoot(root, {});
		const cases: [Record<string, unknown>, string][] = [
			[{ body_file: "html" }, "must be a regular file"],
			[{ body_file: "bad.html" }, "is not valid UTF-8"],
			[{ body_file: "big.html" }, "exceed the 1048576-byte limit"],
			[{ body_file: "nope.html" }, "was not found or cannot be read"],
			[{ body: "x", body_file: "html/welcome.html" }, "not both"],
			[{ body_file: "" }, "non-empty path"],
			[{ body_source_file: 3 }, "non-empty path"],
		];
		for (const [entry, message] of cases) {
			const error = await failure(
				expandMcpTemplateManifestFiles(manifest(entry), resolved),
			);
			expect(error.code).toBe("template_file_rejected");
			expect(error.message).toContain(message);
		}
	});
});

function stubClient(bodies: string[]): ListmonkClient {
	return {
		template: {
			list: async () => ({
				data: {
					results: bodies.map((body, index) => ({
						id: index + 1,
						name: "Welcome",
						type: "tx",
						subject: "Welcome",
						body,
					})),
				},
				response: new Response(),
			}),
			getById: async () => ({
				data: {
					id: 1,
					name: "Welcome",
					type: "tx",
					subject: "Welcome",
					body: bodies[0],
				},
				response: new Response(),
			}),
		},
	} as unknown as ListmonkClient;
}

function serverWith(root: string | undefined, bodies: string[]) {
	const server = createListmonkMCPServer({
		baseUrl: "http://127.0.0.1:9/api",
		username: "api-admin",
		apiToken: "dummy-token",
		...(root === undefined ? {} : { templateRoot: root }),
	});
	(server as unknown as { client: ListmonkClient }).client = stubClient(bodies);
	return server;
}

const call = (
	server: ReturnType<typeof createListmonkMCPServer>,
	name: string,
	args: Record<string, unknown>,
) =>
	server.callTool({
		method: "tools/call",
		params: { name, arguments: args },
	});

describe("MCP template tools with body_file", () => {
	test("disabled by default: check and reconcile return the typed disabled error", async () => {
		const server = serverWith(undefined, []);
		for (const [name, extra] of [
			["listmonk_check_template_manifest", {}],
			["listmonk_reconcile_template_manifest", { confirm: true }],
		] as const) {
			const result = await call(
				server,
				name,
				{ ...manifest({ body_file: "html/welcome.html" }), ...extra },
			);
			expect(result.isError).toBe(true);
			expect(result.structuredContent).toMatchObject({
				error: { code: "template_files_disabled" },
			});
			expect(JSON.stringify(result.content)).toContain(MCP_TEMPLATE_ROOT_ENV);
		}
	});

	test("enabled through LISTMONK_MCP_TEMPLATE_ROOT: check compares the file text", async () => {
		const { root } = await fixture();
		process.env[MCP_TEMPLATE_ROOT_ENV] = root;
		const same = await call(
			serverWith(undefined, ["<p>Hello</p>\n"]),
			"listmonk_check_template_manifest",
			manifest({ body_file: "html/welcome.html" }),
		);
		expect(same.isError).not.toBe(true);
		expect(same.structuredContent).toMatchObject({ drift: false });

		const drifted = await call(
			serverWith(undefined, ["<p>Old</p>"]),
			"listmonk_check_template_manifest",
			manifest({ body_file: "html/welcome.html" }),
		);
		expect(drifted.structuredContent).toMatchObject({ drift: true });
	});

	test("enabled through the templateRoot option: reconcile plans from the file", async () => {
		const { root } = await fixture();
		const result = await call(
			serverWith(root, []),
			"listmonk_reconcile_template_manifest",
			{ ...manifest({ body_file: "html/welcome.html" }), confirm: true },
		);
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toMatchObject({
			results: [{ name: "Welcome", action: "create" }],
		});
	});

	test("enabled: an escaping path fails before Listmonk is contacted", async () => {
		const { root } = await fixture();
		let contacted = false;
		const server = serverWith(root, []);
		(server as unknown as { client: ListmonkClient }).client = {
			template: {
				list: async () => {
					contacted = true;
					throw new Error("unexpected");
				},
			},
		} as unknown as ListmonkClient;
		const result = await call(
			server,
			"listmonk_check_template_manifest",
			manifest({ body_file: "../secret.html" }),
		);
		expect(result.isError).toBe(true);
		expect(result.structuredContent).toMatchObject({
			error: { code: "template_file_rejected" },
		});
		expect(contacted).toBe(false);
	});

	test("resolve_template_map takes names, not bodies, and never reads files", async () => {
		const result = await call(
			serverWith(undefined, ["<p>Hello</p>\n"]),
			"listmonk_resolve_template_map",
			{ locales: ["en"], messages: { welcome: { en: "Welcome" } } },
		);
		expect(result.isError).not.toBe(true);
		expect(result.structuredContent).toEqual({ messages: { welcome: { en: 1 } } });
	});
});

test("advertised MCP manifest schemas accept body_file instead of body", async () => {
	const { templatesTools } = await import("../../src/handlers/templates.js");
	for (const tool of templatesTools.filter((tool) =>
		tool.name.endsWith("_template_manifest"),
	)) {
		const schema = tool.inputSchema as unknown as {
			properties: { templates: { items: { anyOf: Record<string, unknown>[] } } };
		};
		for (const variant of schema.properties.templates.items.anyOf) {
			const properties = variant.properties as Record<string, unknown>;
			expect(properties.body_file).toBeDefined();
			expect(properties.body_source_file).toBeDefined();
			expect(variant.required as string[]).not.toContain("body");
			expect(variant.anyOf).toEqual([
				{ required: ["body"] },
				{ required: ["body_file"] },
			]);
		}
	}
});

test("a root replaced by a symlink after startup is refused", async () => {
	const { base, root } = await fixture();
	const resolved = resolveMcpTemplateRoot(root, {});
	const { rename } = await import("node:fs/promises");
	await rename(root, join(base, "moved"));
	await mkdir(join(base, "elsewhere"));
	await writeFile(join(base, "elsewhere", "secret.txt"), "outside");
	await symlink(join(base, "elsewhere"), root);
	const error = await failure(
		expandMcpTemplateManifestFiles(manifest({ body_file: "secret.txt" }), resolved),
	);
	expect(error.code).toBe("template_root_unavailable");
});
