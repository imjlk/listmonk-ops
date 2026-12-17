import { describe, expect, test } from "bun:test";
import {
	createListmonkRuntimeClient,
	inspectSubscriberMembership,
	ListmonkRuntimeError,
	reconcileSubscriberMembership,
} from "@listmonk-ops/openapi/runtime";
import { buildTestName, createTestClient, TEST_CONFIG } from "../setup.js";
import { expectData } from "../support/api-result.js";

/** Test-only HTTPS-to-loopback bridge; production runtime still requires HTTPS. */
function runtimeClient(hooks: {
	before?: (request: Request) => Promise<void>;
	after?: (request: Request, response: Response) => Promise<Response>;
} = {}) {
	const local = new URL(TEST_CONFIG.baseUrl);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(
		local.hostname,
	)) throw new Error("Local stack required");
	return createListmonkRuntimeClient({
		baseUrl: "https://membership-runtime.example.test",
		username: TEST_CONFIG.username,
		accessToken: TEST_CONFIG.apiToken || TEST_CONFIG.password,
		fetch: Object.assign(async (input: RequestInfo | URL) => {
			const request = input instanceof Request ? input : new Request(input);
			const logical = new URL(request.url);
			if (logical.origin !== "https://membership-runtime.example.test") throw new Error("Unexpected runtime target");
			await hooks.before?.(request.clone());
			const url = `${TEST_CONFIG.baseUrl.replace(/\/$/, "")}${logical.pathname.slice("/api".length)}${logical.search}`;
			const response = await fetch(new Request(url, request));
			const wrapped = new Response(response.body, { status: response.status, headers: response.headers });
			return hooks.after ? hooks.after(request, wrapped) : wrapped;
		}, { preconnect() {} }),
	});
}

async function withFixture(
	optin: "single" | "double",
	run: (fixture: { api: ReturnType<typeof createTestClient>; email: string; targetId: number; otherId: number; subscriberId: number; cleanupIds: number[] }) => Promise<void>,
) {
	const api = createTestClient();
	const prefix = buildTestName("membership-runtime");
	const listIds: number[] = [];
	const cleanupIds: number[] = [];
	try {
		for (const suffix of ["target", "other"]) {
			const response = await api.list.create({
				body: { name: `${prefix}-${suffix}`, type: "private", optin },
			});
			if ("error" in response || !response.data.id) throw new Error(
				"List fixture failed",
			);
			listIds.push(response.data.id);
		}
		const email = `${prefix}@example.test`;
		const response = await api.subscriber.create({
			body: {
				email,
				name: "Shared account",
				status: "enabled",
				lists: [listIds[1]!],
				preconfirm_subscriptions: true,
				attribs: { other_app: "preserve" },
			},
		});
		if ("error" in response || !response.data.id) throw new Error(
			"Subscriber fixture failed",
		);
		cleanupIds.push(response.data.id);
		await run({
			api,
			email,
			targetId: listIds[0]!,
			otherId: listIds[1]!,
			subscriberId: response.data.id,
			cleanupIds,
		});
	} finally {
		for (const id of cleanupIds) await api.subscriber.delete({ path: { id } });
		for (const id of listIds) await api.list.delete({ path: { list_id: id } });
	}
}

