import { describe, expect, test } from "bun:test";
import {
	createListmonkRuntimeClient,
	type ExternalTransactionalEmailCompletion,
	ListmonkRuntimeError,
	reconcileSubscriberMembership,
	sendExternalTransactionalEmail,
} from "../runtime";
import { mockFetch } from "./support/mock-fetch";

const BASE_URL = "https://mail.example.com";

function runtimeClient(handler: (request: Request) => Promise<Response>) {
	const fetch = mockFetch(handler);
	const client = createListmonkRuntimeClient({
		baseUrl: BASE_URL,
		username: "runtime",
		accessToken: "test-token",
		fetch,
	});
	return { client, fetch };
}

async function failure(promise: Promise<unknown>): Promise<ListmonkRuntimeError> {
	const error = await promise.then(
		() => undefined,
		(cause: unknown) => cause,
	);
	expect(error).toBeInstanceOf(ListmonkRuntimeError);
	return error as ListmonkRuntimeError;
}

const message = { recipient: "reader@example.com", templateId: 42 };

describe("transactional send outcome", () => {
	test("reports not_started when the caller signal was already aborted", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const controller = new AbortController();
		controller.abort();
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, signal: controller.signal }),
		);
		expect(error).toMatchObject({ code: "aborted", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("reports not_started when the signal aborts during setup", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const controller = new AbortController();
		let reads = 0;
		const signal = new Proxy(controller.signal, {
			get(target, property) {
				if (property === "aborted") {
					reads += 1;
					// Report "not aborted" to the first checks, then abort while the
					// helper is still preparing the request.
					if (reads === 2) controller.abort();
				}
				const value = Reflect.get(target, property, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, signal }),
		);
		expect(error.code).toBe("aborted");
		expect(error.sendOutcome).toBe("not_started");
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("reports not_started for invalid input", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, templateId: 0 }),
		);
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("reports unknown when the caller aborts inside Fetch", async () => {
		const controller = new AbortController();
		const { client, fetch } = runtimeClient(
			(request) =>
				new Promise((_resolve, reject) => {
					request.signal.addEventListener("abort", () => reject(request.signal.reason));
					controller.abort();
				}),
		);
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, signal: controller.signal }),
		);
		expect(error).toMatchObject({ code: "aborted", sendOutcome: "unknown" });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	test("reports unknown for every ambiguous failure after Fetch started", async () => {
		const cases: [() => Promise<Response>, Record<string, unknown>][] = [
			[() => new Promise<Response>(() => undefined), { code: "timed_out" }],
			[async () => { throw new TypeError("reset"); }, { reason: "network_error" }],
			[async () => new Response("{", { status: 200 }), { reason: "response_parse_failed", status: 200 }],
			[async () => Response.json({}), { reason: "invalid_acknowledgement", status: 200 }],
			[async () => new Response(null, { status: 503 }), { reason: "http_error", status: 503 }],
			[async () => new Response(null, { status: 400 }), { reason: "http_error", status: 400 }],
		];
		for (const [respond, expected] of cases) {
			const { client, fetch } = runtimeClient(respond);
			const error = await failure(
				sendExternalTransactionalEmail({ client, ...message, timeoutMs: 20 }),
			);
			expect(error).toMatchObject({ ...expected, sendOutcome: "unknown" });
			expect(fetch).toHaveBeenCalledTimes(1);
		}
	});

	test("reports rejected for an explicit negative acknowledgement", async () => {
		const { client } = runtimeClient(async () => Response.json({ data: false }));
		const error = await failure(sendExternalTransactionalEmail({ client, ...message }));
		expect(error).toMatchObject({
			code: "delivery_rejected",
			reason: "negative_acknowledgement",
			sendOutcome: "rejected",
			status: 200,
		});
	});

	test("keeps the success result shape", async () => {
		const { client } = runtimeClient(async () => Response.json({ data: true }));
		const result = await sendExternalTransactionalEmail({ client, ...message });
		expect(result).toEqual({ sent: true, status: 200 });
		expect(Object.keys(result).sort()).toEqual(["sent", "status"]);
	});

	test("keeps concurrent sends on one client independent", async () => {
		const controller = new AbortController();
		const { client, fetch } = runtimeClient(async (request) => {
			const body = (await request.json()) as { template_id: number };
			if (body.template_id === 1) return Response.json({ data: false });
			if (body.template_id === 2) return Response.json({ data: true });
			return new Response(null, { status: 502 });
		});
		controller.abort();
		const [rejected, sent, failed, notStarted] = await Promise.allSettled([
			sendExternalTransactionalEmail({ client, ...message, templateId: 1 }),
			sendExternalTransactionalEmail({ client, ...message, templateId: 2 }),
			sendExternalTransactionalEmail({ client, ...message, templateId: 3 }),
			sendExternalTransactionalEmail({ client, ...message, templateId: 4, signal: controller.signal }),
		]);
		expect(rejected).toMatchObject({ reason: { sendOutcome: "rejected" } });
		expect(sent).toMatchObject({ value: { sent: true } });
		expect(failed).toMatchObject({ reason: { sendOutcome: "unknown", status: 502 } });
		expect(notStarted).toMatchObject({ reason: { sendOutcome: "not_started" } });
		expect(fetch).toHaveBeenCalledTimes(3);
	});

	test("never starts a late request after a timeout during setup", async () => {
		let calls = 0;
		const { client } = runtimeClient(async () => {
			calls += 1;
			return Response.json({ data: true });
		});
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, timeoutMs: 1, data: { pad: "x".repeat(10) } }),
		).catch(() => undefined);
		await new Promise((resolve) => setTimeout(resolve, 20));
		if (error?.sendOutcome === "not_started") expect(calls).toBe(0);
		else expect(calls).toBe(1);
	});

	test("does not put a send outcome on membership errors", async () => {
		const { client } = runtimeClient(async () => new Response(null, { status: 403 }));
		const error = await failure(
			reconcileSubscriberMembership({
				client,
				email: "reader@example.com",
				ownedListId: 2,
				eligible: true,
				consented: true,
			}),
		);
		expect(error.code).toBe("request_failed");
		expect(error.sendOutcome).toBeUndefined();
	});
});

