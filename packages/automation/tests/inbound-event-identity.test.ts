import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ingestInboundDeliveryEvent } from "../src/inbound-delivery-events";
import {
	createOutboundWebhookEndpoint,
	type OutboundWebhookEvent,
} from "../src/outbound-webhooks";
import { assertInboundEventIdentity } from "./support/inbound-event-identity";

const directories: string[] = [];

afterEach(async () => {
	await Promise.all(
		directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
	);
});

describe("inbound delivery event identity", () => {
	test("keeps colliding pairs apart and honors verified legacy records in the file store", async () => {
		const directory = await mkdtemp(join(tmpdir(), "listmonk-ops-inbound-identity-"));
		directories.push(directory);
		const path = join(directory, "webhooks.json");
		const endpoint = await createOutboundWebhookEndpoint(
			{
				name: "identity",
				url: "https://8.8.8.8/hooks/listmonk",
				secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_PRIMARY",
				eventFilters: ["delivery.*"],
			},
			{ path },
		);
		await assertInboundEventIdentity({ path }, endpoint.id, "");
	});

	test("gives the reproduction pairs distinct ids through a custom repository", async () => {
		const ids: string[] = [];
		const repository = {
			enqueue: async (event: OutboundWebhookEvent) => {
				ids.push(event.id);
				return { event, matchedEndpoints: 0, queuedDeliveries: 0, duplicateDeliveries: 0, deliveryIds: [] };
			},
		} as never;
		for (const [provider, providerEventId] of [
			["mail", "one:event:two"],
			["mail:event:one", "two"],
		] as const) {
			await ingestInboundDeliveryEvent({ provider, providerEventId, kind: "bounced" }, { repository });
		}
		expect(ids).toHaveLength(2);
		expect(ids[0]).not.toBe(ids[1]);
		expect(ids).not.toContain("8756d43f-d47f-50cb-b44a-dff0d9dd7ddf");
	});

	test("does not converge with a legacy record whose identity was redacted", async () => {
		const options: unknown[] = [];
		const repository = {
			enqueue: async (event: OutboundWebhookEvent, enqueueOptions: unknown) => {
				options.push(enqueueOptions);
				return { event, matchedEndpoints: 0, queuedDeliveries: 0, duplicateDeliveries: 0, deliveryIds: [] };
			},
		} as never;
		await ingestInboundDeliveryEvent(
			{ provider: "mail", providerEventId: "bounce-for-jane@example.com", kind: "bounced" },
			{ repository },
		);
		await ingestInboundDeliveryEvent(
			{ provider: "mail", providerEventId: "evt-1", kind: "bounced" },
			{ repository },
		);
		expect((options[0] as { convergeLegacyEvents?: unknown }).convergeLegacyEvents).toBeUndefined();
		expect(options[1]).toMatchObject({
			convergeLegacyEvents: [{ data: { provider: "mail", provider_event_id: "evt-1" } }],
		});
	});
});
