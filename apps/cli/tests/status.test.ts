import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveListmonkSession } from "../src/lib/listmonk";

const cliDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// An isolated HOME keeps a developer's ~/.listmonk-ops profiles out of these runs.
const home = mkdtempSync(join(tmpdir(), "cli-status-"));
let authenticatedRequests = 0;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	fetch(request) {
		const path = new URL(request.url).pathname;
		if (request.headers.has("authorization")) authenticatedRequests++;
		if (path === "/health") return Response.json({ data: true });
		if (request.headers.get("authorization") !== "token status-test:valid") return Response.json({ message: "secret remote details" }, { status: 403 });
		if (path === "/api/about") return Response.json({ data: { version: "v6.2.0" } });
		if (path === "/api/subscribers") return Response.json({ message: "forbidden" }, { status: 403 });
		return Response.json({ data: { results: [] } });
	},
});
afterAll(() => {
	void server.stop(true);
	rmSync(home, { recursive: true, force: true });
});

/** Inherited settings that could select another Listmonk target or credential. */
const INHERITED_LISTMONK_SETTINGS = [
	"LISTMONK_API_URL",
	"LISTMONK_USERNAME",
	"LISTMONK_API_TOKEN",
	"LISTMONK_API_TOKEN_FILE",
	"LISTMONK_PASSWORD",
	"LISTMONK_OPS_CONFIG",
	"LISTMONK_OPS_PROFILE",
	"LISTMONK_OPS_DATA_DIR",
];

