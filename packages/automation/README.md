# @listmonk-ops/automation

High-level operational workflows on top of `@listmonk-ops/openapi`.

This package is designed for automation and orchestration use-cases:

- campaign preflight checks
- read-only campaign review packages: rendered preview, preflight, versioned
  snapshots and snapshot comparison (`buildCampaignReview()`,
  `compareCampaignReviewSnapshots()`, `campaignReviewSnapshotSchema`)
- deliverability guard evaluation
- template registry sync/promotion/rollback
- segment drift snapshot and comparison
- subscriber hygiene targeting by profile staleness (see below)
- daily digest generation
- signed outbound event webhooks with a durable delivery outbox
- revisioned headless email sequences with durable enrollments and workers
- SES-first provider and deliverability readiness diagnostics

Public operation projections intentionally omit raw provider/store errors and
subscriber identifiers. Webhook dispatches expose bounded error codes,
subscriber bulk/hygiene and template registry workflows expose redacted
failure summaries, and hygiene samples retain only masked email addresses.
The one intentional exception is the hygiene echo set: numeric subscriber
ids are returned so the reviewed dry-run candidates can be echoed verbatim
for the destructive run; emails and other identifiers stay masked.

## Subscriber hygiene semantics

`runSubscriberHygiene()` treats a subscriber as inactive when the profile's
`updated_at` is older than `inactivityDays`. Listmonk advances `updated_at` only
on profile edits and API blocklisting; sends, opens, clicks, opt-in
confirmations, unsubscribes, and list additions leave it untouched. The
threshold therefore measures profile staleness, not engagement, and an engaged
reader whose profile was never edited is selected too.

Candidates must still hold a membership Listmonk would deliver to (see
`membershipPermitsDelivery()`): confirmed on any list, or unconfirmed on a
single opt-in list; an unsubscribed membership never counts. With
`sourceListIds`, only memberships on those lists count.
`loadListOptinModes()` reads opt-in modes from the list endpoint, and
unconfirmed memberships on lists the token cannot read fail closed; the
result's `errors` warns how many subscribers that skipped.

Mutations count as applied only on Listmonk's explicit `data: true`
acknowledgement. Error responses (which the client returns rather than throws)
and missing acknowledgements increment `failedSubscribers` and add bounded
`errors` summaries such as `list_add http_403`; remote error text is never
copied. A subscriber whose active target-list membership already exists, or
whose unsubscribed target membership is left unchanged to preserve consent,
is counted in `skippedAlreadyApplied` when no other mutation is requested, so
every selected subscriber lands in exactly one counter.

Sunset blocklisting is irreversible for list subscriptions. Listmonk marks
every membership unsubscribed, and removing the blocklist does not restore
them.

## Installation

```bash
npm install @listmonk-ops/automation @listmonk-ops/openapi
```

## Quick Start

```ts
import {
	createListmonkClient,
	createListmonkClientFromEnv,
} from "@listmonk-ops/openapi";
import {
	runCampaignPreflight,
	evaluateDeliverabilityGuard,
	generateDailyDigest,
} from "@listmonk-ops/automation";

const client =
	process.env.LISTMONK_API_URL && process.env.LISTMONK_USERNAME
		? createListmonkClientFromEnv()
		: createListmonkClient({
				baseUrl: "http://localhost:9000/api",
				auth: {
					username: "api-admin",
					token: "<token>",
				},
			});

const preflight = await runCampaignPreflight(client, 42, {
	checkLinks: true,
	maxAudience: 150_000,
});

const guard = await evaluateDeliverabilityGuard(client, preflight, {
	maxFailChecks: 0,
	maxWarnChecks: 2,
	requireAllPassChecks: ["subject_present", "body_present", "target_lists"],
});

const digest = await generateDailyDigest(client);

console.log(preflight.summary, guard.allowLaunch, digest.generatedAt);
```

