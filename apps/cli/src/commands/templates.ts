import {
	createFileBackedResourceCreateIdempotencyStore,
	type OutputUtils,
	type ResourceCreateIdempotencyStore,
} from "@listmonk-ops/common";
import { createHash } from "node:crypto";
import { getOutput } from "../lib/output";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import {
	invokeCreateTemplateOperation,
	invokeDeleteTemplateOperation,
	invokeGetTemplateOperation,
	invokeGetTemplatesOperation,
	invokeCheckTemplateManifestOperation,
	invokeReconcileTemplateManifestOperation,
	invokeResolveTemplateLocaleMapOperation,
	invokeSetDefaultTemplateOperation,
	invokePreviewTemplateOperation,
	invokeUpdateTemplateOperation,
	MAX_TEMPLATE_MANIFEST_BYTES,
	OperationExecutionError,
} from "@listmonk-ops/operations";
import { z } from "zod";
import {
	defineCommand,
	defineGroup,
	type HandlerArgs,
	option,
} from "../lib/command";
import {
	parseJson,
	positiveIntegerIdSchema,
	toErrorMessage,
} from "../lib/command-utils";
import { getListmonkClient, resolveListmonkSession } from "../lib/listmonk";
import { expandTemplateManifestFiles } from "../lib/template-manifest-files";

type TemplatesOutput = Pick<
	typeof OutputUtils,
	"info" | "json" | "success" | "table"
>;

function hashCreatePayload(serialized: string): string {
	return createHash("sha256").update(serialized).digest("hex");
}

export interface TemplatesCliContext {
	createIdempotencyStore?: ResourceCreateIdempotencyStore;
	hashCreatePayload?: (serialized: string) => string;
	target?: { baseUrl?: string; username?: string };
	client: Pick<ListmonkClient, "template">;
	output: TemplatesOutput;
}

export interface ListTemplatesInput {
	page?: number;
	per_page?: number;
	no_body?: boolean;
}

export interface CreateTemplateInput {
	name: string;
	idempotency_key?: string;
	type?: "campaign" | "campaign_visual" | "tx";
	subject?: string;
	body_source?: string;
	body: string;
}

export type UpdateTemplateInput = Partial<CreateTemplateInput> & { id: number };

export function createTemplateCommandError(context: string, error: unknown): Error {
	if (error instanceof OperationExecutionError) return error;
	return new Error(`${context}: ${toErrorMessage(error)}`, { cause: error });
}

export async function renderTemplates(
	context: TemplatesCliContext,
	input: ListTemplatesInput,
): Promise<void> {
	const page = await invokeGetTemplatesOperation(context, input);
	if (page.results.length === 0) {
		context.output.info("No templates found");
	}
	context.output.table(page.results as Record<string, unknown>[]);
}

export async function renderTemplate(
	context: TemplatesCliContext,
	input: { id: number },
): Promise<void> {
	context.output.json(await invokeGetTemplateOperation(context, input));
}

export async function renderCreateTemplate(
	context: TemplatesCliContext,
	input: CreateTemplateInput,
): Promise<void> {
	const result = await invokeCreateTemplateOperation(context, input);
	context.output.success(
		result.created
			? `Template created: ${result.template.id ?? input.name}`
			: `Template already created: ${result.template.id ?? input.name}`,
	);
	context.output.json(result);
}

export async function renderUpdateTemplate(
	context: TemplatesCliContext,
	input: UpdateTemplateInput,
): Promise<void> {
	const template = await invokeUpdateTemplateOperation(context, input);
	context.output.success(`Template updated: ${input.id}`);
	context.output.json(template);
}

export async function renderDeleteTemplate(
	context: TemplatesCliContext,
	input: { id: number },
): Promise<void> {
	const result = await invokeDeleteTemplateOperation(context, input);
	context.output.success(
		result.deleted
			? `Template deleted: ${input.id}`
			: `Template already deleted: ${input.id}`,
	);
	context.output.json(result);
}

export async function renderPreviewTemplate(
	context: TemplatesCliContext,
	input: { id: number },
): Promise<void> {
	const preview = await invokePreviewTemplateOperation(context, input);
	context.output.success(
		`Template ${input.id} rendered preview (${preview.html.length} characters)`,
	);
	context.output.json(preview);
}

