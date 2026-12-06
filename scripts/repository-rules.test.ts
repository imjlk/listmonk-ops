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

function symlinkTarget(path: string): string {
	try {
		return lstatSync(join(root, path)).isSymbolicLink()
			? readlinkSync(join(root, path))
			: "(not a symbolic link)";
	} catch {
		return "(missing)";
	}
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

/** Biome, ESLint, and Prettier packages and plugins, but not names such as `prettier-bytes`. */
const otherLintOrFormatTool =
	/^(biome|eslint|prettier|typescript-eslint)$|^@(biomejs|eslint|prettier|typescript-eslint)\/|(^|\/)(eslint-(config|plugin)|prettier-plugin)(-|$)/;

/** Accepts 127.0.0.1 or [::1], literally or as the default of a `${VAR:-...}` substitution. */
function isLoopbackPort(port: unknown): boolean {
	if (typeof port === "string") {
		return /^(127\.0\.0\.1|\[::1\]|\$\{[A-Z0-9_]+:-(127\.0\.0\.1|\[::1\])\}):/.test(
			port,
		);
	}
	const hostIp = (port as { host_ip?: unknown } | null)?.host_ip;
	return hostIp === "127.0.0.1" || hostIp === "::1";
}

describe("agent instructions", () => {
	test("AGENTS.md is the only instruction file, and GEMINI.md links to it", () => {
		expect(
			symlinkTarget("GEMINI.md"),
			"GEMINI.md must be a relative symbolic link to AGENTS.md: ln -sf AGENTS.md GEMINI.md",
		).toBe("AGENTS.md");

		// Only committed files count, so a personal, untracked copy does not fail
		// local runs.
		const copies = trackedFiles.filter(
			(file) =>
				file !== "AGENTS.md" &&
				file !== "GEMINI.md" &&
				/(^|\/)(AGENTS|AGENT|CLAUDE|GEMINI)\.md$|(^|\/)\.(cursorrules|windsurfrules)$|^\.clinerules(\/|$)|^\.cursor\/rules\/|^\.github\/(copilot-instructions\.md|instructions\/)/.test(
					file,
				),
		);
		expect(
			copies,
			"Per-agent instruction copies drift apart. Move their guidance into AGENTS.md and delete them.",
		).toEqual([]);
	});
});

describe("toolchain", () => {
	test("Biome, ESLint, and Prettier stay out of the toolchain", () => {
		const configs = workingFiles.filter((file) =>
			/(^|\/)(biome\.jsonc?|\.eslintrc(\.[a-z]+)?|eslint\.config\.[cm]?[jt]s|\.eslintignore|\.prettierrc(\.[a-z]+)?|prettier\.config\.[cm]?[jt]s|\.prettierignore)$/.test(
				file,
			),
		);
		const packages = [...manifests].flatMap(([path, packageManifest]) =>
			dependencies(packageManifest)
				.filter(([name]) => otherLintOrFormatTool.test(name))
				.map(([name]) => `${path}: ${name}`),
		);
		expect(
			{ configs, packages },
			"ttsc formats and lints this repository (see lint.config.ts). Remove these configs and dependencies.",
		).toEqual({ configs: [], packages: [] });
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
					return (
						(name === "ttsc" || name.startsWith("@ttsc/")) &&
						version !== rootDevDependencies.ttsc
					);
				})
				.map(([name, version]) => `${path}: ${name}@${version}`),
		);
		expect(
			mismatches,
			`Use the root versions: typescript ${rootDevDependencies.typescript}, and ${rootDevDependencies.ttsc} for ttsc and every @ttsc/* package (they are released together).`,
		).toEqual([]);
	});

	test("packages/openapi keeps TypeScript 5.9 for generation and builds with the root TypeScript", () => {
		const openapi = manifest("packages/openapi/package.json").devDependencies;
		const rootTypeScript = manifest("package.json").devDependencies?.typescript;
		expect(
			openapi?.typescript,
			"packages/openapi needs TypeScript 5.9 because @hey-api/openapi-ts imports the legacy compiler API while generating code. Do not remove or upgrade it.",
		).toMatch(/^5\.9\.\d+$/);
		expect(
			openapi?.["@typescript/native"],
			`ttsc builds packages/openapi with its @typescript/native alias. Set it to npm:typescript@${rootTypeScript} so it follows the root TypeScript.`,
		).toBe(`npm:typescript@${rootTypeScript}`);
	});

	test("every workspace package is an ES module", () => {
		const notModules = [...manifests]
			.filter(([, packageManifest]) => packageManifest.type !== "module")
			.map(([path]) => path);
		expect(
			notModules,
			'Every workspace is an ES module. Set "type": "module" in these manifests.',
		).toEqual([]);
	});
});