With `checkLinks`, each ordinary rendered link is requested with HEAD (GET
after a 405/501) and at most five manually followed redirects. Every hop is
revalidated, resolved once, and connected only to the validated public
addresses through the same pinned transport as webhook delivery. Hosts that
cannot be resolved are reported as unverifiable and never fetched, and failures
report policy reasons, status codes, and local error codes instead of remote
error text.

## Provider and deliverability diagnostics

Set `LISTMONK_OPS_PROVIDER_CONFIG` to a versioned JSON document containing
`ses` or generic `smtp` profiles. The shared operations expose profile list,
status, API test, quota, webhook freshness, DNS check, and aggregate doctor
contracts through both CLI and MCP adapters.

SES profiles use only `aws:default` or `aws:profile:<name>` references. The
AWS SDK resolves credentials at execution time, and summaries never return the
reference or resolved secret. Diagnostics call read-only SES account and
identity APIs and do not send mail. Generic SMTP profiles keep the Listmonk,
DNS, and webhook checks while returning `unsupported` for API and quota
probes.

`runProviderDoctor()` combines SES production/sending/enforcement and quota
state, identity verification and DKIM, Listmonk SMTP/from/unsubscribe/bounce
settings, DMARC/DKIM/custom MAIL FROM DNS, domain alignment, and the latest
matching Listmonk bounce source. Missing webhook evidence remains `unknown`
until a real event exists. It requires the selected Listmonk messenger and
actual `app.from_email` (a string in Listmonk v6, a list of addresses in v7;
both are accepted and every address is checked against the provider sending
domain), follows a bounded DMARC tree walk, honors
strict/relaxed SPF and DKIM alignment, requires unambiguous CNAME or direct TXT
DKIM records, and reports transient resolver errors as `unknown`. Profiles
reusing a messenger name fail binding even when their SMTP endpoints differ;
the profile schema accepts only the built-in `email` messenger because custom
HTTP messengers are separate delivery backends, not SMTP-provider bindings.
Describe a complete Listmonk SMTP pool with one profile and all expected
`smtp_hosts`. Readiness requires each expected enabled host exactly once and
rejects duplicate routes. SES profiles also require `sha256:<hex>`
fingerprints for every distinct Listmonk SMTP username; raw usernames and
fingerprints are not returned. Generic SMTP direct SPF policies require
explicit `expected_spf_ip_ranges`, while provider include policies use
`expected_spf_include`. Direct ranges honor SPF ordering, CIDR containment,
and shared DNS and void-lookup budgets recursively through nested includes.
Partial range authorization is preserved across include paths, and `a`/`mx`
mechanisms are matched against their resolved A/AAAA sender ranges instead of
being accepted from record presence alone. IPv4 and IPv6 void-lookup budgets
are evaluated independently, and an MX exchange with more than ten addresses
fails closed. Scoped IPv6 literals are rejected. Provider-returned DKIM
selectors are validated before DNS lookup. Successful SES identity inspection
is authoritative about whether a custom MAIL FROM domain exists. Profiles
sharing a webhook source retain `unknown` freshness because the bounce source
is not attributable. SES sandbox access is a readiness failure.

The native bounce checks read both settings forms: Listmonk 6.2's flat
`bounce.ses_enabled` and `bounce.sendgrid_enabled` switches, and Listmonk 7's
`bounce.ses` and `bounce.sendgrid` objects. Both releases reject every
SendGrid event while the SendGrid key (`bounce.sendgrid_key` on 6.2,
`bounce.sendgrid.key` on 7) is empty, so the doctor fails an enabled SendGrid
source with no key. Listmonk returns the key masked, so the doctor cannot tell
whether a set key is valid. Listmonk 7 also rejects every SES notification
until `bounce.ses.topic_arns` lists your SNS topic, and every Azure event
while `bounce.azure.shared_secret` is empty, so the doctor fails an enabled
SES source with no topic ARN and an enabled Azure source with no secret. It
cannot tell whether a listed ARN is the topic your SES notifications use, so
check the list yourself if SES bounces still do not arrive. Upgrading from 6.2
keeps SES enabled with an empty topic list. Listmonk 6.2 accepts Azure events
without a shared secret, unauthenticated, which is a warning. Topic ARNs, the
key and the secret never appear in the output.

