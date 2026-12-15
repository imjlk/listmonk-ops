import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMCPTestSuite } from "../mcp-helper.js";
import { buildTestName, createTestClient, TEST_CONFIG } from "../setup.js";

const TESTS_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(TESTS_DIRECTORY, "../../../..");
const CLI_DIRECTORY = resolve(PROJECT_ROOT, "apps/cli");
const CLI_ENTRY = resolve(CLI_DIRECTORY, "src/index.ts");

type CliResult = {
	exitCode: number;
	stdout: string;
	stderr: string;
};

type TemplateSummary = {
	id: number;
	is_default?: boolean;
};

type SetDefaultTemplateResult = {
	id: number;
	set_default: true;
};

type TemplateManifestResult = {
	schema_version: 1;
	dry_run: boolean;
	results: Array<{
		name: string;
		action: "create" | "update" | "unchanged";
		applied: boolean;
	}>;
};

function resolveCliE2eCredential(
	config: Pick<typeof TEST_CONFIG, "apiToken" | "password">,
): string {
	return config.apiToken || config.password;
}

function runCliSetDefaultTemplate(templateId: number): CliResult {
	const result = Bun.spawnSync(
		["bun", CLI_ENTRY, "templates", "set-default", "--id", String(templateId)],
		{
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
		},
	);

	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString().trim(),
		stderr: result.stderr.toString().trim(),
	};
}