describe("transactional completion hook", () => {
	function recorder() {
		const completions: ExternalTransactionalEmailCompletion[] = [];
		return {
			completions,
			onComplete(completion: ExternalTransactionalEmailCompletion) {
				completions.push(completion);
			},
		};
	}

	test("reports an accepted send with a valid request ID", async () => {
		const { client } = runtimeClient(async () =>
			Response.json({ data: true }, { headers: { "X-Request-ID": "req_01.ABC-9" } }),
		);
		const { completions, onComplete } = recorder();
		await sendExternalTransactionalEmail({ client, ...message, onComplete });
		expect(completions).toHaveLength(1);
		expect(completions[0]).toMatchObject({ code: "accepted", status: 200, requestId: "req_01.ABC-9" });
		expect(completions[0]?.elapsedMs).toBeGreaterThanOrEqual(0);
		expect(Object.keys(completions[0] ?? {}).sort()).toEqual([
			"code",
			"elapsedMs",
			"requestId",
			"status",
		]);
	});

	test("emits once for each kind of failure", async () => {
		const cases: [() => Promise<Response>, Record<string, unknown>][] = [
			[async () => Response.json({ data: false }), { code: "delivery_rejected", sendOutcome: "rejected", status: 200 }],
			[async () => new Response(null, { status: 500, headers: { "X-Request-ID": "abc" } }), { code: "request_failed", sendOutcome: "unknown", status: 500, requestId: "abc" }],
			[async () => new Response("{", { status: 200 }), { code: "request_failed", sendOutcome: "unknown", status: 200 }],
			[() => new Promise<Response>(() => undefined), { code: "timed_out", sendOutcome: "unknown" }],
		];
		for (const [respond, expected] of cases) {
			const { client } = runtimeClient(respond);
			const { completions, onComplete } = recorder();
			await failure(sendExternalTransactionalEmail({ client, ...message, onComplete, timeoutMs: 20 }));
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(completions).toHaveLength(1);
			expect(completions[0]).toMatchObject(expected);
		}
	});

	test("reports a timeout while reading the body once, even if Fetch settles late", async () => {
		let release: (() => void) | undefined;
		const { client } = runtimeClient(
			async () =>
				new Response(
					new ReadableStream({
						start(controller) {
							release = () => {
								try {
									controller.enqueue(new TextEncoder().encode('{"data":true}'));
									controller.close();
								} catch {}
							};
						},
					}),
				),
		);
		const { completions, onComplete } = recorder();
		const error = await failure(sendExternalTransactionalEmail({ client, ...message, onComplete, timeoutMs: 20 }));
		release?.();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(error.code).toBe("timed_out");
		expect(completions).toHaveLength(1);
		expect(completions[0]).toMatchObject({ code: "timed_out", sendOutcome: "unknown", status: 200 });
		expect(error.status).toBeUndefined();
	});

	test("reports the received status and request ID when the body stalls", async () => {
		const { client } = runtimeClient(
			async () =>
				new Response(new ReadableStream({ start() {} }), {
					headers: { "X-Request-ID": "req-1" },
				}),
		);
		const { completions, onComplete } = recorder();
		await failure(sendExternalTransactionalEmail({ client, ...message, onComplete, timeoutMs: 20 }));
		expect(completions).toEqual([
			expect.objectContaining({ code: "timed_out", status: 200, requestId: "req-1", sendOutcome: "unknown" }),
		]);
	});

	test("ignores unsafe or redirected request IDs", async () => {
		for (const [response, expected] of [
			[Response.json({ data: true }, { headers: { "X-Request-ID": "reader@example.com" } }), undefined],
			[Response.json({ data: true }, { headers: { "X-Request-ID": "x".repeat(129) } }), undefined],
			[Response.json({ data: true }, { headers: { "X-Request-ID": "has space" } }), undefined],
			[Response.json({ data: true }, { headers: { "X-Request-ID": "https://a/b" } }), undefined],
			[new Response(null, { status: 302, headers: { "X-Request-ID": "redirected" } }), undefined],
			[Response.json({ data: true }, { headers: { "X-Request-ID": "x".repeat(128) } }), "x".repeat(128)],
		] as const) {
			const { client } = runtimeClient(async () => response.clone());
			const { completions, onComplete } = recorder();
			await sendExternalTransactionalEmail({ client, ...message, onComplete }).catch(() => undefined);
			expect(completions).toHaveLength(1);
			expect(completions[0]?.requestId).toBe(expected);
		}
		const followed = Response.json({ data: true }, { headers: { "X-Request-ID": "followed" } });
		Object.defineProperties(followed, {
			redirected: { value: true },
			url: { value: "https://other.example/api/tx" },
		});
		const { client } = runtimeClient(async () => followed);
		const { completions, onComplete } = recorder();
		await failure(sendExternalTransactionalEmail({ client, ...message, onComplete }));
		expect(completions[0]?.requestId).toBeUndefined();
	});

	test("never exposes message content, credentials or URLs", async () => {
		const { client } = runtimeClient(async () =>
			Response.json({ data: true, message: "reader@example.com" }, { status: 500 }),
		);
		const { completions, onComplete } = recorder();
		await failure(
			sendExternalTransactionalEmail({ client, ...message, subject: "secret subject", data: { code: "1234" }, onComplete }),
		);
		const serialized = JSON.stringify(completions);
		for (const fragment of ["reader@example.com", "secret subject", "1234", "test-token", "mail.example.com"]) {
			expect(serialized).not.toContain(fragment);
		}
	});

	test("cannot change, delay or repeat the send", async () => {
		for (const onComplete of [
			() => {
				throw new Error("callback failed");
			},
			() => Promise.reject(new Error("callback rejected")),
			() => new Promise(() => undefined),
		]) {
			const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
			const result = await Promise.race([
				sendExternalTransactionalEmail({ client, ...message, onComplete }),
				new Promise((resolve) => setTimeout(() => resolve("stalled"), 200)),
			]);
			expect(result).toEqual({ sent: true, status: 200 });
			expect(fetch).toHaveBeenCalledTimes(1);
		}
		const { client } = runtimeClient(async () => new Response(null, { status: 503 }));
		const error = await failure(
			sendExternalTransactionalEmail({
				client,
				...message,
				onComplete: () => {
					throw new Error("callback failed");
				},
			}),
		);
		expect(error).toMatchObject({ status: 503, sendOutcome: "unknown" });
		expect(error.message).not.toContain("callback");
	});

	test("isolates completions of concurrent sends on one client", async () => {
		const { client } = runtimeClient(async (request) => {
			const body = (await request.json()) as { template_id: number };
			return Response.json(
				{ data: body.template_id % 2 === 0 },
				{ headers: { "X-Request-ID": `req-${body.template_id}` } },
			);
		});
		const seen = new Map<number, ExternalTransactionalEmailCompletion[]>();
		await Promise.allSettled(
			[1, 2, 3, 4].map((templateId) =>
				sendExternalTransactionalEmail({
					client,
					...message,
					templateId,
					onComplete(completion) {
						seen.set(templateId, [...(seen.get(templateId) ?? []), completion]);
					},
				}),
			),
		);
		for (const templateId of [1, 2, 3, 4]) {
			expect(seen.get(templateId)).toHaveLength(1);
			expect(seen.get(templateId)?.[0]).toMatchObject({
				code: templateId % 2 === 0 ? "accepted" : "delivery_rejected",
				requestId: `req-${templateId}`,
			});
		}
	});

	test("rejects a non-function callback before Fetch", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, onComplete: "log" as never }),
		);
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});
});

