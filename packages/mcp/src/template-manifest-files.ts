import { realpathSync, statSync } from "node:fs";
import { lstat, open, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep, win32 } from "node:path";

/**
 * Environment variable that enables manifest body_file / body_source_file
 * reads for the MCP template tools. Unset or blank keeps them disabled.
 */
export const MCP_TEMPLATE_ROOT_ENV = "LISTMONK_MCP_TEMPLATE_ROOT";

/** Inline fields that a manifest entry may instead load from a file. */
const FILE_FIELDS = [
	["body", "body_file"],
	["body_source", "body_source_file"],
] as const;

/** Upper bound on the bytes read from referenced files in total. */
export const MAX_MCP_TEMPLATE_FILE_BYTES = 1024 * 1024;
/** Matches the template manifest operation's entry limit. */
const MAX_TEMPLATE_MANIFEST_ENTRIES = 500;

/** MCP template tools whose manifest entries may reference body files. */
export const MCP_TEMPLATE_MANIFEST_TOOLS: ReadonlySet<string> = new Set([
	"listmonk_reconcile_template_manifest",
	"listmonk_check_template_manifest",
]);

export type McpTemplateFileErrorCode =
	| "template_files_disabled"
	| "template_root_unavailable"
	| "template_file_rejected";

export class McpTemplateFileError extends Error {
	constructor(
		public readonly code: McpTemplateFileErrorCode,
		message: string,
	) {
		super(message);
		this.name = "McpTemplateFileError";
	}
}

export type BoundedFileFailure =
	| "unreadable"
	| "not_regular"
	| "too_large"
	| "invalid_utf8";

class BoundedFileError extends Error {
	constructor(public readonly failure: BoundedFileFailure) {
		super("Bounded file read failed: " + failure);
	}
}

/**
 * Reads a regular file as strict UTF-8, never more than maxBytes. Same rules
 * as the CLI's bounded reader: the size from stat is only an early rejection,
 * the read goes through EOF up to one byte past the limit, and FIFOs, devices
 * and directories are rejected before they are opened.
 */
async function readBoundedTextFile(
	path: string,
	maxBytes: number,
): Promise<string> {
	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = await lstat(path);
	} catch {
		throw new BoundedFileError("unreadable");
	}
	if (!info.isFile()) throw new BoundedFileError("not_regular");
	if (info.size > maxBytes) throw new BoundedFileError("too_large");
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		handle = await open(path, "r");
	} catch {
		throw new BoundedFileError("unreadable");
	}
	try {
		const buffer = Buffer.alloc(maxBytes + 1);
		let length = 0;
		while (length < buffer.length) {
			const { bytesRead } = await handle.read(
				buffer,
				length,
				buffer.length - length,
				length,
			);
			if (bytesRead === 0) break;
			length += bytesRead;
		}
		if (length > maxBytes) throw new BoundedFileError("too_large");
		try {
			// Template text is kept byte for byte, including a byte order mark.
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				buffer.subarray(0, length),
			);
		} catch {
			throw new BoundedFileError("invalid_utf8");
		}
	} catch (error) {
		if (error instanceof BoundedFileError) throw error;
		throw new BoundedFileError("unreadable");
	} finally {
		await handle.close().catch(() => undefined);
	}
}

/** A template root resolved at startup. */
export interface McpTemplateRoot {
	/**
	 * Real path of the root: the containment boundary, and the directory
	 * relative paths resolve against.
	 */
	readonly realPath: string;
	/**
	 * The configured path made absolute, with symlinks left as written (for
	 * example /tmp/templates on macOS, where /tmp links to /private/tmp).
	 * Absolute paths may be written under it as well as under realPath.
	 */
	readonly configuredPath: string;
}

/**
 * Resolves the configured template root once at startup. Returns the real
 * path of an existing directory and the configured path, or undefined when
 * nothing is configured (the feature stays disabled). Throws when a
 * configured root is unusable.
 */
export function resolveMcpTemplateRoot(
	explicit: string | undefined,
	env: NodeJS.ProcessEnv = process.env,
): McpTemplateRoot | undefined {
	const raw = (explicit ?? env[MCP_TEMPLATE_ROOT_ENV])?.trim();
	if (!raw) return undefined;
	const source = explicit !== undefined
		? "templateRoot"
		: MCP_TEMPLATE_ROOT_ENV;
	const configuredPath = resolve(raw);
	let realPath: string;
	try {
		realPath = realpathSync(configuredPath);
	} catch {
		throw new TypeError(
			source + " must name an existing directory on the MCP server",
		);
	}
	if (!statSync(realPath).isDirectory()) {
		throw new TypeError(
			source + " must name an existing directory on the MCP server",
		);
	}
	return { realPath, configuredPath };
}

function isInside(root: string, target: string): boolean {
	const path = relative(root, target);
	return (
		path !== "" &&
		!path.startsWith(".." + sep) &&
		path !== ".." &&
		!isAbsolute(path)
	);
}

function entryLabel(index: number, entry: Record<string, unknown>): string {
	const name = typeof entry.name === "string" && entry.name.length <= 200
		? " (" + JSON.stringify(entry.name) + ")"
		: "";
	return "templates[" + index + "]" + name;
}

