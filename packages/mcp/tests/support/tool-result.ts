import type { CompatibilityCallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "../../src/types/mcp.js";

type ToolResultContent = Pick<CallToolResult, "content">;

/**
 * Text of a tool result's first content block, or undefined when that block
 * is missing or is not text (image, audio, resource, or resource link).
 */
export function textContent(result: ToolResultContent): string | undefined {
	const block = result.content?.[0];
	return block?.type === "text" ? block.text : undefined;
}

/**
 * Text of a tool result's first content block. Fails, listing the block
 * types the result holds, when that block is missing or is not text.
 */
export function expectTextContent(result: ToolResultContent): string {
	const text = textContent(result);
	if (text === undefined) {
		const types = (result.content ?? []).map((block) => block.type);
		throw new Error(
			`Expected a text content block first; got [${types.join(", ")}]`,
		);
	}
	return text;
}

/**
 * Narrows an SDK client `callTool` result to the tools/call result shape.
 * The client also types the `{ toolResult }` form of protocol 2024-10-07,
 * which this server never returns.
 */
export function expectCallToolResult(
	result: CompatibilityCallToolResult,
): CallToolResult {
	if ("toolResult" in result) {
		throw new Error(
			"Expected a tools/call result with content, got a legacy toolResult",
		);
	}
	return result;
}