describe("transactional cancellation message", () => {
	test("does not say delivery is unknown when the signal was already aborted", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const error = await failure(
			sendExternalTransactionalEmail({
				client,
				...message,
				signal: AbortSignal.abort("secret-abort-reason"),
			}),
		);
		expect(error).toMatchObject({ code: "aborted", sendOutcome: "not_started" });
		expect(error.message.toLowerCase()).not.toContain("unknown");
		expect(error.message).not.toContain("secret-abort-reason");
		expect(error.message).not.toContain(message.recipient);
		expect(error.message).not.toContain(BASE_URL);
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("does not say delivery is unknown when the signal aborts during setup", async () => {
		const { client, fetch } = runtimeClient(async () => Response.json({ data: true }));
		const controller = new AbortController();
		let reads = 0;
		const signal = new Proxy(controller.signal, {
			get(target, property) {
				if (property === "aborted") {
					reads += 1;
					if (reads === 2) controller.abort("setup-abort-reason");
				}
				const value = Reflect.get(target, property, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, signal }),
		);
		expect(error.code).toBe("aborted");
		expect(error.sendOutcome).toBe("not_started");
		expect(error.message.toLowerCase()).not.toContain("unknown");
		expect(error.message).not.toContain("setup-abort-reason");
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("still reports unknown delivery when the caller aborts inside Fetch", async () => {
		const controller = new AbortController();
		const { client, fetch } = runtimeClient(
			(request) =>
				new Promise((_resolve, reject) => {
					request.signal.addEventListener("abort", () => reject(request.signal.reason));
					controller.abort("mid-flight-reason");
				}),
		);
		const error = await failure(
			sendExternalTransactionalEmail({ client, ...message, signal: controller.signal }),
		);
		expect(error).toMatchObject({ code: "aborted", sendOutcome: "unknown" });
		expect(error.message).toContain("delivery is unknown");
		expect(error.message.toLowerCase()).not.toContain("withheld");
		expect(error.message.toLowerCase()).not.toContain("not sent");
		expect(error.message).not.toContain("mid-flight-reason");
		expect(error.message).not.toContain(message.recipient);
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});
