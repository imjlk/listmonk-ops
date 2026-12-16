#!/usr/bin/env bun
/**
 * Send one transactional template from a manifest through the loopback
 * Compose stack and check what Mailpit captured.
 *
 *   bun run test:tx-template --manifest-file templates.json --name Welcome \
 *     --fixture sample.json [--timeout-ms 15000] [--keep-mail]
 *
 * The entry may use an inline `body`/`body_source` or load them from
 * `body_file`/`body_source_file`, relative to the manifest, with the same
 * rules as the CLI. SIGINT or SIGTERM stops the run and still deletes the
 * temporary template and the captured mail; a second signal exits at once.
 *
 * The command only talks to loopback Listmonk and Mailpit, verifies that every
 * enabled Listmonk SMTP server is the local Mailpit route before any write,
 * and sends to a generated address (there is no recipient option). It creates
 * a uniquely named temporary copy of the template, sends with the returned ID
 * in external mode, and deletes the template and the captured mail afterwards.
 * Output never includes the message, the template or the fixture data.
 */

import {
	expandTemplateManifestFiles,
	TemplateManifestFileError,
} from "../apps/cli/src/lib/template-manifest-files";

export const EXIT_CODES = {
	pass: 0,
	error: 1,
	mail_missing: 3,
	duplicate_mail: 4,
	content_mismatch: 5,
	cleanup_failed: 6,
	/** SIGINT; the command exits 143 instead when SIGTERM stopped it. */
	interrupted: 130,
} as const;

export type TxTemplateOutcome = keyof typeof EXIT_CODES;

export class TxTemplateTestError extends Error {
	constructor(
		public readonly outcome: TxTemplateOutcome,
		message: string,
	) {
		super(message);
		this.name = "TxTemplateTestError";
	}
}

function fail(message: string): never {
	throw new TxTemplateTestError("error", message);
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAILPIT_SMTP_HOSTS = new Set([
	"mailpit",
	"localhost",
	"127.0.0.1",
	"::1",
]);
const MAILPIT_SMTP_PORT = 1025;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 500;
const SETTLE_MS = 1_000;
const INTERRUPT_MAIL_WAIT_MS = 5_000;
const MAX_FIXTURE_BYTES = 64 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;

export type CliOptions = {
	manifestFile: string;
	name: string;
	fixtureFile: string;
	timeoutMs: number;
	keepMail: boolean;
};

export function parseArgs(argv: readonly string[]): CliOptions {
	const values = new Map<string, string>();
	let keepMail = false;
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index]!;
		if (argument === "--keep-mail") {
			keepMail = true;
			continue;
		}
		const [flag, inline] = argument.split(/=(.*)/su, 2);
		if (!["--manifest-file", "--name", "--fixture", "--timeout-ms"].includes(
			flag!,
		)) {
			fail(
				`Unknown option: ${flag}. This command accepts no recipient option.`,
			);
		}
		const value = inline ?? argv[++index];
		if (value === undefined || value === "") fail(`Missing value for ${flag}`);
		values.set(flag!, value);
	}
	const manifestFile = values.get("--manifest-file");
	const name = values.get("--name");
	const fixtureFile = values.get("--fixture");
	if (!manifestFile || !name || !fixtureFile) {
		fail(
			"Usage: test:tx-template --manifest-file <file> --name <template name> --fixture <file> [--timeout-ms N] [--keep-mail]",
		);
	}
	const timeoutText = values.get("--timeout-ms");
	const timeoutMs = timeoutText === undefined
		? DEFAULT_TIMEOUT_MS
		: Number(timeoutText);
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > MAX_TIMEOUT_MS) {
		fail(`--timeout-ms must be an integer from 1000 to ${MAX_TIMEOUT_MS}`);
	}
	return { manifestFile, name, fixtureFile, timeoutMs, keepMail };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type TxTemplateEntry = {
	name: string;
	subject: string;
	body: string;
	body_source?: string;
};

