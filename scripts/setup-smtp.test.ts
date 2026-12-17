import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { verifySmtpRoute } from "./test-tx-template";

/**
 * setup-smtp.sh replaces Listmonk's whole `smtp` setting with one Mailpit
 * entry through psql, so that entry must be complete on its own.
 */
const script = readFileSync(
	resolve(import.meta.dir, "..", "setup-smtp.sh"),
	"utf8",
);

function seededSmtpEntries(): Array<Record<string, unknown>> {
	const literal = /SET value = '(\[.*\])'\s*WHERE key = 'smtp';/.exec(
		script,
	)?.[1];
	if (literal === undefined) {
		throw new Error(
			"setup-smtp.sh must update the smtp setting with one single-line JSON literal",
		);
	}
	// The JSON sits inside a double-quoted shell string, so its quotes are escaped.
	return JSON.parse(literal.replaceAll('\\"', '"')) as Array<
		Record<string, unknown>
	>;
}

test("setup-smtp.sh seeds one complete Mailpit SMTP entry", () => {
	const entries = seededSmtpEntries();
	expect(entries).toHaveLength(1);
	const entry = entries[0];
	// The tx template check sends only through this enabled Mailpit route.
	expect(() => verifySmtpRoute({ smtp: entries })).not.toThrow();
	// Listmonk parses these durations at startup. A missing one comes back
	// from a settings read-and-save as "", and Listmonk 6.2 then fails to start.
	for (const key of ["idle_timeout", "wait_timeout", "msg_retry_delay"]) {
		// Go's time.ParseDuration grammar, such as 10ms, 1.5s or 1m30s.
		expect(entry?.[key], key).toMatch(/^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/);
	}
});
