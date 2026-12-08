import { describe, expect, test } from "bun:test";
import { Console } from "node:console";
import { Writable } from "node:stream";
import {
	routeConsoleStdoutToStderr,
	STDOUT_CONSOLE_METHODS,
} from "../../src/stdio-console.js";

function createCollector() {
	const chunks: string[] = [];
	const stream = new Writable({
		write(chunk, _encoding, callback) {
			chunks.push(String(chunk));
			callback();
		},
	});
	return { stream, text: () => chunks.join("") };
}

type RoutedConsole = NonNullable<
	Parameters<typeof routeConsoleStdoutToStderr>[0]
>;

/**
 * A node:console instance writing both streams to `stream`. Bun's global
 * `Console` type adds `write`, which the router never reads, so the instance
 * is passed as that declared target type.
 */
function createTargetConsole(stream: Writable): RoutedConsole {
	return new Console({ stdout: stream, stderr: stream }) as RoutedConsole;
}

describe("stdio console routing", () => {
	test("routes every stdout-bound console method to stderr until restored", () => {
		const stdout = createCollector();
		const stderr = createCollector();
		const target = createTargetConsole(stdout.stream);
		const original = target.log;

		const restore = routeConsoleStdoutToStderr(target, stderr.stream);
		try {
			target.log("log line");
			target.info("info line");
			target.debug("debug line");
			target.trace("trace line");
			target.dir({ dirKey: true });
			target.dirxml("dirxml line");
			target.table([{ column: "table cell" }]);
			target.count("counter");
			target.countReset("counter");
			target.group("group label");
			target.log("nested line");
			target.groupEnd();
			target.groupCollapsed("collapsed label");
			target.groupEnd();
			target.time("timer");
			target.timeLog("timer", "checkpoint");
			target.timeEnd("timer");
		} finally {
			restore();
		}

		expect(stdout.text()).toBe("");
		const routed = stderr.text();
		for (const expected of [
			"log line",
			"info line",
			"debug line",
			"dirKey: true",
			"dirxml line",
			"table cell",
			"counter: 1",
			"group label\n  nested line",
			"collapsed label",
			"checkpoint",
		]) {
			expect(routed).toContain(expected);
		}
		expect(routed).toMatch(/timer: [\d.]+ms\n$/);

		expect(target.log).toBe(original);
		target.log("after restore");
		expect(stdout.text()).toBe("after restore\n");
		expect(STDOUT_CONSOLE_METHODS).toContain("trace");
	});

	test("skips a method the runtime console lacks instead of failing startup", () => {
		const stdout = createCollector();
		const stderr = createCollector();
		const target = createTargetConsole(stdout.stream);
		const originalDirxml = target.dirxml;
		const prototype = Console.prototype as unknown as { dirxml?: unknown };
		const descriptor = Object.getOwnPropertyDescriptor(prototype, "dirxml");
		// The stderr console is built inside the router, so hide one method
		// from its prototype while routing.
		delete prototype.dirxml;
		const restore = (() => {
			try {
				return routeConsoleStdoutToStderr(target, stderr.stream);
			} finally {
				if (descriptor) Object.defineProperty(prototype, "dirxml", descriptor);
			}
		})();

		target.log("routed line");
		expect(target.dirxml).toBe(originalDirxml);
		restore();
		expect(stdout.text()).toBe("");
		expect(stderr.text()).toBe("routed line\n");
	});
});
