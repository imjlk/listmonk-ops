import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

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

test("the local stack pins every service image to an explicit tag", () => {
	// Renovate does not manage docker-compose.yml, so a floating tag would
	// silently change the CI integration stack.
	const compose = Bun.YAML.parse(read("docker-compose.yml")) as {
		services: Record<string, { image?: unknown }>;
	};
	const services = Object.entries(compose.services);
	expect(services.length).toBeGreaterThan(0);
	for (const [name, service] of services) {
		expect(service.image, name).toMatch(
			/^[^\s:@]+:\w[\w.-]*(@sha256:[a-f0-9]{64})?$/,
		);
		expect(service.image, name).not.toMatch(/:latest$/);
	}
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
	for (const name of [
		"ci.yml",
		"cli-github-release.yml",
		"dependency-audit.yml",
		"renovate-changeset.yml",
		"sampo-changeset-check.yml",
		"sampo-release-publish.yml",
	]) {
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