## Persistent Store Paths

Default local stores are under `~/.listmonk-ops/ops`.

- `LISTMONK_OPS_SEGMENT_STORE`: override segment drift snapshot store path
- `LISTMONK_OPS_TEMPLATE_REGISTRY`: override template registry store path

Call `getOpsStorePaths()` to inspect resolved paths.

Both stores use a versioned JSON schema, atomic file replacement, and a shared
cross-process write lock. CLI and MCP workflows therefore serialize concurrent
updates instead of overwriting one another. Unsupported or malformed state is
rejected, and a lock is recovered only when its owner is confirmed dead on the
same host.

Segment history retains the most recent 1,000 snapshots per list and compares a
capture only with earlier observations, including when concurrent captures
commit out of order. Template history is kept in capture order for the same
reason, stamping each template with when the sync read it rather than when the
sync began. Promotion and rollback hold the registry lock across the Listmonk
update; if Listmonk succeeds but the local registry commit cannot be confirmed,
`TemplateRegistryWriteTransactionError` names the store and requires remote/
local reconciliation before retrying.

A template's active version is the stored version whose content is live in
Listmonk. Sync records the live content: it keeps an active version that
already holds it, activates the latest observed version when that matches, and
otherwise records and activates a new version. A capture that is not newer
than every stored version, or that raced a promotion or rollback, is still
recorded but never moves the active version. The template name reported by
history, promotion, and rollback follows the same rule, so it is the live
template's name even after promoting an older version. Promotion and rollback
activate the version they write. Listmonk 6.2 stores a non-transactional
template's name as its subject on every update, so that rewrite
(`normalizeTemplateSnapshotForWrite()`) still counts as the written version;
any other difference does not. Listmonk also keeps a template's `body_source`
when an update omits it or sends it empty or null, so promotion and rollback
refuse to write a version without one over a live template that has one
instead of leaving a mix of both versions. Each new capture stores a
`previousVersionId`: the preceding capture in observation order within the same
registry-write revision, or the active version sampled before the first
capture in that revision. Each capture also stores the observation watermark
it saw before reading, so a delayed merge cannot link across an intervening
unchanged observation. The registry persists which version matched the latest
current observation or managed write; older schema-v1 stores without that
pointer continue to use the history tail until their next observation. The
CLI/MCP history output exposes predecessor links; older versions without one
fall back to capture order. An
unpinned rollback re-reads the live template inside the registry lock, resolves
it with the same rule (`resolveTemplateLiveVersion()`), and restores that
predecessor (`selectTemplateRollbackTarget()`). A `toVersionId` pin must match
the resolved predecessor and authorizes overwriting drifted live content. Live content that matches
neither the active version nor the latest observed version raises
`TemplateRegistryDriftError` instead of guessing a target: sync first, or pin
`toVersionId` to the version preceding the active one to overwrite it
explicitly. Existing schema version 1 stores load unchanged; a stale active
version left by earlier releases is resolved from the live content and
corrected by the next sync.

## Outbound Webhook Foundation

`@listmonk-ops/automation` owns the shared endpoint registry, event envelope,
redaction, HMAC signing, retry, lease, and delivery-log implementation used by
the CLI and MCP adapters.