async function runStatus(settings: Record<string, string>, flags: string[]) {
	const env: Record<string, string | undefined> = {
		...process.env,
		HOME: home,
		BUN_FORCE_COLOR: "0",
	};
	for (const name of INHERITED_LISTMONK_SETTINGS) delete env[name];
	const binary = process.env.CLI_TEST_EXECUTABLE?.trim();
	const args = ["status", "--format=json", ...flags];
	// With HOME replaced, a version-manager shim found as `bun` on PATH (for
	// example mise) cannot read its trust state, so run the Bun running this.
	const child = Bun.spawn(
		binary ? [binary, ...args] : [process.execPath, "src/index.ts", ...args],
		{
			cwd: cliDirectory,
			env: {
				...env,
				LISTMONK_API_URL: `http://127.0.0.1:${server.port}/api`,
				LISTMONK_USERNAME: "status-test",
				...settings,
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { output: JSON.parse(stdout), stdout, stderr, exitCode };
}

function status(token: string, flags: string[]) {
	return runStatus({ LISTMONK_API_TOKEN: token }, flags);
}

describe("CLI status check", () => {
	test("returns structured failure and nonzero for rejected credentials despite healthy public endpoint", async () => {
		const result = await status("invalid", ["--check"]);
		expect(result.exitCode).toBe(1);
		expect(result.stderr).toBe("");
		expect(result.output.listmonk.health.state).toBe("ok");
		expect(result.output.listmonk.authentication.state).toBe("denied");
		expect(JSON.stringify(result.output)).not.toContain("secret remote details");
	});
	test("reports diagnostics without failing the command when --check is omitted", async () => {
		const result = await status("invalid", []);
		expect(result.exitCode).toBe(0);
		expect(result.output.readiness.listmonk).toBe(false);
	});
	test("checks selected read access independently of authentication", async () => {
		const allowed = await status("valid", ["--check", "--permissions=lists,campaigns"]);
		expect(allowed.exitCode).toBe(0);
		expect(allowed.output.listmonk.permissions).toHaveLength(2);
		const denied = await status("valid", ["--check", "--permissions=subscribers"]);
		expect(denied.exitCode).toBe(1);
		expect(denied.output.listmonk.authentication.state).toBe("ok");
		expect(denied.output.listmonk.permissions[0].state).toBe("denied");
	});
	test("reports missing credentials without losing public connectivity diagnostics", async () => {
		const result = await status("", ["--check"]);
		expect(result.exitCode).toBe(1);
		expect(result.output.target.auth).toBe("none");
		expect(result.output.listmonk.configured).toBe(true);
		expect(result.output.listmonk.credentials_configured).toBe(false);
		expect(result.output.listmonk).not.toHaveProperty("credential_error");
		expect(result.output.listmonk.connectivity).toBe("reachable");
		expect(result.output.listmonk.authentication.state).toBe("not_checked");
		expect(result.output.next_actions).toEqual([
			expect.objectContaining({
				command: "listmonk-cli status --check",
				mode: "read",
			}),
		]);
		expect(result.output.next_actions[0].reason).toContain("LISTMONK_API_URL");
		expect(result.output.next_actions[0].reason).toContain("LISTMONK_USERNAME");
		expect(result.output.next_actions[0].reason).toContain("LISTMONK_API_TOKEN");
		expect(result.output.next_actions[0].reason).toContain(
			"LISTMONK_API_TOKEN_FILE",
		);
	});
	test("exits 0 without --check when a token is missing, and omits next_actions when it is present", async () => {
		const missing = await status("", []);
		expect(missing.exitCode).toBe(0);
		expect(missing.output.listmonk.credentials_configured).toBe(false);
		expect(missing.output.readiness.listmonk).toBe(false);
		expect(missing.output.next_actions[0].command).toBe(
			"listmonk-cli status --check",
		);

		const present = await status("valid", []);
		expect(present.exitCode).toBe(0);
		expect(present.output.listmonk.credentials_configured).toBe(true);
		expect(present.output.listmonk).not.toHaveProperty("credential_error");
		expect(present.output).not.toHaveProperty("next_actions");
	});
	test("reports an unreadable token file instead of exiting, and fails only with --check", async () => {
		const tokenFile = join(home, "missing-token");
		for (const [flags, expectedExitCode] of [[[], 0], [["--check"], 1]] as const) {
			const before = authenticatedRequests;
			const result = await runStatus({ LISTMONK_API_TOKEN_FILE: tokenFile }, [...flags]);
			expect(result.exitCode).toBe(expectedExitCode);
			expect(result.stderr).toBe("");
			expect(result.output.target.auth).toBe("none");
			expect(result.output.listmonk.configured).toBe(true);
			expect(result.output.listmonk.credentials_configured).toBe(false);
			expect(result.output.listmonk.credential_error).toBe(
				"The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)",
			);
			expect(result.output.listmonk.connectivity).toBe("reachable");
			expect(result.output.listmonk.authentication.state).toBe("not_checked");
			expect(result.output.readiness.listmonk).toBe(false);
			expect(result.output.next_actions).toEqual([
				expect.objectContaining({
					command: "listmonk-cli status --check",
					mode: "read",
				}),
			]);
			expect(result.output.next_actions[0].reason).toContain(
				result.output.listmonk.credential_error,
			);
			expect(result.output.next_actions[0].reason).toContain("LISTMONK_API_TOKEN");
			expect(result.stdout).not.toContain(tokenFile);
			// No credential is sent while the configured one is unreadable.
			expect(authenticatedRequests).toBe(before);
		}
	});
	test("reports an empty or malformed token file without echoing its path or contents", async () => {
		const tokenFile = join(home, "token");
		await writeFile(tokenFile, "\n");
		const empty = await runStatus({ LISTMONK_API_TOKEN_FILE: tokenFile }, []);
		expect(empty.exitCode).toBe(0);
		expect(empty.output.listmonk.credentials_configured).toBe(false);
		expect(empty.output.listmonk.credential_error).toBe(
			"The token file set by LISTMONK_API_TOKEN_FILE is empty",
		);
		expect(empty.output.next_actions[0].reason).toContain(
			"The token file set by LISTMONK_API_TOKEN_FILE is empty",
		);

		await writeFile(tokenFile, "malformed-secret second-value\n");
		const malformed = await runStatus({ LISTMONK_API_TOKEN_FILE: tokenFile }, ["--check"]);
		expect(malformed.exitCode).toBe(1);
		expect(malformed.output.listmonk.credential_error).toStartWith(
			"The token file set by LISTMONK_API_TOKEN_FILE does not contain a valid API token",
		);
		for (const result of [empty, malformed]) {
			expect(result.stderr).toBe("");
			expect(result.stdout).not.toContain(tokenFile);
			expect(result.stdout).not.toContain("malformed-secret");
		}
	});
});

describe("resolveListmonkSession credential reporting", () => {
	test("returns an unreadable credential only when auth is optional", async () => {
		const directory = mkdtempSync(join(tmpdir(), "cli-session-"));
		// An explicit, empty profile document keeps ~/.listmonk-ops out of this process.
		const configFile = join(directory, "config.json");
		await writeFile(configFile, JSON.stringify({ schemaVersion: 1, profiles: {} }));
		const saved = new Map(INHERITED_LISTMONK_SETTINGS.map((name) => [name, process.env[name]]));
		try {
			for (const name of INHERITED_LISTMONK_SETTINGS) delete process.env[name];
			Object.assign(process.env, {
				LISTMONK_OPS_CONFIG: configFile,
				LISTMONK_OPS_DATA_DIR: directory,
				LISTMONK_API_URL: "http://127.0.0.1:1/api",
				LISTMONK_USERNAME: "status-test",
				LISTMONK_API_TOKEN_FILE: join(directory, "missing-token"),
			});
			const reason = "The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)";
			expect(await resolveListmonkSession({}, { requireAuth: false, reportUnreadableCredential: true })).toEqual({
				baseUrl: "http://127.0.0.1:1/api",
				username: "status-test",
				credentialError: reason,
				client: null,
			});
			// Where auth is required, the credential error is still thrown.
			await expect(resolveListmonkSession({}, { requireAuth: true, reportUnreadableCredential: true })).rejects.toMatchObject({
				name: "ListmonkCredentialError",
				publicReason: reason,
			});
		} finally {
			for (const [name, value] of saved) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
