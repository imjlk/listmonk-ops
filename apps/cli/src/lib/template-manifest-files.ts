import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep, win32 } from "node:path";

/** Inline fields that a manifest entry may instead load from a file. */
const FILE_FIELDS = [
	["body", "body_file"],
	["body_source", "body_source_file"],
] as const;

/** Upper bound on the bytes the CLI reads from referenced files in total. */
export const MAX_TEMPLATE_MANIFEST_FILE_BYTES = 1024 * 1024;
/** Matches the template manifest operation's entry limit. */
const MAX_TEMPLATE_MANIFEST_ENTRIES = 500;

export class TemplateManifestFileError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TemplateManifestFileError";
	}
}

function entryLabel(index: number, entry: Record<string, unknown>): string {
	const name = typeof entry.name === "string" && entry.name.length <= 200
		? ` (${JSON.stringify(entry.name)})`
		: "";
	return `templates[${index}]${name}`;
}

function isInside(root: string, target: string): boolean {
	const path = relative(root, target);
	return path !== "" && !path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path);
}

/**
 * Replaces `body_file` and `body_source_file` references in a parsed template
 * manifest with the referenced files' text, so the shared operation still
 * receives ordinary inline strings.
 *
 * Paths are relative to the manifest's directory, so the same manifest works
 * from any working directory. Absolute paths, paths that leave the manifest
 * directory (through `..` or a symlink), non-regular files, unreadable files,
 * invalid UTF-8 and an entry that sets both the inline and the file field are
 * rejected. Every entry is checked before the caller contacts Listmonk. Errors
 * name the entry and field but never include file contents. The text is kept
 * byte for byte, including trailing newlines and template expressions.
 */
export async function expandTemplateManifestFiles(
	manifest: Record<string, unknown>,
	manifestPath: string,
): Promise<Record<string, unknown>> {
	const templates = manifest.templates;
	if (!Array.isArray(templates)) return manifest;
	const references = templates.some(
		(entry) =>
			typeof entry === "object" &&
			entry !== null &&
			FILE_FIELDS.some(([, fileField]) => Object.hasOwn(entry, fileField)),
	);
	if (!references) return manifest;
	if (templates.length > MAX_TEMPLATE_MANIFEST_ENTRIES) {
		throw new TemplateManifestFileError(
			`Template manifest must not contain more than ${MAX_TEMPLATE_MANIFEST_ENTRIES} templates`,
		);
	}
	let root: string;
	try {
		root = await realpath(dirname(resolve(manifestPath)));
	} catch {
		throw new TemplateManifestFileError(
			"Template manifest directory could not be resolved",
		);
	}

	let remainingBytes = MAX_TEMPLATE_MANIFEST_FILE_BYTES;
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
				throw new TemplateManifestFileError(
					`${label}: set either ${field} or ${fileField}, not both`,
				);
			}
			if (typeof reference !== "string" || reference.trim() === "" || reference.includes("\0")) {
				throw new TemplateManifestFileError(
					`${label}: ${fileField} must be a non-empty relative path`,
				);
			}
			if (isAbsolute(reference) || win32.isAbsolute(reference)) {
				throw new TemplateManifestFileError(
					`${label}: ${fileField} must be relative to the manifest directory`,
				);
			}
			const lexical = resolve(root, reference);
			if (!isInside(root, lexical)) {
				throw new TemplateManifestFileError(
					`${label}: ${fileField} must stay inside the manifest directory`,
				);
			}
			let target: string;
			try {
				target = await realpath(lexical);
			} catch {
				throw new TemplateManifestFileError(
					`${label}: ${fileField} was not found or cannot be read`,
				);
			}
			if (!isInside(root, target)) {
				throw new TemplateManifestFileError(
					`${label}: ${fileField} must stay inside the manifest directory`,
				);
			}
			record[field] = await readBoundedUtf8(target, label, fileField, remainingBytes);
			remainingBytes -= Buffer.byteLength(record[field] as string, "utf8");
			delete record[fileField];
		}
		expanded.push(record);
	}
	return { ...manifest, templates: expanded };
}

async function readBoundedUtf8(
	path: string,
	label: string,
	fileField: string,
	remainingBytes: number,
): Promise<string> {
	const unreadable = () =>
		new TemplateManifestFileError(
			`${label}: ${fileField} was not found or cannot be read`,
		);
	const tooLarge = () =>
		new TemplateManifestFileError(
			`${label}: ${fileField} makes the referenced files exceed the ${MAX_TEMPLATE_MANIFEST_FILE_BYTES}-byte limit`,
		);
	let info: Awaited<ReturnType<typeof lstat>>;
	try {
		info = await lstat(path);
	} catch {
		throw unreadable();
	}
	if (!info.isFile()) {
		throw new TemplateManifestFileError(
			`${label}: ${fileField} must be a regular file`,
		);
	}
	if (info.size > remainingBytes) throw tooLarge();
	let handle: Awaited<ReturnType<typeof open>>;
	try {
		handle = await open(path, "r");
	} catch {
		throw unreadable();
	}
	try {
		// Read through EOF, up to one byte past the remaining budget, so a file
		// that grows after lstat is read whole or rejected, never truncated.
		// The lstat size above is only an early rejection.
		const buffer = Buffer.alloc(remainingBytes + 1);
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
		if (length > remainingBytes) throw tooLarge();
		try {
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				buffer.subarray(0, length),
			);
		} catch {
			throw new TemplateManifestFileError(
				`${label}: ${fileField} is not valid UTF-8`,
			);
		}
	} catch (error) {
		if (error instanceof TemplateManifestFileError) throw error;
		throw unreadable();
	} finally {
		await handle.close().catch(() => undefined);
	}
}
