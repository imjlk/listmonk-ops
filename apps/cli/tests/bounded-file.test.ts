import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	BoundedFileError,
	readBoundedTextFile,
	readJsonFlagFile,
} from "../src/lib/bounded-file";

const directory = mkdtempSync(join(tmpdir(), "listmonk-cli-bounded-file-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function file(name: string, contents: string | Uint8Array): string {
	const path = join(directory, name);
	writeFileSync(path, contents);
	return path;
}

async function failure(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (error) {
		return error instanceof BoundedFileError ? error.failure : String(error);
	}
	throw new Error("expected a failure");
}

describe("readBoundedTextFile", () => {
	test("reads exactly up to the limit and rejects one byte more", async () => {
		expect(await readBoundedTextFile(file("ten.txt", "0123456789"), { maxBytes: 10 })).toBe(
			"0123456789",
		);
		expect(await failure(readBoundedTextFile(file("eleven.txt", "0123456789A"), { maxBytes: 10 }))).toBe(
			"too_large",
		);
	});

	test("rejects missing files, directories, FIFOs and invalid UTF-8", async () => {
		expect(await failure(readBoundedTextFile(join(directory, "missing"), { maxBytes: 10 }))).toBe(
			"unreadable",
		);
		mkdirSync(join(directory, "dir"));
		expect(await failure(readBoundedTextFile(join(directory, "dir"), { maxBytes: 10 }))).toBe(
			"not_regular",
		);
		const fifo = join(directory, "fifo");
		execFileSync("mkfifo", [fifo]);
		expect(await failure(readBoundedTextFile(fifo, { maxBytes: 10, followSymlinks: true }))).toBe(
			"not_regular",
		);
		expect(await failure(readBoundedTextFile(file("bad.txt", new Uint8Array([0x68, 0xff])), { maxBytes: 10 }))).toBe(
			"invalid_utf8",
		);
	});

	test("follows symlinks only when asked and keeps a BOM only when asked", async () => {
		const target = file("target.txt", "\uFEFFhi");
		const link = join(directory, "link.txt");
		symlinkSync(target, link);
		expect(await failure(readBoundedTextFile(link, { maxBytes: 10 }))).toBe(
			"not_regular",
		);
		expect(await readBoundedTextFile(link, { maxBytes: 10, followSymlinks: true })).toBe(
			"hi",
		);
		expect(await readBoundedTextFile(target, { maxBytes: 10, keepBom: true })).toBe(
			"\uFEFFhi",
		);
	});
});

describe("readJsonFlagFile", () => {
	test("parses JSON and keeps the CLI's existing messages", async () => {
		expect(await readJsonFlagFile(file("ok.json", '\uFEFF{"a":1}'), "template manifest", 100)).toEqual({ a: 1 });
		const missing = join(directory, "nope.json");
		await expect(readJsonFlagFile(missing, "template manifest", 100)).rejects.toThrow(`File not found: ${missing}`);
		await expect(readJsonFlagFile(file("big.json", '{"a":"0123456789"}'), "template locale map", 5)).rejects.toThrow(
			"Template locale map exceeds the 5-byte limit",
		);
		await expect(readJsonFlagFile(file("bad.json", "{"), "user role manifest", 100)).rejects.toThrow(
			"Invalid JSON for user role manifest",
		);
		await expect(readJsonFlagFile(directory, "template manifest", 100)).rejects.toThrow(
			"Template manifest must be a regular file",
		);
	});

	test("never includes file contents in errors", async () => {
		const secret = file("secret.json", '{"token":"s3cr3t"');
		await expect(readJsonFlagFile(secret, "template manifest", 100)).rejects.not.toThrow("s3cr3t");
	});
});
