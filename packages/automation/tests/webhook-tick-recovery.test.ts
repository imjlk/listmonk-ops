import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createOutboundWebhookEndpoint,
	dispatchOutboundWebhooks,
	enqueueOperationLifecycleEvent,
	type OutboundWebhookMutationOptions,
	WebhookDispatchFailureError,
} from "../src/outbound-webhooks";
import { executeWebhookDispatchOperation } from "../src/webhook-operations";
import { fetchStub } from "./support/fetch-stub";

const directories: string[] = [];

async function createStorePath(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "listmonk-ops-webhooks-"));
	directories.push(directory);
	return join(directory, "webhooks.json");
}

async function createHookEndpoint(path: string): Promise<string> {
	const endpoint = await createOutboundWebhookEndpoint(
		{
			name: "recovery",
			url: "https://8.8.8.8/hook",
			secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_RECOVERY",
			eventFilters: ["operation.*"],
		},
		{ path },
	);
	return endpoint.id;
}

async function enqueueDueDeliveries(
	path: string,
	count: number,
): Promise<string[]> {
	const ids: string[] = [];
	// The lifecycle helper forwards these options to
	// enqueueOutboundWebhookEvent, which schedules each delivery at `now`.
	const options: OutboundWebhookMutationOptions = {
		path,
		now: new Date("2026-08-01T09:00:00.000Z"),
	};
	for (let index = 0; index < count; index += 1) {
		const event = await enqueueOperationLifecycleEvent(
			{
				executionId: `exec-${index}-${Math.random().toString(36).slice(2, 8)}`,
				surface: "cli",
				operationId: `lists.list`,
				event: "succeeded",
				confirmationRequired: false,
				confirmed: false,
				dryRun: false,
				at: new Date("2026-08-01T09:00:00.000Z").toISOString(),
			},
			options,
		);
		ids.push(...event.deliveryIds);
	}
	return ids;
}

const okFetcher = fetchStub(async () => new Response("ok", { status: 200 }));
const refusedFetcher = fetchStub(async () => {
	throw new Error("connection refused");
});

