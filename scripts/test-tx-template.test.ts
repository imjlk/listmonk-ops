import { afterAll, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	compareMessage,
	type Dependencies,
	EXIT_CODES,
	loadTxEntry,
	parseArgs,
	parseFixture,
	requireLoopbackUrl,
	runTxTemplateTest,
	selectTxEntry,
	verifySmtpRoute,
} from "./test-tx-template";

const manifest = {
	schema_version: 1,
	templates: [
		{
			name: "Welcome",
			type: "tx",
			subject: "Welcome",
			body: "<p>Hello {{ .Tx.Data.name }}</p>",
		},
		{ name: "Newsletter", type: "campaign", body: "<p>x</p>" },
	],
};
const fixture = {
	data: { name: "Sam" },
	expect: { subject: "Welcome", html_contains: "Hello Sam" },
};
const options = {
	manifestFile: "m.json",
	name: "Welcome",
	fixtureFile: "f.json",
	timeoutMs: 3_000,
	keepMail: false,
};

const fileDir = mkdtempSync(join(tmpdir(), "tx-template-test-"));
const manifestPath = join(fileDir, "manifest.json");
writeFileSync(
	join(fileDir, "welcome.html"),
	"<p>Hello {{ .Tx.Data.name }}</p>\n",
);
writeFileSync(
	join(fileDir, "welcome.mjml"),
	"<mjml>{{ .Tx.Data.name }}</mjml>\n",
);
afterAll(() => rmSync(fileDir, { recursive: true, force: true }));

type Captured = { ID: string; To: Array<{ Address: string }>; Subject: string; HTML: string; Text: string };

function fakeStack(config: {
	smtp?: unknown;
	deliver?: (recipient: string, subject: string, html: string) => Captured[];
	ack?: unknown;
} = {}) {
	const requests: Array<{ method: string; url: string; body?: unknown }> = [];
	const messages: Captured[] = [];
	const templates = new Map<number, { subject: string; body: string }>();
	const logs: string[] = [];
	let clock = 0;
	const deps: Dependencies = {
		async fetch(input, init) {
			const url = String(input);
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			requests.push({ method, url, body });
			const path = new URL(url).pathname;
			if (path === "/api/v1/info") return Response.json({ Version: "test" });
			if (path === "/api/settings") {
				return Response.json({ data: { smtp: config.smtp ?? [{ host: "mailpit", port: 1025, enabled: true }] } });
			}
			if (path === "/api/templates" && method === "POST") {
				templates.set(77, { subject: body.subject, body: body.body });
				return Response.json({ data: { id: 77 } });
			}
			if (path.startsWith("/api/templates/") && method === "DELETE") {
				templates.delete(Number(path.split("/").at(-1)));
				return Response.json({ data: true });
			}
			if (path === "/api/tx") {
				const template = templates.get(body.template_id)!;
				const html = template.body.replace("{{ .Tx.Data.name }}", String(body.data.name));
				const recipient = body.subscriber_emails[0];
				messages.push(...(config.deliver ?? ((to, subject, rendered) => [
					{ ID: "m1", To: [{ Address: to }], Subject: subject, HTML: rendered, Text: "" },
				]))(recipient, template.subject, html));
				return Response.json({ data: config.ack ?? true });
			}
			if (path === "/api/v1/search") {
				const query = new URL(url).searchParams.get("query") ?? "";
				return Response.json({ messages: messages.filter((message) => query.includes(message.To[0]!.Address)) });
			}
			if (path.startsWith("/api/v1/message/")) {
				return Response.json(messages.find((message) => message.ID === decodeURIComponent(path.split("/").at(-1)!)));
			}
			if (path === "/api/v1/messages" && method === "DELETE") {
				for (const id of body.IDs) {
					const index = messages.findIndex((message) => message.ID === id);
					if (index >= 0) messages.splice(index, 1);
				}
				return new Response("ok", { headers: { "content-type": "text/plain" } });
			}
			return new Response("not found", { status: 404 });
		},
		async sleep(ms) {
			clock += ms;
		},
		now: () => clock,
		log: (line) => logs.push(line),
		randomId: () => "run-1",
		env: { LISTMONK_API_TOKEN: "secret-token" },
		async readText(path) {
			if (path === "m.json") return JSON.stringify(manifest);
			if (path === manifestPath) {
				return JSON.stringify({ schema_version: 1, templates: [{ name: "Welcome", type: "tx", subject: "Welcome", body_file: "welcome.html" }] });
			}
			if (path === "f.json") return JSON.stringify(fixture);
			throw new Error("missing");
		},
	};
	return { deps, requests, messages, templates, logs };
}

