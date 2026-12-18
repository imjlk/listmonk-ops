import { describe, expect, test } from "bun:test";
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Includes bounded delivery overrides (messenger, subject, content type, and
// alternate body), the Basic authorization scheme, the loopback HTTP opt-in and
// the per-call idempotency key, the send outcome and the completion hook while
// preserving a narrow single-endpoint Worker surface. The typed template sender
// shares the same budget.
const runtimeBundleBudgetBytes = 27_500;
// The enhanced client keeps a per-attempt deadline through the response body,
// strict timeout/retry validation, and write guards for redirects and
// redacted settings credentials, including encoded nested URL markers. The
// settings guard names each offending key path and explains which secrets
// Listmonk keeps when sent empty, and settings updates say what to change
// for the 400s Listmonk 7 answers without saying.
const enhancedClientBudgetBytes = 38_000;

async function buildRuntimeArtifact(): Promise<void> {
	await build({
		bundle: true,
		entryPoints: [resolve(packageDirectory, "runtime.ts")],
		format: "esm",
		logLevel: "silent",
		minify: true,
		outfile: resolve(packageDirectory, "dist/runtime.js"),
		platform: "browser",
	});
}

async function bundleConsumer(contents: string): Promise<string> {
	const result = await build({
		stdin: {
			contents,
			loader: "ts",
			resolveDir: packageDirectory,
			sourcefile: "tree-shaking-consumer.ts",
		},
		bundle: true,
		format: "esm",
		logLevel: "silent",
		minify: true,
		platform: "browser",
		treeShaking: true,
		write: false,
	});
	const output = result.outputFiles[0];
	if (!output) throw new Error("esbuild did not produce a consumer bundle");
	return output.text;
}

function generatedEndpointUrls(bundle: string): string[] {
	const urls = Array.from(bundle.matchAll(/url:"([^"]+)"/g), (match) => {
		const url = match[1];
		// The capture group is not optional, so every match carries a URL.
		if (url === undefined) throw new Error(`No URL captured: ${match[0]}`);
		return url;
	});
	return [...new Set(urls)].sort();
}

describe("OpenAPI consumer tree-shaking", () => {
	test("keeps the raw client factory free of generated endpoints", async () => {
		const bundle = await bundleConsumer(`
			import { createClient } from "./index.ts";
			globalThis.__treeShakingProbe = createClient;
		`);

		expect(generatedEndpointUrls(bundle)).toEqual([]);
		expect(Buffer.byteLength(bundle)).toBeLessThan(12_000);
	});

	test("drops endpoints that the enhanced client does not expose", async () => {
		const bundle = await bundleConsumer(`
			import { createListmonkClient } from "./index.ts";
			globalThis.__treeShakingProbe = createListmonkClient;
		`);
		const urls = generatedEndpointUrls(bundle);

		expect(urls).toHaveLength(46);
		expect(urls).toContain("/lists");
		expect(urls).not.toContain("/lang/{lang}");
		expect(urls).toContain("/maintenance/analytics/{type}");
		expect(urls).not.toContain("/public/subscription");
		expect(Buffer.byteLength(bundle)).toBeLessThan(enhancedClientBudgetBytes);
	});

	test("keeps a single raw SDK operation isolated", async () => {
		const bundle = await bundleConsumer(`
			import { getLists } from "./sdk.ts";
			globalThis.__treeShakingProbe = getLists;
		`);

		expect(generatedEndpointUrls(bundle)).toEqual(["/lists"]);
		expect(Buffer.byteLength(bundle)).toBeLessThan(12_000);
	});

	test("keeps the Workers runtime helper limited to transactional delivery", async () => {
		const bundle = await bundleConsumer(`
			import { createListmonkRuntimeClient, sendExternalTransactionalEmail } from "./runtime.ts";
			globalThis.__treeShakingProbe = { createListmonkRuntimeClient, sendExternalTransactionalEmail };
		`);

		expect(generatedEndpointUrls(bundle)).toEqual(["/tx"]);
		// Keep the opaque client and bounded payload validation within a small
		// Worker entrypoint while retaining only the transactional endpoint.
		expect(Buffer.byteLength(bundle)).toBeLessThan(runtimeBundleBudgetBytes);
	});

	test("keeps a typed template sender limited to transactional delivery", async () => {
		const bundle = await bundleConsumer(`
			import { createListmonkRuntimeClient, defineTransactionalTemplate } from "./runtime.ts";
			globalThis.__treeShakingProbe = { createListmonkRuntimeClient, defineTransactionalTemplate };
		`);

		expect(generatedEndpointUrls(bundle)).toEqual(["/tx"]);
		expect(Buffer.byteLength(bundle)).toBeLessThan(runtimeBundleBudgetBytes);
	});

	test("exposes the same bounded helper through the built runtime subpath", async () => {
		await buildRuntimeArtifact();
		const runtimePath = await Bun.resolve(
			"@listmonk-ops/openapi/runtime",
			packageDirectory,
		);
		expect(runtimePath).toBe(resolve(packageDirectory, "dist/runtime.js"));
		const runtime = await import(runtimePath);
		expect(Object.keys(runtime).sort()).toEqual([
			"ListmonkRuntimeError",
			"createListmonkRuntimeClient",
			"createListmonkTokenAuthorization",
			"defineTransactionalTemplate",
			"inspectSubscriberMembership",
			"normalizeListmonkApiBaseUrl",
			"reconcileSubscriberMembership",
			"sendExternalTransactionalEmail",
		]);

		const bundle = await bundleConsumer(`
			import { createListmonkRuntimeClient, sendExternalTransactionalEmail } from "@listmonk-ops/openapi/runtime";
			globalThis.__treeShakingProbe = { createListmonkRuntimeClient, sendExternalTransactionalEmail };
		`);
		expect(generatedEndpointUrls(bundle)).toEqual(["/tx"]);
		expect(Buffer.byteLength(bundle)).toBeLessThan(runtimeBundleBudgetBytes);
	});
	test("keeps membership reconciliation Fetch-only and free of mail sending endpoints", async () => {
		const bundle = await bundleConsumer(`
			import { createListmonkRuntimeClient, reconcileSubscriberMembership } from "./runtime.ts";
			globalThis.__treeShakingProbe = { createListmonkRuntimeClient, reconcileSubscriberMembership };
		`);
		expect(generatedEndpointUrls(bundle)).toEqual([
			"/lists/{list_id}", "/subscribers", "/subscribers/lists", "/subscribers/{id}",
		]);
		expect(bundle).not.toContain("node:fs");
		expect(bundle).not.toContain("Bun.");
		expect(Buffer.byteLength(bundle)).toBeLessThan(25_000);
	});
	test("keeps membership inspection limited to read endpoints", async () => {
		const bundle = await bundleConsumer(`
			import { createListmonkRuntimeClient, inspectSubscriberMembership } from "./runtime.ts";
			globalThis.__treeShakingProbe = { createListmonkRuntimeClient, inspectSubscriberMembership };
		`);
		expect(generatedEndpointUrls(bundle)).toEqual([
			"/lists/{list_id}", "/subscribers", "/subscribers/{id}",
		]);
		expect(bundle).not.toContain("manageSubscriberLists");
		expect(bundle).not.toContain("preconfirm_subscriptions");
		expect(Buffer.byteLength(bundle)).toBeLessThan(25_000);
	});

});