describe("webhook tick echoed-set recovery", () => {
	afterEach(async () => {
		await Promise.all(
			directories.splice(0).map((directory) =>
				rm(directory, { recursive: true, force: true }),
			),
		);
	});

	test("echoes exact claim positions and converges a retried recovery", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		await enqueueDueDeliveries(path, 2);
		const now = new Date("2026-08-01T09:00:05.000Z");

		const first = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: okFetcher,
			resolveSecret: () => "whsec",
		});
		expect(first.claimed).toBe(2);
		expect(first.claimSteps).toHaveLength(2);
		for (const step of first.claimSteps) {
			expect(step.attemptCount).toBe(1);
		}

		// The retry carries the echoed set: both deliveries already moved
		// past the echoed attempt count (succeeded at attempt 1), so the
		// attempt-bound recovery pass skips both — one retry converges.
		const recovery = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: okFetcher,
			resolveSecret: () => "whsec",
			recoveryClaims: first.claimSteps.map((step) => ({
				id: step.id,
				attemptCount: step.attemptCount,
			})),
		});
		expect(recovery).toMatchObject({
			requested: 2,
			claimed: 0,
			pendingIds: [],
			alreadyDone: 2,
		});
	});

	test("re-claims only members still at their echoed attempt count", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		const ids = await enqueueDueDeliveries(path, 2);
		const now = new Date("2026-08-01T09:00:05.000Z");

		// Recovery bound to the enqueue-time attempt count (0): both are
		// still at that position and due, so both are re-claimed.
		const recovery = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: okFetcher,
			resolveSecret: () => "whsec",
			recoveryClaims: ids.map((id) => ({ id, attemptCount: 0 })),
		});
		expect(recovery).toMatchObject({ requested: 2, claimed: 2 });

		// A second identical recovery skips both: they moved past the
		// echoed attempt count.
		const converged = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: okFetcher,
			resolveSecret: () => "whsec",
			recoveryClaims: ids.map((id) => ({ id, attemptCount: 0 })),
		});
		expect(converged).toMatchObject({
			requested: 2,
			claimed: 0,
			alreadyDone: 2,
		});
	});

	test("rejects duplicate echoed claims", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		const ids = await enqueueDueDeliveries(path, 1);
		expect(ids).toHaveLength(1);
		const now = new Date("2026-08-01T09:00:05.000Z");

		await expect(
			dispatchOutboundWebhooks({
				store: { path },
				now,
				fetcher: okFetcher,
				resolveSecret: () => "whsec",
				recoveryClaims: [
					{ id: ids[0]!, attemptCount: 0 },
					{ id: ids[0]!, attemptCount: 0 },
				],
			}),
		).rejects.toThrow(/unique delivery ids/);
	});

	test("reports backoff members as pending, not done", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		const ids = await enqueueDueDeliveries(path, 1);
		expect(ids).toHaveLength(1);
		const now = new Date("2026-08-01T09:00:05.000Z");

		// The first attempt fails: the delivery moves to retry at attempt
		// count 1 with a future backoff.
		const first = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: refusedFetcher,
			resolveSecret: () => "whsec",
		});
		expect(first.retried).toBe(1);

		// Recovery bound to the new position (attempt 1): the entry sits in
		// backoff, so it is pending (retryable once due), never done.
		const pending = await dispatchOutboundWebhooks({
			store: { path },
			now,
			fetcher: okFetcher,
			resolveSecret: () => "whsec",
			recoveryClaims: [{ id: ids[0]!, attemptCount: 1 }],
		});
		expect(pending).toMatchObject({
			requested: 1,
			claimed: 0,
			pendingIds: [ids[0]],
			alreadyDone: 0,
		});
	});

	test("dispatch operation recovery covers an echoed batch beyond the default limit", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		// 30 due deliveries: an original dispatch with limit 30 would echo
		// 30 claim steps, and the echoed retry omits the limit so the input
		// default (25) applies. The operation must still cover the whole
		// echoed set instead of stranding five members as pending.
		const ids = await enqueueDueDeliveries(path, 30);

		const result = await executeWebhookDispatchOperation(
			{
				store: { path },
				fetcher: okFetcher,
				resolveSecret: () => "whsec",
			},
			{
				limit: 25,
				recovery_set: ids.map((id) => ({
					delivery_id: id,
					attempt_count: 0,
				})),
			},
		);

		expect(result).toMatchObject({
			requested: 30,
			claimed: 30,
			pending_ids: [],
		});
	});

	test("surfaces claimed positions when a dispatch fails mid-batch", async () => {
		const path = await createStorePath();
		await createHookEndpoint(path);
		const ids = await enqueueDueDeliveries(path, 1);
		expect(ids).toHaveLength(1);
		const now = new Date("2026-08-01T09:00:05.000Z");

		let sabotaged = false;
		let failure: unknown;
		try {
			await dispatchOutboundWebhooks({
				store: { path },
				now,
				fetcher: fetchStub(async () => {
					if (!sabotaged) {
						sabotaged = true;
						// Break the store after the claim but before the
						// completion write: the POST already went out, so the
						// failure is ambiguous and must carry the claim set.
						await rm(path, { force: true });
						await mkdir(path);
					}
					return new Response("ok", { status: 200 });
				}),
				resolveSecret: () => "whsec",
			});
		} catch (error) {
			failure = error;
		}

		expect(failure).toBeInstanceOf(WebhookDispatchFailureError);
		const dispatchFailure = failure as WebhookDispatchFailureError;
		expect(dispatchFailure.claimSteps).toEqual([
			{ id: ids[0]!, attemptCount: 1 },
		]);
		expect(dispatchFailure.toStructuredDetails()).toEqual({
			recovery_set: [{ delivery_id: ids[0], attempt_count: 1 }],
		});
	});
});