describe("test:tx-template argument and input parsing", () => {
	test("requires the three files and accepts no recipient", () => {
		expect(parseArgs(["--manifest-file", "m.json", "--name=Welcome", "--fixture", "f.json"])).toEqual(
			{
				...options,
				timeoutMs: 15_000,
			},
		);
		expect(() => parseArgs(["--manifest-file", "m.json", "--name", "Welcome", "--fixture", "f.json", "--to", "a@b.c"])).toThrow(
			"no recipient option",
		);
		expect(() => parseArgs(["--manifest-file", "m.json"])).toThrow("Usage");
		expect(() => parseArgs(["--manifest-file", "m.json", "--name", "W", "--fixture", "f", "--timeout-ms", "999999"])).toThrow(
			"--timeout-ms",
		);
	});

	test("selects exactly one inline tx entry", () => {
		expect(selectTxEntry(manifest, "Welcome")).toEqual({
			name: "Welcome",
			subject: "Welcome",
			body: "<p>Hello {{ .Tx.Data.name }}</p>",
		});
		expect(() => selectTxEntry(manifest, "Missing")).toThrow("no entry");
		expect(() => selectTxEntry(manifest, "Newsletter")).toThrow(
			"not a tx template",
		);
		expect(() => selectTxEntry({ schema_version: 1, templates: [manifest.templates[0], manifest.templates[0]] }, "Welcome")).toThrow(
			"2 entries",
		);
		expect(() => selectTxEntry({ schema_version: 1, templates: [{ name: "W", type: "tx", subject: "S", body_file: "w.html" }] }, "W")).toThrow(
			"still has body_file",
		);
	});

	test("loads body_file and body_source_file relative to the manifest, for the selected entry only", async () => {
		const fileManifest = {
			schema_version: 1,
			templates: [
				{ name: "Other", type: "tx", subject: "O", body_file: "missing.html" },
				{ name: "Welcome", type: "tx", subject: "Welcome", body_file: "welcome.html", body_source_file: "welcome.mjml" },
			],
		};
		expect(await loadTxEntry(fileManifest, "Welcome", manifestPath)).toEqual({
			name: "Welcome",
			subject: "Welcome",
			body: "<p>Hello {{ .Tx.Data.name }}</p>\n",
			body_source: "<mjml>{{ .Tx.Data.name }}</mjml>\n",
		});
		await expect(loadTxEntry(fileManifest, "Other", manifestPath)).rejects.toThrow("templates[0]");
		await expect(
			loadTxEntry({ schema_version: 1, templates: [{ name: "W", type: "tx", subject: "S", body_file: "../escape.html" }] }, "W", manifestPath),
		).rejects.toThrow("templates[0]");
		await expect(
			loadTxEntry({ schema_version: 1, templates: [{ name: "W", type: "tx", subject: "S", body: "x", body_file: "welcome.html" }] }, "W", manifestPath),
		).rejects.toThrow();
		await expect(loadTxEntry(fileManifest, "Missing", manifestPath)).rejects.toThrow("no entry");
	});

	test("accepts the manifest and fixture from docs/template-release.md", async () => {
		const guide = readFileSync(join(import.meta.dir, "../docs/template-release.md"), "utf8");
		const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/gu)].map((match) => JSON.parse(match[1]!));
		const guideManifest = blocks.find((block) => "schema_version" in block);
		const guideFixture = blocks.find((block) => "data" in block && "expect" in block);
		const directory = mkdtempSync(join(tmpdir(), "tx-template-guide-"));
		try {
			mkdirSync(join(directory, "html"));
			writeFileSync(join(directory, "html/welcome-en.html"), "<p>Hello {{ .Tx.Data.name }}</p>\n");
			writeFileSync(join(directory, "html/welcome-fr.html"), "<p>Bonjour {{ .Tx.Data.name }}</p>\n");
			const entry = await loadTxEntry(guideManifest, "Welcome EN", join(directory, "templates.json"));
			expect(entry.subject).toBe("Welcome");
			expect(parseFixture(guideFixture).expect.subject).toBe(entry.subject);
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});

	test("parses fixtures and names failed checks without values", () => {
		const parsed = parseFixture({
			data: { name: "Sam" },
			expect: { subject: "Hi", html_contains: ["Sam"], text_contains: "Sam" },
		});
		expect(parsed.expect).toEqual({
			subject: "Hi",
			htmlContains: ["Sam"],
			textContains: ["Sam"],
		});
		expect(() => parseFixture({ data: {}, expect: {} })).toThrow(
			"expect.subject",
		);
		const problems = compareMessage(
			{ Subject: "Other", HTML: "<p>Hello</p>", Text: "" },
			parsed.expect,
		);
		expect(problems).toEqual([
			"subject does not match expect.subject",
			"HTML lacks expect.html_contains[0]",
			"text lacks expect.text_contains[0]",
		]);
		expect(problems.join(" ")).not.toContain("Sam");
	});

	test("accepts only loopback HTTP targets and the Mailpit SMTP route", () => {
		expect(requireLoopbackUrl("http://127.0.0.1:9000/api", "x").hostname).toBe(
			"127.0.0.1",
		);
		for (const raw of ["https://localhost:9000", "http://mail.example.com", "http://user:pw@localhost:9000"]) {
			expect(() => requireLoopbackUrl(raw, "x")).toThrow();
		}
		expect(() => verifySmtpRoute({ smtp: [{ host: "mailpit", port: 1025, enabled: true }, { host: "smtp.example.com", port: 25, enabled: false }] })).not.toThrow();
		expect(() => verifySmtpRoute({ smtp: [{ host: "smtp.example.com", port: 587, enabled: true }] })).toThrow(
			"not the local Mailpit route",
		);
		expect(() => verifySmtpRoute({ smtp: [{ host: "mailpit", port: 1025, enabled: false }] })).toThrow(
			"no enabled SMTP",
		);
		expect(() => verifySmtpRoute({})).toThrow("cannot be verified");
	});
});

