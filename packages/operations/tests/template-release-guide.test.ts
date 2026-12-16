import type { ListmonkClient, Template } from "@listmonk-ops/openapi";
import * as runtime from "@listmonk-ops/openapi/runtime";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { listResponse, okResponse } from "./helpers/listmonk-responses";
import {
	invokeCheckTemplateManifestOperation,
	invokeResolveTemplateLocaleMapOperation,
} from "../src/templates";

// Keeps docs/template-release.md honest: its manifest, locale map and resolved
// output are run through the same operations the CLI uses.
const DOCS = resolve(import.meta.dir, "../../../docs");
const english = readFileSync(resolve(DOCS, "template-release.md"), "utf8");
const korean = readFileSync(resolve(DOCS, "template-release_ko.md"), "utf8");

function codeBlocks(markdown: string): Array<{ lang: string; code: string }> {
	return [...markdown.matchAll(/```(\w*)\n([\s\S]*?)```/gu)].map((match) => ({
		lang: match[1] ?? "",
		code: match[2] ?? "",
	}));
}

const json = codeBlocks(english)
	.filter(({ lang }) => lang === "json")
	.map(({ code }) => JSON.parse(code) as Record<string, unknown>);
const manifest = json.find((block) => "schema_version" in block)!;
const localeMap = json.find((block) => "locales" in block)!;
const resolved = json.find(
	(block) => "messages" in block && !("locales" in block),
)!;

const remote = [
	{
		id: 42,
		name: "Welcome EN",
		type: "tx",
		subject: "Welcome",
		body: "<p>Hello {{ .Tx.Data.name }}</p>\n",
	},
	{
		id: 57,
		name: "Welcome FR",
		type: "tx",
		subject: "Bienvenue",
		body: "<p>Bonjour {{ .Tx.Data.name }}</p>\n",
	},
] as Template[];

const context = {
	client: {
		template: {
			list: async () => listResponse(remote.map(({ body: _body, ...rest }) => rest as Template)),
			getById: async ({ path }: { path: { id: number } }) =>
				okResponse(remote.find((template) => template.id === path.id) as Template),
		},
	} as unknown as Pick<ListmonkClient, "template">,
};

describe("template release guide", () => {
	test("the Korean translation keeps the same headings and code blocks", () => {
		expect(codeBlocks(korean)).toEqual(codeBlocks(english));
		const headings = (markdown: string) => markdown.match(/^#{1,6} /gmu)?.length;
		expect(headings(korean)).toBe(headings(english));
	});

	test("the locale map resolves to the documented output", async () => {
		const output: unknown = await invokeResolveTemplateLocaleMapOperation(context, localeMap);
		expect(output).toEqual(resolved);
	});

	test("the manifest names the mapped templates and checks clean once bodies are expanded", async () => {
		const entries = manifest.templates as Array<Record<string, unknown>>;
		const expanded = {
			...manifest,
			templates: entries.map(({ body_file: _file, ...entry }) => ({
				...entry,
				body: remote.find((template) => template.name === entry.name)?.body,
			})),
		};
		expect(await invokeCheckTemplateManifestOperation(context, expanded)).toEqual({
			drift: false,
			results: [
				{ name: "Welcome EN", action: "unchanged", changed_fields: [] },
				{ name: "Welcome FR", action: "unchanged", changed_fields: [] },
			],
		});
		const mapped = Object.values(localeMap.messages as Record<string, Record<string, string>>).flatMap((locales) => Object.values(locales));
		expect(entries.map((entry) => entry.name)).toEqual(mapped);
	});

	test("the sender example uses only public runtime exports", () => {
		const ts = codeBlocks(english).find(({ lang }) => lang === "ts")!.code;
		const imported = /import \{([^}]+)\} from "@listmonk-ops\/openapi\/runtime"/u.exec(ts)![1]!
			.split(",")
			.map((name) => name.trim())
			.filter(Boolean);
		for (const name of imported) expect(typeof (runtime as Record<string, unknown>)[name]).toBe("function");
		expect(ts).toContain("idempotencyKey");
		expect(ts).toContain("sendOutcome");
	});
});
