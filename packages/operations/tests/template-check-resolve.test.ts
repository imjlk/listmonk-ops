import type { ListmonkClient, Template } from "@listmonk-ops/openapi";
import { describe, expect, mock, test } from "bun:test";
import { listResponse, okResponse } from "./helpers/listmonk-responses";
import {
	checkTemplateManifestOperation,
	invokeCheckTemplateManifestOperation,
	invokeReconcileTemplateManifestOperation,
	invokeResolveTemplateLocaleMapOperation,
	resolveTemplateLocaleMapOperation,
} from "../src/templates";

type TemplateClient = Pick<ListmonkClient, "template">;

const remote: Template[] = [
	{ id: 11, name: "Welcome", type: "tx", subject: "Hello", body: "<p>Hi</p>", body_source: "src" } as Template,
	{ id: 12, name: "Newsletter", type: "campaign", subject: "", body: '<p>{{ template "content" . }}</p>' } as Template,
	{ id: 13, name: "Unlisted", type: "tx", subject: "X", body: "<p>X</p>" } as Template,
];

function serverContext(templates: Template[] = remote) {
	const list = mock<TemplateClient["template"]["list"]>(async () =>
		listResponse(
			templates.map(
				({ body: _body, body_source: _source, ...rest }) => rest as Template,
			),
		),
	);
	const getById = mock<TemplateClient["template"]["getById"]>(
		async ({ path }) => {
			const found = templates.find((template) => template.id === path.id);
			return okResponse(found as Template);
		},
	);
	const create = mock<TemplateClient["template"]["create"]>(async () => {
		throw new Error("create must not be called");
	});
	const update = mock<TemplateClient["template"]["update"]>(async () => {
		throw new Error("update must not be called");
	});
	const client = {
		template: { list, getById, create, update },
	} as unknown as TemplateClient;
	return { context: { client }, list, getById, create, update };
}

const welcome = {
	name: "Welcome",
	type: "tx" as const,
	subject: "Hello",
	body: "<p>Hi</p>",
};

describe("templates.check", () => {
	test("is a read-only operation without confirmation", () => {
		expect(checkTemplateManifestOperation.safety.readOnlyHint).toBe(true);
		expect(checkTemplateManifestOperation.safety.destructiveHint).toBe(false);
		expect(checkTemplateManifestOperation.spec?.policy.confirmation).toBe("never");
		expect(checkTemplateManifestOperation.spec?.effects).toEqual([{ kind: "read", resource: "template" }]);
		expect(Object.keys(checkTemplateManifestOperation.inputJsonSchema.properties ?? {})).not.toContain("dry_run");
	});

	test("reports a match, a missing entry and a subject-only edit without values", async () => {
		const server = serverContext();
		const report = await invokeCheckTemplateManifestOperation(server.context, {
			schema_version: 1,
			templates: [
				welcome,
				{ name: "Missing", type: "tx", subject: "Secret subject", body: "<p>Secret body</p>", body_source: "secret source" },
				{ ...welcome, name: "Unlisted", subject: "Changed subject", body: "<p>X</p>" },
			],
		});
		expect(report).toEqual({
			drift: true,
			results: [
				{ name: "Welcome", action: "unchanged", changed_fields: [] },
				{ name: "Missing", action: "create", changed_fields: ["subject", "body", "body_source"] },
				{ name: "Unlisted", action: "update", changed_fields: ["subject"] },
			],
		});
		const serialized = JSON.stringify(report);
		for (const value of ["Secret", "Changed subject", "<p>", "secret source", "Hello"]) {
			expect(serialized).not.toContain(value);
		}
		expect(server.create).not.toHaveBeenCalled();
		expect(server.update).not.toHaveBeenCalled();
	});

	test("reports no drift for a matching manifest and leaves unlisted templates out", async () => {
		const server = serverContext();
		const report = await invokeCheckTemplateManifestOperation(server.context, {
			schema_version: 1,
			templates: [{ ...welcome, body_source: "" }],
		});
		expect(report).toEqual({ drift: false, results: [{ name: "Welcome", action: "unchanged", changed_fields: [] }] });
	});

	test("shares the reconcile comparison: campaign subjects and empty body_source are unmanaged", async () => {
		const server = serverContext();
		const manifest = {
			schema_version: 1 as const,
			templates: [
				{ name: "Newsletter", type: "campaign" as const, body: '<p>Changed {{ template "content" . }}</p>' },
				{ ...welcome, body: "<p>New</p>", body_source: "new source" },
			],
		};
		const check = await invokeCheckTemplateManifestOperation(server.context, manifest);
		const plan = await invokeReconcileTemplateManifestOperation(server.context, { ...manifest, dry_run: true });
		expect(check.results.map(({ name, action }) => ({ name, action }))).toEqual(
			plan.results.map(({ name, action }) => ({ name, action })),
		);
		expect(check.results.map(({ changed_fields }) => changed_fields)).toEqual([["body"], ["body", "body_source"]]);
	});

	test("rejects apply controls, duplicate names and type changes", async () => {
		const server = serverContext();
		for (const control of [{ dry_run: false }, { dry_run: true }, { apply: true }]) {
			await expect(
				invokeCheckTemplateManifestOperation(server.context, { schema_version: 1, templates: [welcome], ...control }),
			).rejects.toThrow("no apply controls");
		}
		await expect(
			invokeCheckTemplateManifestOperation(server.context, { schema_version: 1, templates: [welcome, welcome] }),
		).rejects.toThrow("duplicate name");
		await expect(
			invokeCheckTemplateManifestOperation(server.context, {
				schema_version: 1,
				templates: [{ name: "Newsletter", type: "tx", subject: "S", body: "<p>B</p>" }],
			}),
		).rejects.toThrow("cannot change");
		expect(server.list).toHaveBeenCalledTimes(1);
	});
});

