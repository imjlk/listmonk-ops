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
		.filter((file) => file.length > 0);
}

const onDisk = (file: string) => existsSync(join(root, file));

/** Committed files only, for rules that a personal untracked file must not fail. */
const trackedFiles = gitFiles().filter(onDisk);

/**
 * Indexed files plus new files Git does not ignore: what `git add .` and a
 * plain `git commit` would commit, so checks also fail before staging. A
 * staged file stays in the index after its working copy is deleted, so this
 * list does not depend on the disk.
 */
const commitCandidates = gitFiles("--cached", "--others", "--exclude-standard");

/** {@link commitCandidates} that exist on disk, for checks that read them. */
const workingFiles = commitCandidates.filter(onDisk);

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

type ScannedSource = {
	/** The source with comments, string and template text, and regular expression bodies blanked. */
	code: string;
	/** The source with only comments blanked. */
	withStrings: string;
};

/** Keywords after which a slash starts a regular expression rather than a division. */
const keywordsBeforeRegex = new Set([
	"await",
	"case",
	"delete",
	"do",
	"else",
	"in",
	"instanceof",
	"new",
	"of",
	"return",
	"throw",
	"typeof",
	"void",
	"yield",
]);

/** `if`/`while`/`for`/`with` take a parenthesized header, then a statement. */
const statementHeaders = new Set(["if", "while", "for", "with"]);

