import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { access, link, lstat, mkdtemp, open, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

type StagedSnapshotFile = Pick<FileHandle, "close" | "sync" | "writeFile">;
type SnapshotFiles = {
	access: typeof access;
	link: typeof link;
	lstat: typeof lstat;
	mkdtemp: typeof mkdtemp;
	open: (path: string, flags: string, mode: number) => Promise<StagedSnapshotFile>;
	rm: typeof rm;
	stat: typeof stat;
};
const files: SnapshotFiles = { access, link, lstat, mkdtemp, open, rm, stat };

function errorCode(error: unknown): string | undefined {
	const code = typeof error === "object" && error !== null && "code" in error
		? error.code
		: undefined;
	return typeof code === "string" ? code : undefined;
}

function snapshotOutputMessage(destination: string, code: string): string {
	switch (code) {
		case "EEXIST":
			return `Snapshot output already exists and is never overwritten; choose a new path: ${destination}`;
		case "ENOENT":
		case "ENOTDIR":
			return `Snapshot output directory does not exist: ${dirname(destination)}`;
		default:
			return `Snapshot output cannot be written (${code}): ${destination}`;
	}
}

/**
 * Describe a file system failure by the destination the user chose. Raw
 * errors name the hidden staging path instead, which is never useful to act
 * on. Errors without a system code pass through unchanged.
 */
function snapshotOutputError(destination: string, error: unknown): unknown {
	const code = errorCode(error);
	return code === undefined
		? error
		: new Error(snapshotOutputMessage(destination, code), { cause: error });
}

/**
 * Fail before any remote read when a snapshot could not be published at
 * `path`: nothing may exist there, not even a dangling symlink, and its parent
 * must be an existing directory the user may create entries in. Publication
 * still links atomically, so a destination created after this check is never
 * overwritten.
 */
export async function assertNewPrivateSnapshotDestination(
	path: string,
	io: Pick<SnapshotFiles, "access" | "lstat" | "stat"> = files,
): Promise<void> {
	const destination = resolve(path);
	const directory = dirname(destination);
	let isDirectory: boolean;
	try {
		isDirectory = (await io.stat(directory)).isDirectory();
	} catch (error) {
		throw snapshotOutputError(destination, error);
	}
	if (!isDirectory) throw new Error(`Snapshot output parent is not a directory: ${directory}`);
	try {
		await io.access(directory, constants.W_OK | constants.X_OK);
	} catch (error) {
		throw snapshotOutputError(destination, error);
	}
	try {
		await io.lstat(destination);
	} catch (error) {
		if (errorCode(error) === "ENOENT") return;
		throw snapshotOutputError(destination, error);
	}
	throw new Error(snapshotOutputMessage(destination, "EEXIST"));
}

/** Flush staged bytes before linking so a crash cannot publish an empty or partial file. */
async function writeSyncedFile(io: SnapshotFiles, path: string, content: string): Promise<void> {
	const handle = await io.open(path, "wx", 0o600);
	let written = false;
	try {
		await handle.writeFile(content, "utf8");
		await handle.sync();
		written = true;
	} finally {
		// A close failure must not hide the write or sync failure.
		await handle.close().catch((error: unknown) => {
			if (written) throw error;
		});
	}
}

/** Same-filesystem hard-link publication is atomic and never clobbers a destination. */
export async function writeNewPrivateSnapshot(path: string, content: string, io: SnapshotFiles = files): Promise<void> {
	const destination = resolve(path);
	let temporary: string;
	try {
		// A private sibling directory keeps unfinished bytes unobservable at the final path.
		temporary = await io.mkdtemp(join(dirname(destination), ".campaign-review-"));
	} catch (error) {
		throw snapshotOutputError(destination, error);
	}
	try {
		const staged = join(temporary, "snapshot.json");
		await writeSyncedFile(io, staged, content);
		await io.link(staged, destination);
	} catch (error) {
		// Keep the publication failure even if cleanup also fails.
		await io.rm(temporary, { recursive: true, force: true }).catch(
			() => undefined,
		);
		throw snapshotOutputError(destination, error);
	}
	try {
		await io.rm(temporary, { recursive: true, force: true });
	} catch (error) {
		// The snapshot is already published, so do not fail the write. The
		// leftover directory holds a second link to the private snapshot;
		// name it so it can be removed.
		const code = errorCode(error);
		console.warn(
			`Snapshot saved to ${destination}, but its staging directory could not be removed${code ? ` (${code})` : ""}: ${temporary}`,
		);
	}
}