const localeTemplates: Template[] = [
	{ id: 42, name: "Welcome EN", type: "tx" },
	{ id: 57, name: "Welcome FR", type: "tx" },
	{ id: 60, name: "Reset EN", type: "tx" },
	{ id: 61, name: "Reset FR", type: "tx" },
	{ id: 70, name: "Digest", type: "campaign" },
	{ id: 80, name: "Twice", type: "tx" },
	{ id: 81, name: "Twice", type: "tx" },
	{ id: 0, name: "Broken", type: "tx" },
] as Template[];

function localeContext(templates: Template[] = localeTemplates) {
	const list = mock<TemplateClient["template"]["list"]>(async () =>
		listResponse(templates),
	);
	return {
		context: { client: { template: { list } } as unknown as TemplateClient },
		list,
	};
}

describe("templates.check concurrency", () => {
	test("fails when a template is renamed between the list and the detail read", async () => {
		const server = serverContext();
		server.getById.mockImplementation(async () => okResponse({ ...remote[0]!, name: "Other" } as Template));
		await expect(
			invokeCheckTemplateManifestOperation(server.context, { schema_version: 1, templates: [welcome] }),
		).rejects.toThrow("renamed while planning");
	});
});

describe("templates.resolve", () => {
	test("rejects reserved keys instead of silently dropping a declaration", async () => {
		const { context, list } = localeContext();
		for (const raw of [
			'{"locales":["en"],"messages":{"__proto__":{"en":"Missing"},"normal":{"en":"Welcome EN"}}}',
			'{"locales":["en"],"messages":{"normal":{"en":"Welcome EN","__proto__":"x"}}}',
			'{"locales":["__proto__"],"messages":{"normal":{"__proto__":"Welcome EN"}}}',
		]) {
			await expect(invokeResolveTemplateLocaleMapOperation(context, JSON.parse(raw))).rejects.toThrow("reserved keys");
		}
		expect(list).not.toHaveBeenCalled();
	});

	test("is a read-only operation without confirmation", () => {
		expect(resolveTemplateLocaleMapOperation.safety.readOnlyHint).toBe(true);
		expect(resolveTemplateLocaleMapOperation.spec?.policy.confirmation).toBe("never");
	});

	test("resolves every message and locale to a sorted ID table", async () => {
		const { context, list } = localeContext();
		const output = await invokeResolveTemplateLocaleMapOperation(context, {
			locales: ["fr", "en"],
			messages: {
				welcome: { fr: "Welcome FR", en: "Welcome EN" },
				reset: { en: "Reset EN", fr: "Reset FR" },
			},
		});
		expect(output).toEqual({ messages: { reset: { en: 60, fr: 61 }, welcome: { en: 42, fr: 57 } } });
		expect(JSON.stringify(output)).toBe('{"messages":{"reset":{"en":60,"fr":61},"welcome":{"en":42,"fr":57}}}');
		expect(list).toHaveBeenCalledTimes(1);
		expect(list.mock.calls[0]?.[0]).toEqual({ query: { no_body: true } });
	});

	test("gives different IDs for identical names on two targets", async () => {
		const input = { locales: ["en"], messages: { welcome: { en: "Welcome EN" } } };
		const first = await invokeResolveTemplateLocaleMapOperation(localeContext().context, input);
		const second = await invokeResolveTemplateLocaleMapOperation(
			localeContext([{ id: 901, name: "Welcome EN", type: "tx" } as Template]).context,
			input,
		);
		expect(first.messages.welcome).toEqual({ en: 42 });
		expect(second.messages.welcome).toEqual({ en: 901 });
	});

	test("rejects missing and undeclared locales before reading templates", async () => {
		const { context, list } = localeContext();
		await expect(
			invokeResolveTemplateLocaleMapOperation(context, {
				locales: ["en", "fr"],
				messages: { welcome: { en: "Welcome EN", de: "Welcome DE" } },
			}),
		).rejects.toThrow(/"welcome" has no template for locale "fr".*"welcome" uses undeclared locale "de"|"welcome" uses undeclared locale "de".*"welcome" has no template for locale "fr"/u);
		for (const input of [
			{ locales: [], messages: { a: {} } },
			{ locales: ["en", "en"], messages: { a: { en: "Welcome EN" } } },
			{ locales: ["en"], messages: {} },
			{ locales: ["e n"], messages: { a: { "e n": "Welcome EN" } } },
		]) {
			await expect(invokeResolveTemplateLocaleMapOperation(context, input)).rejects.toThrow();
		}
		expect(list).not.toHaveBeenCalled();
	});

	test("fails on missing, ambiguous, wrong-type or invalid templates with no partial map", async () => {
		const { context } = localeContext();
		let failure: unknown;
		try {
			await invokeResolveTemplateLocaleMapOperation(context, {
				locales: ["en", "fr"],
				messages: {
					welcome: { en: "Welcome EN", fr: "Welcome DE" },
					digest: { en: "Digest", fr: "Twice" },
					broken: { en: "Broken", fr: "Welcome FR" },
				},
			});
		} catch (error) {
			failure = error;
		}
		expect(failure).toBeInstanceOf(Error);
		const message = (failure as Error).message;
		expect(message).toContain('message "welcome" locale "fr": no template named "Welcome DE"');
		expect(message).toContain('message "digest" locale "en": template "Digest" has type "campaign", not tx');
		expect(message).toContain('message "digest" locale "fr": 2 templates are named "Twice"');
		expect(message).toContain('message "broken" locale "en": template "Broken" has an invalid ID');
		expect(message).not.toContain("57");
		expect(message).not.toContain("42");
	});
});
