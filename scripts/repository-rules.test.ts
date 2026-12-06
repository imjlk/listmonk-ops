import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, resolve } from "node:path";

/**
 * Repository rules that agents and contributors used to learn from prose.
 * Each failure says what to change.
 */

const root = resolve(import.meta.dir, "..");

function read(path: string): string {
	return readFileSync(join(root, path), "utf8");
}

function gitFiles(...options: string[]): string[] {
	return execFileSync("git", ["ls-files", "-z", ...options], {
		cwd: root,
		encoding: "utf8",
	})
		.split("\0")
		.filter((file) => file.length > 0 && existsSync(join(root, file)));
}

/** Files that are or will be committed: rules about what must not be committed. */
const trackedFiles = gitFiles();

/** Tracked files plus new files Git does not ignore, so checks also run before `git add`. */
const workingFiles = gitFiles("--cached", "--others", "--exclude-standard");

type Manifest = {
	type?: string;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	optionalDependencies?: Record<string, string>;
};

const manifests = new Map(
	workingFiles
		.filter(
			(file) =>
				file === "package.json" ||
				/^(apps|packages)\/[^/]+\/package\.json$/.test(file),
		)
		.map((path) => [path, JSON.parse(read(path)) as Manifest]),
);

function manifest(path: string): Manifest {
	const found = manifests.get(path);
	if (!found) {
		throw new Error(`${path} is not a workspace manifest`);
	}
	return found;
}

function dependencies(packageManifest: Manifest): [string, string][] {
	return [
		packageManifest.dependencies,
		packageManifest.devDependencies,
		packageManifest.peerDependencies,
		packageManifest.optionalDependencies,
	].flatMap((group) => Object.entries(group ?? {}));
}

/** Drops comments so that prose mentioning `process.env` is not a violation. */
function stripComments(source: string): string {
	return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(
		/(^|[^:])\/\/.*$/gm,
		"$1",
	);
}