function runCliReconcileTemplateManifest(
	manifestPath: string,
	options: { confirm: boolean; dryRun: boolean; stateDirectory: string },
): CliResult {
	const args = ["bun", CLI_ENTRY];
	if (options.confirm) args.push("--confirm");
	args.push(
		"templates",
		"reconcile",
		"--manifest-file",
		manifestPath,
		options.dryRun ? "--dry-run" : "--no-dry-run",
		"--format=json",
	);
	const result = Bun.spawnSync(args, {
		cwd: CLI_DIRECTORY,
		env: {
			...process.env,
			BUN_FORCE_COLOR: "0",
			LISTMONK_API_URL: TEST_CONFIG.baseUrl,
			LISTMONK_USERNAME: TEST_CONFIG.username,
			LISTMONK_API_TOKEN: resolveCliE2eCredential(TEST_CONFIG),
			LISTMONK_OPS_AUDIT_STORE: join(
				options.stateDirectory,
				"operation-audit.json",
			),
			LISTMONK_OPS_WEBHOOK_STORE: join(
				options.stateDirectory,
				"outbound-webhooks.json",
			),
			LISTMONK_OPS_WEBHOOK_DATABASE_URL: "",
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

function parseCliTemplateOutput(result: CliResult): SetDefaultTemplateResult {
	const diagnosticOutput = [result.stdout, result.stderr]
		.filter(Boolean)
		.join("\n");
	if (result.exitCode !== 0) {
		throw new Error(
			`CLI template default selection failed with exit ${result.exitCode}: ${diagnosticOutput}`,
		);
	}

	const jsonStart = result.stdout.indexOf("{");
	if (jsonStart < 0) {
		throw new Error(
			`CLI template default selection did not return a JSON result: ${diagnosticOutput}`,
		);
	}

	const parsed = JSON.parse(
		result.stdout.slice(jsonStart),
	) as Partial<SetDefaultTemplateResult>;
	if (typeof parsed.id !== "number" || parsed.set_default !== true) {
		throw new Error(
			`CLI template default selection returned an invalid result: ${diagnosticOutput}`,
		);
	}
	return parsed as SetDefaultTemplateResult;
}

function parseCliManifestOutput(result: CliResult): TemplateManifestResult {
	const diagnosticOutput = [result.stdout, result.stderr]
		.filter(Boolean)
		.join("\n");
	if (result.exitCode !== 0) {
		throw new Error(
			`CLI template manifest reconciliation failed with exit ${result.exitCode}: ${diagnosticOutput}`,
		);
	}
	const jsonStart = result.stdout.indexOf("{");
	if (jsonStart < 0) {
		throw new Error(
			`CLI template manifest reconciliation did not return JSON: ${diagnosticOutput}`,
		);
	}
	return JSON.parse(result.stdout.slice(jsonStart)) as TemplateManifestResult;
}

function requireDefaultTemplate(
	templates: readonly TemplateSummary[] | undefined,
): TemplateSummary {
	const template = templates?.find(
		(candidate) => candidate.is_default === true && Number.isInteger(candidate.id),
	);
	if (!template) {
		throw new Error("Local Listmonk stack did not return a default template");
	}
	return template;
}

describe("Template default CLI and MCP parity", () => {
	const { client, utils } = createMCPTestSuite();

	test("selects a default template through both adapters and restores the local stack", async () => {
		const templatesResult = await client.callTool("listmonk_get_templates", {
			page: 1,
			per_page: 200,
			no_body: true,
		});
		const templates = utils.assertSuccess<{ results?: TemplateSummary[] }>(
			templatesResult,
			"Failed to list templates before CLI/MCP parity selection",
		);
		const originalDefault = requireDefaultTemplate(templates.results);
		const createdResult = await client.callTool("listmonk_create_template", {
			name: buildTestName("template-default-parity"),
			type: "campaign",
			subject: "CLI/MCP default template parity",
			body: '<html><body>{{ template "content" . }}</body></html>',
		});
		const createdEnvelope = utils.assertSuccess<{
			template?: TemplateSummary;
		}>(
			createdResult,
			"Failed to create template for CLI/MCP default parity",
		);
		const created = createdEnvelope.template as TemplateSummary;
		expect(created?.id).toBeDefined();

		try {
			const cliTemplate = parseCliTemplateOutput(
				runCliSetDefaultTemplate(created.id),
			);
			expect(cliTemplate).toEqual({ id: created.id, set_default: true });

			const mcpResult = await client.callTool("listmonk_set_default_template", {
				id: created.id,
			});
			utils.assertSuccess(
				mcpResult,
				"Failed to set the parity template through MCP",
			);
			expect(
				mcpResult.content.find((content) => content.type === "text")?.text,
			).toBe(
				"Default template set successfully",
			);
			expect(mcpResult.structuredContent).toEqual({
				id: created.id,
				set_default: true,
			});
		} finally {
			try {
				const restoreResult = await client.callTool(
					"listmonk_set_default_template",
					{ id: originalDefault.id },
				);
				utils.assertSuccess(
					restoreResult,
					"Failed to restore the original local default template",
				);
			} finally {
				const deleteResult = await client.callTool("listmonk_delete_template", {
					id: created.id,
					confirm: true,
				});
				utils.assertSuccess(
					deleteResult,
					"Failed to delete the CLI/MCP parity template after restoration",
				);
			}
		}
	});
});

describe("Template manifest CLI and MCP parity", () => {
	const { client, utils } = createMCPTestSuite();

	test("shares dry-run output, confirmation, and apply semantics", async () => {
		const stateDirectory = await mkdtemp(
			join(tmpdir(), "listmonk-ops-template-manifest-e2e-"),
		);
		const manifestPath = join(stateDirectory, "templates.json");
		const templateName = buildTestName("template-manifest-parity");
		const manifest = {
			schema_version: 1 as const,
			templates: [
				{
					// Campaign templates carry no subject in Listmonk 6.2, so the
					// manifest entry omits it.
					name: templateName,
					type: "campaign" as const,
					body: '<html><body>{{ template "content" . }}</body></html>',
				},
			],
		};
		await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
		let createdId: number | undefined;

		try {
			const blocked = runCliReconcileTemplateManifest(manifestPath, {
				confirm: false,
				dryRun: true,
				stateDirectory,
			});
			expect(blocked.exitCode).not.toBe(0);
			expect(`${blocked.stdout}\n${blocked.stderr}`).toContain(
				"requires explicit confirmation",
			);

			const cliPlan = parseCliManifestOutput(
				runCliReconcileTemplateManifest(manifestPath, {
					confirm: true,
					dryRun: true,
					stateDirectory,
				}),
			);
			const mcpPlanResult = await client.callTool(
				"listmonk_reconcile_template_manifest",
				{ ...manifest, dry_run: true, confirm: true },
			);
			const mcpPlan = utils.assertSuccess<TemplateManifestResult>(
				mcpPlanResult,
				"Failed to plan the template manifest through MCP",
			);
			expect(cliPlan).toEqual(mcpPlan);

			const applyResult = await client.callTool(
				"listmonk_reconcile_template_manifest",
				{ ...manifest, dry_run: false, confirm: true },
			);
			const applied = utils.assertSuccess<TemplateManifestResult>(
				applyResult,
				"Failed to apply the template manifest through MCP",
			);
			expect(applied).toEqual({
				schema_version: 1,
				dry_run: false,
				results: [
					{ name: templateName, action: "create", applied: true },
				],
			});

			// The applied manifest must re-plan as unchanged against the
			// state Listmonk actually persisted.
			const replanResult = await client.callTool(
				"listmonk_reconcile_template_manifest",
				{ ...manifest, dry_run: true, confirm: true },
			);
			expect(
				utils.assertSuccess<TemplateManifestResult>(
					replanResult,
					"Failed to re-plan the applied template manifest through MCP",
				),
			).toEqual({
				schema_version: 1,
				dry_run: true,
				results: [
					{ name: templateName, action: "unchanged", applied: false },
				],
			});

			const templatesResult = await client.callTool("listmonk_get_templates", {
				page: 1,
				per_page: 500,
				no_body: true,
			});
			const templates = utils.assertSuccess<{ results?: TemplateSummary[] }>(
				templatesResult,
				"Failed to resolve the reconciled template",
			);
			createdId = templates.results?.find(
				(template) =>
					(template as TemplateSummary & { name?: string }).name === templateName,
			)?.id;
			expect(createdId).toBeDefined();
		} finally {
			try {
				if (createdId !== undefined) {
					const deleteResult = await client.callTool("listmonk_delete_template", {
						id: createdId,
						confirm: true,
					});
					utils.assertSuccess(
						deleteResult,
						"Failed to delete the reconciled parity template",
					);
				}
			} finally {
				await rm(stateDirectory, { recursive: true, force: true });
			}
		}
	});
	test("loads template bodies from files relative to the manifest", async () => {
		const stateDirectory = await mkdtemp(
			join(tmpdir(), "listmonk-ops-template-manifest-files-e2e-"),
		);
		const manifestDirectory = join(stateDirectory, "mail");
		const manifestPath = join(manifestDirectory, "templates.json");
		const bodyPath = join(manifestDirectory, "html", "welcome.html");
		const templateName = buildTestName("template-manifest-files");
		await mkdir(join(manifestDirectory, "html"), { recursive: true });
		await writeFile(bodyPath, "<p>Hello {{ .Tx.Data.name }}</p>\n", "utf8");
		await writeFile(
			manifestPath,
			JSON.stringify({
				schema_version: 1,
				templates: [
					{
						name: templateName,
						type: "tx",
						subject: "Welcome",
						body_file: "html/welcome.html",
					},
				],
			}),
			"utf8",
		);
		let createdId: number | undefined;
		const run = (dryRun: boolean) =>
			parseCliManifestOutput(
				runCliReconcileTemplateManifest(manifestPath, {
					confirm: true,
					dryRun,
					stateDirectory,
				}),
			).results;

		try {
			expect(run(false)).toEqual([
				{ name: templateName, action: "create", applied: true },
			]);
			const templates = utils.assertSuccess<{ results?: TemplateSummary[] }>(
				await client.callTool("listmonk_get_templates", {
					page: 1,
					per_page: 500,
					no_body: true,
				}),
				"Failed to resolve the file-backed template",
			);
			createdId = templates.results?.find(
				(template) =>
					(template as TemplateSummary & { name?: string }).name === templateName,
			)?.id;
			expect(createdId).toBeDefined();
			const stored = utils.assertSuccess<{ body?: string }>(
				await client.callTool("listmonk_get_template", { id: createdId }),
				"Failed to read the file-backed template",
			);
			expect(stored.body).toBe("<p>Hello {{ .Tx.Data.name }}</p>\n");

			expect(run(true)).toEqual([
				{ name: templateName, action: "unchanged", applied: false },
			]);
			await writeFile(bodyPath, "<p>Hi {{ .Tx.Data.name }}</p>\n", "utf8");
			expect(run(true)).toEqual([
				{ name: templateName, action: "update", applied: false },
			]);
		} finally {
			try {
				if (createdId !== undefined) {
					utils.assertSuccess(
						await client.callTool("listmonk_delete_template", {
							id: createdId,
							confirm: true,
						}),
						"Failed to delete the file-backed template",
					);
				}
			} finally {
				await rm(stateDirectory, { recursive: true, force: true });
			}
		}
	});
});

function runCliTemplates(args: string[], stateDirectory: string): CliResult {
	const result = Bun.spawnSync(
		["bun", CLI_ENTRY, "templates", ...args, "--format=json"],
		{
			cwd: CLI_DIRECTORY,
			env: {
				...process.env,
				BUN_FORCE_COLOR: "0",
				LISTMONK_API_URL: TEST_CONFIG.baseUrl,
				LISTMONK_USERNAME: TEST_CONFIG.username,
				LISTMONK_API_TOKEN: resolveCliE2eCredential(TEST_CONFIG),
				LISTMONK_OPS_AUDIT_STORE: join(stateDirectory, "operation-audit.json"),
				LISTMONK_OPS_WEBHOOK_STORE: join(
					stateDirectory,
					"outbound-webhooks.json",
				),
				LISTMONK_OPS_WEBHOOK_DATABASE_URL: "",
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString().trim(),
		stderr: result.stderr.toString().trim(),
	};
}

function parseCliJson<T>(result: CliResult): T {
	const jsonStart = result.stdout.indexOf("{");
	if (jsonStart < 0) {
		throw new Error(
			`CLI did not return JSON (exit ${result.exitCode}): ${result.stdout}\n${result.stderr}`,
		);
	}
	return JSON.parse(result.stdout.slice(jsonStart)) as T;
}

type TemplateCheckReport = {
	drift: boolean;
	results: Array<{ name: string; action: string; changed_fields: string[] }>;
};

describe("Template check and resolve CLI and MCP parity", () => {
	const { client, utils } = createMCPTestSuite();

	async function applyManifest(templates: unknown[]): Promise<void> {
		utils.assertSuccess(
			await client.callTool("listmonk_reconcile_template_manifest", {
				schema_version: 1,
				templates,
				dry_run: false,
				confirm: true,
			}),
			"Failed to apply the fixture manifest",
		);
	}

	async function templateIdsByName(): Promise<Map<string, number>> {
		// Listmonk 6.2 returns every template here; the MCP list tool pages
		// locally and could hide new fixtures behind older templates.
		const response = await createTestClient().template.list({ query: { no_body: true } });
		if ("error" in response && response.error !== undefined) {
			throw new Error("Failed to list templates");
		}
		return new Map(
			(response.data?.results ?? []).flatMap((template) =>
				typeof template.id === "number" ? [[template.name ?? "", template.id] as const] : [],
			),
		);
	}

	async function deleteTemplates(names: string[]): Promise<void> {
		const ids = await templateIdsByName();
		for (const name of names) {
			const id = ids.get(name);
			if (id === undefined) continue;
			utils.assertSuccess(
				await client.callTool("listmonk_delete_template", { id, confirm: true }),
				"Failed to delete a check/resolve fixture template",
			);
		}
	}

	test("checks a match, a missing entry and a subject-only edit without writing", async () => {
		const stateDirectory = await mkdtemp(join(tmpdir(), "listmonk-ops-template-check-e2e-"));
		const manifestPath = join(stateDirectory, "templates.json");
		const name = buildTestName("template-check");
		const missing = buildTestName("template-check-missing");
		const entry = { name, type: "tx", subject: "Subject value one", body: "<p>Body value {{ .Tx.Data.code }}</p>" };
		const check = async (templates: unknown[]) => {
			const manifest = { schema_version: 1, templates };
			await writeFile(manifestPath, JSON.stringify(manifest), "utf8");
			const cli = runCliTemplates(["check", "--manifest-file", manifestPath], stateDirectory);
			const mcp = utils.assertSuccess<TemplateCheckReport>(
				await client.callTool("listmonk_check_template_manifest", manifest),
				"Failed to check the template manifest through MCP",
			);
			const report = parseCliJson<TemplateCheckReport>(cli);
			expect(report).toEqual(mcp);
			for (const value of ["Subject value", "Body value", "<p>"]) {
				expect(cli.stdout).not.toContain(value);
				expect(JSON.stringify(mcp)).not.toContain(value);
			}
			return { exitCode: cli.exitCode, report };
		};

		try {
			await applyManifest([entry]);
			expect(await check([entry])).toEqual({
				exitCode: 0,
				report: { drift: false, results: [{ name, action: "unchanged", changed_fields: [] }] },
			});
			expect(await check([entry, { ...entry, name: missing }])).toEqual({
				exitCode: 2,
				report: {
					drift: true,
					results: [
						{ name, action: "unchanged", changed_fields: [] },
						{ name: missing, action: "create", changed_fields: ["subject", "body"] },
					],
				},
			});
			expect(await check([{ ...entry, subject: "Subject value two" }])).toEqual({
				exitCode: 2,
				report: { drift: true, results: [{ name, action: "update", changed_fields: ["subject"] }] },
			});
			// The check never writes: the missing entry stays missing and the
			// subject edit was not applied.
			expect((await templateIdsByName()).has(missing)).toBe(false);
			expect(await check([entry])).toMatchObject({ exitCode: 0 });

			const failed = runCliTemplates(["check", "--manifest-file", join(stateDirectory, "absent.json")], stateDirectory);
			expect(failed.exitCode).toBe(1);
		} finally {
			try {
				await deleteTemplates([name, missing]);
			} finally {
				await rm(stateDirectory, { recursive: true, force: true });
			}
		}
	});

	test("resolves a locale map to tx template IDs and fails without a partial map", async () => {
		const stateDirectory = await mkdtemp(join(tmpdir(), "listmonk-ops-template-resolve-e2e-"));
		const mapPath = join(stateDirectory, "locales.json");
		const en = buildTestName("template-resolve-en");
		const fr = buildTestName("template-resolve-fr");
		const body = "<p>{{ .Tx.Data.code }}</p>";
		try {
			await applyManifest([
				{ name: en, type: "tx", subject: "Welcome", body },
				{ name: fr, type: "tx", subject: "Bienvenue", body },
			]);
			const ids = await templateIdsByName();
			const map = { locales: ["en", "fr"], messages: { welcome: { en, fr } } };
			await writeFile(mapPath, JSON.stringify(map), "utf8");
			const cli = runCliTemplates(["resolve", "--map-file", mapPath], stateDirectory);
			expect(cli.exitCode).toBe(0);
			const resolved = parseCliJson<{ messages: Record<string, Record<string, number>> }>(cli);
			expect(resolved).toEqual({ messages: { welcome: { en: ids.get(en)!, fr: ids.get(fr)! } } });
			expect(
				utils.assertSuccess<{ messages: Record<string, Record<string, number>> }>(
					await client.callTool("listmonk_resolve_template_map", map),
					"Failed to resolve the template map through MCP",
				),
			).toEqual(resolved);
			expect(cli.stdout).not.toContain("Bienvenue");

			await writeFile(
				mapPath,
				JSON.stringify({ locales: ["en", "fr", "de"], messages: { welcome: { en, fr, de: `${en}-missing` } } }),
				"utf8",
			);
			const failed = runCliTemplates(["resolve", "--map-file", mapPath], stateDirectory);
			expect(failed.exitCode).toBe(1);
			expect(failed.stdout).not.toContain('"messages"');
			// --format=json reports the failure as a JSON error object.
			// The CLI writes its JSON error object to stderr.
			const failure = JSON.parse(
				failed.stderr.slice(failed.stderr.indexOf("{")),
			) as { error?: { message?: string } };
			expect(failure.error?.message).toContain('message "welcome" locale "de"');
		} finally {
			try {
				await deleteTemplates([en, fr]);
			} finally {
				await rm(stateDirectory, { recursive: true, force: true });
			}
		}
	});
});
