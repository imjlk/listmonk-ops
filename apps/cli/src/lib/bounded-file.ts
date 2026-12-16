import { lstat, open, stat } from "node:fs/promises";

/** Why a bounded file read failed; callers turn it into their own message. */
export type BoundedFileFailure =
	| "unreadable"
	| "not_regular"
	| "too_large"
	| "invalid_utf8";

export class BoundedFileError extends Error {
	constructor(public readonly failure: BoundedFileFailure) {
		super(`Bounded file read failed: ${failure}`);
		this.name = "BoundedFileError";
	}
}

export interface BoundedTextFileOptions {
	/** Largest accepted size in bytes. */
	maxBytes: number;
	/** Follow a symlink at `path` (`stat`) instead of rejecting it (`lstat`). */
	followSymlinks?: boolean;
	/** Keep a leading UTF-8 byte order mark instead of stripping it. */
	keepBom?: boolean;
}

/**
 * Reads a regular file as strict UTF-8, never more than `maxBytes`.
 *
 * The size from `stat` is only an early rejection: the read goes through EOF,
 * up to one byte past the limit, so a file that grows after the check is read
 * whole or rejected, never truncated. FIFOs, devices and directories are
 * rejected before they are opened, so a read cannot block on them.
 */
export async function readBoundedTextFile(
	path: string,
	options: BoundedTextFileOptions,
): Promise<string> {
	const { maxBytes } = options;
	let info: Awaited<ReturnType<typeof stat>>;
	try {
		info = options.followSymlinks ? await stat(path) : await lstat(path);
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
			return new TextDecoder("utf-8", {
				fatal: true,
				ignoreBOM: options.keepBom === true,
			}).decode(buffer.subarray(0, length));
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

/**
 * Reads a JSON file named by a CLI flag, bounded by `maxBytes`. Errors name the
 * path or the label but never include file contents.
 */
export async function readJsonFlagFile(
	path: string,
	label: string,
	maxBytes: number,
): Promise<unknown> {
	let text: string;
	try {
		text = await readBoundedTextFile(path, { maxBytes, followSymlinks: true });
	} catch (error) {
		const failure = error instanceof BoundedFileError
			? error.failure
			: "unreadable";
		const name = label.charAt(0).toUpperCase() + label.slice(1);
		throw new Error(
			failure === "too_large"
				? `${name} exceeds the ${maxBytes}-byte limit`
				: failure === "not_regular"
					? `${name} must be a regular file: ${path}`
					: failure === "invalid_utf8"
						? `${name} is not valid UTF-8`
						: `File not found: ${path}`,
		);
	}
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new Error(`Invalid JSON for ${label}`);
	}
}
