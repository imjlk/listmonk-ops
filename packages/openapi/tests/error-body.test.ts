import { describe, expect, test } from "bun:test";
import { createClient, transactWithSubscriber } from "../sdk";
import { mockFetch } from "./support/mock-fetch";

type FetchLike = typeof globalThis.fetch | (() => Promise<Response>);

// A handler without Bun's `fetch.preconnect` still needs to satisfy `typeof fetch`.
function makeClient(
	config: Omit<NonNullable<Parameters<typeof createClient>[0]>, "fetch"> & {
		fetch: FetchLike;
	},
) {
	const handler = config.fetch as (request: Request) => Promise<Response>;
	return createClient({
		...config,
		fetch: mockFetch(async (request) => handler(request)),
	});
}

function trackedBody(size: number, status = 503) {
	const state = { cancelled: false };
	const response = new Response(
		new ReadableStream<Uint8Array>({
			cancel() {
				state.cancelled = true;
			},
			start(controller) {
				controller.enqueue(new TextEncoder().encode("x".repeat(size)));
			},
		}),
		{ headers: { "Retry-After": "7" }, status },
	);
	return { response, state };
}

describe("generated SDK errorBody option", () => {
	test("keeps reading and returning error bodies by default", async () => {
		for (const config of [{}, { errorBody: "auto" as const }]) {
			const client = makeClient({
				baseUrl: "https://example.invalid/api",
				fetch: async () => new Response("x".repeat(65_537), { status: 503 }),
				...config,
			});
			const result = await transactWithSubscriber({
				client,
				body: { template_id: 1 },
				parseAs: "stream",
			});

			expect(result.response?.status).toBe(503);
			expect(result.response?.bodyUsed).toBe(true);
			expect(result.error).toBe("x".repeat(65_537));
		}
	});

	test("discards the error body and keeps the status", async () => {
		const { response, state } = trackedBody(65_537);
		const client = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch: async () => response,
		});
		const result = await transactWithSubscriber({
			client,
			body: { template_id: 1 },
			parseAs: "stream",
		});

		expect(result.response?.status).toBe(503);
		expect(result.response?.headers.get("Retry-After")).toBe("7");
		expect(result.response?.headers.has("Content-Length")).toBe(false);
		expect(result.error).toEqual({ status: 503 });
		expect(state.cancelled).toBe(true);
	});

	test("returns the status without waiting for a stalled error body", async () => {
		let cancelled = false;
		const client = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch: async () =>
				new Response(
					new ReadableStream({
						cancel() {
							cancelled = true;
							return new Promise<void>(() => undefined);
						},
					}),
					{ status: 502 },
				),
		});

		const result = await Promise.race([
			transactWithSubscriber({ client, body: { template_id: 1 } }),
			new Promise<"stalled">((resolve) => setTimeout(() => resolve("stalled"), 500)),
		]);

		expect(result).not.toBe("stalled");
		expect(result).toMatchObject({ error: { status: 502 } });
		expect(cancelled).toBe(true);
	});

	test("covers every non-success status, including bodyless 304", async () => {
		for (const status of [301, 304, 400, 404, 500]) {
			const client = makeClient({
				baseUrl: "https://example.invalid/api",
				errorBody: "discard",
				fetch: async () =>
					status === 304
						? new Response(null, { status })
						: new Response('{"message":"secret detail"}', { status }),
			});
			const result = await transactWithSubscriber({
				client,
				body: { template_id: 1 },
			});
			expect(result.response?.status).toBe(status);
			expect(result.error).toEqual({ status });
		}
	});

	test("never touches successful responses", async () => {
		const fetch = mockFetch(async () => Response.json({ data: true }));
		const client = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch,
		});
		const result = await transactWithSubscriber({
			client,
			body: { template_id: 1 },
		});
		expect(result.error).toBeUndefined();
		expect(result.data).toEqual({ data: true });
	});

	test("lets one request override the client setting in either direction", async () => {
		const fetch = mockFetch(async () => new Response("detail", { status: 500 }));
		const discarding = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch,
		});
		const keeping = makeClient({
			baseUrl: "https://example.invalid/api",
			fetch,
		});
		// A variable avoids the excess-property check for the request option.
		const keep = { client: discarding, body: { template_id: 1 }, errorBody: "auto" as const };
		const drop = { client: keeping, body: { template_id: 1 }, errorBody: "discard" as const };

		expect((await transactWithSubscriber(keep)).error).toBe("detail");
		expect((await transactWithSubscriber(drop)).error).toEqual({ status: 500 });
		expect((await transactWithSubscriber({ client: keeping, body: { template_id: 1 } })).error).toBe(
			"detail",
		);
	});

	test("keeps network failures and later interceptors working", async () => {
		const failing = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch: async () => {
				throw new TypeError("connection reset");
			},
		});
		const failure = await transactWithSubscriber({
			client: failing,
			body: { template_id: 1 },
		});
		expect(failure.response).toBeUndefined();
		expect(failure.error).toBeInstanceOf(TypeError);

		const seen: number[] = [];
		const client = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch: async () => new Response("detail", { status: 429 }),
		});
		client.interceptors.response.use((response) => {
			seen.push(response.status);
			return response;
		});
		const result = await transactWithSubscriber({ client, body: { template_id: 1 } });
		expect(seen).toEqual([429]);
		expect(result.error).toEqual({ status: 429 });
	});

	test("keeps the status when a later interceptor replaces the response", async () => {
		const client = makeClient({
			baseUrl: "https://example.invalid/api",
			errorBody: "discard",
			fetch: async () => new Response("detail", { status: 503 }),
		});
		client.interceptors.response.use((response) => response.clone());
		const result = await transactWithSubscriber({ client, body: { template_id: 1 } });
		expect(result.error).toEqual({ status: 503 });
	});

	test("does not hide a failure of a later interceptor", async () => {
		const failure = new Error("interceptor failed");
		for (const throwOnError of [false, true]) {
			const client = makeClient({
				baseUrl: "https://example.invalid/api",
				errorBody: "discard",
				fetch: async () => new Response("detail", { status: 503 }),
			});
			client.interceptors.response.use(() => {
				throw failure;
			});
			const outcome = await transactWithSubscriber({
				client,
				body: { template_id: 1 },
				throwOnError,
			}).then(
				(result) => ({ error: "error" in result ? result.error : undefined }),
				(error: unknown) => ({ error }),
			);
			expect(outcome.error).toBe(failure);
		}
	});

	test("rejects an unknown errorBody mode when the client is created", () => {
		expect(() => createClient({ errorBody: "drop" as never })).toThrow(
			'errorBody must be "auto" or "discard".',
		);
	});
});
