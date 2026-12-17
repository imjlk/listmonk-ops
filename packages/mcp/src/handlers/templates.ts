import {
	createFileBackedResourceCreateIdempotencyStore,
} from "@listmonk-ops/common";
import { createHash } from "node:crypto";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import {
	invokeTemplateOperationByMcpName,
	templateOperations,
} from "@listmonk-ops/operations";
import type { ObjectJsonSchema } from "@listmonk-ops/operations";
import type { CallToolRequest, CallToolResult, MCPTool } from "../types/mcp.js";
import { createOperationResult, toMcpTool } from "./operation-adapter.js";
import { createErrorResult } from "../utils/response.js";
import {
	expandMcpTemplateManifestFiles,
	MCP_TEMPLATE_MANIFEST_TOOLS,
	McpTemplateFileError,
	type McpTemplateRoot,
} from "../template-manifest-files.js";

const FILE_FIELD_DESCRIPTIONS = {
	body_file:
		"Path of a UTF-8 file whose text becomes body, instead of body. Relative to the operator-configured MCP template root; disabled unless the operator configured one.",
	body_source_file:
		"Path of a UTF-8 file whose text becomes body_source, instead of body_source. Relative to the operator-configured MCP template root; disabled unless the operator configured one.",
} as const;

/**
 * Advertises body_file and body_source_file on MCP manifest entries and
 * lets an entry give body_file instead of the otherwise required body.
 * The shared operation still validates the expanded inline manifest.
 */
export function withManifestFileFields(schema: ObjectJsonSchema): ObjectJsonSchema {
	const templates = schema.properties?.templates as
		| { items?: { anyOf?: Record<string, unknown>[] } }
		| undefined;
	const variants = templates?.items?.anyOf;
	if (!templates || !variants) return schema;
	return {
		...schema,
		properties: {
			...schema.properties,
			templates: {
				...templates,
				items: {
					...templates.items,
					anyOf: variants.map((variant) => ({
						...variant,
						properties: {
							...(variant.properties as Record<string, unknown>),
							body_file: {
								type: "string",
								minLength: 1,
								description: FILE_FIELD_DESCRIPTIONS.body_file,
							},
							body_source_file: {
								type: "string",
								minLength: 1,
								description: FILE_FIELD_DESCRIPTIONS.body_source_file,
							},
						},
						required: ((variant.required as string[] | undefined) ?? []).filter(
							(field) => field !== "body",
						),
						anyOf: [{ required: ["body"] }, { required: ["body_file"] }],
					})),
				},
			},
		},
	};
}

export const templatesTools: MCPTool[] = templateOperations.map((operation) => {
	const tool = toMcpTool(operation);
	return MCP_TEMPLATE_MANIFEST_TOOLS.has(tool.name)
		? {
				...tool,
				inputSchema: withManifestFileFields(
					tool.inputSchema as ObjectJsonSchema,
				),
			}
		: tool;
});

function hashCreatePayload(serialized: string): string {
	return createHash("sha256").update(serialized).digest("hex");
}

/**
 * Extended handler signature carrying the resolved Listmonk target so
 * keyed template creates namespace their idempotency records by instance.
 */
export async function handleTemplatesTools(
	request: CallToolRequest,
	client: ListmonkClient,
	target: { baseUrl?: string; username?: string } = {},
	/** Template root resolved at startup; undefined keeps body files disabled. */
	templateRoot?: McpTemplateRoot,
): Promise<CallToolResult> {
	const { name, arguments: rawArgs = {} } = request.params;

	let args: typeof rawArgs = rawArgs;
	if (MCP_TEMPLATE_MANIFEST_TOOLS.has(name)) {
		try {
			args = (await expandMcpTemplateManifestFiles(
				rawArgs,
				templateRoot,
			)) as typeof rawArgs;
		} catch (error) {
			if (error instanceof McpTemplateFileError) {
				return {
					...createErrorResult(`[${error.code}] ${error.message}`),
					structuredContent: {
						error: { code: error.code, message: error.message },
					},
				};
			}
			throw error;
		}
	}

	try {
		const operationInvocation = await invokeTemplateOperationByMcpName(
			{
				client,
				// Inject the file-backed resource-create idempotency store so
				// keyed template creates replay instead of duplicating; the
				// store path resolves via LISTMONK_OPS_RESOURCE_CREATE_STORE.
				createIdempotencyStore:
					createFileBackedResourceCreateIdempotencyStore(),
				hashCreatePayload,
				target,
			},
			name,
			args,
		);
		if (operationInvocation) {
			return createOperationResult(
				operationInvocation.operation,
				operationInvocation.output,
			);
		}

		return createErrorResult(`Unknown tool: ${name}`);
	} catch (error) {
		return createErrorResult(
			error instanceof Error ? error.message : String(error),
		);
	}
}