describe("Subscriber membership runtime against Listmonk 6.2", () => {
	for (const optin of ["single", "double"] as const) {
		test(`preserves another application list and repeated add/remove jobs (${optin})`, async () => {
			await withFixture(optin, async ({ api, email, targetId, otherId, subscriberId }) => {
				const input = { client: runtimeClient(), email, ownedListId: targetId, eligible: true, consented: true };
				const first = await reconcileSubscriberMembership(input);
				expect(first.provider.membership).toBe("unconfirmed");
				expect(first.deliveryEligible).toBe(optin === "single");
				expect((await reconcileSubscriberMembership(input)).action).toBe("none");
				const removed = await reconcileSubscriberMembership({ ...input, eligible: false });
				expect(removed.action).toBe("unsubscribed");
				expect((await reconcileSubscriberMembership({ ...input, eligible: false })).action).toBe("none");
				const repeated = await reconcileSubscriberMembership(input);
				expect(repeated.provider.membership).toBe("unsubscribed");
				expect(repeated.deliveryEligible).toBe(false);
				const stored = expectData(await api.subscriber.getById({ path: { id: subscriberId } }), "Subscriber read");
				expect(stored.name).toBe("Shared account");
				expect(stored.attribs).toEqual({ other_app: "preserve" });
				expect(stored.lists?.find((list) => list.id === otherId)?.subscription_status).toBe("confirmed");
			});
		});
	}

	test("does not restore a concurrent unsubscribe between lookup and add", async () => {
		await withFixture("single", async ({ api, email, targetId, otherId, subscriberId }) => {
			let injected = false;
			const client = runtimeClient({ before: async (request) => {
				if (request.method !== "PUT" || injected) return;
				injected = true;
				const body = await request.json() as Record<string, unknown>;
				expect(body).not.toHaveProperty("status");
				for (const action of ["add", "unsubscribe"] as const) {
					const response = await api.subscriber.manageLists({ body: { ids: [subscriberId], target_list_ids: [targetId], action } });
					expect(expectData(response, `Concurrent ${action}`)).toBe(true);
				}
			} });
			const result = await reconcileSubscriberMembership({ client, email, ownedListId: targetId, eligible: true, consented: true });
			expect(injected).toBe(true);
			expect(result.provider.membership).toBe("unsubscribed");
			expect(result.deliveryEligible).toBe(false);
			const stored = expectData(await api.subscriber.getById({ path: { id: subscriberId } }), "Subscriber read");
			expect(stored.lists?.find((list) => list.id === otherId)?.subscription_status).toBe("confirmed");
		});
	});

	test("preserves pre-existing global blocklisting", async () => {
		await withFixture("single", async ({ api, email, targetId, subscriberId }) => {
			await api.subscriber.patch({ path: { id: subscriberId }, body: { status: "blocklisted" } });
			const result = await reconcileSubscriberMembership({ client: runtimeClient(), email, ownedListId: targetId, eligible: true, consented: true });
			expect(result.provider.subscriber).toBe("blocklisted");
			expect(result.provider.membership).toBe("absent");
			expect(result.action).toBe("none");
		});
	});

	test("re-resolves a cached subscriber ID after an email change", async () => {
		await withFixture("single", async ({ api, email, targetId, otherId, subscriberId, cleanupIds }) => {
			// A changed address keeps the managed prefix at the start, so the sweep
			// in setup.ts finds it if a run stops before the fixture's `finally`.
			const changedEmail = `${buildTestName("membership-runtime-changed")}@example.test`;
			await api.subscriber.patch({ path: { id: subscriberId }, body: { email: changedEmail } });
			const result = await reconcileSubscriberMembership({ client: runtimeClient(), email, ownedListId: targetId, cachedSubscriberId: subscriberId, eligible: true, consented: true });
			if (result.subscriberId) cleanupIds.push(result.subscriberId);
			expect(result.subscriberId).not.toBe(subscriberId);
			expect(result.subscriberCreated).toBe(true);
			const previous = expectData(await api.subscriber.getById({ path: { id: subscriberId } }), "Subscriber read");
			expect(previous.email).toBe(changedEmail);
			expect(previous.lists?.map((list) => list.id)).toEqual([otherId]);
		});
	});

	test("resolves an apostrophe-containing email as one exact SQL literal", async () => {
		await withFixture("single", async ({ api, email, targetId, subscriberId }) => {
			const quoted = `${buildTestName("membership-runtime")}-o'neil@example.test`;
			await api.subscriber.patch({ path: { id: subscriberId }, body: { email: quoted } });
			const result = await reconcileSubscriberMembership({ client: runtimeClient(), email: quoted, ownedListId: targetId, eligible: true, consented: true });
			expect(result.subscriberId).toBe(subscriberId);
			expect(result.subscriberCreated).toBe(false);
		});
	});

	test("fails closed on negative acknowledgements and unreadable provider responses", async () => {
		await withFixture("single", async ({ email, targetId }) => {
			for (const scenario of ["negative", "malformed", "oversized"] as const) {
				const client = runtimeClient({ after: async (request, response) => {
					if (scenario === "negative" && request.method === "PUT") {
						await response.body?.cancel();
							return Response.json({ data: false });
					}
					if (scenario !== "negative" && new URL(request.url).pathname.startsWith("/api/lists/")) {
						await response.body?.cancel();
							return new Response(scenario === "malformed" ? "{" : " ".repeat(65 * 1024));
					}
					return response;
				} });
				try {
					await reconcileSubscriberMembership({ client, email, ownedListId: targetId, eligible: true, consented: true });
					throw new Error("Expected fail-closed result");
				} catch (error) {
					expect(error).toBeInstanceOf(ListmonkRuntimeError);
					expect((error as ListmonkRuntimeError).code).toBe(scenario === "negative" ? "membership_rejected" : "provider_state_unknown");
					expect(String(error)).not.toContain(email);
				}
			}
		});
	});
});