/** Find the index of exactly one tx entry by exact name, before any file is read. */
export function findTxEntry(manifest: unknown, name: string): number {
	if (!isRecord(manifest) || manifest.schema_version !== 1 || !Array.isArray(manifest.templates)) {
		fail('Manifest must be { "schema_version": 1, "templates": [...] }');
	}
	const indexes = manifest.templates.flatMap((entry, index) =>
		isRecord(entry) && entry.name === name ? [index] : [],
	);
	if (indexes.length !== 1) {
		fail(
			indexes.length === 0
				? `Manifest has no entry named ${JSON.stringify(name)}`
				: `Manifest has ${indexes.length} entries named ${JSON.stringify(name)}`,
		);
	}
	const entry = manifest.templates[indexes[0]!] as Record<string, unknown>;
	if (entry.type !== "tx") fail(`Entry ${JSON.stringify(name)} is not a tx template`);
	return indexes[0]!;
}

/**
 * Load one tx entry from a manifest file, reading only that entry's
 * `body_file` and `body_source_file` (relative to the manifest).
 */
export async function loadTxEntry(
	manifest: unknown,
	name: string,
	manifestPath: string,
): Promise<TxTemplateEntry> {
	const index = findTxEntry(manifest, name);
	const templates = (manifest as { templates: unknown[] }).templates;
	let expanded: Record<string, unknown>;
	try {
		// Other entries are blanked so their files are never read, while the
		// index in error messages still matches the manifest.
		expanded = await expandTemplateManifestFiles(
			{
				schema_version: 1,
				templates: templates.map((entry, at) => (at === index ? entry : {})),
			},
			manifestPath,
		);
	} catch (error) {
		if (error instanceof TemplateManifestFileError) fail(error.message);
		throw error;
	}
	return selectTxEntry(expanded, name);
}

/** Select one inline tx entry by exact name (file fields already expanded). */
export function selectTxEntry(manifest: unknown, name: string): TxTemplateEntry {
	if (!isRecord(manifest) || manifest.schema_version !== 1 || !Array.isArray(manifest.templates)) {
		fail('Manifest must be { "schema_version": 1, "templates": [...] }');
	}
	const matches = manifest.templates.filter(
		(entry): entry is Record<string, unknown> => isRecord(entry) && entry.name === name,
	);
	if (matches.length === 0) fail(`Manifest has no entry named ${JSON.stringify(name)}`);
	if (matches.length > 1) fail(`Manifest has ${matches.length} entries named ${JSON.stringify(name)}`);
	const entry = matches[0]!;
	if (entry.type !== "tx") fail(`Entry ${JSON.stringify(name)} is not a tx template`);
	if ("body_file" in entry || "body_source_file" in entry) {
		fail(
			`Entry ${JSON.stringify(name)} still has body_file or body_source_file; load it with loadTxEntry`,
		);
	}
	if (typeof entry.subject !== "string" || entry.subject.trim() === "") {
		fail(`Entry ${JSON.stringify(name)} needs a non-blank subject`);
	}
	if (typeof entry.body !== "string" || entry.body === "") {
		fail(`Entry ${JSON.stringify(name)} needs an inline body`);
	}
	if (entry.body_source !== undefined && typeof entry.body_source !== "string") {
		fail(`Entry ${JSON.stringify(name)} has an invalid body_source`);
	}
	return {
		name,
		subject: entry.subject,
		body: entry.body,
		...(typeof entry.body_source === "string" && entry.body_source !== ""
			? { body_source: entry.body_source }
			: {}),
	};
}

export type TxTemplateFixture = {
	data: Record<string, unknown>;
	expect: { subject: string; htmlContains: string[]; textContains: string[] };
};

function stringList(value: unknown, field: string): string[] {
	if (value === undefined) return [];
	const list = typeof value === "string" ? [value] : value;
	if (!Array.isArray(list) || list.length > 20 || list.some((item) => typeof item !== "string" || item === "")) {
		fail(
			`Fixture expect.${field} must be a non-empty string or a list of up to 20`,
		);
	}
	return list as string[];
}

