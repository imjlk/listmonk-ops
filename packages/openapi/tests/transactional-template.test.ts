import { describe, expect, test } from "bun:test";
import {
	createListmonkRuntimeClient,
	defineTransactionalTemplate,
	type ExternalTransactionalEmailCompletion,
	ListmonkRuntimeError,
} from "../runtime";
import { mockFetch } from "./support/mock-fetch";

function setup() {
	const bodies: unknown[] = [];
	const fetch = mockFetch(async (request: Request) => {
		bodies.push(await request.json());
		return Response.json({ data: true });
	});
	const client = createListmonkRuntimeClient({
		baseUrl: "https://mail.example.com",
		username: "runtime",
		accessToken: "test-token",
		fetch,
	});
	return { bodies, client, fetch };
}

const isCode = (data: Record<string, unknown>): data is { code: string } =>
	typeof data.code === "string" && data.code.length > 0;

describe("defineTransactionalTemplate", () => {
	test("sends validated data with the bound template ID", async () => {
		const { bodies, client } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		await expect(
			sendCode({ client, recipient: "reader@example.com", data: { code: "1234" } }),
		).resolves.toEqual({ sent: true, status: 200 });
		expect(bodies).toEqual([
			{
				template_id: 42,
				subscriber_mode: "external",
				subscriber_emails: ["reader@example.com"],
				data: { code: "1234" },
			},
		]);
	});

	test("rejects invalid data and throwing validators before Fetch without leaking values", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		const throwing = defineTransactionalTemplate({
			templateId: 42,
			validate: (data: Record<string, unknown>): data is { code: string } => {
				throw new Error(`bad code ${String(data.token)}`);
			},
		});
		for (const [send, data] of [
			[sendCode, { token: "secret-1234" }],
			[sendCode, { code: 1234 }],
			[sendCode, undefined],
			[sendCode, null],
			[throwing, { token: "secret-1234" }],
		] as const) {
			const error = await send({
				client,
				recipient: "reader@example.com",
				data: data as never,
			}).catch((cause: unknown) => cause);
			expect(error).toBeInstanceOf(ListmonkRuntimeError);
			expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
			expect(String((error as Error).message)).not.toContain("secret");
			expect(String((error as Error).message)).not.toContain("bad code");
		}
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("rejects a per-call template ID from JavaScript", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		const error = await sendCode({
			client,
			recipient: "reader@example.com",
			data: { code: "1234" },
			templateId: 7 as never,
		}).catch((cause: unknown) => cause);
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("cannot be fooled by values that change between reads", async () => {
		const { bodies, client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		let accessorReads = 0;
		const accessor = {
			get code() {
				accessorReads += 1;
				return accessorReads === 1 ? "1234" : "";
			},
		};
		// Accessor properties are rejected outright, as for every send.
		await expect(
			sendCode({ client, recipient: "reader@example.com", data: accessor }),
		).rejects.toMatchObject({ code: "invalid_message" });
		expect(fetch).toHaveBeenCalledTimes(0);

		let proxyReads = 0;
		const proxy = new Proxy({ code: "1234" } as { code: string }, {
			get(target, property, receiver) {
				if (property === "code") {
					proxyReads += 1;
					return proxyReads === 1 ? "1234" : "";
				}
				return Reflect.get(target, property, receiver);
			},
		});
		const outcome = await sendCode({ client, recipient: "reader@example.com", data: proxy }).catch(
			(cause: unknown) => cause,
		);
		if (outcome instanceof ListmonkRuntimeError) {
			expect(outcome.code).toBe("invalid_message");
			expect(bodies).toHaveLength(0);
		} else {
			// Whatever the guard saw is exactly what was sent.
			expect(bodies).toEqual([expect.objectContaining({ data: { code: "1234" } })]);
		}
	});

	test("keeps the standard data checks when the validator accepts everything", async () => {
		const { client, fetch } = setup();
		const anything = defineTransactionalTemplate({
			templateId: 42,
			validate: (data: Record<string, unknown>): data is Record<string, unknown> => true,
		});
		for (const data of [
			{ fn: () => 1 },
			{ big: "x".repeat(70 * 1024) },
			{ nested: JSON.parse("[".repeat(40) + "]".repeat(40)) },
		]) {
			await expect(
				anything({ client, recipient: "reader@example.com", data }),
			).rejects.toMatchObject({ code: "invalid_message" });
		}
		const mutating = defineTransactionalTemplate({
			templateId: 42,
			validate: (data: Record<string, unknown>): data is Record<string, unknown> => {
				data.added = () => undefined;
				return true;
			},
		});
		await expect(
			mutating({ client, recipient: "reader@example.com", data: { ok: true } }),
		).rejects.toMatchObject({ code: "invalid_message" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("rejects an invalid definition", () => {
		for (const definition of [
			{ templateId: 0, validate: isCode },
			{ templateId: 1.5, validate: isCode },
			{ templateId: 42, validate: "isCode" },
			null,
		]) {
			expect(() => defineTransactionalTemplate(definition as never)).toThrow(ListmonkRuntimeError);
		}
	});
	test("calls onComplete once when a bound sender rejects a template ID override", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		const completions: ExternalTransactionalEmailCompletion[] = [];
		const error = await sendCode({
			client,
			recipient: "reader@example.com",
			data: { code: "1234" },
			templateId: 7 as never,
			onComplete(completion) {
				completions.push(completion);
			},
		}).catch((cause: unknown) => cause);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(completions).toHaveLength(1);
		expect(completions[0]).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("keeps the template ID override error when onComplete throws", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		let calls = 0;
		const error = await sendCode({
			client,
			recipient: "reader@example.com",
			data: { code: "1234" },
			templateId: 7 as never,
			onComplete() {
				calls += 1;
				throw new Error("callback failed");
			},
		}).catch((cause: unknown) => cause);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(error).toBeInstanceOf(ListmonkRuntimeError);
		expect(error).toMatchObject({
			code: "invalid_message",
			sendOutcome: "not_started",
			message: "Transactional template ID is bound by the template definition.",
		});
		expect(calls).toBe(1);
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("keeps the template ID override error when onComplete rejects", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		let calls = 0;
		const error = await sendCode({
			client,
			recipient: "reader@example.com",
			data: { code: "1234" },
			templateId: 7 as never,
			onComplete: async () => {
				calls += 1;
				throw new Error("callback rejected");
			},
		}).catch((cause: unknown) => cause);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(calls).toBe(1);
		expect(fetch).toHaveBeenCalledTimes(0);
	});

	test("does not call a non-function onComplete on a template ID override", async () => {
		const { client, fetch } = setup();
		const sendCode = defineTransactionalTemplate({ templateId: 42, validate: isCode });
		const error = await sendCode({
			client,
			recipient: "reader@example.com",
			data: { code: "1234" },
			templateId: 7 as never,
			onComplete: "nope" as never,
		}).catch((cause: unknown) => cause);
		expect(error).toMatchObject({ code: "invalid_message", sendOutcome: "not_started" });
		expect(fetch).toHaveBeenCalledTimes(0);
	});
});