```ts
import {
	createOutboundWebhookEndpoint,
	enqueueOutboundWebhookEvent,
	dispatchOutboundWebhooks,
	getOutboundWebhookStoreOptionsFromEnvironment,
	getOutboundWebhookRuntimeHealth,
	ingestInboundDeliveryEvent,
	runOutboundWebhookWorker,
	verifyOutboundWebhookSignature,
} from "@listmonk-ops/automation";

const webhookStore = getOutboundWebhookStoreOptionsFromEnvironment();

await createOutboundWebhookEndpoint({
	name: "operations",
	url: "https://events.example.com/listmonk",
	secretRef: "LISTMONK_OPS_WEBHOOK_SECRET",
	eventFilters: ["operation.*", "campaign.*"],
}, webhookStore);

await enqueueOutboundWebhookEvent({
	type: "campaign.started",
	source: "listmonk",
	subject: { kind: "campaign", key: "42" },
	data: { campaign_id: 42 },
}, webhookStore);

await dispatchOutboundWebhooks({ store: webhookStore });

await ingestInboundDeliveryEvent({
	provider: "ses",
	providerEventId: "stable-provider-event-id",
	kind: "bounced",
	messageId: "provider-message-id",
}, webhookStore);

const health = await getOutboundWebhookRuntimeHealth(webhookStore);
```

The default store is `~/.listmonk-ops/outbound-webhooks.json`; override it with
`LISTMONK_OPS_WEBHOOK_STORE`. For concurrent processes or hosts, set
`LISTMONK_OPS_WEBHOOK_DATABASE_URL` instead; configuring both is rejected to
avoid split-brain outboxes. The Postgres repository uses normalized tables,
transactional deduplication, `FOR UPDATE SKIP LOCKED`, expiring leases, and
lease-token fencing. `reconcileOutboundWebhookDeliveries()` recovers expired
leases, and terminal history can be removed with the bounded, previewable
`pruneOutboundWebhookDeliveries()` API.
The file schema reads v1 stores compatibly and writes v2 on mutation. Postgres
uses ordered advisory-lock-protected migrations, which the repository runs
before its first query, including its own lists and gets. Its `forReads()`
view, which the shared read operations use, lists and gets endpoints and
deliveries without creating or migrating the schema, as `getRuntimeHealth()`
does: before anything is stored it finds nothing, and on an older, newer or
incomplete schema it throws a `PostgresRuntimeSchemaError` whose `code` is
`schema_outdated`, `schema_unsupported` or `schema_missing`. Stage 2 adds
durable worker heartbeats, graceful shutdown, endpoint circuit breakers,
dead-letter replay, and normalized provider delivery-event ingestion. Use
`runOutboundWebhookWorker()` under a process supervisor; it reconciles expired
leases before every bounded dispatch batch and retries transient tick failures
with bounded exponential backoff. Normalized unsubscribe events require a
subscriber UUID, and provider metadata is limited to 16 KiB.
`ingestInboundDeliveryEvent()` derives the event id, and the fallback message
key used when no `messageId` is given, by hashing the lowercased provider and
the trimmed provider event id as separate fields. Each distinct pair gets its
own id, even when a field contains a colon, and repeating a pair (in any
provider casing) is a duplicate while its delivery is retained. Versions before
0.15 joined the fields with `:event:` or `:message:`, so pairs such as
`("mail", "one:event:two")` and `("mail:event:one", "two")` collided and the
second was dropped. After an upgrade, a delivery queued under the old id still
suppresses a retry of the same pair, but only when its stored `provider` and
`provider_event_id` match, so a different pair that shared the old id is
queued. That check runs in the file and Postgres stores; a custom
`OutboundWebhookRepository` must honor the new `convergeLegacyEvents` enqueue
option to get it. An old record whose identity cannot be verified (because a
provider event id containing an email address was redacted, or a custom
repository ignores the option) is not treated as a match, so a retry of that
event may queue one more delivery. If that matters, drain or prune deliveries
queued before the upgrade before you resume provider ingestion. Events without
a `messageId` now get a different fallback `subject.key` than before.
For a worked example that connects an external transactional send to a later
bounce, a duplicate notification and both unsubscribe cases, see
[External recipients: sends, bounces and unsubscribes](../../docs/external-recipient-events.md).
Ingestion records events only; it never changes Listmonk subscriptions.
Event data, including provider metadata, is redacted before it is stored or
delivered: credential, personal-data, and recipient-address keys in plural,
camelCase, snake_case, or kebab-case spellings (for example `apiKeys`,
`subscriberEmails`, and SES `destination`, `source`, `to`, and `from`), string
values that contain an email address, and object keys that are addresses. The
surrounding object and array structure is preserved.

