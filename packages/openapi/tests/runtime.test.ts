import { describe, expect, mock, spyOn, test } from "bun:test";
import {
	createListmonkRuntimeClient,
	createListmonkTokenAuthorization,
	ListmonkRuntimeError,
	normalizeListmonkApiBaseUrl,
	sendExternalTransactionalEmail,
} from "../runtime";
import { mockFetch } from "./support/mock-fetch";

describe("Workers-compatible Listmonk runtime", () => {
	test("normalizes origins and mounted paths to one API suffix", () => {
		expect(normalizeListmonkApiBaseUrl("https://mail.example.com")).toBe(
			"https://mail.example.com/api",
		);
		expect(normalizeListmonkApiBaseUrl("https://mail.example.com/api/")).toBe(
			"https://mail.example.com/api",
		);
		expect(
			normalizeListmonkApiBaseUrl("https://mail.example.com/listmonk/"),
		).toBe("https://mail.example.com/listmonk/api");
	});

	test("rejects ambiguous URLs and malformed token credentials", () => {
		for (const value of [
			"ftp://mail.example.com",
			"http://mail.example.com",
			"https://mail.example.com\n.evil.test",
			"https://mail.example.com\u200b.evil.test",
			"https://mail.example.com\u00ad.evil.test",
			"https://mail.example.com\u2060.evil.test",
			"https://mail.example.com\ufe0f.evil.test",
			"https://mail.example.com\u034f.evil.test",
			"https://mail.example.com%E2%80%8B.evil.test",
			"https://mail.example.com%C2%AD.evil.test",
			"https://mail.example.com%00.evil.test",
			"https://mail.example.com%EF%B8%8F.evil.test",
			"https://mail.example\u3002com.evil.test",
			"https://mail\uff0eexample.com",
			"https://mail\uff61example.com",
			"https:////mail.example.com",
			"https:////mail.example.com%E2%80%8B.evil.test",
			"https://user\\@mail.example.com",
			"https://edge.example.com/listmonk/%2e%2e/private",
			"https://edge.example.com/listmonk/../private",
			"https://edge.example.com/list\ud800monk",
			"https://user:password@mail.example.com",
			"https://mail.example.com?token=secret",
			"https://mail.example.com#fragment",
			"https://mail.example.com/api?",
			"https://mail.example.com/api#",
			"https://mail.example.com?#",
		]) {
			expect(() => normalizeListmonkApiBaseUrl(value)).toThrow(
				ListmonkRuntimeError,
			);
		}
		expect(() => createListmonkTokenAuthorization("bad:user", "token")).toThrow(
			"Listmonk username must not contain a colon.",
		);
		expect(() =>
			createListmonkTokenAuthorization("runtime", " token"),
		).toThrow("must not contain surrounding whitespace");
		expect(() =>
			createListmonkTokenAuthorization("runtime", "token\nvalue"),
		).toThrow("must not contain control or invisible formatting characters");
		expect(() =>
			createListmonkTokenAuthorization("run\u200btime", "token"),
		).toThrow("must not contain control or invisible formatting characters");
		expect(() =>
			createListmonkTokenAuthorization("runtime", "token-🔒"),
		).toThrow("must contain only printable ASCII characters");
		expect(() => normalizeListmonkApiBaseUrl(undefined as never)).toThrow(
			ListmonkRuntimeError,
		);
		expect(() =>
			createListmonkTokenAuthorization(undefined as never, "token"),
		).toThrow(ListmonkRuntimeError);
		expect(() => createListmonkRuntimeClient(undefined as never)).toThrow(
			ListmonkRuntimeError,
		);
		expect(() =>
			createListmonkRuntimeClient({
				accessToken: "test-token",
				get baseUrl(): string {
					throw new Error("private accessor error");
				},
				username: "runtime",
			}),
		).toThrow(ListmonkRuntimeError);
		expect(() =>
			createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch: "not-fetch" as never,
			}),
		).toThrow(ListmonkRuntimeError);
	});

	test("sends one external message without subscriber persistence", async () => {
		let captured: Request | undefined;
		let capturedInit: RequestInit | undefined;
		const fetch = mockFetch(async (request: Request, init?: RequestInit) => {
			captured = request;
			capturedInit = init;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				fromEmail: "Poke.party <noreply@poke.party>",
				messenger: "email-poke-party",
				templateId: 42,
				recipient: "trainer@example.com",
				subject: 'Your sign-in code: "123,456"',
				contentType: "html",
				altBody: "Your sign-in code is 123456.\nIt expires in 5 minutes.",
				data: { otp: "123456", expiresMinutes: 5 },
			}),
		).resolves.toEqual({ sent: true, status: 200 });

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(captured?.url).toBe("https://mail.example.com/api/tx");
		expect(captured?.headers.get("Authorization")).toBe(
			"token runtime:test-token",
		);
		expect(await captured?.json()).toEqual({
			template_id: 42,
			subscriber_mode: "external",
			subscriber_emails: ["trainer@example.com"],
			from_email: "Poke.party <noreply@poke.party>",
			messenger: "email-poke-party",
			subject: 'Your sign-in code: "123,456"',
			content_type: "html",
			altbody: "Your sign-in code is 123456.\nIt expires in 5 minutes.",
			data: { otp: "123456", expiresMinutes: 5 },
		});
		expect(captured?.signal.aborted).toBe(false);
		expect(capturedInit?.redirect).toBe("manual");
	});

	test("selects HTTP Basic or the default token scheme", async () => {
		const authorizations: (string | null)[] = [];
		const fetch = mockFetch(async (request: Request) => {
			authorizations.push(request.headers.get("Authorization"));
			return Response.json({ data: true });
		});
		for (const authScheme of [undefined, "token", "basic"] as const) {
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				...(authScheme === undefined ? {} : { authScheme }),
				fetch,
			});
			await sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
			});
		}

		expect(authorizations).toEqual([
			"token runtime:test-token",
			"token runtime:test-token",
			`Basic ${btoa("runtime:test-token")}`,
		]);
		expect(() =>
			createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				authScheme: "bearer" as never,
				fetch,
			}),
		).toThrow("authScheme");
		for (const credentials of [
			{ username: "bad:user", accessToken: "test-token" },
			{ username: "runtime", accessToken: "token-🔒" },
			{ username: "runtime", accessToken: "token\nvalue" },
		]) {
			expect(() =>
				createListmonkRuntimeClient({
					baseUrl: "https://mail.example.com",
					authScheme: "basic",
					fetch,
					...credentials,
				}),
			).toThrow(ListmonkRuntimeError);
		}
	});

	test("keeps redirects rejected when Basic credentials are configured", async () => {
		const fetch = mockFetch(async () => new Response(null, { status: 307 }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			authScheme: "basic",
			fetch,
		});
		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
			}),
		).rejects.toBeInstanceOf(ListmonkRuntimeError);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect((fetch.mock.calls[0]?.[1] as RequestInit).redirect).toBe("manual");
	});

	test("allows HTTP only for exact loopback hosts after an explicit opt-in", async () => {
		for (const [value, expected] of [
			["http://127.0.0.1:9000", "http://127.0.0.1:9000/api"],
			["http://localhost:9000/", "http://localhost:9000/api"],
			["http://LOCALHOST", "http://localhost/api"],
			["http://[::1]:9000/listmonk", "http://[::1]:9000/listmonk/api"],
			["https://mail.example.com", "https://mail.example.com/api"],
		] as const) {
			expect(
				normalizeListmonkApiBaseUrl(value, { allowLoopbackHttp: true }),
			).toBe(expected);
			if (value.startsWith("http:")) {
				expect(() => normalizeListmonkApiBaseUrl(value)).toThrow(
					ListmonkRuntimeError,
				);
				expect(() =>
					normalizeListmonkApiBaseUrl(value, { allowLoopbackHttp: false }),
				).toThrow(ListmonkRuntimeError);
			}
		}
		for (const value of [
			"http://localhost.example.org",
			"http://127.0.0.1.example.org",
			"http://notlocalhost",
			"http://localhost@evil.example.org",
			"http://user:password@localhost:9000",
			"http://127.0.0.1:9000?token=secret",
			"http://127.0.0.1:9000#fragment",
			"http://mail.example.com",
			"http://10.0.0.1",
			"http://[::2]",
			"ftp://localhost",
		]) {
			expect(() =>
				normalizeListmonkApiBaseUrl(value, { allowLoopbackHttp: true }),
			).toThrow(ListmonkRuntimeError);
		}
		for (const allowLoopbackHttp of ["true", 1, null]) {
			expect(() =>
				normalizeListmonkApiBaseUrl("http://localhost", {
					allowLoopbackHttp: allowLoopbackHttp as never,
				}),
			).toThrow("allowLoopbackHttp must be a boolean");
		}
		expect(() =>
			normalizeListmonkApiBaseUrl("http://localhost", null as never),
		).toThrow(ListmonkRuntimeError);

		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "http://127.0.0.1:9000",
			username: "runtime",
			accessToken: "test-token",
			allowLoopbackHttp: true,
			fetch,
		});
		await sendExternalTransactionalEmail({
			client,
			recipient: "trainer@example.com",
			templateId: 42,
		});
		expect(captured?.url).toBe("http://127.0.0.1:9000/api/tx");
		expect(() =>
			createListmonkRuntimeClient({
				baseUrl: "http://127.0.0.1:9000",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			}),
		).toThrow(ListmonkRuntimeError);
	});

	test("sends a per-call Idempotency-Key without changing shared client state", async () => {
		const captured: Request[] = [];
		const fetch = mockFetch(async (request: Request) => {
			captured.push(request);
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const message = {
			client,
			recipient: "trainer@example.com",
			templateId: 42,
		};

		await sendExternalTransactionalEmail({ ...message, idempotencyKey: "otp-1" });
		await sendExternalTransactionalEmail({ ...message, idempotencyKey: "otp-1" });
		await sendExternalTransactionalEmail({ ...message, idempotencyKey: "otp 2" });
		await sendExternalTransactionalEmail(message);

		expect(captured.map((request) => request.headers.get("Idempotency-Key"))).toEqual([
			"otp-1",
			"otp-1",
			"otp 2",
			null,
		]);
		for (const request of captured) {
			expect(request.headers.get("Authorization")).toBe(
				"token runtime:test-token",
			);
			expect(request.headers.get("Content-Type")).toBe("application/json");
			expect(await request.json()).not.toHaveProperty("idempotencyKey");
		}
	});

	test("rejects malformed Idempotency-Key values before calling Listmonk", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		for (const idempotencyKey of [
			"",
			" padded",
			"padded ",
			"line\nbreak",
			"carriage\rreturn",
			"nul\u0000",
			"tab\tvalue",
			"caf\u00e9",
			"zero\u200bwidth",
			"x".repeat(256),
			42 as never,
			null as never,
			{} as never,
		]) {
			await expect(
				sendExternalTransactionalEmail({
					client,
					recipient: "trainer@example.com",
					templateId: 42,
					idempotencyKey,
				}),
			).rejects.toMatchObject({ code: "invalid_message" });
		}
		await sendExternalTransactionalEmail({
			client,
			recipient: "trainer@example.com",
			templateId: 42,
			idempotencyKey: "x".repeat(255),
		});
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("accepts a quoted display name as one From mailbox", async () => {
		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await sendExternalTransactionalEmail({
			client,
			fromEmail: '"Example, Inc." <noreply@example.com>',
			recipient: "trainer@example.com",
			templateId: 42,
		});

		expect(await captured?.json()).toMatchObject({
			from_email: '"Example, Inc." <noreply@example.com>',
		});
	});

	test("accepts a compact display-name From mailbox", async () => {
		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await sendExternalTransactionalEmail({
			client,
			fromEmail: "Sender<sender@example.com>",
			recipient: "trainer@example.com",
			templateId: 42,
		});

		expect(await captured?.json()).toMatchObject({
			from_email: "Sender<sender@example.com>",
		});
	});

	test("accepts quoted local parts and multibyte display names", async () => {
		const captured: Request[] = [];
		const fetch = mockFetch(async (request: Request) => {
			captured.push(request);
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		for (const fromEmail of [
			'"user name"@example.com',
			'Sender <"user name"@example.com>',
			`${"한".repeat(200)} <sender@example.com>`,
			`${"😀".repeat(260)} <sender@example.com>`,
		]) {
			await sendExternalTransactionalEmail({
				client,
				fromEmail,
				recipient: "trainer@example.com",
				templateId: 42,
			});
		}

		expect(
			await Promise.all(captured.map(async (request) => await request.json())),
		).toEqual([
			expect.objectContaining({ from_email: '"user name"@example.com' }),
			expect.objectContaining({
				from_email: 'Sender <"user name"@example.com>',
			}),
			expect.objectContaining({
				from_email: `${"한".repeat(200)} <sender@example.com>`,
			}),
			expect.objectContaining({
				from_email: `${"😀".repeat(260)} <sender@example.com>`,
			}),
		]);
	});

	test("allows a single local-domain recipient for private Mailpit stacks", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://listmonk.internal",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@mailpit",
			}),
		).resolves.toEqual({ sent: true, status: 200 });
	});

	test("allows shared non-cyclic references in template data", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const shared = { code: "123456" };

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				data: { primary: shared, fallback: shared },
			}),
		).resolves.toEqual({ sent: true, status: 200 });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("snapshots top-level fields and validated data before sending", async () => {
		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		let templateReads = 0;
		let dataReads = 0;
		let fromEmailReads = 0;
		let messengerReads = 0;
		let contentTypeReads = 0;
		let altBodyReads = 0;
		const input = {
			get altBody() {
				altBodyReads += 1;
				return altBodyReads === 1 ? "Code: 123456" : "\u0000";
			},
			client,
			get contentType() {
				contentTypeReads += 1;
				return contentTypeReads === 1 ? ("html" as const) : ("invalid" as never);
			},
			get data() {
				dataReads += 1;
				return dataReads === 1 ? { code: "123456" } : { code: Number.NaN };
			},
			get fromEmail() {
				fromEmailReads += 1;
				return fromEmailReads === 1
					? "Poke.party <noreply@poke.party>"
					: "invalid";
			},
			get messenger() {
				messengerReads += 1;
				return messengerReads === 1 ? "email-poke-party" : "";
			},
			recipient: "trainer@example.com",
			get templateId() {
				templateReads += 1;
				return templateReads === 1 ? 42 : 0;
			},
		};

		await expect(sendExternalTransactionalEmail(input)).resolves.toEqual({
			sent: true,
			status: 200,
		});
		expect(templateReads).toBe(1);
		expect(dataReads).toBe(1);
		expect(fromEmailReads).toBe(1);
		expect(messengerReads).toBe(1);
		expect(contentTypeReads).toBe(1);
		expect(altBodyReads).toBe(1);
		expect(await captured?.json()).toMatchObject({
			template_id: 42,
			data: { code: "123456" },
			from_email: "Poke.party <noreply@poke.party>",
			messenger: "email-poke-party",
			content_type: "html",
			altbody: "Code: 123456",
		});
	});

	test("allows a literal toJSON template field without invoking it", async () => {
		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await sendExternalTransactionalEmail({
			client,
			data: { toJSON: "literal" },
			recipient: "trainer@example.com",
			templateId: 42,
		});
		expect(await captured?.json()).toMatchObject({
			data: { toJSON: "literal" },
		});
	});

	test("keeps the generated client and factory fetch behind an opaque handle", async () => {
		let captured: Request | undefined;
		const fetch = mockFetch(async (request: Request) => {
			captured = request;
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		expect(Object.isFrozen(client)).toBe(true);
		expect(Object.keys(client)).toEqual([]);
		expect("setConfig" in client).toBe(false);
		expect("interceptors" in client).toBe(false);
		expect(Reflect.set(client, "fetch", mock(() => undefined))).toBe(false);

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
			}),
		).resolves.toEqual({ sent: true, status: 200 });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(captured?.headers.get("Authorization")).toBe(
			"token runtime:test-token",
		);
		expect(await captured?.json()).toEqual({
			template_id: 42,
			subscriber_mode: "external",
			subscriber_emails: ["trainer@example.com"],
		});
	});

	test("rejects a counterfeit runtime client before sending", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const counterfeit = { ...client };

		await expect(
			sendExternalTransactionalEmail({
				client: counterfeit,
				templateId: 42,
				recipient: "trainer@example.com",
			}),
		).rejects.toMatchObject({ code: "invalid_configuration" });
		expect(fetch).not.toHaveBeenCalled();
	});

	test("rejects invalid message fields before calling Listmonk", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		await expect(
			sendExternalTransactionalEmail(undefined as never),
		).rejects.toMatchObject({ code: "invalid_message" });
		const inaccessibleMessage = {
			client,
			recipient: "trainer@example.com",
			get templateId(): number {
				throw new Error("private accessor error");
			},
		};
		const inaccessibleError = await sendExternalTransactionalEmail(
			inaccessibleMessage,
		).catch((cause: unknown) => cause);
		expect(inaccessibleError).toMatchObject({ code: "invalid_message" });
		expect(String(inaccessibleError)).not.toContain("private accessor error");

		for (const message of [
			{ client, templateId: 0, recipient: "trainer@example.com" },
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				timeoutMs: 0,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				timeoutMs: 2_147_483_648,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				signal: {} as never,
			},
			{ client, templateId: 42, recipient: "two@example.com,three@example.com" },
			{ client, templateId: 42, recipient: "two,three@example.com" },
			{ client, templateId: 42, recipient: '\"><injected>@evil.com' },
			{ client, templateId: 42, recipient: undefined as never },
			{ client, templateId: 42, recipient: `${"a".repeat(250)}@x.com` },
			{ client, templateId: 42, recipient: "trainer@exam\u200bple.com" },
			{ client, templateId: 42, recipient: "trainer@example.com/path" },
			{ client, templateId: 42, recipient: "train\\er@example.com" },
			{ client, templateId: 42, recipient: "trainer\\@example.com" },
			{ client, templateId: 42, recipient: "\ud800@example.com" },
			{ client, templateId: 42, recipient: "trainer@\udfff.com" },
			{ client, templateId: 42, recipient: "trainer@example..com" },
			{ client, templateId: 42, recipient: "trainer@-example.com" },
			{ client, templateId: 42, recipient: "trainer@example-.com" },
			{ client, templateId: 42, recipient: ".trainer@example.com" },
			{ client, templateId: 42, recipient: "trainer.@example.com" },
			{ client, templateId: 42, recipient: "train..er@example.com" },
			{ client, templateId: 42, recipient: `${"a".repeat(65)}@example.com` },
			{
				client,
				templateId: 42,
				recipient: `trainer@${"例".repeat(63)}.com`,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: "not-an-email",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: "Sender <one@example.com>, Other <two@example.com>",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: "evil@example.com, Sender <sender@example.com>",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: '"Unclosed display <sender@example.com>',
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: "Sender <sender@example.com>\r\nBcc: hidden@example.com",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				fromEmail: `Sender ${"x".repeat(512)} <sender@example.com>`,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				messenger: " email-poke-party",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				messenger: "email\npoke-party",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				messenger: `email-${"x".repeat(128)}`,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				subject: "Code\r\nBcc: hidden@example.com",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				subject: "Your sign-in\u202ecode",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				subject: "Your sign-in\ud800code",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				subject: "x".repeat(257),
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				contentType: "richtext" as never,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				altBody: 42 as never,
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				altBody: "",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				altBody: "Code\u0000hidden",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				altBody: "Code\ud800",
			},
			{
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				altBody: "x".repeat(48 * 1024 + 1),
			},
		]) {
			await expect(sendExternalTransactionalEmail(message)).rejects.toMatchObject({
				code: "invalid_message",
			});
		}
		expect(fetch).not.toHaveBeenCalled();
	});

	test("serializes once and bounds the transactional body", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		const sparse = new Array<unknown>(1);
		const withToJSON = { code: "123456" };
		Object.defineProperty(withToJSON, "toJSON", {
			value: () => ({ value: Number.NaN }),
		});
		const withExtraProperty = [1] as Array<unknown> & { extra?: unknown };
		withExtraProperty.extra = undefined;
		let deep: Record<string, unknown> = {};
		const deepRoot = deep;
		for (let depth = 0; depth < 33; depth += 1) {
			const next: Record<string, unknown> = {};
			deep.next = next;
			deep = next;
		}

		for (const data of [
			"not-an-object" as never,
			[] as never,
			{ payload: "x".repeat(64 * 1024) },
			{ items: Array.from({ length: 2_049 }, () => null) },
			{ optional: undefined },
			{ value: Number.NaN },
			{ value: Number.POSITIVE_INFINITY },
			{ value: 1n },
			{ value: "\ud800" },
			{ ["\udfff"]: "value" },
			{ items: sparse },
			{ items: withExtraProperty },
			{ payload: withToJSON },
			deepRoot,
			circular,
		]) {
			await expect(
				sendExternalTransactionalEmail({
					client,
					templateId: 42,
					recipient: "trainer@example.com",
					data,
				}),
			).rejects.toMatchObject({ code: "invalid_message" });
		}
		for (const prototype of [Object.prototype, Array.prototype]) {
			const inheritedHookResult = (() => {
				Object.defineProperty(prototype, "toJSON", {
					configurable: true,
					value: () => ({ value: Number.NaN }),
				});
				try {
					return sendExternalTransactionalEmail({
						client,
						templateId: 42,
						recipient: "trainer@example.com",
					});
				} finally {
					Reflect.deleteProperty(prototype, "toJSON");
				}
			})();
			await expect(inheritedHookResult).rejects.toMatchObject({
				code: "invalid_message",
			});
		}
		const inheritedPrototype = Object.create(Object.prototype) as object;
		Object.defineProperty(inheritedPrototype, "toJSON", {
			configurable: true,
			value: () => ({ value: Number.NaN }),
		});
		const originalArrayPrototype = Object.getPrototypeOf(Array.prototype);
		const inheritedHookResult = (() => {
			Object.setPrototypeOf(Array.prototype, inheritedPrototype);
			try {
				return sendExternalTransactionalEmail({
					client,
					templateId: 42,
					recipient: "trainer@example.com",
				});
			} finally {
				Object.setPrototypeOf(Array.prototype, originalArrayPrototype);
			}
		})();
		await expect(inheritedHookResult).rejects.toMatchObject({
			code: "invalid_message",
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	test("projects remote failures to bounded errors without recipient data", async () => {
		const fetch = mockFetch(async () =>
			Response.json(
				{ error: "delivery failed for private@example.com" },
				{ status: 503 },
			),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const error = await sendExternalTransactionalEmail({
			client,
			templateId: 42,
			recipient: "private@example.com",
		}).catch((cause: unknown) => cause);

		expect(error).toBeInstanceOf(ListmonkRuntimeError);
		expect(error).toMatchObject({
			code: "request_failed",
			reason: "http_error",
			status: 503,
		});
		expect(String(error)).not.toContain("private@example.com");
	});

	test("rejects followed and URL-mismatched runtime responses", async () => {
		for (const responseIdentity of [
			{ redirected: true, url: "https://evil.example/api/tx" },
			{ redirected: false, url: "https://mail.example.com/api/other" },
		]) {
			const fetch = mockFetch(async () => {
				const response = Response.json({ data: true });
				Object.defineProperties(response, {
					redirected: { value: responseIdentity.redirected },
					url: { value: responseIdentity.url },
				});
				return response;
			});
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			});

			await expect(
				sendExternalTransactionalEmail({
					client,
					recipient: "trainer@example.com",
					templateId: 42,
				}),
			).rejects.toMatchObject({
				code: "request_failed",
				reason: "network_error",
			});
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	});

	test("rejects manual redirect responses without replaying the message", async () => {
		let capturedInit: RequestInit | undefined;
		const fetch = mockFetch(async (_request: Request, init?: RequestInit) => {
			capturedInit = init;
			return new Response(null, {
				headers: { Location: "https://evil.example/api/tx" },
				status: 307,
			});
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
			}),
		).rejects.toMatchObject({
			code: "request_failed",
			reason: "http_error",
			status: 307,
		});
		expect(capturedInit?.redirect).toBe("manual");
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("keeps the status of every visible redirect without the destination", async () => {
		for (const status of [300, 301, 302, 303, 304, 307, 308]) {
			let cancelled = false;
			const fetch = mockFetch(async () =>
				status === 304
					? new Response(null, { status })
					: new Response(
							new ReadableStream({
								cancel() {
									cancelled = true;
								},
								start(controller) {
									controller.enqueue(new TextEncoder().encode("moved"));
								},
							}),
							{ headers: { Location: "https://evil.example/api/tx" }, status },
						),
			);
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			});

			const error = await sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
			}).catch((cause: unknown) => cause);

			expect(error).toBeInstanceOf(ListmonkRuntimeError);
			expect(error).toMatchObject({
				code: "request_failed",
				reason: "http_error",
				status,
			});
			expect(String((error as Error).message)).not.toContain("evil.example");
			expect(cancelled).toBe(status !== 304);
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	});

	test("still treats an opaque redirect as a transport failure", async () => {
		const fetch = mockFetch(async () => {
			const response = Response.json({ data: true });
			Object.defineProperty(response, "type", { value: "opaqueredirect" });
			return response;
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			recipient: "trainer@example.com",
			templateId: 42,
		}).catch((cause: unknown) => cause);

		expect(error).toMatchObject({
			code: "request_failed",
			reason: "network_error",
		});
		expect((error as ListmonkRuntimeError).status).toBeUndefined();
	});

	test("rejects malformed UTF-8 in an acknowledgement and keeps the status", async () => {
		const prefix = new TextEncoder().encode('{"data":true,"note":"');
		for (const bytes of [
			new Uint8Array([...prefix, 0xff, 0x22, 0x7d]),
			// A lone continuation byte and an overlong encoding.
			new Uint8Array([...prefix, 0x80, 0x22, 0x7d]),
			new Uint8Array([...prefix, 0xc0, 0xaf, 0x22, 0x7d]),
			// A truncated final character after a complete document.
			new Uint8Array([...new TextEncoder().encode('{"data":true}'), 0xc3]),
		]) {
			const fetch = mockFetch(async () => new Response(bytes));
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			});
			await expect(
				sendExternalTransactionalEmail({
					client,
					recipient: "trainer@example.com",
					templateId: 42,
				}),
			).rejects.toMatchObject({
				code: "request_failed",
				reason: "response_parse_failed",
				status: 200,
			});
		}
	});

	test("accepts valid multibyte UTF-8 split across response chunks", async () => {
		const bytes = new TextEncoder().encode('{"data":true,"note":"é€😀"}');
		const start = bytes.indexOf(0xc3);
		const euro = bytes.indexOf(0xe2);
		const emoji = bytes.indexOf(0xf0);
		const fetch = mockFetch(
			async () =>
				new Response(
					new ReadableStream({
						start(controller) {
							for (const [from, to] of [
								[0, start + 1],
								[start + 1, euro + 1],
								[euro + 1, euro + 2],
								[euro + 2, emoji + 2],
								[emoji + 2, bytes.length],
							] as const) {
								controller.enqueue(bytes.slice(from, to));
							}
							controller.close();
						},
					}),
				),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
			}),
		).resolves.toEqual({ sent: true, status: 200 });
	});

	test("does not classify an HTTP error body as a local abort", async () => {
		for (const name of ["AbortError", "TimeoutError"]) {
			const fetch = mockFetch(async () =>
				Response.json({ name }, { status: 503 }),
			);
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			});

			await expect(
				sendExternalTransactionalEmail({
					client,
					templateId: 42,
					recipient: "trainer@example.com",
				}),
			).rejects.toMatchObject({
				code: "request_failed",
				reason: "http_error",
				status: 503,
			});
		}
	});

	test("preserves HTTP status when an error response body cannot be read", async () => {
		const fetch = mockFetch(
			async () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.error(new Error("private response body"));
						},
					}),
					{ status: 503 },
				),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			recipient: "private@example.com",
			templateId: 42,
		}).catch((cause: unknown) => cause);

		expect(error).toMatchObject({
			code: "request_failed",
			reason: "http_error",
			status: 503,
		});
		expect(String(error)).not.toContain("private response body");
	});

	test("redacts malformed successful response bodies", async () => {
		const fetch = mockFetch(async () =>
			new Response('{"data":"private@example.com"', {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			templateId: 42,
			recipient: "private@example.com",
		}).catch((cause: unknown) => cause);

		expect(error).toMatchObject({
			code: "request_failed",
			reason: "response_parse_failed",
			status: 200,
		});
		expect(String(error)).not.toContain("private@example.com");
		expect((error as Error).cause).toBeUndefined();
	});

	test("preserves HTTP status when a successful response body cannot be read", async () => {
		const fetch = mockFetch(
			async () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.error(new Error("private success body"));
						},
					}),
					{ status: 200 },
				),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			recipient: "private@example.com",
			templateId: 42,
		}).catch((cause: unknown) => cause);

		expect(error).toMatchObject({
			code: "request_failed",
			reason: "response_parse_failed",
			status: 200,
		});
		expect(String(error)).not.toContain("private success body");
	});

	test("bounds successful acknowledgement bodies before parsing", async () => {
		let cancelled = false;
		const chunk = new TextEncoder().encode("x".repeat(40_000));
		const fetch = mockFetch(
			async () =>
				new Response(
					new ReadableStream({
						cancel() {
							cancelled = true;
						},
						start(controller) {
							controller.enqueue(chunk);
							controller.enqueue(chunk);
						},
					}),
					{ status: 200 },
				),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			recipient: "private@example.com",
			templateId: 42,
		}).catch((cause: unknown) => cause);

		expect(error).toMatchObject({
			code: "request_failed",
			reason: "response_parse_failed",
			status: 200,
		});
		expect(cancelled).toBe(true);
	});

	test("distinguishes an abort without retrying the request", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const controller = new AbortController();
		controller.abort();

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ code: "aborted", reason: "aborted" });
		expect(fetch).not.toHaveBeenCalled();
	});

	test("stops when the caller signal changes before dispatch", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		let abortedReads = 0;
		const signal = {
			get aborted() {
				abortedReads += 1;
				return abortedReads >= 3;
			},
			addEventListener() {},
			removeEventListener() {},
		} as unknown as AbortSignal;

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				signal,
				templateId: 42,
			}),
		).rejects.toMatchObject({ code: "aborted", reason: "aborted" });
		expect(fetch).not.toHaveBeenCalled();
	});

	test("stops when signal subscription aborts synchronously", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const signal = {
			aborted: false,
			addEventListener(_type: string, listener: EventListener) {
				listener(new Event("abort"));
			},
			removeEventListener() {},
		} as unknown as AbortSignal;

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				signal,
				templateId: 42,
			}),
		).rejects.toMatchObject({ code: "aborted", reason: "aborted" });
		expect(fetch).not.toHaveBeenCalled();
	});

	test("preserves an abort that happens during fetch", async () => {
		const controller = new AbortController();
		const fetch = mockFetch(async () => {
			controller.abort();
			throw new DOMException("request aborted", "AbortError");
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				signal: controller.signal,
			}),
		).rejects.toMatchObject({ code: "aborted", reason: "aborted" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("classifies a caller TimeoutError signal as an abort", async () => {
		const controller = new AbortController();
		const callerTimeout = new DOMException("caller timeout", "TimeoutError");
		const fetch = mockFetch(async () => {
			controller.abort(callerTimeout);
			throw callerTimeout;
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				signal: controller.signal,
				templateId: 42,
			}),
		).rejects.toMatchObject({ code: "aborted", reason: "aborted" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("bounds an Error-like rejection with a throwing name accessor", async () => {
		const unsafeError = Object.defineProperty({}, "name", {
			get() {
				throw new Error("private accessor detail");
			},
		});
		const fetch = mockFetch(async () => {
			throw unsafeError;
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		const error = await sendExternalTransactionalEmail({
			client,
			recipient: "private@example.com",
			templateId: 42,
		}).catch((cause: unknown) => cause);

		expect(error).toBeInstanceOf(ListmonkRuntimeError);
		expect((error as ListmonkRuntimeError).code).toBe("request_failed");
		expect((error as ListmonkRuntimeError).reason).toBe("network_error");
		expect(String(error)).not.toContain("private accessor detail");
	});

	test("does not let signal cleanup replace an accepted send", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const signal = {
			aborted: false,
			addEventListener() {},
			removeEventListener() {
				throw new Error("private cleanup error");
			},
		} as unknown as AbortSignal;

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				signal,
				templateId: 42,
			}),
		).resolves.toEqual({ sent: true, status: 200 });
	});

	test("cleans up when body serialization fails synchronously", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});
		const controller = new AbortController();
		const removeListener = spyOn(controller.signal, "removeEventListener");

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				data: { payload: "x".repeat(65_500) },
				signal: controller.signal,
			}),
		).rejects.toMatchObject({
			code: "invalid_message",
		});
		expect(fetch).not.toHaveBeenCalled();
		expect(removeListener).toHaveBeenCalledTimes(1);
	});

	test("bounds requests with a defaultable timeout", async () => {
		const fetch = mockFetch(
			async (request: Request) =>
				new Promise<Response>((_resolve, reject) => {
					request.signal.addEventListener(
						"abort",
						() => reject(request.signal.reason),
						{ once: true },
					);
				}),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
				timeoutMs: 20,
			}),
		).rejects.toMatchObject({ code: "timed_out", reason: "timed_out" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("preserves a runtime timeout while reading a successful body", async () => {
		const fetch = mockFetch(
			async (request: Request) =>
				new Response(
					new ReadableStream({
						start(controller) {
							request.signal.addEventListener(
								"abort",
								() => controller.error(request.signal.reason),
								{ once: true },
							);
						},
					}),
					{ status: 200 },
				),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
				timeoutMs: 20,
			}),
		).rejects.toMatchObject({ code: "timed_out", reason: "timed_out" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("cancels a stalled successful body when its source ignores abort", async () => {
		let cancelled = false;
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled = true;
			},
		});
		const fetch = mockFetch(
			async () =>
				new Response(body, {
					status: 200,
				}),
		);
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
				timeoutMs: 20,
			}),
		).rejects.toMatchObject({ code: "timed_out", reason: "timed_out" });
		await Promise.resolve();
		expect(cancelled).toBe(true);
		expect(body.locked).toBe(false);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("enforces the runtime timeout when Fetch ignores its signal", async () => {
		const fetch = mockFetch(async () => {
			await new Promise((resolve) => setTimeout(resolve, 30));
			return Response.json({ data: true });
		});
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				recipient: "trainer@example.com",
				templateId: 42,
				timeoutMs: 20,
			}),
		).rejects.toMatchObject({ code: "timed_out", reason: "timed_out" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test(
		"returns when Fetch ignores its signal and never settles",
		async () => {
			const fetch = mockFetch(
				async () => new Promise<Response>(() => undefined),
			);
			const client = createListmonkRuntimeClient({
				baseUrl: "https://mail.example.com",
				username: "runtime",
				accessToken: "test-token",
				fetch,
			});

			await expect(
				sendExternalTransactionalEmail({
					client,
					recipient: "trainer@example.com",
					templateId: 42,
					timeoutMs: 20,
				}),
			).rejects.toMatchObject({ code: "timed_out", reason: "timed_out" });
			expect(fetch).toHaveBeenCalledTimes(1);
		},
		500,
	);

	test("treats a missing acknowledgement as a request failure", async () => {
		const fetch = mockFetch(async () => Response.json({}));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
			}),
		).rejects.toMatchObject({
			code: "request_failed",
			reason: "invalid_acknowledgement",
			status: 200,
		});
	});

	test("requires an explicit positive acknowledgement", async () => {
		const fetch = mockFetch(async () => Response.json({ data: false }));
		const client = createListmonkRuntimeClient({
			baseUrl: "https://mail.example.com",
			username: "runtime",
			accessToken: "test-token",
			fetch,
		});

		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: 42,
				recipient: "trainer@example.com",
			}),
		).rejects.toMatchObject({
			code: "delivery_rejected",
			reason: "negative_acknowledgement",
			status: 200,
		});
	});
});
