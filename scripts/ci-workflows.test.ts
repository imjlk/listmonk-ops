import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

type WorkflowStep = {
	name?: string;
	uses?: string;
	run?: string;
	if?: unknown;
	env?: Record<string, unknown>;
};
type Workflow = {
	jobs: Record<
		string,
		{ if?: unknown; needs?: unknown; steps?: WorkflowStep[] }
	>;
};
const readWorkflow = (name: string) =>
	Bun.YAML.parse(read(`.github/workflows/${name}`)) as Workflow;
const workflowFiles = () =>
	readdirSync(new URL(".github/workflows/", root))
		.filter((name) => /\.ya?ml$/.test(name))
		.sort();

/** Runs a step's script the way `shell: bash` does on a GitHub runner. */
function runStepScript(step: WorkflowStep, env: Record<string, string>) {
	const result = Bun.spawnSync(
		["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", step.run ?? ""],
		{ env, stdout: "pipe", stderr: "pipe" },
	);
	return {
		exitCode: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
}

const stepEnv = (step: WorkflowStep) =>
	Object.fromEntries(
		Object.entries(step.env ?? {}).map(([key, value]) => [key, String(value)]),
	);

type RenovateRule = Record<string, unknown>;
type RenovateUpdate = {
	manager: string;
	depType: string;
	packageName: string;
	updateType: string;
};

/**
 * Applies `packageRules` in order, as Renovate does: each matching rule sets
 * its options, so a later rule overrides an earlier one, while `addLabels`
 * accumulates across matching rules. Only exact-value matchers used by
 * renovate.json are modeled; any other matcher or a glob/regex value throws
 * instead of being ignored.
 */
function effectiveRenovateOptions(
	rules: readonly RenovateRule[],
	update: RenovateUpdate,
): Record<string, unknown> {
	const matchers: Record<string, (values: string[]) => boolean> = {
		matchManagers: (values) => values.includes(update.manager),
		matchDepTypes: (values) => values.includes(update.depType),
		matchPackageNames: (values) => values.includes(update.packageName),
		excludePackageNames: (values) => !values.includes(update.packageName),
		matchUpdateTypes: (values) => values.includes(update.updateType),
	};
	const isCondition = (key: string) =>
		key.startsWith("match") || key.startsWith("exclude");
	const options: Record<string, unknown> = {};
	for (const rule of rules) {
		const applies = Object.entries(rule)
			.filter(([key]) => isCondition(key))
			.every(([key, values]) => {
				const matcher = matchers[key];
				if (
					matcher === undefined ||
					!Array.isArray(values) ||
					values.some((value) => /^[!/]|[*?{]/.test(String(value)))
				) {
					throw new Error(`Unsupported Renovate matcher ${key}`);
				}
				return matcher(values.map(String));
			});
		if (!applies) continue;
		for (const [key, value] of Object.entries(rule)) {
			if (isCondition(key) || key === "description") continue;
			options[key] =
				key === "addLabels"
					? [
							...(Array.isArray(options.addLabels) ? options.addLabels : []),
							...(Array.isArray(value) ? value : []),
						]
					: value;
		}
	}
	return options;
}

/**
 * Evaluates the subset of GitHub Actions expression syntax that these job
 * conditions use: context paths, string and boolean literals, `!`, `==`,
 * `!=`, `&&`, `||`, parentheses and `always()`. Strings compare
 * case-insensitively, as on GitHub. Any other syntax throws, so a new
 * construct fails the test instead of being misread.
 */
function evaluateCondition(expression: string, context: object): boolean {
	const source = expression.trim();
	const tokens: string[] = [];
	const tokenPattern =
		/\s*('(?:[^']|'')*'|&&|\|\||==|!=|!|\(|\)|[A-Za-z_][\w.-]*)/y;
	while (tokenPattern.lastIndex < source.length) {
		const token = tokenPattern.exec(source)?.[1];
		if (token === undefined) {
			throw new Error(`Unsupported expression syntax: ${source}`);
		}
		tokens.push(token);
	}
	let position = 0;
	const take = (expected?: string): string => {
		const token = tokens[position];
		if (token === undefined || (expected !== undefined && token !== expected)) {
			throw new Error(`Expected ${expected ?? "a token"} in: ${source}`);
		}
		position += 1;
		return token;
	};
	const isTruthy = (value: unknown) =>
		value !== false &&
		value !== 0 &&
		value !== "" &&
		value !== null &&
		value !== undefined;
	const lookup = (path: string): unknown =>
		path
			.split(".")
			.reduce<unknown>(
				(value, key) =>
					value !== null && typeof value === "object"
						? (value as Record<string, unknown>)[key]
						: undefined,
				context,
			);

	function primary(): unknown {
		const token = take();
		if (token === "(") {
			const value = disjunction();
			take(")");
			return value;
		}
		if (token === "!") return !isTruthy(primary());
		if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
		if (token === "true" || token === "false") return token === "true";
		if (tokens[position] === "(") {
			take("(");
			take(")");
			if (token === "always") return true;
			throw new Error(`Unsupported function ${token}() in: ${source}`);
		}
		return lookup(token);
	}
	function comparison(): unknown {
		const left = primary();
		const operator = tokens[position];
		if (operator !== "==" && operator !== "!=") return left;
		take();
		const right = primary();
		const equal =
			String(left ?? "").toLowerCase() === String(right ?? "").toLowerCase();
		return operator === "==" ? equal : !equal;
	}
	function conjunction(): unknown {
		let value = comparison();
		while (tokens[position] === "&&") {
			take();
			const right = comparison();
			value = isTruthy(value) ? right : value;
		}
		return value;
	}
	function disjunction(): unknown {
		let value = conjunction();
		while (tokens[position] === "||") {
			take();
			const right = conjunction();
			value = isTruthy(value) ? value : right;
		}
		return value;
	}

	const result = disjunction();
	if (position !== tokens.length) {
		throw new Error(`Unexpected ${tokens[position]} in: ${source}`);
	}
	return isTruthy(result);
}

test("CI reuses the full build without removing binary or integration coverage", () => {
	const workflow = read(".github/workflows/ci.yml");
	expect(workflow.indexOf("run: bun run build")).toBeLessThan(
		workflow.indexOf("run: bun run test:built"),
	);
	expect(workflow).toContain("bun run --cwd apps/cli test:binary");
	expect(workflow.indexOf("run: bun run build")).toBeLessThan(
		workflow.indexOf("run: bun run check:cli-npm-install"),
	);
	expect(workflow.indexOf("run: bun run build")).toBeLessThan(
		workflow.indexOf("run: bun run check:package-types"),
	);
	expect(workflow).toContain("outbound-webhook-postgres.test.ts");
	expect(workflow).toContain("sequence-postgres.test.ts");
	expect(workflow).toContain("postgres-readonly.test.ts");
	expect(workflow).toContain("postgres-runtime-reads.test.ts");
	expect(workflow).toContain("ops-health-postgres.test.ts");
	expect(workflow).toContain("sequence-simulation-postgres.test.ts");
	expect(workflow).toContain("postgres-readonly-role.test.ts");
	expect(workflow).toContain('LISTMONK_OPS_REQUIRE_POSTGRES_TESTS: "1"');
	expect(workflow).toContain("bun run test:e2e");
	expect(workflow).toContain(
		"group: ci-${{ github.event.pull_request.number || github.run_id }}",
	);
	expect(workflow).toContain(
		"cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
	);
});

test("CI keeps the local-stack smoke and E2E behind their loopback guards", () => {
	const workflow = read(".github/workflows/ci.yml");
	expect(workflow).toContain("run: bun run ops:smoke");
	expect(workflow).toContain("run: bun run test:e2e");
	expect(workflow).not.toContain("LISTMONK_OPS_SMOKE_ALLOW_REMOTE");
	expect(workflow).not.toContain("LISTMONK_E2E_ALLOW_REMOTE");
});

test("Sampo release checks packed declarations before publishing", () => {
	const workflow = read(".github/workflows/sampo-release-publish.yml");
	const build = workflow.indexOf("run: bun run build");
	const verification = workflow.indexOf(
		"run: bun run check && bun run test && bun run check:package-types",
	);
	const publish = workflow.indexOf("command: auto");

	expect(build).toBeGreaterThanOrEqual(0);
	expect(verification).toBeGreaterThan(build);
	expect(publish).toBeGreaterThan(verification);
});

test("Sampo release jobs act on a manual run only from main", () => {
	// SAMPO_RELEASE_BRANCH overrides Sampo's own release-branch check, so the
	// job conditions are what stop a dispatch from publishing another ref.
	const workflow = Bun.YAML.parse(
		read(".github/workflows/sampo-release-publish.yml"),
	) as { jobs: Record<string, { if?: unknown }> };
	const repository = "imjlk/listmonk-ops";
	// Every upstream job succeeded and asked for release-PR verification, so
	// only the event and ref guards can turn a job off.
	const needs = {
		"release-and-publish": {
			result: "success",
			outputs: { release_sha: "0".repeat(40), verify_release_pr: "true" },
		},
		"verify-release-pr": { result: "success", outputs: {} },
	};
	const dispatch = (ref: string) => ({
		github: { event_name: "workflow_dispatch", ref, repository, event: {} },
		needs,
	});
	const ciRun = (run: Record<string, unknown> = {}) => ({
		github: {
			event_name: "workflow_run",
			// For workflow_run, GitHub sets github.ref to the default branch.
			ref: "refs/heads/main",
			repository,
			event: {
				workflow_run: {
					conclusion: "success",
					head_branch: "main",
					head_repository: { full_name: repository },
					...run,
				},
			},
		},
		needs,
	});

	const jobs = Object.entries(workflow.jobs);
	expect(jobs.map(([name]) => name)).toEqual(
		expect.arrayContaining([
			"release-and-publish",
			"verify-release-pr",
			"report-release-pr-ci",
		]),
	);
	for (const [name, job] of jobs) {
		expect(typeof job.if, name).toBe("string");
		const condition = String(job.if);
		for (const ref of [
			"refs/heads/feature",
			"refs/heads/sampo/release",
			"refs/tags/@listmonk-ops/cli-v0.21.0",
		]) {
			expect(evaluateCondition(condition, dispatch(ref)), `${name}: ${ref}`).toBe(
				false,
			);
		}
		expect(evaluateCondition(condition, dispatch("refs/heads/main")), name).toBe(
			true,
		);
		expect(evaluateCondition(condition, ciRun()), name).toBe(true);
	}

	const publish = String(workflow.jobs["release-and-publish"]?.if);
	expect(evaluateCondition(publish, ciRun({ conclusion: "failure" }))).toBe(
		false,
	);
	expect(evaluateCondition(publish, ciRun({ head_branch: "feature" }))).toBe(
		false,
	);
	expect(
		evaluateCondition(
			publish,
			ciRun({ head_repository: { full_name: "someone/listmonk-ops" } }),
		),
	).toBe(false);
});

test("the Sampo action finds a checksum-pinned cargo-binstall on PATH", () => {
	// Without cargo-binstall on PATH the action pipes an unpinned install
	// script into bash inside the privileged release job.
	const steps =
		readWorkflow("sampo-release-publish.yml").jobs["release-and-publish"]
			?.steps ?? [];
	const install = steps.findIndex(
		(step) => step.name === "Install pinned cargo-binstall",
	);
	const sampo = steps.findIndex((step) =>
		(step.uses ?? "").startsWith("bruits/sampo/crates/sampo-github-action@"),
	);
	expect(install).toBeGreaterThanOrEqual(0);
	expect(sampo).toBeGreaterThan(install);
	// The pin runs whenever the action does.
	expect(steps[install]?.if).toEqual(steps[sampo]?.if);
	const env = stepEnv(steps[install] ?? {});
	expect(env.CARGO_BINSTALL_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
	expect(env.CARGO_BINSTALL_ASSET).toBe(
		"cargo-binstall-x86_64-unknown-linux-musl.tgz",
	);
	expect(env.CARGO_BINSTALL_SHA256).toMatch(/^[0-9a-f]{64}$/);
	expect(steps[install]?.run).not.toMatch(/\|\s*(?:ba)?sh\b/);
	expect(steps[install]?.run).toContain('>> "$GITHUB_PATH"');
});

test.skipIf(!Bun.which("sha256sum"))(
	"the cargo-binstall step installs only the pinned digest and version",
	() => {
		const step =
			readWorkflow("sampo-release-publish.yml").jobs[
				"release-and-publish"
			]?.steps?.find((candidate) =>
				candidate.name === "Install pinned cargo-binstall",
			) ?? {};
		const pinned = stepEnv(step);
		const version = pinned.CARGO_BINSTALL_VERSION ?? "";
		const workspace = mkdtempSync(join(tmpdir(), "cargo-binstall-step-"));
		try {
			const stubs = join(workspace, "stubs");
			mkdirSync(stubs);
			// Serves FAKE_RELEASE_ARCHIVE for any download and logs the URL.
			writeFileSync(
				join(stubs, "curl"),
				[
					"#!/usr/bin/env bash",
					"set -euo pipefail",
					'out=""',
					'url=""',
					"while [[ $# -gt 0 ]]; do",
					'  case "$1" in',
					'    -o) out="$2"; shift 2 ;;',
					'    https://*) url="$1"; shift ;;',
					"    *) shift ;;",
					"  esac",
					"done",
					'printf \'%s\\n\' "$url" >> "$CURL_LOG"',
					'cp "$FAKE_RELEASE_ARCHIVE" "$out"',
					"",
				].join("\n"),
				{ mode: 0o755 },
			);
			// A stand-in release archive whose binary reports `reported`.
			const archiveFor = (reported: string) => {
				const source = mkdtempSync(join(workspace, "archive-"));
				writeFileSync(
					join(source, "cargo-binstall"),
					`#!/usr/bin/env bash\necho '${reported}'\n`,
					{ mode: 0o755 },
				);
				const archive = join(source, "release.tgz");
				const tar = Bun.spawnSync([
					"tar",
					"-czf",
					archive,
					"-C",
					source,
					"cargo-binstall",
				]);
				expect(tar.exitCode).toBe(0);
				return archive;
			};
			const run = (archive: string, overrides: Record<string, string>) => {
				const runnerTemp = mkdtempSync(join(workspace, "runner-temp-"));
				const githubPath = join(runnerTemp, "github-path");
				const curlLog = join(runnerTemp, "curl.log");
				writeFileSync(githubPath, "");
				writeFileSync(curlLog, "");
				const result = runStepScript(step, {
					...pinned,
					PATH: `${stubs}${delimiter}${process.env.PATH ?? ""}`,
					RUNNER_OS: "Linux",
					RUNNER_ARCH: "X64",
					RUNNER_TEMP: runnerTemp,
					GITHUB_PATH: githubPath,
					CURL_LOG: curlLog,
					FAKE_RELEASE_ARCHIVE: archive,
					...overrides,
				});
				return {
					...result,
					githubPath: readFileSync(githubPath, "utf8"),
					curlLog: readFileSync(curlLog, "utf8"),
					installed: existsSync(
						join(runnerTemp, "cargo-binstall-bin", "cargo-binstall"),
					),
				};
			};
			const sha256 = (path: string) =>
				createHash("sha256").update(readFileSync(path)).digest("hex");
			const archive = archiveFor(version);

			// The stand-in archive does not match the pinned digest.
			const tampered = run(archive, {});
			expect(tampered.exitCode).not.toBe(0);
			expect(tampered.githubPath).toBe("");
			expect(tampered.installed).toBe(false);
			expect(tampered.curlLog).toBe(
				`https://github.com/cargo-bins/cargo-binstall/releases/download/v${version}/cargo-binstall-x86_64-unknown-linux-musl.tgz\n`,
			);

			// With its own digest pinned, the same archive lands on PATH.
			const verified = run(archive, { CARGO_BINSTALL_SHA256: sha256(archive) });
			expect(verified.exitCode, verified.stderr).toBe(0);
			expect(verified.installed).toBe(true);
			expect(verified.githubPath).toMatch(/\/cargo-binstall-bin\n$/);

			// A binary reporting another version is rejected.
			const other = archiveFor("0.0.1");
			const mismatch = run(other, { CARGO_BINSTALL_SHA256: sha256(other) });
			expect(mismatch.exitCode).not.toBe(0);
			expect(mismatch.githubPath).toBe("");

			// Another runner architecture stops before downloading anything.
			const arm = run(archive, {
				CARGO_BINSTALL_SHA256: sha256(archive),
				RUNNER_ARCH: "ARM64",
			});
			expect(arm.exitCode).not.toBe(0);
			expect(arm.curlLog).toBe("");
		} finally {
			rmSync(workspace, { recursive: true, force: true });
		}
	},
);

test("Renovate never automerges GitHub Actions updates", () => {
	// Actions run with write and npm publishing permissions. The automerge
	// rule is limited to npm/Bun, and a final github-actions rule turns
	// automerge off even if a broader rule ever matches actions again.
	const { packageRules } = JSON.parse(read("renovate.json")) as {
		packageRules: RenovateRule[];
	};
	const action = (updateType: string): RenovateUpdate => ({
		manager: "github-actions",
		depType: "action",
		packageName: "actions/checkout",
		updateType,
	});
	for (const updateType of [
		"digest",
		"pin",
		"pinDigest",
		"patch",
		"minor",
		"major",
	]) {
		const options = effectiveRenovateOptions(packageRules, action(updateType));
		expect(options.automerge, updateType).toBe(false);
		expect(options.minimumReleaseAge, updateType).toBe("7 days");
		expect(options.groupName, updateType).toBe("github-actions");
		// Labels only accumulate, so no rule may add `automerge` to an
		// action PR that will not automerge.
		expect(options.addLabels, updateType).not.toContain("automerge");
	}

	// npm and Bun patch, pin, and digest updates still automerge.
	for (const [manager, depType, updateType] of [
		["npm", "devDependencies", "patch"],
		["bun", "dependencies", "digest"],
		["bun", "devDependencies", "pin"],
	] as const) {
		const options = effectiveRenovateOptions(packageRules, {
			manager,
			depType,
			packageName: "zod",
			updateType,
		});
		expect(options.automerge, `${manager} ${updateType}`).toBe(true);
		expect(options.addLabels, `${manager} ${updateType}`).toContain("automerge");
		expect(options.minimumReleaseAge, `${manager} ${updateType}`).toBeUndefined();
	}

	// The final rule is a backstop that works by order: if the automerge rule
	// matched actions again, the rule after it would still win, and the same
	// rule moved ahead of it would be overridden.
	const automergeRule = packageRules.findIndex(
		(rule) => rule.automerge === true,
	);
	const actionRule = packageRules.findIndex(
		(rule) =>
			rule.automerge === false &&
			Array.isArray(rule.matchManagers) &&
			rule.matchManagers.includes("github-actions"),
	);
	expect(automergeRule).toBeGreaterThanOrEqual(0);
	expect(actionRule).toBeGreaterThan(automergeRule);
	const broadened = packageRules.map((rule, index) =>
		index === automergeRule
			? Object.fromEntries(
					Object.entries(rule).filter(([key]) => key !== "matchManagers"),
				)
			: rule,
	);
	expect(effectiveRenovateOptions(broadened, action("digest")).automerge).toBe(
		false,
	);
	const actionRuleFirst = [
		broadened[actionRule] ?? {},
		...broadened.filter((_, index) => index !== actionRule),
	];
	expect(
		effectiveRenovateOptions(actionRuleFirst, action("digest")).automerge,
	).toBe(true);
});

test("workflow scripts take event data from env, never from ${{ }} expressions", () => {
	// An expression inside run: is pasted into the script before the shell
	// parses it, so a crafted ref, tag, or input could run commands.
	for (const name of workflowFiles()) {
		for (const [jobName, job] of Object.entries(readWorkflow(name).jobs)) {
			for (const step of job.steps ?? []) {
				expect(step.run ?? "", `${name} ${jobName}: ${step.name}`).not.toContain(
					"${{",
				);
			}
		}
	}
});

test("the CLI release accepts only scoped CLI semver tags", () => {
	const workflow = readWorkflow("cli-github-release.yml");
	const source = read(".github/workflows/cli-github-release.yml");
	const step =
		workflow.jobs["release-tag"]?.steps?.find(
			(candidate) => candidate.name === "Resolve and validate release tag",
		) ?? {};
	// The dispatch input enters once, through the validating step's env, and
	// every later job uses that step's output.
	expect(step.env?.DISPATCH_TAG).toBe("${{ inputs.tag }}");
	expect(source.match(/inputs\.tag/g)).toHaveLength(1);
	expect(workflow.jobs.build?.needs).toBe("release-tag");
	expect(workflow.jobs.release?.needs).toEqual(["release-tag", "build"]);
	expect(source).toContain(
		"format('refs/tags/{0}', needs.release-tag.outputs.tag)",
	);
	expect(source).toContain("tag_name: ${{ needs.release-tag.outputs.tag }}");

	const directory = mkdtempSync(join(tmpdir(), "cli-release-tag-"));
	try {
		let runs = 0;
		const resolveTag = (event: "push" | "workflow_dispatch", tag: string) => {
			runs += 1;
			const output = join(directory, `output-${runs}`);
			writeFileSync(output, "");
			const result = runStepScript(step, {
				PATH: process.env.PATH ?? "",
				GITHUB_EVENT_NAME: event,
				GITHUB_REF_NAME: event === "push" ? tag : "main",
				DISPATCH_TAG: event === "workflow_dispatch" ? tag : "",
				GITHUB_OUTPUT: output,
			});
			return { ...result, output: readFileSync(output, "utf8") };
		};
		for (const tag of [
			"@listmonk-ops/cli-v0.21.0",
			"@listmonk-ops/cli-v1.0.0-rc.1",
			"@listmonk-ops/cli-v2.3.4-beta.2+build.7",
			// Numeric prerelease zero, alphanumeric identifiers with a leading
			// zero, and build metadata with a leading zero are all valid.
			"@listmonk-ops/cli-v1.2.3-0",
			"@listmonk-ops/cli-v1.2.3-0a.1",
			"@listmonk-ops/cli-v1.2.3-x-01",
			"@listmonk-ops/cli-v1.2.3+01",
		]) {
			for (const event of ["push", "workflow_dispatch"] as const) {
				const resolved = resolveTag(event, tag);
				expect(resolved.exitCode, `${event} ${tag}: ${resolved.stderr}`).toBe(0);
				expect(resolved.output).toBe(`tag=${tag}\n`);
			}
		}

		const marker = join(directory, "injected");
		for (const tag of [
			"",
			"main",
			"@listmonk-ops/mcp-v0.21.0",
			"@listmonk-ops/cli-v0.21",
			"@listmonk-ops/cli-v01.2.3",
			// SemVer forbids leading zeros in numeric prerelease identifiers.
			"@listmonk-ops/cli-v1.2.3-01",
			"@listmonk-ops/cli-v1.2.3-rc.01",
			"@listmonk-ops/cli-v1.2.3-",
			"@listmonk-ops/cli-v1.2.3+",
			"@listmonk-ops/cli-v0.21.0.",
			"@listmonk-ops/cli-v0.21.0\nversion=9.9.9",
			`@listmonk-ops/cli-v0.21.0$(touch ${marker})`,
			`@listmonk-ops/cli-v0.21.0"; touch ${marker}; echo "`,
		]) {
			const resolved = resolveTag("workflow_dispatch", tag);
			expect(resolved.exitCode, JSON.stringify(tag)).not.toBe(0);
			expect(resolved.output, JSON.stringify(tag)).toBe("");
		}
		expect(existsSync(marker)).toBe(false);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("only the CLI release job gets a token that can write", () => {
	// The build legs run bun install and workspace code, so a write token
	// there could push to the repository or edit releases.
	const workflow = Bun.YAML.parse(
		read(".github/workflows/cli-github-release.yml"),
	) as {
		permissions?: unknown;
		jobs: Record<string, { permissions?: unknown; steps?: WorkflowStep[] }>;
	};
	expect(workflow.permissions).toEqual({ contents: "read" });
	const writers = Object.entries(workflow.jobs).flatMap(([name, job]) => {
		const permissions = job.permissions ?? workflow.permissions;
		// A map, not read-all or write-all, so every scope is explicit.
		expect(typeof permissions, name).toBe("object");
		return Object.entries(permissions as Record<string, unknown>)
			.filter(([, level]) => level === "write")
			.map(([scope]) => `${name}: ${scope}`);
	});
	expect(writers).toEqual(["release: contents"]);
	expect(
		workflow.jobs.release?.steps?.some((step) =>
			(step.uses ?? "").startsWith("softprops/action-gh-release@"),
		),
	).toBe(true);
});

/**
 * Runs the release-PR check reporter with a fake `gh` that serves `jobs` as
 * the reusable CI run's job list, and returns the check runs it posts.
 */
function runReleaseCheckReport(
	jobs: Array<Record<string, unknown>>,
	verifyResult: string,
) {
	const step =
		readWorkflow("sampo-release-publish.yml").jobs[
			"report-release-pr-ci"
		]?.steps?.find(
			(candidate) =>
				candidate.name === "Publish CI checks on the release commit",
		) ?? {};
	const directory = mkdtempSync(join(tmpdir(), "release-pr-checks-"));
	try {
		const stubs = join(directory, "stubs");
		const jobsFile = join(directory, "jobs.jsonl");
		const ghLog = join(directory, "gh.jsonl");
		mkdirSync(stubs);
		writeFileSync(ghLog, "");
		writeFileSync(
			jobsFile,
			jobs.map((job) => `${JSON.stringify(job)}\n`).join(""),
		);
		// Serves the job list and records each check-run request.
		writeFileSync(
			join(stubs, "gh"),
			[
				`#!${process.execPath}`,
				'const { appendFileSync, readFileSync } = require("node:fs");',
				"const args = process.argv.slice(2);",
				'if (args.includes("--paginate")) {',
				'\tprocess.stdout.write(readFileSync(process.env.FAKE_JOBS, "utf8"));',
				"} else {",
				"\tappendFileSync(process.env.GH_LOG, `${JSON.stringify(args)}\\n`);",
				"}",
				"",
			].join("\n"),
			{ mode: 0o755 },
		);

		const result = runStepScript(step, {
			PATH: `${stubs}${delimiter}${process.env.PATH ?? ""}`,
			FAKE_JOBS: jobsFile,
			GH_LOG: ghLog,
			GITHUB_SERVER_URL: "https://github.com",
			GITHUB_REPOSITORY: "imjlk/listmonk-ops",
			GITHUB_RUN_ID: "42",
			RELEASE_SHA: "0123456789abcdef0123456789abcdef01234567",
			VERIFY_RESULT: verifyResult,
		});
		const checks = readFileSync(ghLog, "utf8")
			.split("\n")
			.filter((line) => line.length > 0)
			.map((line) => {
				const args = JSON.parse(line) as string[];
				return Object.fromEntries(
					args.flatMap((arg, index) =>
						args[index - 1] === "-f"
							? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]]
							: [],
					),
				) as Record<string, string>;
			});
		return { result, checks };
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

const jobUrl = (id: number) =>
	`https://github.com/imjlk/listmonk-ops/actions/runs/42/job/${id}`;

test.skipIf(!Bun.which("jq"))(
	"posted release-PR checks link the workflow run from their summary",
	() => {
		// GitHub ignores details_url on check runs created with GITHUB_TOKEN.
		// Only build-and-test ran, so local-stack-smoke takes the
		// "did not run" path.
		const { result, checks } = runReleaseCheckReport(
			[
				{
					name: "verify-release-pr / build-and-test",
					conclusion: "success",
					html_url: jobUrl(7),
				},
			],
			"failure",
		);
		// Both checks are posted before the failed verification fails
		// the job.
		expect(result.exitCode, result.stderr).toBe(1);
		const runLink =
			"[Sampo Release Publish run 42](https://github.com/imjlk/listmonk-ops/actions/runs/42)";
		expect(checks.map((check) => check.name)).toEqual([
			"build-and-test",
			"local-stack-smoke",
		]);
		expect(checks.map((check) => check.conclusion)).toEqual([
			"success",
			"failure",
		]);
		for (const check of checks) {
			expect(check["output[summary]"], check.name).toContain(runLink);
		}
		expect(checks[0]?.["output[summary]"]).toContain(
			`[build-and-test job log](${jobUrl(7)})`,
		);
		expect(checks[1]?.["output[summary]"]).not.toContain("job log");
	},
);

test.skipIf(!Bun.which("jq"))(
	"release-PR checks copy the required local-stack-smoke job and never a tried Listmonk release",
	() => {
		const tried = localStackSmokeMatrix().filter(
			(entry) => entry.experimental === true,
		);
		expect(tried.length).toBeGreaterThan(0);
		// The tried releases pass and come last, where the reporter's
		// `last` match would pick one up if its selector matched them.
		const { result, checks } = runReleaseCheckReport(
			[
				{
					name: "verify-release-pr / build-and-test",
					conclusion: "success",
					html_url: jobUrl(7),
				},
				{
					name: "verify-release-pr / local-stack-smoke",
					conclusion: "failure",
					html_url: jobUrl(8),
				},
				...tried.map((entry, index) => ({
					name: `verify-release-pr / ${String(entry["check-name"])}`,
					conclusion: "success",
					html_url: jobUrl(20 + index),
				})),
			],
			"success",
		);
		expect(result.exitCode, result.stderr).toBe(0);
		const smoke = checks.find((check) => check.name === "local-stack-smoke");
		expect(smoke?.conclusion).toBe("failure");
		expect(smoke?.["output[summary]"]).toContain(
			`[local-stack-smoke job log](${jobUrl(8)})`,
		);
	},
);

test("the job-condition evaluator follows GitHub expression semantics", () => {
	const context = { github: { ref: "refs/heads/Main", event_name: "push" } };
	expect(evaluateCondition("github.ref == 'refs/heads/main'", context)).toBe(
		true,
	);
	expect(evaluateCondition("!(github.event_name == 'push')", context)).toBe(
		false,
	);
	expect(
		evaluateCondition("github.missing == '' && always() || false", context),
	).toBe(true);
	expect(evaluateCondition("'it''s' != 'it''s'", context)).toBe(false);
	expect(() => evaluateCondition("success()", context)).toThrow();
	expect(() => evaluateCondition("github.ref > 'a'", context)).toThrow();
	expect(() => evaluateCondition("(github.ref", context)).toThrow();
});

test("built tests preserve per-package isolation and do not invoke build hooks", () => {
	const script = read("scripts/test-built-workspaces.sh");
	expect(script).toContain("common openapi operations automation abtest");
	expect(script).toContain("cd apps/cli && bun test tests");
	expect(script).toContain("cd packages/mcp && bun test tests/unit");
	expect(script).toContain("bun test scripts");
	expect(script).not.toMatch(/^\s*bun run.*build/m);
	expect(script).not.toMatch(/^\s*bun run.*test/m);
	expect(script).toContain("Missing build for");
});

test("diagnostic and intermediate artifacts have bounded retention", () => {
	expect(read(".github/workflows/ci.yml")).toMatch(
		/Upload smoke artifacts on failure\s+if: failure\(\)/,
	);
	expect(read(".github/workflows/ci.yml")).toContain("retention-days: 7");
	expect(read(".github/workflows/cli-github-release.yml")).toContain(
		"retention-days: 1",
	);
	expect(read(".github/workflows/cli-github-release.yml")).toContain(
		"release-assets/checksums.txt",
	);
});

type LocalStackSmokeJob = {
	name?: unknown;
	"timeout-minutes"?: unknown;
	"continue-on-error"?: unknown;
	env?: Record<string, unknown>;
	strategy?: {
		"fail-fast"?: unknown;
		matrix?: {
			include?: Array<{
				"check-name"?: unknown;
				"listmonk-image"?: unknown;
				"artifact-name"?: unknown;
				experimental?: unknown;
			}>;
		};
	};
	steps?: Array<{
		name?: string;
		if?: unknown;
		"timeout-minutes"?: unknown;
		env?: Record<string, unknown>;
		with?: Record<string, unknown>;
	}>;
};

function localStackSmokeJob(): LocalStackSmokeJob | undefined {
	return (
		Bun.YAML.parse(read(".github/workflows/ci.yml")) as {
			jobs: Record<string, LocalStackSmokeJob>;
		}
	).jobs["local-stack-smoke"];
}

/** The required local-stack-smoke entry and each tried Listmonk release. */
function localStackSmokeMatrix() {
	return localStackSmokeJob()?.strategy?.matrix?.include ?? [];
}

/** An image reference pinned to an explicit tag, optionally with a digest. */
const PINNED_IMAGE = /^[^\s:@]+:\w[\w.-]*(@sha256:[a-f0-9]{64})?$/;

test("the local stack pins every service image to an explicit tag", () => {
	// Renovate does not manage docker-compose.yml, so a floating tag would
	// silently change the CI integration stack. An image may come from an
	// environment variable only through a pinned `${VAR:-default}`.
	const compose = Bun.YAML.parse(read("docker-compose.yml")) as {
		services: Record<string, { image?: unknown }>;
	};
	const services = Object.entries(compose.services);
	expect(services.length).toBeGreaterThan(0);
	for (const [name, service] of services) {
		const image = String(service.image);
		const pinned = /^\$\{[A-Z][A-Z0-9_]*:-([^}]*)\}$/.exec(image)?.[1] ?? image;
		expect(pinned, name).toMatch(PINNED_IMAGE);
		expect(pinned, name).not.toMatch(/:latest(@|$)/);
	}
});

test("local-stack-smoke keeps its required check on the default image and tries newer Listmonk releases without blocking", () => {
	const job = localStackSmokeJob();
	expect(job?.name).toBe("${{ matrix.check-name }}");
	expect(job?.["continue-on-error"]).toBe("${{ matrix.experimental }}");
	expect(job?.strategy?.["fail-fast"]).toBe(false);
	expect(job?.env?.LISTMONK_IMAGE).toBe("${{ matrix.listmonk-image }}");
	expect(
		job?.steps?.find((step) => step.name === "Upload smoke artifacts on failure")
			?.with?.name,
	).toBe("${{ matrix.artifact-name }}");

	const entries = localStackSmokeMatrix();
	// sampo-release-publish.yml copies the job named exactly
	// `local-stack-smoke` onto release commits. That entry runs the
	// docker-compose.yml default image and must not be allowed to fail.
	expect(entries.filter((entry) => entry.experimental !== true)).toEqual([
		{
			"check-name": "local-stack-smoke",
			"listmonk-image": "",
			"artifact-name": "local-stack-smoke",
			experimental: false,
		},
	]);
	const tried = entries.filter((entry) => entry.experimental === true);
	expect(tried.length).toBeGreaterThan(0);
	for (const entry of tried) {
		const checkName = String(entry["check-name"]);
		// Its own check, which the release copy never selects (tested above).
		expect(checkName).toMatch(/^local-stack-smoke \(.+\)$/);
		expect(entry["listmonk-image"], checkName).toMatch(PINNED_IMAGE);
		expect(entry["listmonk-image"], checkName).not.toMatch(/:latest(@|$)/);
	}
	const artifactNames = entries.map((entry) => entry["artifact-name"]);
	expect(new Set(artifactNames).size).toBe(entries.length);

	// A tried release that hangs or slows down must fail a step, which
	// continue-on-error covers, and never time out the job: a timed-out job
	// fails the CI run. Each stack step may run up to its own timeout without
	// failing, so together the step timeouts must leave five minutes of the
	// job timeout for setup and failure reports. A tried release's failure is
	// then reported in the run summary.
	const steps = job?.steps ?? [];
	const first = steps.findIndex((step) => step.name === "Start local stack");
	const last = steps.findIndex((step) => step.name === "Run MCP E2E tests");
	expect([first >= 0, last > first]).toEqual([true, true]);
	const stackSteps = steps.slice(first, last + 1);
	for (const step of stackSteps) {
		expect(Number.isInteger(step["timeout-minutes"]), step.name).toBe(true);
		expect(step["timeout-minutes"] as number, step.name).toBeGreaterThan(0);
	}
	const stackMinutes = stackSteps.reduce(
		(total, step) => total + Number(step["timeout-minutes"]),
		0,
	);
	expect(stackMinutes + 5).toBeLessThanOrEqual(Number(job?.["timeout-minutes"]));

	// setup-smtp.sh waits for Listmonk twice, up to LISTMONK_WAIT_TIMEOUT
	// seconds each, around a restart and 15 seconds of sleeps. Its own
	// timeout message must come before the step timeout cuts it off.
	const smtp = steps.find((step) => step.name === "Configure Mailpit SMTP");
	const waitSeconds = Number(smtp?.env?.LISTMONK_WAIT_TIMEOUT);
	expect(Number.isInteger(waitSeconds) && waitSeconds > 0).toBe(true);
	expect(2 * waitSeconds + 30).toBeLessThan(
		Number(smtp?.["timeout-minutes"]) * 60,
	);
	const report = steps.findIndex(
		(step) => step.name === "Report a tried Listmonk release failure",
	);
	expect(report).toBeGreaterThan(last);
	expect(steps[report]?.if).toBe("failure() && matrix.experimental");
});

test("every CI job has a bounded timeout", () => {
	// Without timeout-minutes a hung step holds a runner for GitHub's six-hour
	// default. Both jobs usually finish in about seven minutes.
	const workflow = Bun.YAML.parse(read(".github/workflows/ci.yml")) as {
		jobs: Record<string, { "timeout-minutes"?: unknown }>;
	};
	const jobs = Object.entries(workflow.jobs);
	expect(jobs.map(([name]) => name)).toEqual(
		expect.arrayContaining(["build-and-test", "local-stack-smoke"]),
	);
	for (const [name, job] of jobs) {
		const timeout = job["timeout-minutes"];
		expect(Number.isInteger(timeout), name).toBe(true);
		expect(timeout as number, name).toBeGreaterThanOrEqual(10);
		expect(timeout as number, name).toBeLessThanOrEqual(30);
	}
	// A timeout cancels the job rather than failing it, so diagnostics must
	// also run on cancellation to explain a hung local-stack run.
	for (const step of [
		"Upload smoke artifacts on failure",
		"Dump compose logs on failure",
	]) {
		expect(read(".github/workflows/ci.yml")).toContain(
			`- name: ${step}\n        if: failure() || cancelled()\n`,
		);
	}
});

test("every job in every workflow has a bounded timeout", () => {
	// GitHub's default is six hours. A job that calls a reusable workflow
	// cannot set timeout-minutes; the called workflow's jobs are checked here
	// in their own file.
	for (const name of workflowFiles()) {
		const workflow = Bun.YAML.parse(read(`.github/workflows/${name}`)) as {
			jobs: Record<string, { uses?: unknown; "timeout-minutes"?: unknown }>;
		};
		for (const [jobName, job] of Object.entries(workflow.jobs)) {
			if (typeof job.uses === "string") continue;
			const timeout = job["timeout-minutes"];
			expect(Number.isInteger(timeout), `${name}: ${jobName}`).toBe(true);
			expect(timeout as number, `${name}: ${jobName}`).toBeGreaterThanOrEqual(5);
			expect(timeout as number, `${name}: ${jobName}`).toBeLessThanOrEqual(30);
		}
	}
});

test("every CI job restores and prepares ttsc plugins before its first ttsc run", () => {
	// Cold source-plugin builds (@ttsc/lint, typia) take minutes per job, so
	// each job restores the plugin cache ttsc reports and prepares it before
	// formatting or building runs the compiler.
	const workflow = Bun.YAML.parse(read(".github/workflows/ci.yml")) as {
		jobs: Record<string, { steps: Array<{ name?: string; run?: string; uses?: string }> }>;
	};
	for (const [name, job] of Object.entries(workflow.jobs)) {
		const stepNames = job.steps.map((step) => step.name ?? "");
		const install = stepNames.indexOf("Install dependencies");
		const locate = stepNames.indexOf("Locate ttsc plugin cache");
		const restore = stepNames.indexOf("Restore ttsc plugin binaries");
		const prepare = stepNames.indexOf("Prepare ttsc plugins");
		const firstCompile = job.steps.findIndex((step) =>
			/bun run (format|build|check|ops:smoke|cli)\b/.test(step.run ?? ""),
		);
		expect(install, name).toBeGreaterThanOrEqual(0);
		expect([install < locate, locate < restore, restore < prepare], name).toEqual([
			true,
			true,
			true,
		]);
		expect(prepare, name).toBeLessThan(firstCompile);
		expect(job.steps[restore]?.uses, name).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
		expect(job.steps[prepare]?.run, name).toBe("bunx ttsc prepare");
	}
});

test("third-party GitHub Actions are pinned to full commit SHAs", () => {
	// Floating tags can be moved. Local reusable workflows stay path refs.
	const shaUse =
		/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$/;
	const commentedUse =
		/uses:\s+(\S+@[0-9a-f]{40})\s+#\s+\S+/;
	const files = workflowFiles();
	expect(files).toEqual(
		expect.arrayContaining([
			"ci.yml",
			"cli-github-release.yml",
			"dependency-audit.yml",
			"renovate-changeset.yml",
			"sampo-changeset-check.yml",
			"sampo-release-publish.yml",
		]),
	);
	for (const name of files) {
		const source = read(`.github/workflows/${name}`);
		expect(() => Bun.YAML.parse(source), name).not.toThrow();
		for (const line of source.split("\n")) {
			const trimmed = line.trim();
			const step = trimmed.replace(/^-\s+/, "");
			if (!step.startsWith("uses:")) continue;
			const value = step.slice("uses:".length).trim();
			if (value.startsWith("./")) continue;
			expect(step, `${name}: ${trimmed}`).toMatch(commentedUse);
			const pin = step.match(commentedUse)?.[1];
			expect(pin, `${name}: ${trimmed}`).toMatch(shaUse);
		}
	}
});

test("the rust-toolchain pin passes an explicit toolchain input", () => {
	// The @stable ref selects the toolchain by ref name. A SHA pin must set
	// toolchain: stable so rustup still installs the stable compiler.
	const workflow = Bun.YAML.parse(
		read(".github/workflows/sampo-changeset-check.yml"),
	) as {
		jobs: Record<
			string,
			{
				steps: Array<{
					uses?: string;
					with?: Record<string, unknown>;
				}>;
			}
		>;
	};
	const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);
	const rust = steps.filter((step) =>
		(step.uses ?? "").startsWith("dtolnay/rust-toolchain@"),
	);
	expect(rust).toHaveLength(1);
	expect(rust[0]?.uses).toMatch(/^dtolnay\/rust-toolchain@[0-9a-f]{40}$/);
	expect(rust[0]?.with).toEqual({ toolchain: "stable" });
});

test("no workflow uses pull_request_target, which GitHub blocks in public repositories", () => {
	// Every run of a pull_request_target workflow is a startup failure under
	// GitHub's default event policy for public repositories.
	for (const name of workflowFiles()) {
		const source = read(`.github/workflows/${name}`);
		const workflow = Bun.YAML.parse(source) as { on?: unknown };
		expect(JSON.stringify(workflow.on ?? {}), name).not.toContain(
			"pull_request_target",
		);
	}
	// The Renovate changeset job pushes with contents: write, so it must stay
	// limited to Renovate branches of this repository; fork pull requests get a
	// read-only token and are skipped.
	const renovate = Bun.YAML.parse(
		read(".github/workflows/renovate-changeset.yml"),
	) as Workflow & { on?: Record<string, unknown> };
	expect(Object.keys(renovate.on ?? {})).toEqual(["pull_request"]);
	const condition = String(renovate.jobs["add-changeset"]?.if ?? "");
	expect(condition).toContain(
		"github.event.pull_request.head.repo.full_name == github.repository",
	);
	expect(condition).toContain(
		"startsWith(github.event.pull_request.head.ref, 'renovate/')",
	);
	expect(condition).toContain("renovate[bot]");
});

test("the weekly dependency audit is scheduled, dispatch-only, and non-blocking", () => {
	const source = read(".github/workflows/dependency-audit.yml");
	const workflow = Bun.YAML.parse(source) as {
		on?: Record<string, unknown>;
		permissions?: Record<string, unknown>;
		jobs?: Record<string, { steps?: Array<{ run?: string }> }>;
	};
	expect(workflow.permissions).toEqual({ contents: "read" });
	expect(workflow.on).toEqual(
		expect.objectContaining({
			workflow_dispatch: {},
		}),
	);
	expect(workflow.on).toHaveProperty("schedule");
	expect(JSON.stringify(workflow.on)).not.toContain("pull_request");
	expect(JSON.stringify(workflow.on)).not.toContain("push");
	const commands = Object.values(workflow.jobs ?? {}).flatMap((job) =>
		(job.steps ?? []).map((step) => step.run ?? ""),
	);
	expect(commands.some((run) => run.includes("bun audit --audit-level=high"))).toBe(
		true,
	);
});