describe("test:tx-template run", () => {
	test("passes on the captured message and cleans up the template and mail", async () => {
		const stack = fakeStack();
		expect(await runTxTemplateTest(options, stack.deps)).toBe("pass");
		const created = stack.requests.find((request) => request.url.endsWith("/api/templates"))!;
		expect((created.body as { name: string }).name).toBe(
			"listmonk-ops-tx-test-run-1",
		);
		const send = stack.requests.find((request) => request.url.endsWith("/api/tx"))!;
		expect(send.body).toEqual({
			subscriber_mode: "external",
			subscriber_emails: ["tx-template-run-1@example.test"],
			template_id: 77,
			data: { name: "Sam" },
		});
		expect(stack.templates.size).toBe(0);
		expect(stack.messages).toHaveLength(0);
		expect(stack.logs.join("\n")).not.toContain("Sam");
		expect(stack.logs.join("\n")).not.toContain("secret-token");
		expect(EXIT_CODES.pass).toBe(0);
	});

	test("keeps the message and prints a Mailpit link only with --keep-mail", async () => {
		const stack = fakeStack();
		expect(await runTxTemplateTest({ ...options, keepMail: true }, stack.deps)).toBe(
			"pass",
		);
		expect(stack.messages).toHaveLength(1);
		expect(stack.logs).toContain("Mailpit: http://127.0.0.1:8025/view/m1");
	});

	test("verifies every route before the first write", async () => {
		const remoteSmtp = fakeStack({
			smtp: [{ host: "smtp.example.com", port: 587, enabled: true }],
		});
		await expect(runTxTemplateTest(options, remoteSmtp.deps)).rejects.toThrow("not the local Mailpit route");
		expect(remoteSmtp.requests.every((request) => request.method === "GET")).toBe(
			true,
		);

		const remoteApi = fakeStack();
		remoteApi.deps.env = { ...remoteApi.deps.env, LISTMONK_API_URL: "http://listmonk.example.com/api", LISTMONK_E2E_ALLOW_REMOTE: "1", LISTMONK_OPS_SMOKE_ALLOW_REMOTE: "1" };
		await expect(runTxTemplateTest(options, remoteApi.deps)).rejects.toThrow("only the loopback");
		expect(remoteApi.requests).toHaveLength(0);
	});

	test("an acknowledgement without captured mail fails as mail_missing", async () => {
		const stack = fakeStack({ deliver: () => [] });
		expect(await runTxTemplateTest(options, stack.deps)).toBe("mail_missing");
		expect(stack.templates.size).toBe(0);
		expect(stack.logs.at(-1)).toContain("FAIL (mail_missing)");
	});

	test("duplicate captures fail as duplicate_mail and are all removed", async () => {
		const stack = fakeStack({
			deliver: (to, subject, html) =>
				[1, 2].map((n) => ({
					ID: `m${n}`,
					To: [{ Address: to }],
					Subject: subject,
					HTML: html,
					Text: "",
				})),
		});
		const unrelated = {
			ID: "other",
			To: [{ Address: "someone@example.test" }],
			Subject: "x",
			HTML: "",
			Text: "",
		};
		stack.messages.push(unrelated);
		expect(await runTxTemplateTest(options, stack.deps)).toBe("duplicate_mail");
		expect(stack.messages).toEqual([unrelated]);
	});

	test("content mismatches fail without logging message or fixture values", async () => {
		const stack = fakeStack({
			deliver: (to) => [
				{
					ID: "m1",
					To: [{ Address: to }],
					Subject: "Wrong subject",
					HTML: "<p>Hello </p>",
					Text: "",
				},
			],
		});
		expect(await runTxTemplateTest(options, stack.deps)).toBe(
			"content_mismatch",
		);
		const output = stack.logs.join("\n");
		expect(output).toContain("subject does not match expect.subject");
		expect(output).toContain("HTML lacks expect.html_contains[0]");
		for (const value of ["Wrong subject", "Hello Sam", "Sam", "<p>"]) expect(output).not.toContain(value);
		expect(stack.templates.size).toBe(0);
		expect(stack.messages).toHaveLength(0);
	});

	test("sends a body loaded from body_file", async () => {
		const stack = fakeStack();
		expect(await runTxTemplateTest({ ...options, manifestFile: manifestPath }, stack.deps)).toBe("pass");
		const created = stack.requests.find((request) => request.url.endsWith("/api/templates"))!;
		expect((created.body as { body: string }).body).toBe("<p>Hello {{ .Tx.Data.name }}</p>\n");
		expect(stack.templates.size).toBe(0);
		expect(stack.messages).toHaveLength(0);
	});

	test("a signal while waiting for mail stops the run and still cleans up", async () => {
		const controller = new AbortController();
		const stack = fakeStack({ deliver: () => [] });
		const sleep = stack.deps.sleep;
		stack.deps.sleep = async (ms) => {
			controller.abort();
			await sleep(ms);
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest({ ...options, keepMail: true }, stack.deps)).toBe("interrupted");
		expect(stack.templates.size).toBe(0);
		expect(stack.requests.some((request) => request.method === "DELETE" && request.url.includes("/api/templates/77"))).toBe(true);
		expect(stack.logs.join("\n")).toContain("Interrupted; deleting");
		expect(EXIT_CODES.interrupted).toBe(130);
	});

	test("a signal during the send removes mail that arrives late, even with --keep-mail", async () => {
		const controller = new AbortController();
		const stack = fakeStack();
		const fetch = stack.deps.fetch;
		stack.deps.fetch = async (input, init) => {
			const response = await fetch(input, init);
			if (input.endsWith("/api/tx")) controller.abort();
			return response;
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest({ ...options, keepMail: true }, stack.deps)).toBe("interrupted");
		expect(stack.templates.size).toBe(0);
		expect(stack.messages).toHaveLength(0);
	});

	test("a signal during template creation still reads the ID and deletes the template", async () => {
		const controller = new AbortController();
		const stack = fakeStack();
		const fetch = stack.deps.fetch;
		stack.deps.fetch = async (input, init) => {
			if (input.endsWith("/api/templates") && init?.method === "POST") {
				controller.abort();
				expect(init.signal).toBeUndefined();
			}
			return fetch(input, init);
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest(options, stack.deps)).toBe("interrupted");
		expect(stack.templates.size).toBe(0);
		expect(stack.requests.some((request) => request.url.endsWith("/api/tx"))).toBe(false);
	});

	test("after an acknowledged send, cleanup waits for late mail and removes it", async () => {
		const controller = new AbortController();
		const stack = fakeStack({ deliver: () => [] });
		let sleeps = 0;
		const sleep = stack.deps.sleep;
		stack.deps.sleep = async (ms) => {
			sleeps += 1;
			if (sleeps === 1) controller.abort();
			if (sleeps === 3) {
				stack.messages.push({ ID: "late", To: [{ Address: "tx-template-run-1@example.test" }], Subject: "Welcome", HTML: "", Text: "" });
			}
			await sleep(ms);
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest({ ...options, keepMail: true }, stack.deps)).toBe("interrupted");
		expect(stack.messages).toHaveLength(0);
		expect(stack.templates.size).toBe(0);
		expect(stack.logs).toContain("Sent (run run-1); waiting for Mailpit");
	});

	test("an abort while a response body is read is reported as interrupted", async () => {
		const controller = new AbortController();
		const stack = fakeStack({ deliver: () => [] });
		const fetch = stack.deps.fetch;
		stack.deps.fetch = async (input, init) => {
			const response = await fetch(input, init);
			if (input.includes("/search") && !controller.signal.aborted && init?.signal) {
				controller.abort();
				// The body fails the way an aborted stream does after fetch resolved.
				return new Response(
					new ReadableStream({
						start(stream) {
							stream.error(new DOMException("aborted", "AbortError"));
						},
					}),
					{ headers: { "content-type": "application/json" } },
				);
			}
			return response;
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest(options, stack.deps)).toBe("interrupted");
		expect(stack.templates.size).toBe(0);
	});

	test("a signal during a passing run's cleanup reports interrupted and keeps no mail", async () => {
		const controller = new AbortController();
		const stack = fakeStack();
		const fetch = stack.deps.fetch;
		stack.deps.fetch = async (input, init) => {
			if (init?.method === "DELETE" && input.includes("/api/templates/")) controller.abort();
			return fetch(input, init);
		};
		stack.deps.signal = controller.signal;
		expect(await runTxTemplateTest({ ...options, keepMail: true }, stack.deps)).toBe("interrupted");
		expect(stack.templates.size).toBe(0);
		expect(stack.messages).toHaveLength(0);
	});

	test("a signal before the first write sends nothing", async () => {
		const controller = new AbortController();
		controller.abort();
		const stack = fakeStack();
		stack.deps.signal = controller.signal;
		await expect(runTxTemplateTest(options, stack.deps)).rejects.toMatchObject({ outcome: "interrupted" });
		expect(stack.requests).toHaveLength(0);
	});

	test("a rejected send fails without passing on the acknowledgement", async () => {
		const stack = fakeStack({ ack: false });
		expect(await runTxTemplateTest(options, stack.deps)).toBe("error");
		expect(stack.templates.size).toBe(0);
	});
});

