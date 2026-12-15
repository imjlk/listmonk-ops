import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
	expandTemplateManifestFiles,
	MAX_TEMPLATE_MANIFEST_FILE_BYTES,
	TemplateManifestFileError,
} from "../src/lib/template-manifest-files";

const directories: string[] = [];

afterEach(async () => {
	await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function workspace() {
	const root = await mkdtemp(join(tmpdir(), "listmonk-ops-manifest-files-"));
	directories.push(root);
	const mail = join(root, "mail");
	await mkdir(join(mail, "html"), { recursive: true });
	return { root, mail, manifestPath: join(mail, "templates.json") };
}

const HTML = "<p>Hello {{ .Tx.Data.name }} — café ☕</p>\n\n";

describe("template manifest file references", () => {
	test("expands body_file and body_source_file byte for byte from any working directory", async () => {
		const { mail, manifestPath } = await workspace();
		await writeFile(join(mail, "html/welcome.html"), HTML, "utf8");
		await writeFile(join(mail, "html/welcome.json"), '{"blocks":[]}\n', "utf8");
		const manifest = {
			schema_version: 1,
			templates: [
				{ name: "Welcome", type: "tx", subject: "Welcome", body_file: "html/welcome.html", body_source_file: "./html/welcome.json" },
				{ name: "Inline", type: "tx", subject: "Inline", body: "<p>inline</p>" },
			],
		};
		for (const path of [manifestPath, relative(process.cwd(), manifestPath)]) {
			const expanded = await expandTemplateManifestFiles(structuredClone(manifest), path);
			expect(expanded).toEqual({
				schema_version: 1,
				templates: [
					{ name: "Welcome", type: "tx", subject: "Welcome", body: HTML, body_source: '{"blocks":[]}\n' },
					{ name: "Inline", type: "tx", subject: "Inline", body: "<p>inline</p>" },
				],
			});
		}
	});

	test("returns manifests without file references unchanged", async () => {
		const { manifestPath } = await workspace();
		const manifest = { schema_version: 1, templates: [{ name: "A", type: "campaign", body: "x" }] };
		expect(await expandTemplateManifestFiles(manifest, manifestPath)).toBe(manifest);
	});

	test("rejects unsafe references without printing file contents", async () => {
		const { root, mail, manifestPath } = await workspace();
		const secret = "TOP-SECRET-CONTENT";
		await writeFile(join(root, "outside.html"), secret, "utf8");
		await writeFile(join(mail, "html/ok.html"), secret, "utf8");
		await writeFile(join(mail, "html/bad.html"), Buffer.from([0x3c, 0x70, 0xff, 0x3e]));
		await symlink(join(root, "outside.html"), join(mail, "html/link.html"));
		await symlink(root, join(mail, "html/up"));
		const cases: [Record<string, unknown>, string][] = [
			[{ body_file: "html/missing.html" }, "body_file was not found or cannot be read"],
			[{ body_file: "html/bad.html" }, "body_file is not valid UTF-8"],
			[{ body: "<p>x</p>", body_file: "html/ok.html" }, "set either body or body_file, not both"],
			[{ body_source: "{}", body_source_file: "html/ok.html" }, "set either body_source or body_source_file, not both"],
			[{ body_file: join(mail, "html/ok.html") }, "must be relative to the manifest directory"],
			[{ body_file: "C:\\mail\\ok.html" }, "must be relative to the manifest directory"],
			[{ body_file: "../outside.html" }, "must stay inside the manifest directory"],
			[{ body_file: "html/../../outside.html" }, "must stay inside the manifest directory"],
			[{ body_file: "html/link.html" }, "must stay inside the manifest directory"],
			[{ body_file: "html/up/outside.html" }, "must stay inside the manifest directory"],
			[{ body_file: "html" }, "body_file must be a regular file"],
			[{ body_file: "" }, "body_file must be a non-empty relative path"],
			[{ body_file: 42 }, "body_file must be a non-empty relative path"],
		];
		for (const [fields, message] of cases) {
			const manifest = {
				schema_version: 1,
				templates: [
					{ name: "Fine", type: "tx", subject: "Fine", body_file: "html/ok.html" },
					{ name: "Broken", type: "tx", subject: "Broken", ...fields },
				],
			};
			const error = await expandTemplateManifestFiles(manifest, manifestPath).then(
				() => undefined,
				(cause: unknown) => cause,
			);
			expect(error).toBeInstanceOf(TemplateManifestFileError);
			expect((error as Error).message).toContain('templates[1] ("Broken")');
			expect((error as Error).message).toContain(message);
			expect((error as Error).message).not.toContain(secret);
		}
	});

	test("bounds the total bytes read from referenced files", async () => {
		const { mail, manifestPath } = await workspace();
		const half = "x".repeat(MAX_TEMPLATE_MANIFEST_FILE_BYTES / 2 + 1);
		await writeFile(join(mail, "html/a.html"), half, "utf8");
		await writeFile(join(mail, "html/b.html"), half, "utf8");
		await expect(
			expandTemplateManifestFiles(
				{
					schema_version: 1,
					templates: [
						{ name: "A", type: "tx", subject: "A", body_file: "html/a.html" },
						{ name: "B", type: "tx", subject: "B", body_file: "html/b.html" },
					],
				},
				manifestPath,
			),
		).rejects.toThrow('templates[1] ("B"): body_file makes the referenced files exceed');
	});

	test("rejects more entries than the operation accepts before reading files", async () => {
		const { manifestPath } = await workspace();
		const templates = Array.from({ length: 501 }, (_, index) => ({
			name: `T${index}`,
			type: "tx",
			subject: "S",
			body_file: "html/missing.html",
		}));
		await expect(
			expandTemplateManifestFiles({ schema_version: 1, templates }, manifestPath),
		).rejects.toThrow("must not contain more than 500 templates");
	});
});
