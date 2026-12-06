import { afterAll, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
	isolatedCliEnvironment,
	sourceCliCommand,
} from "./support/cli-process";
const dir = mkdtempSync(join(tmpdir(), "ops-health-cli-"));
// HOME lives outside `dir` so the no-write checks can list `dir` exactly.
const home = mkdtempSync(join(tmpdir(), "ops-health-cli-home-"));
// Bun keeps its own caches under HOME, so check only the CLI's state directory.
const homeState = join(home, ".listmonk-ops");
afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
	rmSync(home, { recursive: true, force: true });
});
const at = "2026-11-07T00:00:00Z";
const source = join(dir, "sequences.json");
writeFileSync(
	source,
	JSON.stringify({
		version: 1,
		definitions: [],
		enrollments: [],
		workers: [{ status: "running", heartbeatAt: at }],
	}),
);
function cli(args: string[], environment: Record<string, string> = {}) {
	const executable = process.env.CLI_TEST_EXECUTABLE?.trim();
	return Bun.spawnSync(
		executable ? [executable, ...args] : sourceCliCommand(args),
		{
			env: isolatedCliEnvironment(home, {
				LISTMONK_API_TOKEN: "",
				LISTMONK_OPS_SEQUENCE_STORE: source,
				LISTMONK_OPS_SEQUENCE_DATABASE_URL: "",
				LISTMONK_OPS_WEBHOOK_STORE: "",
				LISTMONK_OPS_WEBHOOK_DATABASE_URL: "",
				LISTMONK_OPS_AUDIT_STORE: join(dir, "audit.json"),
				...environment,
			}),
			stdout: "pipe",
			stderr: "pipe",
		},
	);
}
describe("ops health CLI", () => {
	test("healthy check exits zero and preserves JSON with no source/audit/outbox writes or auth", () => {
		const before = readFileSync(source);
		const result = cli([
			"ops",
			"health",
			"--scope",
			"sequences",
			"--at",
			at,
			"--check",
			"--format",
			"json",
		]);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString())).toMatchObject({
			severity: "healthy",
			check_passed: true,
		});
		expect(readFileSync(source)).toEqual(before);
		expect(readdirSync(dir)).toEqual(["sequences.json"]);
		expect(existsSync(homeState)).toBe(false);
	});
	test("unknown check exits one but ordinary inspection remains zero and always emits the report", () => {
		const environment = {
			LISTMONK_OPS_SEQUENCE_STORE: join(dir, "missing.json"),
		};
		for (const check of [false, true]) {
			const result = cli(
				[
					"ops",
					"health",
					"--scope",
					"sequences",
					"--at",
					at,
					"--format",
					"json",
					...(check ? ["--check"] : []),
				],
				environment,
			);
			expect(result.exitCode).toBe(check ? 1 : 0);
			expect(JSON.parse(result.stdout.toString())).toMatchObject({
				severity: "unknown",
				check_passed: false,
			});
		}
		expect(readdirSync(dir)).toEqual(["sequences.json"]);
		expect(existsSync(homeState)).toBe(false);
	});
	test("unreachable Postgres and conflicting webhook configuration never resolve mutation-capable lifecycle repositories", () => {
		const database = "postgres://private-user:private-password@127.0.0.1:1/private";
		const result = cli(
			["ops", "health", "--at", at, "--check", "--format", "json"],
			{
				LISTMONK_OPS_SEQUENCE_STORE: "",
				LISTMONK_OPS_SEQUENCE_DATABASE_URL: database,
				LISTMONK_OPS_WEBHOOK_STORE: join(dir, "outbox.json"),
				LISTMONK_OPS_WEBHOOK_DATABASE_URL: database,
			},
		);
		expect(result.exitCode).toBe(1);
		const report = JSON.parse(result.stdout.toString());
		expect(
			report.components.map((component: { backend: string; availability: string; findings: { code: string }[] }) => [
				component.backend,
				component.availability,
				component.findings[0]?.code,
			]),
		).toEqual([
			["postgres", "unavailable", "postgres_unreachable"],
			["unknown", "unavailable", "configuration_conflict"],
		]);
		expect(result.stdout.toString() + result.stderr.toString()).not.toContain(
			"private-password",
		);
		expect(readdirSync(dir)).toEqual(["sequences.json"]);
		expect(existsSync(homeState)).toBe(false);
	});
});
