import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Command that runs a Bun entry point under the Bun running the test.
 *
 * {@link isolatedProcessOptions} replaces HOME, and a version-manager shim
 * found as `bun` on PATH (for example mise) cannot read its trust state from a
 * replaced HOME. `--no-env-file` keeps Bun from loading `.env` files, which
 * could set Listmonk variables that the test does not pin.
 */
export function bunCommand(entry: string, args: readonly string[]): string[] {
	return [process.execPath, "--no-env-file", entry, ...args];
}

/**
 * Spawn options for a CLI or MCP server subprocess that cannot reach the
 * developer's own Listmonk configuration or state.
 *
 * - HOME, USERPROFILE (which `os.homedir()` reads on Windows) and the working
 *   directory become `home`, a directory the test owns and removes. It is
 *   created if missing. The default profile file and data directory
 *   (`~/.listmonk-ops`) resolve inside it, and no `.env` file is found there.
 *   Pass absolute entry paths.
 * - Every inherited `LISTMONK_*` and `MCP_*` variable is dropped, matched
 *   without regard to case as Windows does, so a profile, target, credential,
 *   store path, or HTTP listener setting exported in the developer's shell
 *   cannot apply.
 * - The test's own settings are applied last.
 */
export function isolatedProcessOptions(
	home: string,
	settings: Record<string, string> = {},
): { cwd: string; env: Record<string, string> } {
	mkdirSync(home, { recursive: true });
	const inherited: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) {
		const key = name.toUpperCase();
		if (
			value !== undefined &&
			key !== "HOME" &&
			key !== "USERPROFILE" &&
			!key.startsWith("LISTMONK_") &&
			!key.startsWith("MCP_")
		) {
			inherited[name] = value;
		}
	}
	return {
		cwd: home,
		env: { ...inherited, HOME: home, USERPROFILE: home, ...settings },
	};
}

/** Run `action` with a fresh temporary HOME and remove it afterwards. */
export function withIsolatedHome<T>(action: (home: string) => T): T {
	const home = mkdtempSync(join(tmpdir(), "listmonk-ops-mcp-isolated-"));
	try {
		return action(home);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}