/** Whether the `.` at `index` ends a number such as `1.` or `1_000.`. */
function isDecimalPoint(source: string, index: number): boolean {
	let start = index;
	while (/[\d_]/.test(source.charAt(start - 1))) {
		start -= 1;
	}
	return /\d/.test(source.charAt(start)) && !/[\w$.#]/.test(source.charAt(start - 1));
}

/** Whether the `.` at `index` is one of the three dots of a spread or rest `...`. */
function isSpreadDot(source: string, index: number): boolean {
	return [index, index - 1, index - 2].some((start) =>
		source.startsWith("...", start),
	);
}

/**
 * Separates code from comments and literal text with a small lexer, so that
 * `"**\/*"` in a string cannot open a comment and a string that mentions
 * `process.env` is not a read. Blanking keeps line breaks and lengths, so an
 * offset means the same position in both views. A slash divides after an
 * identifier, a number, a closing bracket, a postfix `++`/`--`, a call or
 * grouping parenthesis, or a closing brace on the same line. A slash after
 * the parenthesis of `if`, `while`, `for`, or `with` starts a regular
 * expression, because that parenthesis ends the header and the slash begins
 * the statement. Neither a name after a member-access dot nor a private name
 * is a keyword or a statement header, so `obj.if(x) / 2`, `obj.return / 2`,
 * and `this.#for(x) / 2` divide.
 */
function scanSource(source: string): ScannedSource {
	let code = "";
	let withStrings = "";
	const emit = (text: string, kind: "code" | "literal" | "comment") => {
		const blank = text.replace(/[^\n]/g, " ");
		code += kind === "code" ? text : blank;
		withStrings += kind === "comment" ? blank : text;
	};
	// A private name such as `#for` is one word, so it is never a keyword.
	const identifier = /#?[A-Za-z_$][\w$]*/y;
	// Brace depth at which each open template substitution closes, innermost last.
	const substitutions: number[] = [];
	let depth = 0;
	let regexAllowed = true;
	// The last token closed a block, so a slash on the next line starts a
	// regular expression rather than dividing.
	let closedBlock = false;
	// True after `if`/`while`/`for`/`with` until the header `(`, so `for await`
	// still marks that parenthesis. Its `)` starts a statement.
	let expectHeaderParen = false;
	const headerParens: boolean[] = [];
	// True after a member-access `.` (also in `?.`, not in `...`) until the
	// next token, which is then a property name.
	let afterMemberDot = false;
	let index = 0;
	while (index < source.length) {
		const char = source.charAt(index);
		const next = source.charAt(index + 1);
		identifier.lastIndex = index;
		const word = identifier.exec(source)?.[0];
		const startsComment = char === "/" && (next === "/" || next === "*");
		const followsMemberDot = afterMemberDot;
		if (!startsComment && !/\s/.test(char)) {
			closedBlock = false;
			afterMemberDot = false;
		}
		if (startsComment) {
			const close =
				next === "/"
					? source.indexOf("\n", index)
					: source.indexOf("*/", index + 2);
			const end =
				close === -1 ? source.length : next === "/" ? close : close + 2;
			emit(source.slice(index, end), "comment");
			index = end;
		} else if (char === '"' || char === "'") {
			let end = index + 1;
			while (end < source.length && source[end] !== char && source[end] !== "\n") {
				end += source[end] === "\\" ? 2 : 1;
			}
			emit(char, "code");
			emit(source.slice(index + 1, end), "literal");
			if (source[end] === char) {
				emit(char, "code");
				end += 1;
			}
			index = end;
			regexAllowed = false;
			expectHeaderParen = false;
		} else if (char === "`" || (char === "}" && substitutions.at(-1) === depth)) {
			if (char === "}") {
				substitutions.pop();
			}
			let end = index + 1;
			while (
				end < source.length &&
				source[end] !== "`" &&
				!(source[end] === "$" && source[end + 1] === "{")
			) {
				end += source[end] === "\\" ? 2 : 1;
			}
			emit(char, "code");
			emit(source.slice(index + 1, end), "literal");
			if (source[end] === "`") {
				emit("`", "code");
				index = end + 1;
				regexAllowed = false;
				expectHeaderParen = false;
			} else if (end < source.length) {
				emit("${", "code");
				substitutions.push(depth);
				index = end + 2;
				regexAllowed = true;
				expectHeaderParen = false;
			} else {
				index = end;
				expectHeaderParen = false;
			}
		} else if (char === "/" && regexAllowed) {
			let end = index + 1;
			let inClass = false;
			while (
				end < source.length &&
				source[end] !== "\n" &&
				(inClass || source[end] !== "/")
			) {
				if (source[end] === "\\") {
					end += 1;
				} else if (source[end] === "[") {
					inClass = true;
				} else if (source[end] === "]") {
					inClass = false;
				}
				end += 1;
			}
			if (source[end] === "/") {
				emit("/", "code");
				emit(source.slice(index + 1, end), "literal");
				emit("/", "code");
				index = end + 1;
				regexAllowed = false;
				expectHeaderParen = false;
			} else {
				// No closing slash on the line, so it was a division after all.
				emit(char, "code");
				index += 1;
				expectHeaderParen = false;
			}
		} else if (word !== undefined) {
			emit(word, "code");
			index += word.length;
			if (followsMemberDot) {
				expectHeaderParen = false;
				regexAllowed = false;
			} else if (expectHeaderParen && word === "await") {
				regexAllowed = true;
			} else {
				expectHeaderParen = statementHeaders.has(word);
				regexAllowed = keywordsBeforeRegex.has(word);
			}
		} else if ((char === "+" || char === "-") && next === char) {
			emit(char + next, "code");
			index += 2;
			regexAllowed = false;
			expectHeaderParen = false;
		} else {
			if (char === "{") {
				depth += 1;
			} else if (char === "}") {
				depth -= 1;
			}
			let closedHeader = false;
			// The `.` of `1.` ends a number: it accesses no member and a slash
			// after it divides.
			const decimalPoint = char === "." && isDecimalPoint(source, index);
			if (char === "(") {
				headerParens.push(expectHeaderParen);
				expectHeaderParen = false;
			} else if (char === ")") {
				closedHeader = headerParens.pop() === true;
			} else if (!/\s/.test(char)) {
				expectHeaderParen = false;
				afterMemberDot =
					char === "." && !decimalPoint && !isSpreadDot(source, index);
			}
			emit(char, "code");
			index += 1;
			if (char === "\n" && closedBlock) {
				regexAllowed = true;
			} else if (!/\s/.test(char)) {
				regexAllowed =
					!decimalPoint && (closedHeader || !/[\w)\]}]/.test(char));
				closedBlock = char === "}";
			}
		}
	}
	return { code, withStrings };
}