export async function handlePreviewTemplateCommand({
	flags,
	...args
}: HandlerArgs<{ id: number }>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderPreviewTemplate(
			{ client, output: getOutput() },
			{
				id: flags.id,
			},
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to preview template", error);
	}
}

export async function renderSetDefaultTemplate(
	context: TemplatesCliContext,
	input: { id: number },
): Promise<void> {
	const template = await invokeSetDefaultTemplateOperation(context, input);
	context.output.success(`Default template set: ${input.id}`);
	context.output.json(template);
}

export async function renderReconcileTemplateManifest(
	context: TemplatesCliContext,
	input: unknown,
): Promise<void> {
	const result = await invokeReconcileTemplateManifestOperation(context, input);
	const appliedCount = result.results.filter(({ applied }) => applied).length;
	const summary = result.dry_run
		? `${result.results.length} entries`
		: `${appliedCount} changed, ${result.results.length - appliedCount} unchanged`;
	context.output.success(
		`Template manifest ${result.dry_run ? "planned" : "applied"}: ${summary}`,
	);
	context.output.json(result);
}

type ListCommandFlags = { page?: number; "per-page"?: number; "no-body"?: boolean };

export async function handleListTemplatesCommand({
	flags,
	...args
}: HandlerArgs<ListCommandFlags>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderTemplates(
			{ client, output: getOutput() },
			{
				page: flags.page,
				per_page: flags["per-page"],
				no_body: flags["no-body"],
			},
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to list templates", error);
	}
}

export async function handleGetTemplateCommand({
	flags,
	...args
}: HandlerArgs<{ id: number }>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderTemplate({ client, output: getOutput() }, { id: flags.id });
	} catch (error) {
		throw createTemplateCommandError("Failed to get template", error);
	}
}

type CreateCommandFlags = {
	name: string;
	"idempotency-key"?: string;
	type: "campaign" | "campaign_visual" | "tx";
	subject?: string;
	body: string;
	"body-source"?: string;
};

export async function handleCreateTemplateCommand({
	flags,
	...args
}: HandlerArgs<CreateCommandFlags>): Promise<void> {
	try {
		const session = await resolveListmonkSession(args, {
			requireAuth: true,
		});
		if (!session.client) {
			throw new Error("Listmonk client is not available");
		}
		const client = session.client;
		await renderCreateTemplate(
			{
				client,
				output: getOutput(),
				createIdempotencyStore:
					createFileBackedResourceCreateIdempotencyStore(),
				hashCreatePayload,
				target: { baseUrl: session.baseUrl, username: session.username },
			},
			{
				name: flags.name,
				idempotency_key: flags["idempotency-key"],
				type: flags.type,
				subject: flags.subject,
				body: flags.body,
				body_source: flags["body-source"],
			},
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to create template", error);
	}
}

type UpdateCommandFlags = {
	id: number;
	name?: string;
	type?: "campaign" | "campaign_visual" | "tx";
	subject?: string;
	body?: string;
	"body-source"?: string;
};

export async function handleUpdateTemplateCommand({
	flags,
	...args
}: HandlerArgs<UpdateCommandFlags>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderUpdateTemplate(
			{ client, output: getOutput() },
			{
				id: flags.id,
				name: flags.name,
				type: flags.type,
				subject: flags.subject,
				body: flags.body,
				body_source: flags["body-source"],
			},
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to update template", error);
	}
}

export async function handleDeleteTemplateCommand({
	flags,
	...args
}: HandlerArgs<{ id: number }>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderDeleteTemplate(
			{ client, output: getOutput() },
			{ id: flags.id },
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to delete template", error);
	}
}

export async function handleSetDefaultTemplateCommand({
	flags,
	...args
}: HandlerArgs<{ id: number }>): Promise<void> {
	try {
		const client = await getListmonkClient(args);
		await renderSetDefaultTemplate(
			{ client, output: getOutput() },
			{ id: flags.id },
		);
	} catch (error) {
		throw createTemplateCommandError("Failed to set default template", error);
	}
}

/**
 * Read a manifest file and resolve its body_file and body_source_file
 * references, checking every entry before Listmonk is contacted.
 */
async function loadTemplateManifestFile(
	path: string,
): Promise<Record<string, unknown>> {
	const file = Bun.file(path);
	if (!(await file.exists())) {
		throw new Error(`File not found: ${path}`);
	}
	if (file.size > MAX_TEMPLATE_MANIFEST_BYTES) {
		throw new Error(
			`Template manifest exceeds the ${MAX_TEMPLATE_MANIFEST_BYTES}-byte limit`,
		);
	}
	const parsed = parseJson<unknown>(await file.text(), "template manifest");
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error("Template manifest must contain a JSON object");
	}
	return expandTemplateManifestFiles(parsed as Record<string, unknown>, path);
}