describe("test:tx-template process signals", () => {
	for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
		test(`${signal} deletes the temporary template and exits ${code}`, async () => {
			const seen: string[] = [];
			let child: ReturnType<typeof Bun.spawn> | undefined;
			const listmonk = Bun.serve({
				hostname: "127.0.0.1",
				port: 0,
				fetch(request) {
					const path = new URL(request.url).pathname;
					seen.push(`${request.method} ${path}`);
					if (path === "/api/settings") return Response.json({ data: { smtp: [{ host: "mailpit", port: 1025, enabled: true }] } });
					if (path === "/api/templates") return Response.json({ data: { id: 91 } });
					if (path === "/api/tx") {
						child?.kill(signal);
						return Response.json({ data: true });
					}
					return Response.json({ data: true });
				},
			});
			const mailpit = Bun.serve({
				hostname: "127.0.0.1",
				port: 0,
				fetch(request) {
					const path = new URL(request.url).pathname;
					seen.push(`${request.method} mailpit${path}`);
					if (path.endsWith("/search")) return Response.json({ messages: [] });
					return Response.json({});
				},
			});
			try {
				const fixturePath = join(fileDir, "fixture.json");
				writeFileSync(fixturePath, JSON.stringify(fixture));
				writeFileSync(manifestPath, JSON.stringify({ schema_version: 1, templates: [{ name: "Welcome", type: "tx", subject: "Welcome", body_file: "welcome.html" }] }));
				child = Bun.spawn(
					["bun", join(import.meta.dir, "test-tx-template.ts"), "--manifest-file", manifestPath, "--name", "Welcome", "--fixture", fixturePath, "--timeout-ms", "1000"],
					{
						env: {
							...process.env,
							LISTMONK_API_URL: `http://127.0.0.1:${listmonk.port}/api`,
							MAILPIT_API_URL: `http://127.0.0.1:${mailpit.port}/api/v1`,
							LISTMONK_API_TOKEN: "test-token",
						},
						stdout: "pipe",
						stderr: "pipe",
					},
				);
				expect(await child.exited).toBe(code);
				expect(seen).toContain("DELETE /api/templates/91");
				expect(seen.filter((line) => line === "POST /api/tx")).toHaveLength(1);
				expect(await new Response(child.stderr as ReadableStream).text()).toContain(`Received ${signal}`);
			} finally {
				child?.kill("SIGKILL");
				await listmonk.stop(true);
				await mailpit.stop(true);
			}
		}, 20_000);
	}
});
