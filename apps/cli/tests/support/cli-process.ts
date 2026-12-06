import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const cliDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The CLI source entry point, as an absolute path. */
const CLI_SOURCE_ENTRY = resolve(cliDirectory, "src/index.ts");

/**
 * Command that runs the CLI from source under the Bun running the test.
 *
 * {@link isolatedCliEnvironment} replaces HOME, and a version-manager shim
 * found as `bun` on PATH (for example mise) cannot read its trust state from a
 * replaced HOME.
 */
export function sourceCliCommand(
	args: readonly string[],
	options: { preload?: string } = {},
): string[] {
	return [
		process.execPath,
		...(options.preload ? ["--preload", options.preload] : []),
		CLI_SOURCE_ENTRY,
		...args,
	];
}

/**
 * Environment for a CLI subprocess that cannot reach the developer's own
 * Listmonk configuration or state.
 *
 * HOME becomes `home`, a directory the test owns and removes, so the default
 * profile file and data directory (`~/.listmonk-ops`) resolve inside it. It
 * is created if missing. Every inherited `LISTMONK_*` variable is dropped, so
 * a profile, target, credential, or store path exported in the developer's
 * shell cannot apply. The test's own settings are applied last.
 */
export function isolatedCliEnvironment(
	home: string,
	settings: Record<string, string> = {},
): Record<string, string> {
	mkdirSync(home, { recursive: true });
	const inherited: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (value !== undefined && !name.startsWith("LISTMONK_")) {
			inherited[name] = value;
		}
	}
	return { ...inherited, HOME: home, ...settings };
}
