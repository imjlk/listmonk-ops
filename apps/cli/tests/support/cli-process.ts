import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const cliDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The CLI source entry point, as an absolute path. */
const CLI_SOURCE_ENTRY = resolve(cliDirectory, "src/index.ts");

/**
 * The compiled CLI that `CLI_TEST_EXECUTABLE` names, when tests run against a
 * build. `test:binary` gives a path relative to apps/cli, and the isolated
 * subprocesses run from a temporary directory, so a path is resolved against
 * apps/cli; a bare command name is still looked up on PATH.
 */
export function cliTestExecutable(): string | undefined {
	const executable = process.env.CLI_TEST_EXECUTABLE?.trim();
	if (!executable) return undefined;
	return /[\\/]/.test(executable)
		? resolve(cliDirectory, executable)
		: executable;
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
 * that needs one must skip while {@link cliTestExecutable} is set; asking for
 * one against a build throws rather than run the test without it.
 */
export function cliCommand(
	args: readonly string[],
	options: { preload?: string } = {},
): string[] {
	const executable = cliTestExecutable();
	if (!executable) return sourceCliCommand(args, options);
	if (options.preload) {
		throw new Error(
			"A preload needs the source CLI; skip this test while CLI_TEST_EXECUTABLE is set.",
		);
	}
	return [executable, ...args];
}

/**
 * Spawn options for a CLI subprocess that cannot reach the developer's own
 * Listmonk configuration or state.
 *
 * - HOME, USERPROFILE (which `os.homedir()` reads on Windows) and the working
 *   directory become `home`, a directory the test owns and removes. It is
 *   created if missing. The default profile file and data directory
 *   (`~/.listmonk-ops`) resolve inside it, and a compiled CLI, which loads
 *   `.env` files from its working directory, finds none there.
 * - Every inherited `LISTMONK_*` variable is dropped, matched without regard
 *   to case as Windows does, so a profile, target, credential, or store path
 *   exported in the developer's shell cannot apply.
 * - The test's own settings are applied last.
 */
export function isolatedCliOptions(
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
			!key.startsWith("LISTMONK_")
		) {
			inherited[name] = value;
		}
	}
	return {
		cwd: home,
		env: { ...inherited, HOME: home, USERPROFILE: home, ...settings },
	};
}