function importSpecifiers(source: string): string[] {
	const patterns = [
		/\b(?:import|export)\s[^'"]*?\bfrom\s*["']([^"']+)["']/g,
		/\bimport\s*["']([^"']+)["']/g,
		/\bimport\(\s*["']([^"']+)["']\s*\)/g,
		/\brequire\(\s*["']([^"']+)["']\s*\)/g,
	];
	return patterns.flatMap((pattern) =>
		[...source.matchAll(pattern)].map((match) => match[1] ?? ""),
	);
}

const nodeBuiltins = new Set(builtinModules);

function isRuntimeModule(specifier: string): boolean {
	return (
		specifier.startsWith("node:") ||
		specifier === "bun" ||
		specifier.startsWith("bun:") ||
		nodeBuiltins.has(specifier) ||
		nodeBuiltins.has(specifier.split("/")[0] ?? "")
	);
}

describe("agent instructions", () => {
	test("AGENTS.md is the only instruction file, and GEMINI.md links to it", () => {
		const gemini = join(root, "GEMINI.md");
		expect(lstatSync(gemini).isSymbolicLink()).toBe(true);
		expect(readlinkSync(gemini)).toBe("AGENTS.md");

		// Per-agent copies drift apart; extend AGENTS.md instead. Only committed
		// files count, so a personal, untracked copy does not fail local runs.
		const copies = trackedFiles.filter(
			(file) =>
				file !== "AGENTS.md" &&
				file !== "GEMINI.md" &&
				/(^|\/)(AGENTS|AGENT|CLAUDE|GEMINI)\.md$|(^|\/)\.(cursorrules|windsurfrules)$|^\.clinerules(\/|$)|^\.cursor\/rules\/|^\.github\/(copilot-instructions\.md|instructions\/)/.test(
					file,
				),
		);
		expect(copies).toEqual([]);
	});
});

describe("toolchain", () => {
	test("Biome, ESLint, and Prettier stay out of the toolchain", () => {
		// ttsc formats and lints; see lint.config.ts.
		const configs = workingFiles.filter((file) =>
			/(^|\/)(biome\.jsonc?|\.eslintrc(\.[a-z]+)?|eslint\.config\.[cm]?[jt]s|\.eslintignore|\.prettierrc(\.[a-z]+)?|prettier\.config\.[cm]?[jt]s|\.prettierignore)$/.test(
				file,
			),
		);
		const packages = [...manifests].flatMap(([path, packageManifest]) =>
			dependencies(packageManifest)
				.filter(([name]) =>
					/^(@biomejs\/|biome$|eslint|@eslint\/|@typescript-eslint\/|prettier|@prettier\/)/.test(
						name,
					),
				)
				.map(([name]) => `${path}: ${name}`),
		);
		expect({ configs, packages }).toEqual({ configs: [], packages: [] });
	});

	test("workspaces pin the root TypeScript and ttsc versions", () => {
		const rootDevDependencies = manifest("package.json").devDependencies ?? {};
		const mismatches = [...manifests].flatMap(([path, packageManifest]) =>
			dependencies(packageManifest)
				.filter(([name, version]) => {
					if (name === "typescript") {
						// packages/openapi is checked separately below.
						return (
							path !== "packages/openapi/package.json" &&
							version !== rootDevDependencies.typescript
						);
					}
					// ttsc, @ttsc/lint, and @ttsc/graph are released together.
					return (
						(name === "ttsc" || name.startsWith("@ttsc/")) &&
						version !== rootDevDependencies.ttsc
					);
				})
				.map(([name, version]) => `${path}: ${name}@${version}`),
		);
		expect(mismatches).toEqual([]);
	});

	test("packages/openapi keeps TypeScript 5.9 for generation and builds with the root TypeScript", () => {
		const openapi = manifest("packages/openapi/package.json").devDependencies;
		// @hey-api/openapi-ts imports the legacy compiler API while generating
		// code; do not remove or upgrade this compatibility dependency.
		expect(openapi?.typescript).toMatch(/^5\.9\.\d+$/);
		// ttsc compiles with the nearest package's compiler and prefers this
		// alias, so it must follow the root `typescript` version.
		expect(openapi?.["@typescript/native"]).toBe(
			`npm:typescript@${manifest("package.json").devDependencies?.typescript}`,
		);
	});

	test("every workspace package is an ES module", () => {
		const notModules = [...manifests]
			.filter(([, packageManifest]) => packageManifest.type !== "module")
			.map(([path]) => path);
		expect(notModules).toEqual([]);
	});
});

describe("runtime-neutral packages", () => {
	test("openapi and operations import no Node or Bun module and read runtime globals only behind a typeof guard", () => {
		// File-backed persistence belongs in common, automation, or abtest.
		// Workers and browsers have no `process`; see packages/openapi/src/config.ts
		// for a guarded read.
		const sources = workingFiles.filter((file) =>
			/^packages\/(openapi\/(src\/.+|generated\/.+|index|runtime|sdk)|operations\/src\/.+)\.ts$/.test(
				file,
			),
		);
		expect(sources.length).toBeGreaterThan(0);
		const violations = sources.flatMap((file) => {
			const source = stripComments(read(file));
			const unguardedGlobals = new Set(
				[...source.matchAll(/\b(process|Bun|Deno)\.\w+/g)]
					.map((match) => match[1] ?? "")
					.filter(
						(name) =>
							!new RegExp(`typeof\\s+${name}\\s*[!=]==?\\s*["']undefined["']`).test(
								source,
							),
					),
			);
			return [
				...importSpecifiers(source)
					.filter(isRuntimeModule)
					.map((specifier) => `${file}: imports ${specifier}`),
				...[...unguardedGlobals].map(
					(name) => `${file}: reads ${name} without a typeof guard`,
				),
			];
		});
		expect(violations).toEqual([]);
	});
});

describe("CLI framework boundary", () => {
	test("only the CLI entry point and command adapter import Gunshi", () => {
		// Command modules use defineCommand, defineGroup, and option from
		// apps/cli/src/lib/command.ts.
		const adapters = new Set(["apps/cli/src/index.ts", "apps/cli/src/lib/command.ts"]);
		const importers = workingFiles.filter(
			(file) =>
				/^apps\/cli\/src\/.+\.ts$/.test(file) &&
				!adapters.has(file) &&
				importSpecifiers(stripComments(read(file))).some(
					(specifier) =>
						specifier === "gunshi" ||
						specifier.startsWith("gunshi/") ||
						specifier.startsWith("@gunshi/"),
				),
		);
		expect(importers).toEqual([]);
	});

	test("Gunshi packages share one exact version", () => {
		const versions = dependencies(manifest("apps/cli/package.json"))
			.filter(([name]) => name === "gunshi" || name.startsWith("@gunshi/"))
			.map(([, version]) => version);
		expect(versions.length).toBeGreaterThan(0);
		expect(new Set(versions).size).toBe(1);
		expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
	});
});

describe("local stack", () => {
	test("the Compose stack publishes every port on loopback by default", () => {
		const compose = Bun.YAML.parse(read("docker-compose.yml")) as {
			services: Record<string, { ports?: unknown[]; network_mode?: string }>;
		};
		const exposed = Object.entries(compose.services).flatMap(
			([service, definition]) => [
				...(definition.network_mode === "host"
					? [`${service}: network_mode host`]
					: []),
				...(definition.ports ?? [])
					.filter((port) =>
						typeof port === "string"
							? !/^(127\.0\.0\.1|\$\{[A-Z0-9_]+:-127\.0\.0\.1\}):/.test(port)
							: (port as { host_ip?: string }).host_ip !== "127.0.0.1",
					)
					.map((port) => `${service}: ${JSON.stringify(port)}`),
			],
		);
		expect(exposed).toEqual([]);
	});
});

describe("tracked files", () => {
	test("build output, logs, archives, and local environment files are not committed", () => {
		const committed = trackedFiles.filter(
			(file) =>
				/(^|\/)dist\//.test(file) ||
				/\.log$/.test(file) ||
				/\.(tgz|tar\.gz|zip)$/.test(file) ||
				(/(^|\/)\.env(\.|$)/.test(file) && !/\.env\.(example|test)$/.test(file)),
		);
		expect(committed).toEqual([]);
	});
});

type Outline = {
	headings: { level: number; line: number; text: string }[];
	fences: { info: string; line: number }[];
};

function outline(markdown: string): Outline {
	const result: Outline = { headings: [], fences: [] };
	let inFence = false;
	for (const [index, line] of markdown.split("\n").entries()) {
		if (line.startsWith("```")) {
			if (!inFence) {
				result.fences.push({ info: line.slice(3).trim(), line: index + 1 });
			}
			inFence = !inFence;
			continue;
		}
		const heading = inFence ? null : /^(#{1,6}) /.exec(line);
		if (heading) {
			result.headings.push({
				level: heading[1]?.length ?? 0,
				line: index + 1,
				text: line,
			});
		}
	}
	return result;
}

/** Describes the first structural difference, or returns "" when none. */
function structuralDifference(english: string, korean: string): string {
	const en = outline(read(english));
	const ko = outline(read(korean));
	const headingCount = Math.max(en.headings.length, ko.headings.length);
	for (let index = 0; index < headingCount; index += 1) {
		const a = en.headings[index];
		const b = ko.headings[index];
		if (a?.level !== b?.level) {
			return `Heading ${index + 1} differs: ${english}:${a?.line ?? "-"} ${a?.text ?? "(none)"} vs ${korean}:${b?.line ?? "-"} ${b?.text ?? "(none)"}. Update both languages together.`;
		}
	}
	const fenceCount = Math.max(en.fences.length, ko.fences.length);
	for (let index = 0; index < fenceCount; index += 1) {
		const a = en.fences[index];
		const b = ko.fences[index];
		if (a?.info !== b?.info) {
			return `Code block ${index + 1} differs: ${english}:${a?.line ?? "-"} \`\`\`${a?.info ?? "(none)"} vs ${korean}:${b?.line ?? "-"} \`\`\`${b?.info ?? "(none)"}. Update both languages together.`;
		}
	}
	return "";
}

describe("translated documentation", () => {
	const pairs = workingFiles
		.filter((file) => file.endsWith("_ko.md"))
		.map((korean) => [korean.replace(/_ko\.md$/, ".md"), korean] as const);

	test("every Korean document has its English original", () => {
		expect(pairs.length).toBeGreaterThan(0);
		const present = new Set(workingFiles);
		expect(pairs.filter(([english]) => !present.has(english))).toEqual([]);
	});

	test.each(pairs)("%s and %s keep the same headings and code blocks", (english, korean) => {
		expect(structuralDifference(english, korean)).toBe("");
	});
});

describe("compiler graph", () => {
	test("the main graph keeps the generated OpenAPI SDK out of its roots", () => {
		// Use tsconfig.graph.openapi.json (bun run graph:openapi) to debug the
		// generated SDK instead of raising main-graph coverage with it.
		const config = JSON.parse(
			read("tsconfig.graph.json").replace(/^\s*\/\/.*$/gm, ""),
		) as { include?: string[]; files?: string[]; exclude?: string[] };
		const roots = [...(config.include ?? []), ...(config.files ?? [])];
		expect(roots.filter((path) => path.includes("packages/openapi/generated"))).toEqual(
			[],
		);
		expect(config.exclude).toContain("packages/openapi/generated/**");
	});
});