Only the environment-variable name in
`secretRef` is persisted. Dispatch resolves its value at runtime, sends no
redirects, revalidates public HTTPS destination addresses, and pins the
validated address into the TLS connection to prevent DNS rebinding between
validation and delivery. Endpoint URLs that name `localhost`, `localhost.`, or
`*.localhost` are rejected when an endpoint is created or updated.
If a hostname has multiple validated addresses, dispatch tries them in order
within the endpoint timeout. Audited CLI and MCP executions are projected into
`operation.*` events automatically after the durable metadata-only audit write;
projection failure is reported without changing the operation result.
Successful campaign, subscriber, A/B lifecycle, and sequence operations are also
projected into their typed domain event families without subscriber email
addresses.

Receivers should verify `X-Listmonk-Ops-Signature` over
`<X-Listmonk-Ops-Timestamp>.<exact-body>` and apply replay protection.
`verifyOutboundWebhookSignature()` uses a five-minute tolerance by default.
Delivery is at-least-once, so consumers must deduplicate the stable event ID.
When another worker reclaims an expired lease, dispatch reports the stale
worker's result as `skipped` without discarding completed sibling results.

## Headless sequence engine

The sequence runtime keeps immutable definition revisions and pins every
enrollment to one revision. Typed steps cover `send`, `wait`, `wait_until`,
`condition`, and `stop`. `runSequenceTick()` claims one bounded batch and
executes one step per enrollment; `runSequenceWorker()` adds durable periodic
heartbeats and graceful shutdown.

Every send rechecks the Listmonk subscriber's blocklist/disabled/unsubscribe
state and uses the existing transactional idempotency store with a stable
sequence/enrollment/revision/step key. Definitive pre-dispatch failures retry
up to 24 times with jittered, bounded exponential backoff and expose the
persisted retry count through enrollment operations. Ambiguous outcomes are durable and require
`reconcileAmbiguousSequenceEnrollment()` with an operator-reviewed `sent` or
`not_sent` decision; pending send claims cannot be reconciled while delivery
may remain in flight. Repeated pending replays become `ambiguous` before the
retry limit would make the enrollment terminal, preserving operator recovery.
The Postgres sequence idempotency adapter now retains expired `pending` and
`unknown` send claims. Schema version 3 retains sequence recovery decisions
until the enrollment advances and bounds direct-send decision history;
the adapter exposes the same target/revision-checked `reconcile` contract as
the file store, so a TTL sweep cannot silently authorize a duplicate send.
Sequence definitions reuse the shared transactional sender and subject schemas,
so malformed From mailboxes and header-control injection are rejected before
the definition is persisted.
Legacy version 1 definitions remain readable after this validation tightens. A
stored sender that no longer passes the shared mailbox contract fails its
enrollment before Listmonk is called and can be replaced by a valid revision.

Use `createFileSequenceRepository()` for a single host. Set
`LISTMONK_OPS_SEQUENCE_DATABASE_URL` (instead of
`LISTMONK_OPS_SEQUENCE_STORE`) to select the Postgres repository for concurrent
workers, `SKIP LOCKED` claims, lease fencing, and shared transactional
idempotency claims. Its `forReads()` view and `getRuntimeHealth()` read
definitions, enrollments and health without creating or migrating the schema,
in the same way as the webhook repository. Its claim store
(`idempotencyStore`) has a `forReads()` view as well, which transactional
record inspection uses: its `load()` and `get()` never create or migrate the
schema. The claim store's own methods still set the schema up first, because a
worker loads claims before it claims due work. Use the enrollment list/get
operations to discover individual ambiguous or failed enrollment IDs before
reconciliation.
