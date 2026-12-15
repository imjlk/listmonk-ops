import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ingestInboundDeliveryEvent } from "../src/inbound-delivery-events";
import { createOutboundWebhookEndpoint } from "../src/outbound-webhooks";

// Keeps docs/external-recipient-events.md honest: every claim the walkthrough
// makes about ingestion is exercised here with the same synthetic values.
const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function store() {
	const directory = await mkdtemp(
		join(tmpdir(), "listmonk-ops-external-guide-"),
	);
	directories.push(directory);
	const path = join(directory, "webhooks.json");
	await createOutboundWebhookEndpoint(
		{
			name: "guide",
			url: "https://8.8.8.8/hooks/listmonk",
			secretRef: "LISTMONK_OPS_WEBHOOK_SECRET_PRIMARY",
			eventFilters: ["delivery.*", "subscriber.*"],
		},
		{ path },
	);
	return { path };
}

const bounce = {
	provider: "mail",
	providerEventId: "event-17",
	kind: "bounced",
	messageId: "message-42",
} as const;

describe("external recipient guide", () => {
	test("records a bounce and deduplicates the same notification while the delivery is kept", async () => {
		const webhookStore = await store();
		const first = await ingestInboundDeliveryEvent(bounce, webhookStore);
		expect(first.event.type).toBe("delivery.bounced");
		expect(first.event.subject).toEqual({ kind: "message", key: "message-42" });
		expect(first.queuedDeliveries).toBe(1);
		const second = await ingestInboundDeliveryEvent(bounce, webhookStore);
		expect(second.event.id).toBe(first.event.id);
		expect(second.queuedDeliveries).toBe(0);
		expect(second.duplicateDeliveries).toBe(1);
	});

	test("the fallback key identifies the event, not the message", async () => {
		const webhookStore = await store();
		const withoutMessageId = { provider: "mail", kind: "bounced" } as const;
		const a = await ingestInboundDeliveryEvent({ ...withoutMessageId, providerEventId: "event-1" }, webhookStore);
		const b = await ingestInboundDeliveryEvent({ ...withoutMessageId, providerEventId: "event-2" }, webhookStore);
		expect(a.event.subject?.key).not.toBe(b.event.subject?.key);
		expect(a.event.subject?.key).not.toContain("event-1");
	});

	test("redacts addresses, so events cannot serve as an address book", async () => {
		const webhookStore = await store();
		const result = await ingestInboundDeliveryEvent(
			{ ...bounce, providerEventId: "event-19", metadata: { recipient: "reader@example.com", note: "bounced for reader@example.com" } },
			webhookStore,
		);
		expect(JSON.stringify(result.event)).not.toContain("reader@example.com");
		expect(await readFile(webhookStore.path, "utf8")).not.toContain("reader@example.com");
	});

	test("unsubscribes need a verified subscriber UUID", async () => {
		const webhookStore = await store();
		const verifiedSubscriberUuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
		const known = await ingestInboundDeliveryEvent(
			{ provider: "mail", providerEventId: "event-18", kind: "unsubscribed", subscriberUuid: verifiedSubscriberUuid },
			webhookStore,
		);
		expect(known.event.type).toBe("subscriber.unsubscribed");
		expect(known.event.subject).toEqual({ kind: "subscriber", key: verifiedSubscriberUuid });
		await expect(
			ingestInboundDeliveryEvent({ provider: "mail", providerEventId: "event-20", kind: "unsubscribed" }, webhookStore),
		).rejects.toThrow("subscriberUuid is required");
	});

	test("the guide is linked from both package READMEs", async () => {
		const root = resolve(import.meta.dir, "../../..");
		for (const readme of ["packages/openapi/README.md", "packages/automation/README.md"]) {
			expect(await readFile(join(root, readme), "utf8")).toContain("../../docs/external-recipient-events.md");
		}
	});
});