/**
 * Matches `pattern` (flags d and g) against code only, then reads each
 * capture group from the original text, so a group can capture a string's
 * contents while text inside strings never matches as code.
 */
function codeMatches(scanned: ScannedSource, pattern: RegExp): string[][] {
	return [...scanned.code.matchAll(pattern)].map((match) =>
		[...(match.indices ?? [])].map((range) =>
			range ? scanned.withStrings.slice(range[0], range[1]) : "",
		),
	);
}

function importSpecifiers(scanned: ScannedSource): string[] {
	const patterns = [
		/\b(?:import|export)\s[^'"]*?\bfrom\s*["']([^"']*)["']/dg,
		/\bimport\s*["']([^"']*)["']/dg,
		/\bimport\s*\(\s*["']([^"']*)["']\s*\)/dg,
		/\brequire\s*\(\s*["']([^"']*)["']\s*\)/dg,
	];
	return patterns.flatMap((pattern) =>
		codeMatches(scanned, pattern).map((groups) => groups[1] ?? ""),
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

/**
 * Accepts a loopback address, literally or as the default of a `${VAR:-...}`
 * substitution: 127.0.0.1 or [::1] in the short syntax, 127.0.0.1 or ::1 as a
 * long-syntax host_ip.
 */
function isLoopbackPort(port: unknown): boolean {
	if (typeof port === "string") {
		return /^(127\.0\.0\.1|\[::1\]|\$\{[A-Z0-9_]+:-(127\.0\.0\.1|\[::1\])\}):/.test(
			port,
		);
	}
	const hostIp = (port as { host_ip?: unknown } | null)?.host_ip;
	return (
		typeof hostIp === "string" &&
		/^(127\.0\.0\.1|::1|\$\{[A-Z0-9_]+:-(127\.0\.0\.1|::1)\})$/.test(hostIp)
	);
}

/** Node or Bun imports and unguarded runtime-global reads in one source file. */
function runtimeNeutralityViolations(source: string): string[] {
	const scanned = scanSource(source);
	// A typeof guard anywhere in the file counts, so keep runtime reads in one
	// guarded helper, as packages/openapi/src/config.ts does.
	const isGuarded = (name: string) =>
		codeMatches(
			scanned,
			new RegExp(
				`\\btypeof\\s+(?:globalThis\\.)?${name}\\s*[!=]==?\\s*["']([^"']*)["']`,
				"dg",
			),
		).some((groups) => groups[1] === "undefined");
	const unguardedReads = new Set(
		[
			...scanned.code.matchAll(
				/(?<![\w$.])(?:globalThis\.)?(process|Bun|Deno)(?:\?\.|\.|\[)/g,
			),
		]
			.map((match) => match[1] ?? "")
			.filter((name) => !isGuarded(name)),
	);
	return [
		...importSpecifiers(scanned)
			.filter(isRuntimeModule)
			.map((specifier) => `imports ${specifier}`),
		...[...unguardedReads].map((name) => `reads ${name} without a typeof guard`),
	];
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
		const violations = sources.flatMap((file) =>
			runtimeNeutralityViolations(read(file)).map(
				(violation) => `${file}: ${violation}`,
			),
		);
		expect(
			violations,
			"openapi and operations also run in Workers and browsers. Move Node or Bun code to packages/common, automation, or abtest, or read the global behind a typeof guard as packages/openapi/src/config.ts does.",
		).toEqual([]);
	});

	test("comment markers inside strings do not hide the code after them", () => {
		const source = [
			'const glob = "**/*";',
			'import { readFileSync } from "node:fs";',
			"/* a real comment */",
		].join("\n");
		expect(runtimeNeutralityViolations(source)).toEqual(["imports node:fs"]);
	});

	test("a space or comment before the parenthesis of import() or require() does not hide it", () => {
		const source = [
			'const fs = import/* defer */("node:fs");',
			'const path = require ("node:path");',
			'const os = import("node:os");',
		].join("\n");
		expect(runtimeNeutralityViolations(source).sort()).toEqual([
			"imports node:fs",
			"imports node:os",
			"imports node:path",
		]);
	});

	test("strings, template text, regular expressions, and comments are not code", () => {
		const source = [
			'export const help = "Set process.env.API_TOKEN on the server";',
			'export const sample = `import { readFileSync } from "node:fs"`;',
			"export const quotes = /[\"'`]/g;",
			"// Bun.env is read elsewhere",
		].join("\n");
		expect(runtimeNeutralityViolations(source)).toEqual([]);
	});

	test("reads in code and in template substitutions are found, and a guard inside a string does not count", () => {
		const source = [
			"export const note = \"typeof process !== 'undefined'\";",
			"export const token = process.env.API_TOKEN;",
			'export const label = `token: ${Bun.env.LABEL ?? `${Deno.env.get("LABEL")}`}`;',
		].join("\n");
		expect(runtimeNeutralityViolations(source)).toEqual([
			"reads process without a typeof guard",
			"reads Bun without a typeof guard",
			"reads Deno without a typeof guard",
		]);
	});

	test.each([
		"export const a = total / 2 + process.env.A / 3;",
		"export const b = count++ / 2 + process.env.B / 3;",
		"export const c = {} / 2 + process.env.C / 3;",
		"export const d = list[0] / 2 + process.env.D / 3;",
		'export const e = flag ? /"/.test(text) : process.env.E;',
		"export function f(text: string) { return /'/.test(text) || process.env.F; }",
		'if (ready) { start(); }\n/"/.test(text) || process.env.G;',
		"export const n = ready() / 2 + process.env.N / 3;",
		"export const s = helpers.if(ok) / 2 + process.env.S / 3;",
		"export const w = list?.with(0, 1) / 2 + process.env.W / 3;",
		"export const r = stats.return / 2 + process.env.R / 3;",
		'export const v = [...await /"/.exec(text) ?? [], process.env.V];',
		"export class P { #for(n: number) { return n; } m() { return this.#for(1) / 2 + process.env.P / 3; } }",
		"export const x = 1. / 2 + process.env.X / 3;",
		"export const m = 1..if(ok) / 2 + process.env.M / 3;",
		'export const t = 1.\nif (ok) /"/.test(line) || process.env.T;',
		"if (valid) /[\"']/.test(input) || process.env.DEBUG;",
		'if (ok) /"/.test(line) || process.env.LINE;',
		"while (ok) /[\"']/.test(input) || process.env.LOOP;",
		'for (;;) /"/.test(line) || process.env.EACH;',
		'for await (const item of items) /"/.test(item) || process.env.AWAIT;',
		"if (ready() / 2) process.env.NESTED;",
		"if (ready() / 2) /[\"']/.test(input) || process.env.AFTER;",
		"if (ok) /process.env/.test(text) || process.env.REAL;",
	])("division and regular expressions do not hide code: %s", (source) => {
		expect(runtimeNeutralityViolations(source)).toEqual([
			"reads process without a typeof guard",
		]);
	});

	test("a regular expression statement after if, while, for, or with is not code", () => {
		const sources = [
			"if (ok) /process.env/.test(text);",
			"while (ok) /process.env/.test(text);",
			"for (const item of items) /process.env/.test(item);",
			"for await (const item of items) /process.env/.test(item);",
			"if (ready() / 2) /process.env/.test(text);",
			"with (obj) /process.env/.test(text);",
			"if /* header */ (ok) /process.env/.test(text);",
		];
		expect(sources.flatMap((source) => runtimeNeutralityViolations(source))).toEqual(
			[],
		);
	});

	test("a quote in a statement regular expression does not hide a same-line import", () => {
		const source = 'if (ok) /"/.test(line) || await import("node:fs");';
		expect(runtimeNeutralityViolations(source)).toEqual(["imports node:fs"]);
	});
});

describe("CLI framework boundary", () => {
	test("only the CLI entry point and command adapter import Gunshi", () => {
		const adapters = new Set(["apps/cli/src/index.ts", "apps/cli/src/lib/command.ts"]);
		const importers = workingFiles.filter(
			(file) =>
				/^apps\/cli\/src\/.+\.ts$/.test(file) &&
				!adapters.has(file) &&
				importSpecifiers(scanSource(read(file))).some(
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

	test.each([
		["127.0.0.1:9000:9000", true],
		["[::1]:9000:9000", true],
		["${LISTMONK_BIND_ADDRESS:-127.0.0.1}:9000:9000", true],
		["${LISTMONK_BIND_ADDRESS:-0.0.0.0}:9000:9000", false],
		["0.0.0.0:9000:9000", false],
		["9000:9000", false],
		[9000, false],
		[{ target: 9000, host_ip: "127.0.0.1" }, true],
		[{ target: 9000, host_ip: "::1" }, true],
		[{ target: 9000, host_ip: "${LISTMONK_BIND_ADDRESS:-127.0.0.1}" }, true],
		[{ target: 9000, host_ip: "${LISTMONK_BIND_ADDRESS:-::1}" }, true],
		[{ target: 9000, host_ip: "${LISTMONK_BIND_ADDRESS:-0.0.0.0}" }, false],
		[{ target: 9000, host_ip: "0.0.0.0" }, false],
		[{ target: 9000 }, false],
	])("port %p is loopback-only: %p", (port, loopback) => {
		expect(isLoopbackPort(port)).toBe(loopback);
	});
});

describe("files that must not be committed", () => {
	test("build output, logs, archives, and local environment files are neither tracked nor left for git add", () => {
		const committable = commitCandidates.filter(
			(file) =>
				/(^|\/)dist\//.test(file) ||
				/\.log$/.test(file) ||
				/\.(tgz|tar\.gz|zip)$/.test(file) ||
				(/(^|\/)\.env(\.|$)/.test(file) &&
					!/\.env\.(example|sample|template)$/.test(file) &&
					// The MCP E2E defaults, which .gitignore also lets through.
					file !== "packages/mcp/tests/.env.test"),
		);
		expect(
			committable,
			"Let .gitignore cover these, delete them, or for tracked ones run git rm --cached. Commit environment templates as .env.example.",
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

describe("user documentation", () => {
	test("README.md and README_ko.md name every campaign review warning", () => {
		const source = read("packages/automation/src/campaign-review.ts");
		const ids = [...new Set([...source.matchAll(/["'`](review_[A-Za-z0-9_]+)["'`]/g)].map((match) => match[1]))].sort();
		expect(
			ids.length,
			"This test finds campaign review warning IDs as quoted string literals (review_<name>) in packages/automation/src/campaign-review.ts. If the IDs moved or are now built at runtime, point this test at their new source.",
		).toBeGreaterThan(0);
		const missing = ["README.md", "README_ko.md"].flatMap((file) => {
			const text = read(file);
			return ids.filter((id) => !text.includes(`\`${id}\``)).map((id) => `${file}: ${id}`);
		});
		expect(
			missing,
			"Users see these warning IDs in ops campaign-review and listmonk_ops_campaign_review output. Describe each one, in backticks, where both READMEs document the review (next to review_deleted_list), in English and in Korean.",
		).toEqual([]);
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