export function parseFixture(value: unknown): TxTemplateFixture {
	if (!isRecord(value) || !isRecord(value.data) || !isRecord(value.expect)) {
		fail('Fixture must be { "data": {...}, "expect": { "subject": ... } }');
	}
	const { subject } = value.expect;
	if (typeof subject !== "string" || subject === "") fail("Fixture expect.subject is required");
	return {
		data: value.data,
		expect: {
			subject,
			htmlContains: stringList(value.expect.html_contains, "html_contains"),
			textContains: stringList(value.expect.text_contains, "text_contains"),
		},
	};
}

/** Accept only plain-HTTP loopback targets; there is no remote override. */
export function requireLoopbackUrl(raw: string, label: string): URL {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		fail(`${label} is not a valid URL`);
	}
	if (url.protocol !== "http:" || !LOOPBACK_HOSTNAMES.has(url.hostname) || url.username || url.password) {
		fail(
			`Refusing ${label} ${url.origin}: only the loopback Compose stack is allowed, with no remote override`,
		);
	}
	return url;
}

/** Every enabled SMTP server must be the local Mailpit route. */
export function verifySmtpRoute(settings: unknown): void {
	const smtp = isRecord(settings) ? settings.smtp : undefined;
	if (!Array.isArray(smtp)) fail("Listmonk settings did not include an SMTP list; the mail route cannot be verified");
	const enabled = smtp.filter(
		(server) => isRecord(server) && server.enabled === true,
	);
	if (enabled.length === 0) fail("Listmonk has no enabled SMTP server; run ./setup-smtp.sh");
	for (const server of enabled as Record<string, unknown>[]) {
		const host = typeof server.host === "string"
			? server.host.trim().toLowerCase()
			: "";
		if (!MAILPIT_SMTP_HOSTS.has(host) || Number(server.port) !== MAILPIT_SMTP_PORT) {
			fail(
				"Refusing to send: an enabled Listmonk SMTP server is not the local Mailpit route (mailpit:1025); run ./setup-smtp.sh",
			);
		}
	}
}

export type CapturedMessage = { Subject?: unknown; HTML?: unknown; Text?: unknown };

/** Name each failed check without echoing the message or fixture values. */
export function compareMessage(message: CapturedMessage, expected: TxTemplateFixture["expect"]): string[] {
	const problems: string[] = [];
	if (message.Subject !== expected.subject) problems.push("subject does not match expect.subject");
	const html = typeof message.HTML === "string" ? message.HTML : "";
	const text = typeof message.Text === "string" ? message.Text : "";
	expected.htmlContains.forEach((needle, index) => {
		if (!html.includes(needle)) problems.push(`HTML lacks expect.html_contains[${index}]`);
	});
	expected.textContains.forEach((needle, index) => {
		if (!text.includes(needle)) problems.push(`text lacks expect.text_contains[${index}]`);
	});
	return problems;
}

export type Dependencies = {
	fetch: (input: string, init?: RequestInit) => Promise<Response>;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	log: (line: string) => void;
	randomId: () => string;
	env: Record<string, string | undefined>;
	readText: (path: string, maxBytes: number) => Promise<string>;
	/** Aborting stops the run at the next step; cleanup still runs. */
	signal?: AbortSignal;
};

export type RunResult = { outcome: TxTemplateOutcome; lines: string[] };

async function readJson(deps: Dependencies, path: string, maxBytes: number, label: string): Promise<unknown> {
	let text: string;
	try {
		text = await deps.readText(path, maxBytes);
	} catch (error) {
		if (error instanceof TxTemplateTestError) throw error;
		fail(`Cannot read ${label} file`);
	}
	try {
		return JSON.parse(text);
	} catch {
		fail(`${label} file is not valid JSON`);
	}
}