describe("Subscriber membership inspection against Listmonk 6.2", () => {
	function recordingClient(methods: string[]) {
		return runtimeClient({ before: async (request) => { methods.push(request.method); } });
	}

	for (const optin of ["single", "double"] as const) {
		test(`reads absent, unconfirmed, unsubscribed and blocklisted states without writes (${optin})`, async () => {
			await withFixture(optin, async ({ api, email, targetId, otherId, subscriberId }) => {
				const methods: string[] = [];
				const client = recordingClient(methods);
				const absentEmail = `absent-${email}`;
				const absent = await inspectSubscriberMembership({ client, email: absentEmail, ownedListId: targetId });
				expect(absent).toEqual({ subscriberId: null, listId: targetId, provider: { subscriber: "absent", membership: "absent", optIn: optin } });
				expect((await inspectSubscriberMembership({ client, email: absentEmail, ownedListId: targetId })).subscriberId).toBeNull();

				const missing = await inspectSubscriberMembership({ client, email, ownedListId: targetId, cachedSubscriberId: subscriberId });
				expect(missing).toEqual({ subscriberId, listId: targetId, provider: { subscriber: "enabled", membership: "absent", optIn: optin } });

				expect(expectData(await api.subscriber.manageLists({ body: { ids: [subscriberId], target_list_ids: [targetId], action: "add" } }), "List add")).toBe(true);
				const pending = await inspectSubscriberMembership({ client, email, ownedListId: targetId });
				expect(pending.provider).toEqual({ subscriber: "enabled", membership: "unconfirmed", optIn: optin });

				expect(expectData(await api.subscriber.manageLists({ body: { ids: [subscriberId], target_list_ids: [targetId], action: "unsubscribe" } }), "List unsubscribe")).toBe(true);
				const before = expectData(await api.subscriber.getById({ path: { id: subscriberId } }), "Subscriber read");
				const optedOut = await inspectSubscriberMembership({ client, email, ownedListId: targetId });
				expect(optedOut.provider.membership).toBe("unsubscribed");

				await api.subscriber.patch({ path: { id: subscriberId }, body: { status: "blocklisted" } });
				const blocked = await inspectSubscriberMembership({ client, email, ownedListId: otherId });
				expect(blocked.provider.subscriber).toBe("blocklisted");

				expect(methods.length).toBeGreaterThan(0);
				expect(methods.every((method) => method === "GET")).toBe(true);
				const after = expectData(await api.subscriber.getById({ path: { id: subscriberId } }), "Subscriber read");
				expect(after.name).toBe(before.name);
				expect(after.attribs).toEqual(before.attribs);
				expect(after.lists?.find((list) => list.id === targetId)?.subscription_status).toBe("unsubscribed");
			});
		});
	}

	test("falls back from a stale cached ID and fails closed on malformed reads", async () => {
		await withFixture("single", async ({ api, email, targetId, subscriberId }) => {
			await api.subscriber.patch({ path: { id: subscriberId }, body: { email: `${buildTestName("membership-runtime-changed")}@example.test` } });
			const stale = await inspectSubscriberMembership({ client: runtimeClient(), email, ownedListId: targetId, cachedSubscriberId: subscriberId });
			expect(stale.subscriberId).toBeNull();
			expect(stale.provider.subscriber).toBe("absent");

			const client = runtimeClient({ after: async (request, response) => {
				if (new URL(request.url).pathname === "/api/subscribers") {
					await response.body?.cancel();
					return new Response("{");
				}
				return response;
			} });
			try {
				await inspectSubscriberMembership({ client, email, ownedListId: targetId });
				throw new Error("Expected fail-closed result");
			} catch (error) {
				expect(error).toBeInstanceOf(ListmonkRuntimeError);
				expect((error as ListmonkRuntimeError).code).toBe("provider_state_unknown");
				expect(String(error)).not.toContain(email);
			}
		});
	});
});