/** Exit code for a completed check that found drift; failures exit 1. */
export const TEMPLATE_CHECK_DRIFT_EXIT_CODE = 2;

export async function renderCheckTemplateManifest(
	context: TemplatesCliContext,
	input: unknown,
): Promise<boolean> {
	const result = await invokeCheckTemplateManifestOperation(context, input);
	const changed = result.results.filter(({ action }) => action !== "unchanged");
	context.output.info(
		result.drift
			? `Template manifest drift: ${changed.length} of ${result.results.length} entries would change`
			: `Template manifest matches: ${result.results.length} entries unchanged`,
	);
	context.output.json(result);
	return result.drift;
}

export async function handleCheckTemplateManifestCommand({
	flags,
	...args
}: HandlerArgs<{ "manifest-file": string }>): Promise<void> {
	let drift: boolean;
	try {
		const manifest = await loadTemplateManifestFile(flags["manifest-file"]);
		const client = await getListmonkClient(args);
		drift = await renderCheckTemplateManifest(
			{ client, output: getOutput() },
			manifest,
		);
	} catch (error) {
		throw createTemplateCommandError(
			"Failed to check template manifest",
			error,
		);
	}
	// 0 = match, 2 = drift, 1 = the check itself failed (thrown above).
	if (drift) process.exitCode = TEMPLATE_CHECK_DRIFT_EXIT_CODE;
}

/** Upper bound for a locale map file; the map holds names only. */
export const MAX_TEMPLATE_LOCALE_MAP_BYTES = 256 * 1024;

export async function renderResolveTemplateLocaleMap(
	context: TemplatesCliContext,
	input: unknown,
): Promise<void> {
	const result = await invokeResolveTemplateLocaleMapOperation(context, input);
	context.output.json(result);
}

export async function handleResolveTemplateLocaleMapCommand({
	flags,
	...args
}: HandlerArgs<{ "map-file": string }>): Promise<void> {
	try {
		const file = Bun.file(flags["map-file"]);
		if (!(await file.exists())) {
			throw new Error(`File not found: ${flags["map-file"]}`);
		}
		if (file.size > MAX_TEMPLATE_LOCALE_MAP_BYTES) {
			throw new Error(
				`Template locale map exceeds the ${MAX_TEMPLATE_LOCALE_MAP_BYTES}-byte limit`,
			);
		}
		const parsed = parseJson<unknown>(await file.text(), "template locale map");
		const client = await getListmonkClient(args);
		await renderResolveTemplateLocaleMap(
			{ client, output: getOutput() },
			parsed,
		);
	} catch (error) {
		throw createTemplateCommandError(
			"Failed to resolve template locale map",
			error,
		);
	}
}

type ReconcileCommandFlags = {
	"manifest-file": string;
	"dry-run": boolean;
};

export async function handleReconcileTemplateManifestCommand({
	flags,
	...args
}: HandlerArgs<ReconcileCommandFlags>): Promise<void> {
	try {
		// defineCommand enforces the operation's destructive safety metadata and
		// global --confirm flag before this handler can read or apply a manifest.
		const manifest = await loadTemplateManifestFile(flags["manifest-file"]);
		const client = await getListmonkClient(args);
		await renderReconcileTemplateManifest(
			{ client, output: getOutput() },
			{
				...manifest,
				dry_run: flags["dry-run"],
			},
		);
	} catch (error) {
		throw createTemplateCommandError(
			"Failed to reconcile template manifest",
			error,
		);
	}
}