function hasFileReference(args: unknown): args is Record<string, unknown> & {
	templates: unknown[];
} {
	if (typeof args !== "object" || args === null || Array.isArray(args)) {
		return false;
	}
	const templates = (args as Record<string, unknown>).templates;
	return (
		Array.isArray(templates) &&
		templates.some(
			(entry) =>
				typeof entry === "object" &&
				entry !== null &&
				!Array.isArray(entry) &&
				FILE_FIELDS.some(([, fileField]) => Object.hasOwn(entry, fileField)),
		)
	);
}

function rejected(message: string): McpTemplateFileError {
	return new McpTemplateFileError("template_file_rejected", message);
}

/**
 * Replaces body_file and body_source_file references in MCP template
 * manifest arguments with the referenced files' text. Returns the arguments
 * unchanged when no entry references a file.
 *
 * Disabled (root undefined) unless the operator configured a root. Relative
 * paths resolve against the root's real path. An absolute path must be
 * written under the root, as configured or as its real path, and must
 * resolve inside the real path. Other absolute paths are rejected without
 * being looked up. Paths that leave the root through .. or a symlink,
 * non-regular files, unreadable files, invalid UTF-8 and an entry that sets
 * both the inline and the file field are rejected before Listmonk is
 * contacted. Errors name the entry and field but never include file
 * contents.
 */
export async function expandMcpTemplateManifestFiles(
	args: unknown,
	root: McpTemplateRoot | undefined,
): Promise<unknown> {
	if (!hasFileReference(args)) return args;
	if (root === undefined) {
		throw new McpTemplateFileError(
			"template_files_disabled",
			"Manifest body_file and body_source_file are disabled on this MCP server. " +
				"The operator can enable them by starting the server with " +
				MCP_TEMPLATE_ROOT_ENV +
				" set to a directory (or the templateRoot server option); file paths are then resolved relative to that directory. " +
				"Otherwise send the template text inline as body or body_source.",
		);
	}
	const templates = args.templates;
	if (templates.length > MAX_TEMPLATE_MANIFEST_ENTRIES) {
		throw rejected(
			"Template manifest must not contain more than " +
				MAX_TEMPLATE_MANIFEST_ENTRIES +
				" templates",
		);
	}
	let realRoot: string;
	try {
		realRoot = await realpath(root.realPath);
		// The root was resolved at startup and is the containment boundary.
		// If its path now resolves elsewhere (for example it was replaced by a
		// symlink), refuse instead of adopting the new destination.
		if (realRoot !== root.realPath) throw new Error("template root moved");
		if (!(await stat(realRoot)).isDirectory()) throw new Error("not a directory");
	} catch {
		throw new McpTemplateFileError(
			"template_root_unavailable",
			"The configured MCP template root is no longer an accessible directory",
		);
	}

	let remainingBytes = MAX_MCP_TEMPLATE_FILE_BYTES;
	const expanded: unknown[] = [];
	for (const [index, entry] of templates.entries()) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
			expanded.push(entry);
			continue;
		}
		const record = { ...(entry as Record<string, unknown>) };
		const label = entryLabel(index, record);
		for (const [field, fileField] of FILE_FIELDS) {
			if (!Object.hasOwn(record, fileField)) continue;
			const reference = record[fileField];
			if (Object.hasOwn(record, field)) {
				throw rejected(
					label + ": set either " + field + " or " + fileField + ", not both",
				);
			}
			if (
				typeof reference !== "string" ||
				reference.trim() === "" ||
				reference.includes("\0")
			) {
				throw rejected(label + ": " + fileField + " must be a non-empty path");
			}
			const absolute = isAbsolute(reference) || win32.isAbsolute(reference);
			if (win32.isAbsolute(reference) && !isAbsolute(reference)) {
				throw rejected(
					label + ": " + fileField + " must stay inside the MCP template root",
				);
			}
			const lexical = absolute
				? resolve(reference)
				: resolve(realRoot, reference);
			const outside = label + ": " + fileField + " must stay inside the MCP template root";
			// An absolute path may also be written under the configured path,
			// which can run through a symlinked prefix such as macOS /tmp. The
			// realpath check below still bounds it by the real root.
			if (
				!isInside(realRoot, lexical) &&
				!(absolute && isInside(root.configuredPath, lexical))
			) {
				throw rejected(outside);
			}
			let target: string;
			try {
				target = await realpath(lexical);
			} catch {
				throw rejected(
					label + ": " + fileField + " was not found or cannot be read",
				);
			}
			if (!isInside(realRoot, target)) throw rejected(outside);
			record[field] = await readBoundedUtf8(target, label, fileField, remainingBytes);
			remainingBytes -= Buffer.byteLength(record[field] as string, "utf8");
			delete record[fileField];
		}
		expanded.push(record);
	}
	return { ...args, templates: expanded };
}

async function readBoundedUtf8(
	path: string,
	label: string,
	fileField: string,
	remainingBytes: number,
): Promise<string> {
	try {
		return await readBoundedTextFile(path, remainingBytes);
	} catch (error) {
		const failure = error instanceof BoundedFileError
			? error.failure
			: "unreadable";
		throw rejected(
			failure === "too_large"
				? label + ": " + fileField + " makes the referenced files exceed the " + MAX_MCP_TEMPLATE_FILE_BYTES + "-byte limit"
				: failure === "not_regular"
					? label + ": " + fileField + " must be a regular file"
					: failure === "invalid_utf8"
						? label + ": " + fileField + " is not valid UTF-8"
						: label + ": " + fileField + " was not found or cannot be read",
		);
	}
}
