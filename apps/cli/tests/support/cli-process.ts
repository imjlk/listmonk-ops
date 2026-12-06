import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const cliDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The CLI source entry point, as an absolute path. */
const CLI_SOURCE_ENTRY = resolve(cliDirectory, "src/index.ts");

/** The compiled CLI that `CLI_TEST_EXECUTABLE` names, when tests run against a build. */
export function cliTestExecutable(): string | undefined {
	return process.env.CLI_TEST_EXECUTABLE?.trim() || undefined;
}

/**
 * Command that runs the CLI from source under the Bun running the test.
 *
 * {@link isolatedCliOptions} replaces HOME, and a version-manager shim found
 * as `bun` on PATH (for example mise) cannot read its trust state from a
 * replaced HOME. `--no-env-file` keeps Bun from loading `.env` files, which
 * could set Listmonk variables that the test does not pin.
 */
export function sourceCliCommand(
	args: readonly string[],
	options: { preload?: string } = {},
): string[] {
	return [
		process.execPath,
		"--no-env-file",
		...(options.preload ? ["--preload", options.preload] : []),
		CLI_SOURCE_ENTRY,
		...args,
	];
}

/**
 * Command for the CLI under test: the build that `CLI_TEST_EXECUTABLE` names,
 * or the source entry. A preload applies only to the source entry, so a test
 * that needs one skips while {@link cliTestExecutable} is set.
 */
export function cliCommand(
	args: readonly string[],
	options: { preload?: string } = {},
): string[] {
	const executable = cliTestExecutable();
	return executable ? [executable, ...args] : sourceCliCommand(args, options);
}

/**
 * Spawn options for a CLI subprocess that cannot reach the developer's own
 * Listmonk configuration or state.
 *
 * - HOME and the working directory become `home`, a directory the test owns
 *   and removes. It is created if missing. The default profile file and data
 *   directory (`~/.listmonk-ops`) resolve inside it, and a compiled CLI, which
 *   loads `.env` files from its working directory, finds none there.
 * - Every inherited `LISTMONK_*` variable is dropped, so a profile, target,
 *   credential, or store path exported in the developer's shell cannot apply.
 * - The test's own settings are applied last.
 */
export function isolatedCliOptions(
	home: string,
	settings: Record<string, string> = {},
): { cwd: string; env: Record<string, string> } {
	mkdirSync(home, { recursive: true });
	const inherited: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (value !== undefined && !name.startsWith("LISTMONK_")) {
			inherited[name] = value;
		}
	}
	return { cwd: home, env: { ...inherited, HOME: home, ...settings } };
}
