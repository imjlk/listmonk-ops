# External recipients: sends, bounces and unsubscribes

This walkthrough follows one transactional message to an external address,
from the send to a later bounce, and shows what each step does and does not
tell you. It uses only `@listmonk-ops/openapi/runtime` and
`@listmonk-ops/automation` exports and no particular mail provider or
application.

## Three different facts

| Fact | Who knows it | Where you see it |
| --- | --- | --- |
| API acceptance | Listmonk | `sendExternalTransactionalEmail` resolves (`data: true`) |
| Provider delivery | Your SMTP provider | The provider's own delivery notification |
| A later bounce or complaint | Your SMTP provider | A provider notification, minutes or days later |

A resolved send means Listmonk accepted the request. It is not evidence that the
message was delivered, and a later bounce does not make the send call fail.

## 1. Send and keep your own record

```ts
import {
	createListmonkRuntimeClient,
	sendExternalTransactionalEmail,
} from "@listmonk-ops/openapi/runtime";

const runtime = createListmonkRuntimeClient({
	baseUrl: env.LISTMONK_BASE_URL,
	username: env.LISTMONK_USERNAME,
	accessToken: env.LISTMONK_ACCESS_TOKEN,
	fetch,
});

await sendExternalTransactionalEmail({
	client: runtime,
	templateId: 42,
	recipient: "reader@example.com",
	data: { code: "123456" },
	onComplete({ code, requestId }) {
		// Store this in your own database next to the address and template.
		recordSendAttempt({ code, requestId });
	},
});
```

External mode creates no Listmonk subscriber, so there is no subscriber UUID
for this address. The send result carries Listmonk's acknowledgement and HTTP
status, and `onComplete` may add a `requestId` when a proxy set
`X-Request-ID`. None of these is a **provider message ID**: the provider
assigns that after Listmonk hands the message over. If you need to connect a
later notification to this send, keep your own record (address, template,
time, your request ID) and, if your provider can report it, the provider's
message ID.

## 2. Record a verified bounce

When your provider's notification has been verified (signature, source), turn
it into a normalized event. This example is synthetic:

```ts
import {
	getOutboundWebhookStoreOptionsFromEnvironment,
	ingestInboundDeliveryEvent,
} from "@listmonk-ops/automation";

const webhookStore = getOutboundWebhookStoreOptionsFromEnvironment();

const first = await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-17",
	kind: "bounced",
	messageId: "message-42",
}, webhookStore);
```

| Field | Comes from |
| --- | --- |
| `provider`, `providerEventId`, `kind`, `messageId`, `occurredAt` | The provider notification |
| `subscriberUuid` | Your records, only for a verified Listmonk subscriber |
| `campaignId` | Your records, when the message belongs to a campaign |

Ingestion queues a `delivery.bounced` event for your webhook endpoints. It does
not change any Listmonk subscriber or list.

If the provider gives no `messageId`, the event's `subject.key` falls back to a
key generated from the provider and event ID. That key identifies the
**event**, not the message: it cannot be turned back into a provider message ID,
and two events about the same message get different keys. Matching them to a
send needs the provider's message ID or your own records.

## 3. The same event twice

Providers retry notifications. Ingesting the same provider and event ID again
produces the same event ID:

```ts
const second = await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-17",
	kind: "bounced",
	messageId: "message-42",
}, webhookStore);

second.event.id === first.event.id; // true
second.queuedDeliveries; // 0 while the first delivery record is kept
second.duplicateDeliveries; // one per matching endpoint
```

Deduplication relies on the stored delivery record. After that record is
pruned, the same event is queued again, and webhook delivery is at least once in
any case, so receivers still deduplicate by event ID.

Stored event data is redacted: email addresses, recipient fields and personal
data keys are removed before storage and delivery. The event log therefore
cannot tell you which address bounced and must not be used as an address book.
Keep the address in your own records.

## 4. Unsubscribes

**A known subscriber.** If your records hold a verified Listmonk subscriber UUID
for the person, ingestion can record the request:

```ts
await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-18",
	kind: "unsubscribed",
	subscriberUuid: verifiedSubscriberUuid,
}, webhookStore);
```

This queues a `subscriber.unsubscribed` event; it does not change list
membership. Changing membership is a separate, authorized action, for example:

```bash
listmonk-cli subscribers unsubscribe-from-lists --subscriber-ids 7 --list-ids 3 --confirm
```

or `reconcileSubscriberMembership` from `@listmonk-ops/openapi/runtime` with the
application's updated decision. Both keep the opt-out record instead of
deleting it.

**An external address with no subscriber.** There is no UUID, and
`ingestInboundDeliveryEvent` rejects an `unsubscribed` event without one. Never
invent a UUID to satisfy the input. Store the opt-out in your application and
check it before every future send to that address; Listmonk has nothing to
update. A bounce for that address can still be recorded as above, because
bounces do not need a UUID.

See also the [runtime send reference](../packages/openapi/README.md) and the
[automation webhook reference](../packages/automation/README.md).
