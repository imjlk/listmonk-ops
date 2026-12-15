import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { ingestInboundDeliveryEvent } from "../../src/inbound-delivery-events";
import {
	enqueueOutboundWebhookEvent,
	listOutboundWebhookDeliveries,
	type OutboundWebhookStoreOptions,
} from "../../src/outbound-webhooks";

/** The deterministic UUID derivation used for inbound delivery event ids. */
export function deterministicUuidForTest(value: string): string {
	const bytes = createHash("sha256").update(value, "utf8").digest().subarray(
		0,
		16,
	);
	bytes[6] = (bytes[6]! & 0x0f) | 0x50;
	bytes[8] = (bytes[8]! & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The colon-joined event id that versions before the fix produced. */
export function legacyInboundEventIdForTest(provider: string, providerEventId: string): string {
	return deterministicUuidForTest(`${provider}:event:${providerEventId}`);
}

/**
 * Runs the issue #298 acceptance scenario against one store. The endpoint must
 * be the only enabled endpoint that the caller inspects; deliveries are counted
 * for it alone.
 */
export async function assertInboundEventIdentity(
	store: OutboundWebhookStoreOptions,
	endpointId: string,
	prefix: string,
): Promise<string[]> {
	const deliveryIds: string[] = [];
	const count = async () =>
		(await listOutboundWebhookDeliveries({
			...store,
			endpointId,
			limit: 500,
		})).length;
	const ingest = async (provider: string, providerEventId: string, messageId?: string) => {
		const result = await ingestInboundDeliveryEvent(
			{
				provider,
				providerEventId,
				kind: "bounced",
				...(messageId ? { messageId } : {}),
			},
			store,
		);
		deliveryIds.push(...result.deliveryIds);
		return result;
	};
	const provider = `${prefix}mail`;

	// Two pairs that the colon-joined format mapped to one id.
	const first = await ingest(provider, "one:event:two");
	const second = await ingest(`${provider}:event:one`, "two");
	expect(first.event.id).not.toBe(second.event.id);
	// Their fallback message keys differ as well.
	expect(first.event.subject?.key).not.toBe(second.event.subject?.key);
	expect(await count()).toBe(2);

	// Repeating either pair, including with different provider casing, adds none.
	const repeated = await ingest(provider.toUpperCase(), "one:event:two");
	expect(repeated.event.id).toBe(first.event.id);
	expect(repeated.event.subject?.key).toBe(first.event.subject?.key);
	await ingest(`${provider}:event:one`, "two");
	expect(await count()).toBe(2);

	// The analogous fallback message key collision.
	const message1 = await ingest(provider, "one:message:two");
	const message2 = await ingest(`${provider}:message:one`, "two");
	expect(message1.event.subject?.key).not.toBe(message2.event.subject?.key);
	expect(await count()).toBe(4);

	// A record queued by the previous version under the legacy id.
	const legacyProvider = `${prefix}legacy`;
	const legacyId = legacyInboundEventIdForTest(legacyProvider, "a:event:b");
	const legacy = await enqueueOutboundWebhookEvent(
		{
			id: legacyId,
			type: "delivery.bounced",
			source: "provider",
			correlationId: "a:event:b",
			subject: { kind: "message", key: "legacy-message" },
			data: { provider: legacyProvider, provider_event_id: "a:event:b" },
		},
		{ ...store, endpointIds: [endpointId] },
	);
	deliveryIds.push(...legacy.deliveryIds);
	expect(await count()).toBe(5);
	// A retry of the same pair is suppressed by the legacy record.
	const retry = await ingest(legacyProvider, "a:event:b");
	expect(retry.queuedDeliveries).toBe(0);
	expect(await count()).toBe(5);
	// A distinct pair that shares the legacy id is still queued.
	expect(legacyInboundEventIdForTest(`${legacyProvider}:event:a`, "b")).toBe(
		legacyId,
	);
	const distinct = await ingest(`${legacyProvider}:event:a`, "b");
	expect(distinct.queuedDeliveries).toBe(1);
	expect(await count()).toBe(6);
	return deliveryIds;
}