export async function runTxTemplateTest(options: CliOptions, deps: Dependencies): Promise<TxTemplateOutcome> {
	const entry = await loadTxEntry(
		await readJson(deps, options.manifestFile, MAX_MANIFEST_BYTES, "Manifest"),
		options.name,
		options.manifestFile,
	);
	const fixture = parseFixture(
		await readJson(deps, options.fixtureFile, MAX_FIXTURE_BYTES, "Fixture"),
	);

	const apiUrl = requireLoopbackUrl(
		(deps.env.LISTMONK_API_URL || "http://localhost:9000/api").replace(
			/\/$/u,
			"",
		),
		"LISTMONK_API_URL",
	);
	const apiBase = apiUrl.href.replace(/\/$/u, "");
	const apiRoot = apiBase.endsWith("/api") ? apiBase : `${apiBase}/api`;
	const mailpitUrl = requireLoopbackUrl(
		(deps.env.MAILPIT_API_URL || "http://127.0.0.1:8025/api/v1").replace(
			/\/$/u,
			"",
		),
		"MAILPIT_API_URL",
	);
	const mailpitRoot = mailpitUrl.href.replace(/\/$/u, "");
	const username = deps.env.LISTMONK_USERNAME || "api-admin";
	let token = deps.env.LISTMONK_API_TOKEN || "";
	if (!token) {
		try {
			token = (await deps.readText(deps.env.LISTMONK_TEST_TOKEN_FILE || "/tmp/listmonk-ops-api-token", 4096)).trim();
		} catch {
			token = "";
		}
	}
	if (!token) fail("Set LISTMONK_API_TOKEN or run bun run stack:bootstrap-auth");
	const authorization = `token ${username}:${token}`;
	const signal = deps.signal;
	// Cleanup requests ignore the signal; everything before them honors it.
	let cleaningUp = false;

	function checkInterrupted(): void {
		if (!cleaningUp && signal?.aborted) {
			throw new TxTemplateTestError("interrupted", "Interrupted by a signal");
		}
	}

	async function send(url: string, init: RequestInit, interruptible = true): Promise<Response> {
		checkInterrupted();
		try {
			return await deps.fetch(
				url,
				cleaningUp || !interruptible ? init : { ...init, signal },
			);
		} catch (error) {
			checkInterrupted();
			throw error;
		}
	}

	async function pause(ms: number): Promise<void> {
		checkInterrupted();
		if (!signal) return deps.sleep(ms);
		let onAbort = () => {};
		await Promise.race([
			deps.sleep(ms),
			new Promise<void>((resolve) => {
				onAbort = () => resolve();
				signal.addEventListener("abort", onAbort, { once: true });
			}),
		]);
		signal.removeEventListener("abort", onAbort);
		checkInterrupted();
	}

	// Writes are never cut off mid-request: the created template's ID and the
	// send acknowledgement must be read so cleanup knows what to undo.
	async function api(method: string, path: string, body?: unknown): Promise<unknown> {
		const response = await send(
			`${apiRoot}${path}`,
			{
				method,
				redirect: "manual",
				headers: {
					Authorization: authorization,
					...(body === undefined ? {} : { "Content-Type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			},
			method === "GET",
		);
		if (!response.ok) {
			await response.body?.cancel();
			fail(
				`Listmonk ${method} ${path.replace(/\/\d+$/u, "/{id}")} failed with HTTP ${response.status}`,
			);
		}
		const payload: unknown = await response.json().catch(() => undefined);
		return isRecord(payload) ? payload.data : undefined;
	}

	async function mailpit(method: string, path: string, body?: unknown): Promise<unknown> {
		const response = await send(`${mailpitRoot}${path}`, {
			method,
			redirect: "manual",
			headers: body === undefined ? {} : { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		if (!response.ok) {
			await response.body?.cancel();
			fail(`Mailpit ${method} request failed with HTTP ${response.status}`);
		}
		return response.headers.get("content-type")?.includes("json")
			? response.json()
			: response.text();
	}

	// Verify every route before the first write.
	try {
		await mailpit("GET", "/info");
		verifySmtpRoute(await api("GET", "/settings"));
	} catch (error) {
		checkInterrupted();
		throw error;
	}

	const runId = deps.randomId();
	const recipient = `tx-template-${runId}@example.test`;
	const templateName = `listmonk-ops-tx-test-${runId}`;
	let templateId: number | undefined;
	let messageIds: string[] = [];
	let outcome: TxTemplateOutcome = "error";
	let failure: unknown;
	let sendAcknowledged = false;

	async function findMessages(): Promise<string[]> {
		const query = encodeURIComponent(`to:"${recipient}"`);
		const result = await mailpit("GET", `/search?query=${query}`);
		const messages = isRecord(result) && Array.isArray(result.messages)
			? result.messages
			: [];
		return messages
			.filter(
				(message): message is Record<string, unknown> =>
					isRecord(message) &&
					typeof message.ID === "string" &&
					Array.isArray(message.To) &&
					message.To.some((to) => isRecord(to) && typeof to.Address === "string" && to.Address.toLowerCase() === recipient),
			)
			.map((message) => message.ID as string);
	}

	try {
		const created = await api("POST", "/templates", {
			name: templateName,
			type: "tx",
			subject: entry.subject,
			body: entry.body,
			...(entry.body_source === undefined ? {} : { body_source: entry.body_source }),
		});
		const id = isRecord(created) ? created.id : undefined;
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
			fail("Listmonk did not return the temporary template ID");
		}
		templateId = id;
		const acknowledged = await api("POST", "/tx", {
			subscriber_mode: "external",
			subscriber_emails: [recipient],
			template_id: templateId,
			data: fixture.data,
		});
		if (acknowledged !== true) fail("Listmonk did not acknowledge the send");
		sendAcknowledged = true;
		deps.log(`Sent (run ${runId}); waiting for Mailpit`);

		// An acknowledgement alone never passes: wait for the captured message.
		const deadline = deps.now() + options.timeoutMs;
		while (messageIds.length === 0 && deps.now() < deadline) {
			await pause(POLL_INTERVAL_MS);
			messageIds = await findMessages();
		}
		if (messageIds.length === 0) {
			throw new TxTemplateTestError(
				"mail_missing",
				`No message reached Mailpit within ${options.timeoutMs} ms`,
			);
		}
		await pause(SETTLE_MS);
		messageIds = await findMessages();
		if (messageIds.length !== 1) {
			throw new TxTemplateTestError(
				"duplicate_mail",
				`Mailpit captured ${messageIds.length} messages for one send`,
			);
		}
		const message = await mailpit(
			"GET",
			`/message/${encodeURIComponent(messageIds[0]!)}`,
		);
		const problems = compareMessage(
			isRecord(message) ? message : {},
			fixture.expect,
		);
		if (problems.length > 0) {
			throw new TxTemplateTestError(
				"content_mismatch",
				`Captured message does not match the fixture: ${problems.join("; ")}`,
			);
		}
		outcome = "pass";
		deps.log(`PASS: ${JSON.stringify(entry.name)} rendered as expected`);
		if (options.keepMail) {
			deps.log(
				`Mailpit: ${mailpitUrl.origin}/view/${encodeURIComponent(messageIds[0]!)}`,
			);
		}
	} catch (error) {
		// A signal can surface as any error, for example an AbortError while a
		// response body is read after fetch resolved; report it as interrupted.
		failure = signal?.aborted
			? new TxTemplateTestError("interrupted", "Interrupted by a signal")
			: error;
		outcome = failure instanceof TxTemplateTestError ? failure.outcome : "error";
	} finally {
		cleaningUp = true;
		const cleanupProblems: string[] = [];
		if (outcome === "interrupted") {
			deps.log("Interrupted; deleting the temporary template and mail");
			// An acknowledged send that has not been captured yet will still reach
			// Mailpit; wait for it (bounded) so the final search below removes it.
			if (sendAcknowledged && messageIds.length === 0) {
				const deadline = deps.now() + Math.min(options.timeoutMs, INTERRUPT_MAIL_WAIT_MS);
				try {
					while (messageIds.length === 0 && deps.now() < deadline) {
						await deps.sleep(POLL_INTERVAL_MS);
						messageIds = await findMessages();
					}
					await deps.sleep(SETTLE_MS);
				} catch {
					// The final search below reports a Mailpit failure.
				}
			}
		}
		if (templateId !== undefined) {
			try {
				await api("DELETE", `/templates/${templateId}`);
			} catch {
				cleanupProblems.push("temporary template");
			}
		}
		try {
			// Re-search so late duplicates are removed too; only this run's IDs.
			const ids = [...new Set([...messageIds, ...(await findMessages())])];
			const keep = options.keepMail && outcome === "pass" && !signal?.aborted
				? new Set(messageIds)
				: new Set<string>();
			const remove = ids.filter((id) => !keep.has(id));
			if (remove.length > 0) await mailpit("DELETE", "/messages", { IDs: remove });
			// A signal during cleanup still means "clean up": drop kept mail too.
			if (keep.size > 0 && signal?.aborted) {
				await mailpit("DELETE", "/messages", { IDs: [...keep] });
			}
		} catch {
			cleanupProblems.push("captured mail");
		}
		// A signal that arrived during a successful run's cleanup still stops the
		// command with 130/143 rather than reporting a pass.
		if (outcome === "pass" && signal?.aborted) outcome = "interrupted";
		if (cleanupProblems.length > 0) {
			deps.log(
				`Cleanup failed for: ${cleanupProblems.join(", ")} (run ${runId})`,
			);
			if (outcome === "pass") outcome = "cleanup_failed";
		}
	}
	if (failure !== undefined) {
		const message = failure instanceof TxTemplateTestError
			? failure.message
			: "Unexpected failure";
		deps.log(`FAIL (${outcome}): ${message}`);
	}
	return outcome;
}

if (import.meta.main) {
	const controller = new AbortController();
	let stoppedBy: "SIGINT" | "SIGTERM" | undefined;
	const exitCodeFor = (signal: "SIGINT" | "SIGTERM") =>
		signal === "SIGTERM" ? 143 : EXIT_CODES.interrupted;
	for (const signal of ["SIGINT", "SIGTERM"] as const) {
		process.on(signal, () => {
			if (stoppedBy !== undefined) process.exit(exitCodeFor(signal));
			stoppedBy = signal;
			console.error(
				`Received ${signal}; cleaning up. Send it again to exit without cleanup.`,
			);
			controller.abort();
		});
	}
	const deps: Dependencies = {
		signal: controller.signal,
		fetch: (input, init) => fetch(input, init),
		sleep: (ms) => Bun.sleep(ms),
		now: () => Date.now(),
		log: (line) => console.log(line),
		randomId: () => crypto.randomUUID(),
		env: process.env,
		async readText(path, maxBytes) {
			const file = Bun.file(path);
			if (!(await file.exists())) fail(`File not found: ${path}`);
			if (file.size > maxBytes) fail(`File exceeds ${maxBytes} bytes: ${path}`);
			return file.text();
		},
	};
	let outcome: TxTemplateOutcome;
	try {
		outcome = await runTxTemplateTest(parseArgs(Bun.argv.slice(2)), deps);
	} catch (error) {
		console.error(
			error instanceof TxTemplateTestError
				? error.message
				: "Unexpected failure",
		);
		outcome = stoppedBy !== undefined
			? "interrupted"
			: error instanceof TxTemplateTestError ? error.outcome : "error";
	}
	process.exitCode = outcome === "interrupted" && stoppedBy !== undefined
		? exitCodeFor(stoppedBy)
		: EXIT_CODES[outcome];
}