describe("runtime-neutral packages", () => {
	test("openapi and operations import no Node or Bun module and read runtime globals only behind a typeof guard", () => {
		const sources = workingFiles.filter((file) =>
			/^packages\/(openapi\/(src\/.+|generated\/.+|index|runtime|sdk)|operations\/src\/.+)\.ts$/.test(
				file,
			),
		);
		expect(sources.length).toBeGreaterThan(0);
		const violations = sources.flatMap((file) => {
			const source = stripComments(read(file));
			// A typeof guard anywhere in the file counts, so keep runtime reads in
			// one guarded helper, as packages/openapi/src/config.ts does.
			const unguardedGlobals = new Set(
				[
					...source.matchAll(
						/(?<![\w$.])(?:globalThis\.)?(process|Bun|Deno)(?:\?\.|\.|\[)/g,
					),
				]
					.map((match) => match[1] ?? "")
					.filter(
						(name) =>
							!new RegExp(
								`typeof\\s+(?:globalThis\\.)?${name}\\s*[!=]==?\\s*["']undefined["']`,
							).test(source),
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
		expect(
			violations,
			"openapi and operations also run in Workers and browsers. Move Node or Bun code to packages/common, automation, or abtest, or read the global behind a typeof guard as packages/openapi/src/config.ts does.",
		).toEqual([]);
	});
});

describe("CLI framework boundary", () => {
	test("only the CLI entry point and command adapter import Gunshi", () => {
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
		expect(
			importers,
			"Import defineCommand, defineGroup, and option from apps/cli/src/lib/command.ts instead of Gunshi.",
		).toEqual([]);
	});

	test("Gunshi packages share one exact version", () => {
		const pins = dependencies(manifest("apps/cli/package.json")).filter(
			([name]) => name === "gunshi" || name.startsWith("@gunshi/"),
		);
		expect(pins.length).toBeGreaterThan(0);
		const versions = new Set(pins.map(([, version]) => version));
		expect(
			[...versions].filter((version) => !/^\d+\.\d+\.\d+$/.test(version)),
			"Pin Gunshi packages to exact versions, without ranges.",
		).toEqual([]);
		expect(
			versions.size,
			`Pin gunshi and every @gunshi/* package to the same version (found ${pins.map(([name, version]) => `${name}@${version}`).join(", ")}).`,
		).toBe(1);
	});
});

describe("local stack", () => {
	test("Compose files publish every port on loopback by default", () => {
		const composeFiles = workingFiles.filter((file) =>
			/(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/.test(file),
		);
		expect(composeFiles).toContain("docker-compose.yml");
		const exposed = composeFiles.flatMap((file) => {
			const compose = Bun.YAML.parse(read(file)) as {
				services?: Record<string, { ports?: unknown[]; network_mode?: string }>;
			};
			return Object.entries(compose.services ?? {}).flatMap(
				([service, definition]) => [
					...(definition.network_mode === "host"
						? [`${file} ${service}: network_mode host`]
						: []),
					...(definition.ports ?? [])
						.filter((port) => !isLoopbackPort(port))
						.map((port) => `${file} ${service}: ${JSON.stringify(port)}`),
				],
			);
		});
		expect(
			exposed,
			"The stack's credentials are test-only. Publish ports on loopback by default, as docker-compose.yml does with LISTMONK_BIND_ADDRESS.",
		).toEqual([]);
	});
});

describe("tracked files", () => {
	test("build output, logs, archives, and local environment files are not committed", () => {
		const committed = trackedFiles.filter(
			(file) =>
				/(^|\/)dist\//.test(file) ||
				/\.log$/.test(file) ||
				/\.(tgz|tar\.gz|zip)$/.test(file) ||
				(/(^|\/)\.env(\.|$)/.test(file) &&
					!/\.env\.(example|sample|template|test)$/.test(file)),
		);
		expect(
			committed,
			"Remove these from Git with git rm --cached and let .gitignore cover them. Commit environment templates as .env.example.",
		).toEqual([]);
	});
});

type Outline = {
	headings: { level: number; line: number; text: string }[];
	fences: { info: string; line: number }[];
};

function outline(markdown: string): Outline {
	const result: Outline = { headings: [], fences: [] };
	// The opening run of backticks or tildes; a fence closes on a bare run of
	// the same character that is at least as long.
	let fence = "";
	for (const [index, line] of markdown.split("\n").entries()) {
		const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
		if (marker) {
			const run = marker[1] ?? "";
			const info = (marker[2] ?? "").trim();
			if (!fence) {
				fence = run;
				result.fences.push({ info, line: index + 1 });
				continue;
			}
			if (run[0] === fence[0] && run.length >= fence.length && !info) {
				fence = "";
				continue;
			}
		}
		const heading = fence ? null : /^(#{1,6}) /.exec(line);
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
		expect(
			pairs.filter(([english]) => !present.has(english)).map(([, korean]) => korean),
			"Each _ko.md file translates the English document at the same path without _ko. Add the English original.",
		).toEqual([]);
	});

	test.each(pairs)("%s and %s keep the same headings and code blocks", (english, korean) => {
		expect(structuralDifference(english, korean)).toBe("");
	});
});

describe("compiler graph", () => {
	test("the main graph keeps the generated OpenAPI SDK out of its roots", () => {
		const config = Bun.JSONC.parse(read("tsconfig.graph.json")) as {
			include?: string[];
			files?: string[];
			exclude?: string[];
		};
		const roots = [...(config.include ?? []), ...(config.files ?? [])];
		const hint =
			"Keep packages/openapi/generated out of tsconfig.graph.json roots and in its exclude list. Debug the generated SDK with tsconfig.graph.openapi.json (bun run graph:openapi:dump or graph:openapi:view) instead.";
		expect(
			roots.filter((path) => path.includes("packages/openapi/generated")),
			hint,
		).toEqual([]);
		expect(config.exclude, hint).toContain("packages/openapi/generated/**");
	});
});
