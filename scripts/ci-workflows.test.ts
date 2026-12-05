import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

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