const templateTypeOption = z.enum(["campaign", "campaign_visual", "tx"]).default(
	"campaign",
);

export default defineGroup({
	name: "templates",
	description: "Manage templates",
	commands: [
		defineCommand({
			name: "list",
			operationId: "templates.list",
			description: "List templates",
			options: {
				page: option(z.coerce.number().int().positive().optional(), {
					description: "Page number",
				}),
				"per-page": option(z.coerce.number().int().positive().optional(), {
					description: "Items per page",
				}),
				"no-body": option(z.boolean().optional(), {
					description: "Omit template bodies",
				}),
			},
			handler: handleListTemplatesCommand,
		}),
		defineCommand({
			name: "get",
			operationId: "templates.get",
			description: "Get template details",
			options: {
				id: option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
			},
			handler: handleGetTemplateCommand,
		}),
		defineCommand({
			name: "create",
			operationId: "templates.create",
			description: "Create a template",
			options: {
				name: option(z.string().trim().min(1), { description: "Template name" }),
				"idempotency-key": option(
					z.string().trim().min(1).max(200).optional(),
					{
						description:
							"Caller-scoped create key; an identical retry with the same key replays the originally created template",
					},
				),
				type: option(templateTypeOption, { description: "Template type" }),
				subject: option(z.string().trim().optional(), {
					description: "Email subject",
				}),
				body: option(z.string().min(1), { description: "Template body" }),
				"body-source": option(z.string().optional(), {
					description: "Visual editor source",
				}),
			},
			handler: handleCreateTemplateCommand,
		}),
		defineCommand({
			name: "update",
			operationId: "templates.update",
			description: "Update a template",
			options: {
				id: option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
				name: option(z.string().trim().min(1).optional(), {
					description: "Template name",
				}),
				type: option(z.enum(["campaign", "campaign_visual", "tx"]).optional(), {
					description: "Template type",
				}),
				subject: option(z.string().optional(), { description: "Email subject" }),
				body: option(z.string().min(1).optional(), {
					description: "Template body",
				}),
				"body-source": option(z.string().optional(), {
					description: "Visual editor source",
				}),
			},
			handler: handleUpdateTemplateCommand,
		}),
		defineCommand({
			name: "delete",
			operationId: "templates.delete",
			description: "Delete a template",
			options: {
				id: option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
			},
			handler: handleDeleteTemplateCommand,
		}),
		defineCommand({
			name: "preview",
			operationId: "templates.preview",
			description: "Render the stored template to HTML without sending",
			options: {
				id: option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
			},
			handler: handlePreviewTemplateCommand,
		}),
		defineCommand({
			name: "set-default",
			operationId: "templates.set-default",
			description: "Set a template as default",
			options: {
				id: option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
			},
			handler: handleSetDefaultTemplateCommand,
		}),
		defineCommand({
			name: "reconcile",
			operationId: "templates.reconcile",
			description: "Plan or apply a versioned template manifest",
			options: {
				"manifest-file": option(z.string().trim().min(1), {
					description: "Path to a versioned template manifest JSON file",
					fileType: "path",
				}),
				"dry-run": option(z.boolean().default(true), {
					description: "Plan without changing Listmonk",
				}),
			},
			handler: handleReconcileTemplateManifestCommand,
		}),
		defineCommand({
			name: "check",
			operationId: "templates.check",
			description:
				"Compare a template manifest with Listmonk without writing (exit 0 match, 2 drift, 1 failure)",
			options: {
				"manifest-file": option(z.string().trim().min(1), {
					description: "Path to a versioned template manifest JSON file",
					fileType: "path",
				}),
			},
			handler: handleCheckTemplateManifestCommand,
		}),
		defineCommand({
			name: "resolve",
			operationId: "templates.resolve",
			description:
				"Resolve a message/locale template name map to tx template IDs without writing",
			options: {
				"map-file": option(z.string().trim().min(1), {
					description: "Path to a locale map JSON file",
					fileType: "path",
				}),
			},
			handler: handleResolveTemplateLocaleMapCommand,
		}),
	],
});
