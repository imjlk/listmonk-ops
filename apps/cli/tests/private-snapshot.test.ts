import { expect, spyOn, test } from "bun:test";
import {
	access,
	chmod,
	link,
	lstat,
	mkdir,
	mkdtemp,
	open,
	readFile,
	readdir,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	assertNewPrivateSnapshotDestination,
	writeNewPrivateSnapshot,
} from "../src/lib/private-snapshot";

const io = { access, link, lstat, mkdtemp, open, rm, stat };
function systemError(code: string, message: string): Error {
	return Object.assign(new Error(`${code}: ${message}`), { code });
}
async function rejection(promise: Promise<unknown>): Promise<Error> {
	const error = await promise.then(
		() => undefined,
		(reason: unknown) => reason,
	);
	if (!(error instanceof Error)) throw new Error("Expected an Error rejection");
	return error;
}
test("atomic snapshot is absent during staging, synced before publication, private when published, and never overwrites", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-"));
 const target = join(dir, "snapshot.json");
 const events: string[] = [];
 try {
  await writeNewPrivateSnapshot(target, '{"complete":true}', {
   ...io,
   open: async (path, flags, mode) => {
    const handle = await open(path, flags, mode);
    return {
     writeFile: async (data, options) => {
      events.push("write");
      expect(await readdir(dir)).not.toContain("snapshot.json");
      await handle.writeFile(data, options);
     },
     sync: async () => {
      events.push("sync");
      await handle.sync();
      expect(await readdir(dir)).not.toContain("snapshot.json");
     },
     close: async () => {
      events.push("close");
      await handle.close();
     },
    };
   },
   link: async (existing, created) => {
    events.push("link");
    await link(existing, created);
   },
  });
  expect(events).toEqual(["write", "sync", "close", "link"]);
  expect(await readFile(target, "utf8")).toBe('{"complete":true}');
  if (process.platform !== "win32") expect((await stat(target)).mode & 0o777).toBe(0o600);
  await expect(writeNewPrivateSnapshot(target, "replacement")).rejects.toThrow();
  expect(await readFile(target, "utf8")).toBe('{"complete":true}');
  expect(await readdir(dir)).toEqual(["snapshot.json"]);
 } finally { await rm(dir, { recursive: true, force: true }); }
});
test("a partial staging failure leaves no final snapshot and can be retried", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-failure-"));
 const target = join(dir, "snapshot.json");
 try {
  await expect(writeNewPrivateSnapshot(target, "complete", { ...io, open: async (path, flags, mode) => {
   const handle = await open(path, flags, mode);
   return {
    writeFile: async () => {
     await handle.writeFile("partial");
     throw new Error("Simulated interrupted write");
    },
    sync: () => handle.sync(),
    close: () => handle.close(),
   };
  } })).rejects.toThrow("Simulated interrupted write");
  expect(await readdir(dir)).toEqual([]);
  await writeNewPrivateSnapshot(target, "complete");
  expect(await readFile(target, "utf8")).toBe("complete");
 } finally { await rm(dir, { recursive: true, force: true }); }
});
test("a failed sync is not hidden by a failed close and never publishes the staged bytes", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-sync-"));
 try {
  await expect(writeNewPrivateSnapshot(join(dir, "snapshot.json"), "complete", { ...io, open: async (path, flags, mode) => {
   const handle = await open(path, flags, mode);
   return {
    writeFile: (data, options) => handle.writeFile(data, options),
    sync: () => Promise.reject(new Error("Simulated sync failure")),
    close: async () => {
     await handle.close();
     throw new Error("Simulated close failure");
    },
   };
  } })).rejects.toThrow("Simulated sync failure");
  expect(await readdir(dir)).toEqual([]);
 } finally { await rm(dir, { recursive: true, force: true }); }
});
test("publication failure cleans staged bytes without creating a final snapshot", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-publish-"));
 try {
  await expect(writeNewPrivateSnapshot(join(dir, "snapshot.json"), "complete", { ...io, link: () => Promise.reject(new Error("No hard-link support")) })).rejects.toThrow("No hard-link support");
  expect(await readdir(dir)).toEqual([]);
 } finally { await rm(dir, { recursive: true, force: true }); }
});
test("publication errors name the destination, never the hidden staging path", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-errors-"));
 const target = join(dir, "snapshot.json");
 try {
  // Another writer creates the destination after any earlier check.
  const raced = await rejection(writeNewPrivateSnapshot(target, "complete", { ...io, open: async (path, flags, mode) => {
   await writeFile(target, "raced");
   return open(path, flags, mode);
  } }));
  expect(raced.message).toBe(`Snapshot output already exists and is never overwritten; choose a new path: ${target}`);
  expect(await readFile(target, "utf8")).toBe("raced");
  expect(await readdir(dir)).toEqual(["snapshot.json"]);
  const missing = join(dir, "missing", "snapshot.json");
  expect((await rejection(writeNewPrivateSnapshot(missing, "complete"))).message).toBe(
   `Snapshot output directory does not exist: ${join(dir, "missing")}`,
  );
  const denied = await rejection(writeNewPrivateSnapshot(join(dir, "denied.json"), "complete", { ...io, link: (existing, created) => Promise.reject(
   systemError("EPERM", `operation not permitted, link '${String(existing)}' -> '${String(created)}'`),
  ) }));
  expect(denied.message).toBe(`Snapshot output cannot be written (EPERM): ${join(dir, "denied.json")}`);
  expect(await readdir(dir)).toEqual(["snapshot.json"]);
 } finally { await rm(dir, { recursive: true, force: true }); }
});
test("a cleanup failure after publication keeps the snapshot and warns instead of failing", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-cleanup-"));
 const target = join(dir, "snapshot.json");
 const warn = spyOn(console, "warn").mockImplementation(() => undefined);
 try {
  await writeNewPrivateSnapshot(target, "complete", { ...io, rm: () => Promise.reject(systemError("EBUSY", "resource busy or locked")) });
  expect(await readFile(target, "utf8")).toBe("complete");
  const leftover = (await readdir(dir)).find((name) => name.startsWith(".campaign-review-"));
  expect(warn.mock.calls).toEqual([[
   `Snapshot saved to ${target}, but its staging directory could not be removed (EBUSY): ${join(dir, leftover ?? "")}`,
  ]]);
 } finally {
  warn.mockRestore();
  await rm(dir, { recursive: true, force: true });
 }
});
test("destination pre-check accepts only a new path in an existing directory", async () => {
 const dir = await mkdtemp(join(tmpdir(), "private-snapshot-precheck-"));
 try {
  await expect(assertNewPrivateSnapshotDestination(join(dir, "new.json"))).resolves.toBeUndefined();
  const existing = join(dir, "existing.json");
  await writeFile(existing, "keep");
  await mkdir(join(dir, "folder"));
  for (const taken of [existing, join(dir, "folder")]) {
   expect((await rejection(assertNewPrivateSnapshotDestination(taken))).message).toBe(
    `Snapshot output already exists and is never overwritten; choose a new path: ${taken}`,
   );
  }
  if (process.platform !== "win32") {
   const dangling = join(dir, "dangling.json");
   await symlink(join(dir, "absent"), dangling);
   expect((await rejection(assertNewPrivateSnapshotDestination(dangling))).message).toBe(
    `Snapshot output already exists and is never overwritten; choose a new path: ${dangling}`,
   );
  }
  expect((await rejection(assertNewPrivateSnapshotDestination(join(dir, "missing", "new.json")))).message).toBe(
   `Snapshot output directory does not exist: ${join(dir, "missing")}`,
  );
  expect((await rejection(assertNewPrivateSnapshotDestination(join(existing, "new.json")))).message).toBe(
   `Snapshot output parent is not a directory: ${existing}`,
  );
  const readOnly = await rejection(assertNewPrivateSnapshotDestination(join(dir, "new.json"), { access: () => Promise.reject(systemError("EROFS", "read-only file system")), lstat, stat }));
  expect(readOnly.message).toBe(`Snapshot output cannot be written (EROFS): ${join(dir, "new.json")}`);
  expect(await readFile(existing, "utf8")).toBe("keep");
 } finally { await rm(dir, { recursive: true, force: true }); }
});
// Root bypasses directory permission bits, so only an unprivileged user can observe this.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
	"destination pre-check rejects a directory the user cannot write to",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "private-snapshot-readonly-"));
		const locked = join(dir, "locked");
		try {
			await mkdir(locked);
			await chmod(locked, 0o500);
			const target = join(locked, "new.json");
			expect((await rejection(assertNewPrivateSnapshotDestination(target))).message).toBe(
				`Snapshot output cannot be written (EACCES): ${target}`,
			);
		} finally {
			await chmod(locked, 0o700).catch(() => undefined);
			await rm(dir, { recursive: true, force: true });
		}
	},
);
test.skipIf(process.platform === "win32")(
	"snapshot publication does not follow or replace destination symlinks",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "private-snapshot-symlink-"));
		try {
			const original = join(dir, "original");
			const target = join(dir, "snapshot.json");
			await writeFile(original, "preserve");
			await symlink(original, target);
			await expect(writeNewPrivateSnapshot(target, "replacement")).rejects.toThrow();
			expect(await readFile(original, "utf8")).toBe("preserve");
			expect((await readdir(dir)).sort()).toEqual(["original", "snapshot.json"]);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	},
);
