# listmonk-ops agent operation reference

> Generated from the Email Operations Specification. Runtime safety gates and explicit confirmation remain authoritative.

## Get campaign (`campaigns.get`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: A campaign must be inspected before a mutation or verification.

Avoid when: A campaign collection or aggregate statistics are required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with normal backoff.

## Schedule campaign (`campaigns.schedule`)

Contract maturity: `stable`; effects: `delivery:bulk:scheduled`; confirmation: `required`; retry: `reconcile`.

Use when: A reviewed campaign must start bulk delivery at a future time.

Avoid when: The campaign is already running or terminal. Campaign preflight has not passed.

Prerequisites: `campaigns.get`, `ops.campaign.preflight`

Verify with: `campaigns.get`

Retry guidance: On timeout, inspect campaigns.get before deciding whether to retry.

## Blocklist subscribers (`subscribers.blocklist`)

Contract maturity: `stable`; effects: `suppression:audience`; confirmation: `required`; retry: `safe`.

Use when: One or more subscribers must be prevented from receiving future mail.

Avoid when: The target audience has not been previewed with dry_run. A per-list unsubscribe is intended instead of global suppression.

Prerequisites: `subscribers.get`

Verify with: `subscribers.get`

Retry guidance: Prefer dry_run first; an identical confirmed retry is safe after transient failure.

## Start campaign (`campaigns.start`)

Contract maturity: `stable`; effects: `delivery:bulk:immediate`; confirmation: `required`; retry: `reconcile`.

Use when: A reviewed campaign must begin bulk delivery immediately.

Avoid when: Campaign preflight has not passed. The campaign should begin at a future time instead of immediately.

Prerequisites: `campaigns.get`, `ops.campaign.preflight`

Verify with: `campaigns.get`, `campaigns.stats`

Retry guidance: On timeout, inspect campaigns.get before repeating the confirmed start.

## Cancel campaign (`campaigns.cancel`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `required`; retry: `reconcile`.

Use when: A running or paused campaign must be stopped permanently while keeping its history.

Avoid when: A temporary pause is sufficient. The campaign is scheduled but has not started; Listmonk only cancels active campaigns.

Prerequisites: `campaigns.get`

Verify with: `campaigns.get`

Retry guidance: On timeout, inspect campaigns.get before repeating the confirmed cancellation.

## Send transactional message (`transactional.send`)

Contract maturity: `stable`; effects: `delivery:single:immediate`; confirmation: `never`; retry: `conditional`.

Use when: One transactional template must be sent to exactly one recipient.

Avoid when: A campaign or sequence is the correct delivery mechanism. A retryable workflow cannot provide a stable idempotency_key.

Prerequisites: none

Verify with: none

Retry guidance: Always provide a stable idempotency_key for agent retries; reconcile pending or unknown records instead of changing the key.

## Inspect transactional send records (`transactional.list`)

Contract maturity: `stable`; effects: `write:message`; confirmation: `never`; retry: `safe`.

Use when: Inspect an ambiguous transactional send before deciding whether to permit a retry.

Avoid when: The send did not use an idempotency key.

Prerequisites: none

Verify with: none

Retry guidance: Repeat the inspection if the record revision changes before reconciliation.

## Reconcile transactional send record (`transactional.reconcile`)

Contract maturity: `stable`; effects: `write:message`; confirmation: `required`; retry: `unsafe`.

Use when: An operator verified whether an ambiguous keyed send was delivered and recorded the evidence.

Avoid when: Delivery has not been independently checked or a sender may still be in flight.

Prerequisites: `transactional.list`

Verify with: `transactional.list`

Retry guidance: Inspect the record again; do not repeat a reconciliation or resend automatically.

## Run campaign preflight (`ops.campaign.preflight`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: A campaign must be checked immediately before scheduling or starting delivery.

Avoid when: The campaign does not yet have its final audience, content, sender, and delivery profile.

Prerequisites: `campaigns.get`

Verify with: none

Retry guidance: Retry transient reads or public-link probes; re-evaluate the returned checks because remote state may have changed.

## Search operation specs (`specs.search`)

Contract maturity: `stable`; effects: `read:spec`; confirmation: `never`; retry: `safe`.

Use when: The agent knows an operational intent but not the exact operation or MCP tool name.

Avoid when: The exact operation ID is already known and its complete contract is required.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same catalog search is safe.

## Describe operation spec (`specs.describe`)

Contract maturity: `stable`; effects: `read:spec`; confirmation: `never`; retry: `safe`.

Use when: The exact operation ID or MCP tool name is known and the full contract must be inspected before execution.

Avoid when: The agent is still searching for the correct operation.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same catalog lookup is safe.

## List operation playbooks (`playbooks.list`)

Contract maturity: `stable`; effects: `read:playbook`; confirmation: `never`; retry: `safe`.

Use when: The agent needs a predefined safe workflow instead of composing raw operations.

Avoid when: A single exact operation is sufficient for the requested task.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same playbook listing is safe.

## Get operation playbook (`playbooks.get`)

Contract maturity: `stable`; effects: `read:playbook`; confirmation: `never`; retry: `safe`.

Use when: A known playbook must be inspected before executing any of its steps.

Avoid when: The agent has not yet selected a playbook.

Prerequisites: `playbooks.list`

Verify with: none

Retry guidance: Retrying the same playbook lookup is safe.

## Get control-plane capabilities (`control.capabilities`)

Contract maturity: `stable`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: The agent must discover the breadth and typed coverage of the current listmonk-ops installation.

Avoid when: Live Listmonk connectivity is the only readiness question.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same capability inspection is safe.

## Prime an operations agent (`control.prime`)

Contract maturity: `stable`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: An agent is beginning an email operations task and needs a compact, goal-oriented starting context.

Avoid when: The exact operation contract is already known.

Prerequisites: none

Verify with: `control.status`

Retry guidance: Retrying the same prime request is safe.

## Get control-plane status (`control.status`)

Contract maturity: `stable`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: The agent must confirm the current surface and Listmonk target are ready before operational work.

Avoid when: Only static catalog capabilities are required.

Prerequisites: none

Verify with: none

Retry guidance: Retry unavailable probes with backoff; fix rejected credentials or denied permissions first. Collection access only verifies visible resources, not global access or mutation rights.

## Inspect resolved configuration (`control.config`)

Contract maturity: `stable`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: Verify which profile, credential reference, and state directory this process will use.

Avoid when: Verify live authentication or resource permissions; use control.status instead.

Prerequisites: none

Verify with: `control.status`

Retry guidance: Metadata can be read again safely; configuration changes take effect on the next process start, token files on the next operation.

## List outbound webhook endpoints (`webhooks.list`)

Contract maturity: `stable`; effects: `read:webhook`; confirmation: `never`; retry: `safe`.

Use when: Configured webhook endpoints or their filters must be inspected.

Avoid when: Delivery attempts rather than endpoint configuration are needed.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same read is safe.

## Create outbound webhook endpoint (`webhooks.create`)

Contract maturity: `stable`; effects: `write:webhook`; confirmation: `never`; retry: `reconcile`.

Use when: A new signed outbound event destination must be registered.

Avoid when: The signing secret value would need to be stored in the request.

Prerequisites: none

Verify with: `webhooks.list`

Retry guidance: Replay the create after an ambiguous result: an identically configured endpoint returns the persisted record with created: false, while a conflicting configuration under the same name fails explicitly.

## Update outbound webhook endpoint (`webhooks.update`)

Contract maturity: `stable`; effects: `write:webhook`; confirmation: `never`; retry: `safe`.

Use when: An existing endpoint configuration or enabled state must change.

Avoid when: A delivery attempt rather than endpoint configuration must change.

Prerequisites: `webhooks.list`

Verify with: `webhooks.list`

Retry guidance: Retrying the same field update is safe.

## Delete outbound webhook endpoint (`webhooks.delete`)

Contract maturity: `stable`; effects: `delete:webhook`; confirmation: `required`; retry: `reconcile`.

Use when: An endpoint must be permanently removed and pending work abandoned.

Avoid when: Temporarily stopping deliveries is sufficient; disable the endpoint instead.

Prerequisites: `webhooks.list`

Verify with: `webhooks.list`, `webhooks.delivery.list`

Retry guidance: Verify the endpoint is gone with webhooks.list before retrying; an already-deleted endpoint reports deleted: false without error.

## Send outbound webhook test (`webhooks.test`)

Contract maturity: `stable`; effects: `webhook:single`; confirmation: `required`; retry: `conditional`.

Use when: A configured endpoint and signing secret must be verified end to end.

Avoid when: The endpoint owner has not approved an external test request.

Prerequisites: `webhooks.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Key the probe with a correlation_id so an ambiguous retry collapses onto the queued delivery — the derived event id is an HMAC over the store's server-generated probe id key, fails fast when the signing secret is unavailable or blank, and re-keys on configuration changes; delivery stays at least once, so verify receiver state and webhooks.delivery.list (the event-id header enables receiver deduplication) before repeating, and expect a fresh probe when the original was pruned or the endpoint was reconfigured.

## Dispatch outbound webhooks (`webhooks.dispatch`)

Contract maturity: `stable`; effects: `webhook:bulk`; confirmation: `required`; retry: `conditional`.

Use when: Due outbox deliveries should be processed by a worker or scheduled tick.

Avoid when: The operator has not approved external network delivery.

Prerequisites: `webhooks.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Echo a prior dispatch's claim_steps output as recovery_set so an ambiguous retry re-attempts exactly that set at its originally claimed attempt counts — a dispatch that fails mid-batch after issuing POSTs surfaces its claimed positions as structured error details (the same recovery_set shape) instead of losing them; delivery stays at least once, so verify receiver state (the event-id header enables deduplication) before repeating.

## List outbound webhook deliveries (`webhooks.delivery.list`)

Contract maturity: `stable`; effects: `read:webhook`; confirmation: `never`; retry: `safe`.

Use when: Delivery progress, retries, or exhausted events must be inspected.

Avoid when: Endpoint configuration rather than delivery state is needed.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same read is safe.

## Retry outbound webhook delivery (`webhooks.delivery.retry`)

Contract maturity: `stable`; effects: `write:webhook`; confirmation: `required`; retry: `conditional`.

Use when: An operator has reviewed a failed delivery and wants another attempt cycle.

Avoid when: The endpoint is disabled, missing, or the failure has not been investigated.

Prerequisites: `webhooks.delivery.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Echo a prior retry's retry_generation output (the pre-request count, NOT the post-retry manual_retry_count on the returned delivery) as expected_manual_retry_count so an ambiguous repeat converges on the echoed generation; without the echo, verify the delivery with webhooks.delivery.list first — a completed dispatch can make an unechoed repeat start another cycle.

## Reconcile outbound webhook leases (`webhooks.reconcile`)

Contract maturity: `stable`; effects: `maintenance:recover:recoverable`; confirmation: `never`; retry: `conditional`.

Use when: A worker may have crashed with deliveries left in the delivering state.

Avoid when: Healthy non-expired workers are still processing the selected leases.

Prerequisites: `webhooks.delivery.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Echo a prior reconcile's scanned_ids output as recovery_set so an ambiguous retry re-examines exactly that batch; without the echoed set, re-run in dry-run mode to verify the remaining backlog first.

## Prune outbound webhook delivery history (`webhooks.prune`)

Contract maturity: `stable`; effects: `maintenance:prune:destructive`; confirmation: `required`; retry: `safe`.

Use when: Terminal delivery history has exceeded the retention policy.

Avoid when: Delivery records are still pending, retrying, or delivering.

Prerequisites: `webhooks.delivery.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Run dry_run first, then echo the reported ids and before cutoff; repeating that exact request deletes nothing new.

## Run one outbound webhook worker tick (`webhooks.tick`)

Contract maturity: `stable`; effects: `webhook:bulk`; confirmation: `required`; retry: `conditional`.

Use when: A scheduler or operator should process one durable outbox batch.

Avoid when: External webhook delivery has not been approved.

Prerequisites: `webhooks.list`

Verify with: `webhooks.delivery.list`

Retry guidance: Echo a prior tick's dispatch.claim_steps output as recovery_set so an ambiguous retry re-attempts exactly that set at its originally claimed positions and never claims new due work; delivery stays at least once, so verify receiver state (the event-id header enables deduplication) before repeating.

## Inspect outbound webhook runtime health (`webhooks.runtime.status`)

Contract maturity: `stable`; effects: `read:webhook`; confirmation: `never`; retry: `safe`.

Use when: Worker readiness, circuit state, or outbox backlog must be inspected.

Avoid when: A specific delivery payload rather than aggregate health is needed.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same health read is safe.

## Ingest normalized provider delivery event (`webhooks.inbound.ingest`)

Contract maturity: `stable`; effects: `write:webhook`; confirmation: `never`; retry: `safe`.

Use when: A verified provider event must enter the shared event stream.

Avoid when: The raw provider payload has not been authenticated or normalized. An unsubscribe event cannot be resolved to a subscriber UUID.

Prerequisites: none

Verify with: `webhooks.delivery.list`

Retry guidance: Retry with the same provider and provider_event_id; ingestion is idempotent.

## List outbound webhook dead letters (`webhooks.dlq.list`)

Contract maturity: `stable`; effects: `read:webhook`; confirmation: `never`; retry: `safe`.

Use when: Exhausted deliveries must be reviewed before replay.

Avoid when: Active retry or pending delivery state is needed.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same read is safe.

## Replay outbound webhook dead letters (`webhooks.dlq.replay`)

Contract maturity: `stable`; effects: `maintenance:replay:destructive`; confirmation: `required`; retry: `conditional`.

Use when: Reviewed dead letters should receive a fresh bounded attempt cycle.

Avoid when: The endpoint remains unhealthy or its circuit remains open.

Prerequisites: `webhooks.dlq.list`, `webhooks.runtime.status`

Verify with: `webhooks.delivery.list`

Retry guidance: Run dry_run first, then echo the reported replayed_generations as recovery_generations so an identical repeat replays nothing new even after a worker re-exhausts a record; echoing only delivery_ids leaves the re-entry hazard open, so inspect webhooks.dlq.list before repeating in that case.

## Reset outbound webhook circuit breaker (`webhooks.circuit.reset`)

Contract maturity: `stable`; effects: `write:webhook`; confirmation: `required`; retry: `safe`.

Use when: An endpoint failure has been fixed and delivery may resume.

Avoid when: The endpoint has not been tested or remains unhealthy.

Prerequisites: `webhooks.runtime.status`, `webhooks.test`

Verify with: `webhooks.runtime.status`

Retry guidance: Retrying the same reset is safe.

## Simulate a sequence without sending (`sequences.simulate`)

Contract maturity: `experimental`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: A fixed-clock explanation of supported steps, branch choices, waits and fresh-send snapshot consent is needed.

Avoid when: Actual delivery times, receipt reconciliation or live subscriber eligibility must be guaranteed.

Prerequisites: none

Verify with: none

Retry guidance: Retry with the same snapshots and clock for deterministic results; refreshed file or Postgres state may change the explanation. Postgres schema or connection refusals carry a sanitized code and change no state.

## Validate sequence definition (`sequences.validate`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: A sequence definition must be checked before it is created or updated.

Avoid when: The sequence has already been validated and persistence is required.

Prerequisites: none

Verify with: none

Retry guidance: Retrying validation is safe.

## Create sequence (`sequences.create`)

Contract maturity: `stable`; effects: `write:sequence`; confirmation: `never`; retry: `reconcile`.

Use when: A validated sequence definition must be persisted.

Avoid when: An existing sequence should receive a new revision.

Prerequisites: `sequences.validate`

Verify with: `sequences.get`

Retry guidance: Replay the create after an ambiguous result: an identically defined sequence returns the persisted record with created: false, while a conflicting definition under the same name fails explicitly.

## Create sequence revision (`sequences.update`)

Contract maturity: `stable`; effects: `write:sequence`; confirmation: `never`; retry: `conditional`.

Use when: Future enrollments need a revised sequence definition.

Avoid when: Running enrollments should be mutated in place.

Prerequisites: `sequences.get`, `sequences.validate`

Verify with: `sequences.get`

Retry guidance: Verify the latest revision with sequences.get before repeating an ambiguous update; an identical repeat reports updated: false without a new revision.

## List sequences (`sequences.list`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: Available sequences or their paused state must be discovered.

Avoid when: One known sequence must be inspected.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same read is safe.

## Get sequence (`sequences.get`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: A known sequence and its revision history must be inspected.

Avoid when: The sequence ID is unknown.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same read is safe.

## Delete sequence (`sequences.delete`)

Contract maturity: `stable`; effects: `delete:sequence`; confirmation: `required`; retry: `reconcile`.

Use when: A retired sequence with no active enrollments must be removed.

Avoid when: Any enrollment is pending, running, waiting, or paused.

Prerequisites: `sequences.get`, `sequences.status`

Verify with: `sequences.list`

Retry guidance: Verify the sequence is gone with sequences.list before retrying; an already-deleted sequence reports deleted: false without error.

## Enroll subscriber in sequence (`sequences.enroll`)

Contract maturity: `stable`; effects: `delivery:single:scheduled`; confirmation: `never`; retry: `conditional`.

Use when: A known subscriber should enter a reviewed active sequence.

Avoid when: The sequence is paused or subscriber consent is uncertain.

Prerequisites: `sequences.get`

Verify with: `sequences.status`

Retry guidance: Echo the enrollment count from sequences.enrollments.list as expected_prior_enrollments so an ambiguous retry converges across the whole lifecycle — it creates only while the count still matches, replays the landed enrollment (terminal included) as created: false, and conflicts when more than one landed; without the guard, verify with sequences.enrollments.list before repeating, because a terminal enrollment lets the repeat start a fresh lifecycle.

## List sequence enrollments (`sequences.enrollments.list`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: Enrollment IDs or runtime outcomes must be discovered.

Avoid when: Only aggregate runtime health is required.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same enrollment query is safe.

## Get sequence enrollment (`sequences.enrollments.get`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: A known enrollment needs detailed inspection or reconciliation.

Avoid when: The enrollment ID is unknown.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same enrollment read is safe.

## Pause sequence (`sequences.pause`)

Contract maturity: `stable`; effects: `write:sequence`; confirmation: `never`; retry: `safe`.

Use when: Sequence execution must stop claiming new due enrollments.

Avoid when: An individual ambiguous send needs reconciliation.

Prerequisites: `sequences.get`

Verify with: `sequences.get`

Retry guidance: Retrying the same pause is safe.

## Resume sequence (`sequences.resume`)

Contract maturity: `stable`; effects: `write:sequence`; confirmation: `never`; retry: `safe`.

Use when: A reviewed paused sequence may continue processing.

Avoid when: The cause of the pause remains unresolved.

Prerequisites: `sequences.get`, `sequences.status`

Verify with: `sequences.get`

Retry guidance: Retrying the same resume is safe.

## Run sequence worker tick (`sequences.tick`)

Contract maturity: `stable`; effects: `delivery:bulk:immediate`; confirmation: `required`; retry: `conditional`.

Use when: Due sequence enrollments should execute in a bounded batch.

Avoid when: Runtime health is degraded or ambiguous sends are unresolved.

Prerequisites: `sequences.status`

Verify with: `sequences.status`

Retry guidance: Echo a failed tick's claimed_steps output as recovery_set so an ambiguous retry runs a convergent step-bound recovery pass over exactly that set; without the echoed set, run reconcile and inspect status before repeating.

## Reconcile sequence runtime (`sequences.reconcile`)

Contract maturity: `stable`; effects: `maintenance:recover:recoverable, maintenance:resolve:destructive`; confirmation: `required`; retry: `conditional`.

Use when: Expired leases or an operator-reviewed ambiguous send need recovery.

Avoid when: The delivery outcome of an ambiguous send is still unknown.

Prerequisites: `sequences.status`

Verify with: `sequences.status`

Retry guidance: Echo a prior reconcile's scanned_ids output as recovery_set so an ambiguous retry re-examines exactly that batch; without the echoed set, inspect sequences.status first — ambiguous-send resolution is guarded but a fresh scan selects the next batch.

## Inspect sequence runtime health (`sequences.status`)

Contract maturity: `stable`; effects: `read:sequence`; confirmation: `never`; retry: `safe`.

Use when: Sequence worker readiness or stalled work must be inspected.

Avoid when: A sequence definition rather than runtime health is needed.

Prerequisites: none

Verify with: none

Retry guidance: Retrying the same status read is safe.

## List provider profiles (`providers.list`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: The agent must discover configured delivery provider IDs before running diagnostics.

Avoid when: The provider ID is already known.

Prerequisites: none

Verify with: none

Retry guidance: Retry after the provider configuration file becomes readable or valid.

## Inspect provider status (`providers.status`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: The agent needs a structured provider and Listmonk readiness snapshot.

Avoid when: Only raw SES quota values or DNS records are required.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry transient Listmonk or provider failures with normal backoff.

## Test provider API access (`providers.test`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: Provider credentials or API reachability must be checked without sending a message.

Avoid when: An actual mailbox delivery or SMTP transaction test is required.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry throttling and transient network failures with bounded backoff.

## Inspect provider sending quota (`providers.quota`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: An audience or sequence send must be compared with current provider capacity.

Avoid when: The provider has no supported quota adapter.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry transient provider failures; do not assume cached quotas remain current.

## Inspect provider webhook status (`providers.webhook-status`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: Bounce or complaint feedback configuration and recent evidence must be checked.

Avoid when: A missing event is being treated as proof of failure without first running a provider simulator test.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry Listmonk read failures; an unknown freshness result requires a simulator test rather than blind retries.

## Check provider DNS (`deliverability.dns-check`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: The agent must verify public authentication records for a configured sending identity.

Avoid when: The agent intends to mutate DNS or infer propagation from one failed lookup.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry transient resolver failures after normal DNS propagation delay; this operation never changes records.

## Run deliverability doctor (`deliverability.doctor`)

Contract maturity: `stable`; effects: `read:provider`; confirmation: `never`; retry: `safe`.

Use when: An agent must determine whether a provider profile is ready before scheduling or launching email.

Avoid when: The caller expects the operation to repair provider, DNS, or Listmonk configuration automatically.

Prerequisites: `providers.list`

Verify with: none

Retry guidance: Retry transient reads; fix reported failures explicitly and rerun the doctor before delivery.

## List subscriber lists (`lists.list`)

Contract maturity: `stable`; effects: `read:list`; confirmation: `never`; retry: `safe`.

Use when: Subscriber lists must be discovered or enumerated.

Avoid when: A specific subscriber list is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get subscriber list (`lists.get`)

Contract maturity: `stable`; effects: `read:list`; confirmation: `never`; retry: `safe`.

Use when: A subscriber list must be inspected by its numeric ID.

Avoid when: The subscriber-list ID is not known and discovery is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## List subscribers (`subscribers.list`)

Contract maturity: `stable`; effects: `read:subscriber`; confirmation: `never`; retry: `safe`.

Use when: Subscribers must be searched, filtered, or enumerated.

Avoid when: A specific subscriber is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get subscriber (`subscribers.get`)

Contract maturity: `stable`; effects: `read:subscriber`; confirmation: `never`; retry: `safe`.

Use when: A subscriber must be inspected by its numeric ID.

Avoid when: The subscriber ID is not known and discovery is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## List campaigns (`campaigns.list`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: Campaigns must be searched, filtered, or enumerated.

Avoid when: A specific campaign is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get campaign stats (`campaigns.stats`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: Delivery statistics for a campaign must be inspected.

Avoid when: The full campaign representation or collection is required.

Prerequisites: `campaigns.get`

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## List templates (`templates.list`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: Templates must be discovered or enumerated.

Avoid when: A specific template is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get template (`templates.get`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: A template must be inspected by its numeric ID.

Avoid when: The template ID is not known and discovery is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## List media (`media.list`)

Contract maturity: `stable`; effects: `read:media`; confirmation: `never`; retry: `safe`.

Use when: Uploaded media files must be discovered or enumerated.

Avoid when: A specific media file is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get media file (`media.get`)

Contract maturity: `stable`; effects: `read:media`; confirmation: `never`; retry: `safe`.

Use when: An uploaded media file must be inspected by its numeric ID.

Avoid when: The media-file ID is not known and discovery is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Reconcile template manifest (`templates.reconcile`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `required`; retry: `reconcile`.

Use when: A versioned template manifest must be planned or applied.

Avoid when: A single template should be inspected without a full manifest. An existing template must change type — Listmonk 6.2 never updates a template type, so planning fails; delete and recreate that template instead.

Prerequisites: `templates.list`

Verify with: `templates.list`

Retry guidance: Re-run reconcile in dry-run mode after a partial apply to verify the remaining desired state before applying again.

## Create template (`templates.create`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `never`; retry: `conditional`.

Use when: A new Listmonk template must be created.

Avoid when: An existing template should be converged by exact name; use templates.reconcile instead.

Prerequisites: none

Verify with: `templates.list`

Retry guidance: Key the create with idempotency_key so an ambiguous retry replays the bound template; without a key, verify with templates.list before repeating.

## Update template (`templates.update`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `never`; retry: `safe`.

Use when: A known template must be updated by numeric ID.

Avoid when: The template ID is unknown or a versioned exact-name manifest should be reconciled.

Prerequisites: `templates.get`

Verify with: `templates.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with templates.get.

## Delete template (`templates.delete`)

Contract maturity: `stable`; effects: `delete:template`; confirmation: `required`; retry: `reconcile`.

Use when: A verified template must be permanently deleted.

Avoid when: The template ID or destructive confirmation has not been verified.

Prerequisites: `templates.get`

Verify with: `templates.list`

Retry guidance: Verify the template is gone with templates.list before retrying; an already-deleted template reports deleted: false without error.

## Set default template (`templates.set-default`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `never`; retry: `safe`.

Use when: A verified template should become the Listmonk default.

Avoid when: The template ID has not been verified.

Prerequisites: `templates.get`

Verify with: `templates.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with templates.get.

## Preview template (`templates.preview`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: A template's rendered output must be inspected, typically before promotion or a campaign send.

Avoid when: A campaign's rendered body is what matters — prefer campaigns.preview.

Prerequisites: `templates.get`

Verify with: none

Retry guidance: Retry transient render failures with bounded backoff.

## Check template manifest (`templates.check`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: A release check must know whether a template manifest would change anything and which fields differ.

Avoid when: The manifest should be applied — use templates.reconcile. Field values are needed — the check reports field names only.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Resolve template locale map (`templates.resolve`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: An application needs a message/locale to template ID table for one environment after provisioning.

Avoid when: Language fallback is wanted — a missing translation fails instead of falling back.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Create subscriber list (`lists.create`)

Contract maturity: `stable`; effects: `write:list`; confirmation: `never`; retry: `conditional`.

Use when: A new subscriber list must be created.

Avoid when: An existing list should be updated instead.

Prerequisites: none

Verify with: `lists.list`

Retry guidance: Key the create with idempotency_key so an ambiguous retry replays the bound list; without a key, verify with lists.list before repeating.

## Update subscriber list (`lists.update`)

Contract maturity: `stable`; effects: `write:list`; confirmation: `never`; retry: `safe`.

Use when: A known subscriber list must be updated by numeric ID.

Avoid when: The list ID is unknown.

Prerequisites: `lists.get`

Verify with: `lists.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with lists.get.

## Delete subscriber list (`lists.delete`)

Contract maturity: `stable`; effects: `delete:list`; confirmation: `required`; retry: `reconcile`.

Use when: A subscriber list must be permanently removed.

Avoid when: The list still has active subscribers or campaigns.

Prerequisites: `lists.get`

Verify with: `lists.list`

Retry guidance: Verify the list is gone with lists.list before retrying.

## Create subscriber (`subscribers.create`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `never`; retry: `reconcile`.

Use when: A new subscriber must be created.

Avoid when: An existing subscriber should be updated instead.

Prerequisites: none

Verify with: `subscribers.list`

Retry guidance: Verify the subscriber with subscribers.list before repeating an ambiguous create; an identical retry replays it with created: false.

## Update subscriber (`subscribers.update`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `never`; retry: `safe`.

Use when: A known subscriber must be updated by numeric ID.

Avoid when: The subscriber ID is unknown.

Prerequisites: `subscribers.get`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with subscribers.get.

## Delete subscriber (`subscribers.delete`)

Contract maturity: `stable`; effects: `delete:subscriber`; confirmation: `required`; retry: `reconcile`.

Use when: A subscriber must be permanently removed.

Avoid when: The subscriber should be blocklisted instead.

Prerequisites: `subscribers.get`

Verify with: `subscribers.list`

Retry guidance: Verify the subscriber is gone with subscribers.list before retrying.

## Add subscribers to lists (`subscribers.add-to-lists`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `never`; retry: `safe`.

Use when: Subscribers must be added to one or more lists in bulk.

Avoid when: The subscribers or lists are not known.

Prerequisites: `subscribers.get`, `lists.get`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures with bounded backoff.

## Remove subscribers from lists (`subscribers.remove-from-lists`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `required`; retry: `safe`.

Use when: Subscribers must be removed from one or more lists in bulk.

Avoid when: The subscribers or lists are not known.

Prerequisites: `subscribers.get`, `lists.get`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures with bounded backoff.

## Unsubscribe subscribers from lists (`subscribers.unsubscribe-from-lists`)

Contract maturity: `stable`; effects: `suppression:audience`; confirmation: `required`; retry: `safe`.

Use when: Subscribers asked to stop receiving specific lists. List memberships must end while keeping the opt-out record.

Avoid when: The subscribers or lists are not known. Mail must stop for every list; use subscribers.blocklist. The membership should be deleted without an opt-out record; use subscribers.remove-from-lists.

Prerequisites: `subscribers.get`, `lists.get`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures with bounded backoff.

## Unblocklist subscribers (`subscribers.unblocklist`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `never`; retry: `safe`.

Use when: Subscribers must be removed from the blocklist in bulk.

Avoid when: The subscriber IDs are not known. The goal is to resume list mail: unblocklisting leaves list subscriptions unsubscribed.

Prerequisites: `subscribers.get`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures with bounded backoff.

## Start a subscriber CSV import (`subscribers.import.start`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `required`; retry: `conditional`.

Use when: A batch of subscribers must be imported from CSV.

Avoid when: A single subscriber suffices — prefer subscribers.create.

Prerequisites: `lists.list`

Verify with: `subscribers.import.status`

Retry guidance: Re-issue the identical CSV only after checking subscribers.import.status; the importer upserts by email so a repeat converges.

## Read subscriber import status (`subscribers.import.status`)

Contract maturity: `stable`; effects: `read:subscriber`; confirmation: `never`; retry: `safe`.

Use when: An import's progress or completion must be checked.

Avoid when: No import session has been started.

Prerequisites: `subscribers.import.start`

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Stop the subscriber import (`subscribers.import.stop`)

Contract maturity: `stable`; effects: `write:subscriber`; confirmation: `never`; retry: `safe`.

Use when: A running import must be cancelled.

Avoid when: No import session is running.

Prerequisites: `subscribers.import.status`

Verify with: `subscribers.import.status`

Retry guidance: Repeat safely — an already-stopped importer answers with the same idle status.

## Read subscriber import logs (`subscribers.import.logs`)

Contract maturity: `stable`; effects: `read:subscriber`; confirmation: `never`; retry: `safe`.

Use when: An import's raw log output must be inspected, typically after a finished or stopped session.

Avoid when: Only progress counters are needed — prefer subscribers.import.status.

Prerequisites: `subscribers.import.status`

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Export subscriber data (`subscribers.export`)

Contract maturity: `stable`; effects: `read:subscriber`; confirmation: `never`; retry: `safe`.

Use when: A subscriber explicitly requested their data export and the complete bundle is required.

Avoid when: Only the profile is needed — prefer subscribers.get; the export carries the full engagement history.

Prerequisites: `subscribers.get`

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Create campaign (`campaigns.create`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `conditional`.

Use when: A new campaign must be created.

Avoid when: An existing campaign should be cloned or updated instead.

Prerequisites: none

Verify with: `campaigns.list`

Retry guidance: Key the create with idempotency_key so an ambiguous retry replays the bound campaign; without a key, verify with campaigns.list before repeating.

## Update campaign (`campaigns.update`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `safe`.

Use when: A known campaign must be updated by numeric ID.

Avoid when: The campaign ID is unknown.

Prerequisites: `campaigns.get`

Verify with: `campaigns.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with campaigns.get.

## Delete campaign (`campaigns.delete`)

Contract maturity: `stable`; effects: `delete:campaign`; confirmation: `required`; retry: `reconcile`.

Use when: A campaign must be permanently removed.

Avoid when: The campaign is running or scheduled.

Prerequisites: `campaigns.get`

Verify with: `campaigns.list`

Retry guidance: Verify the campaign is gone with campaigns.list before retrying.

## Pause campaign (`campaigns.pause`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `safe`.

Use when: A running campaign must be paused.

Avoid when: The campaign is already paused or in a terminal status.

Prerequisites: `campaigns.get`

Verify with: `campaigns.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with campaigns.get.

## Unschedule campaign (`campaigns.unschedule`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `safe`.

Use when: A scheduled campaign must not send at its send_at. A scheduled campaign must start now instead (unschedule, then campaigns.start).

Avoid when: The campaign is running, paused, or in a terminal status.

Prerequisites: `campaigns.get`

Verify with: `campaigns.get`

Retry guidance: Retry identical transient failures with bounded backoff, then verify with campaigns.get.

## Clone campaign (`campaigns.clone`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `conditional`.

Use when: A new campaign should reuse an existing campaign's content.

Avoid when: A brand-new campaign should be created from scratch.

Prerequisites: `campaigns.get`

Verify with: `campaigns.list`

Retry guidance: Key the clone with idempotency_key so an ambiguous retry replays the bound campaign; without a key, verify with campaigns.list before repeating.

## Preview campaign (`campaigns.preview`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: A campaign's rendered output must be inspected before launch.

Avoid when: A rendered body must be sent to a real recipient.

Prerequisites: `campaigns.get`

Verify with: none

Retry guidance: Retry transient render failures with bounded backoff.

## Send a campaign test message (`campaigns.test`)

Contract maturity: `stable`; effects: `delivery:single:immediate`; confirmation: `never`; retry: `unsafe`.

Use when: A campaign draft must be reviewed in a real inbox before launch.

Avoid when: A rendered preview is sufficient, or recipients are not expecting mail.

Prerequisites: `campaigns.get`, `campaigns.preview`

Verify with: none

Retry guidance: Do not blindly repeat: each confirmed request re-sends the message. Verify the received mail (or the messenger log) before retrying.

## Read campaign analytics (`campaigns.analytics`)

Contract maturity: `stable`; effects: `read:campaign`; confirmation: `never`; retry: `safe`.

Use when: Campaign engagement (views, clicks, link performance, bounces) must be analyzed over a date range.

Avoid when: Aggregate send-time statistics are sufficient — prefer campaigns.stats.

Prerequisites: `campaigns.list`

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Read dashboard counts (`dashboard.counts`)

Contract maturity: `stable`; effects: `read:dashboard`; confirmation: `never`; retry: `safe`.

Use when: An installation-level overview of subscribers, lists, campaigns, or messages is needed.

Avoid when: Per-campaign engagement detail is required — prefer campaigns.analytics.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Read dashboard charts (`dashboard.charts`)

Contract maturity: `stable`; effects: `read:dashboard`; confirmation: `never`; retry: `safe`.

Use when: Recent view/click engagement trends must be summarized without per-campaign detail.

Avoid when: Per-campaign attribution is required — prefer campaigns.analytics.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Delete media file (`media.delete`)

Contract maturity: `stable`; effects: `delete:media`; confirmation: `required`; retry: `reconcile`.

Use when: A media file must be permanently removed.

Avoid when: The media file is referenced by a campaign or template.

Prerequisites: `media.get`

Verify with: `media.list`

Retry guidance: Verify the file is gone with media.list before retrying.

## Upload media file (`media.upload`)

Contract maturity: `stable`; effects: `write:media`; confirmation: `never`; retry: `conditional`.

Use when: A new media file must be uploaded.

Avoid when: An existing media file should be referenced instead.

Prerequisites: none

Verify with: `media.list`

Retry guidance: Key the upload with idempotency_key so an ambiguous retry replays the bound media file; without a key, verify with media.list before repeating.

## Build campaign review package (`ops.campaign.review`)

Contract maturity: `experimental`; effects: `read:campaign, read:list, read:template`; confirmation: `never`; retry: `safe`.

Use when: A human needs campaign content, audience estimates, preflight and changes in one review package.

Avoid when: Atomic approval or a recipient-exact send guarantee is required.

Prerequisites: `campaigns.get`

Verify with: `ops.campaign.preflight`

Retry guidance: Retry reads safely. Re-review changes before separately approved delivery; expected_updated_at is not an atomic lock.

## Detect segment drift (`ops.segments.drift`)

Contract maturity: `stable`; effects: `maintenance:recover:recoverable`; confirmation: `never`; retry: `conditional`.

Use when: Subscriber list sizes must be monitored for unexpected drift.

Avoid when: No subscriber lists exist to monitor.

Prerequisites: `lists.list`

Verify with: `lists.list`

Retry guidance: For an unkeyed run, verify the prior snapshot was committed before re-running; an ambiguous retry appends a fresh sample that double-weights the period. For a keyed run, re-run with the same sample_key: the retry replaces that period's snapshot instead of appending a duplicate sample.

## Generate daily operations digest (`ops.digest.daily`)

Contract maturity: `stable`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: An operations digest must be generated for a time window.

Avoid when: The time window has no campaign or subscriber activity.

Prerequisites: none

Verify with: none

Retry guidance: Retry is safe; the digest is read-only.

## Inspect consolidated operations health (`ops.health`)

Contract maturity: `experimental`; effects: `read:control`; confirmation: `never`; retry: `safe`.

Use when: A bounded sequence/webhook action-needed report is required without recovery or sending.

Avoid when: Actual SMTP/provider readiness or atomic delivery approval is needed. The Postgres schema must be created or migrated: health only reads it and reports missing or outdated schemas as unknown.

Prerequisites: none

Verify with: none

Retry guidance: Read-only retries are safe; use at for a fixed observation clock. Truncation and unknown evidence never pass the check.

## Evaluate deliverability guard (`ops.campaign.deliverability-guard`)

Contract maturity: `stable`; effects: `read:campaign, write:campaign`; confirmation: `required`; retry: `safe`.

Use when: Campaign deliverability metrics must be evaluated against thresholds.

Avoid when: The campaign has not started sending yet.

Prerequisites: none

Verify with: `campaigns.get`

Retry guidance: Retry is safe; the guard re-reads current metrics.

## Run subscriber hygiene (`ops.subscribers.hygiene`)

Contract maturity: `stable`; effects: `write:subscriber, suppression:audience`; confirmation: `required`; retry: `conditional`.

Use when: Subscribers whose Listmonk profile has not been modified for a period, and who can still receive mail, must be identified for winback or sunset workflows.

Avoid when: Selection must reflect engagement: updated_at does not move on sends, opens, or clicks, so an engaged reader with an untouched profile is selected. The sunset must stay reversible: blocklisting marks every list membership unsubscribed and unblocklisting does not restore them.

Prerequisites: `subscribers.list`, `lists.list`

Verify with: `subscribers.list`

Retry guidance: Run dry_run first, then echo the reported subscriber_ids paired in order with the result's subscriberUpdatedAt observations as subscriber_guards — a guarded destructive retry skips subscribers whose raw updated_at moved (its own first attempt's blocklist advances it, and so does any external profile edit) while untouched members still run, and an already-present target membership is skipped because a list add does not move updated_at; check failedSubscribers, recover a partially applied subscriber with a guarded retry or a fresh dry run, and because Listmonk has no conditional mutation, verify with subscribers.list after a guarded run; without the guards, a re-eligible subscriber receives a new effect.

## Sync template registry (`ops.templates.registry-sync`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `never`; retry: `safe`.

Use when: Listmonk templates must be captured into the local version registry.

Avoid when: No templates have changed since the last sync.

Prerequisites: `templates.list`

Verify with: `ops.templates.registry-history`

Retry guidance: Retry is safe; unchanged templates are skipped.

## Show template version history (`ops.templates.registry-history`)

Contract maturity: `stable`; effects: `read:template`; confirmation: `never`; retry: `safe`.

Use when: A template's stored version history must be inspected.

Avoid when: The template has not been synced into the registry.

Prerequisites: `ops.templates.registry-sync`

Verify with: none

Retry guidance: Use a version's previousVersionId as to_version_id when pinning rollback; older versions without a link use the previous entry in capture order. Retry transient read failures with bounded backoff.

## Promote template version (`ops.templates.registry-promote`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `required`; retry: `conditional`.

Use when: A previously captured template version must be restored to Listmonk.

Avoid when: The target version is already the active remote template. The target version lacks body_source while the live template has one; Listmonk retains the live source and the executor rejects this restore, even with force.

Prerequisites: `ops.templates.registry-history`

Verify with: `templates.get`

Retry guidance: Echo the observed remote template hash as expected_remote_hash — ops.templates.registry-sync's per-template hash output carries it for the current remote content, and registry-history exposes the stored snapshot hashes — so an ambiguous retry conflicts on any intervening remote change — another promotion included — instead of overwriting it; an already-current target is a documented `promoted: false` no-op that issues no write, while a promotion that changed the remote hash conflicts on its own echo — on conflict reconcile with templates.get and ops.templates.registry-history before deciding; without the pin (or with force), inspect templates.get first. Promotion fails closed before writing if the target lacks body_source but the live template has one; force does not bypass this because Listmonk retains the live source.

## Rollback template version (`ops.templates.registry-rollback`)

Contract maturity: `stable`; effects: `write:template`; confirmation: `required`; retry: `conditional`.

Use when: A template must be reverted to the stored version that was active before its latest captured edit.

Avoid when: No previous version exists in the registry. The rollback target lacks body_source while the live template has one; Listmonk retains the live source and the executor rejects this restore.

Prerequisites: `ops.templates.registry-history`

Verify with: `templates.get`

Retry guidance: Pin the full set — from_version_id (observed active), to_version_id (the resolved live version's recorded predecessor, or its prior capture for older versions without a link), expected_head_revision, and expected_remote_hash — so an ambiguous retry conflicts on any intervening registry change (an A → B → A cycle included) or is a documented no-op for a freshly observed pin set; when live content has drifted outside the registry, the explicit target authorizes overwriting it relative to the active version. A successful rollback advances the head revision, so a retry echoing the original pins conflicts even after its own success — on that conflict reconcile with ops.templates.registry-history and templates.get, where an already-applied rollback shows the target active; with any pin missing, do the same inspection before retrying. Rollback fails closed before writing if the target lacks body_source but the live template has one; no override is available because Listmonk retains the live source.

## List A/B tests (`abtest.list`)

Contract maturity: `stable`; effects: `read:experiment`; confirmation: `never`; retry: `safe`.

Use when: A/B tests must be discovered or enumerated.

Avoid when: A specific test ID is already known.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get A/B test (`abtest.get`)

Contract maturity: `stable`; effects: `read:experiment`; confirmation: `never`; retry: `safe`.

Use when: A specific A/B test must be inspected by ID.

Avoid when: The test ID is unknown.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Record A/B test conversion (`abtest.conversion.record`)

Contract maturity: `experimental`; effects: `write:experiment`; confirmation: `required`; retry: `safe`.

Use when: An external signup or purchase must be attributed to an A/B test variant.

Avoid when: The subscriber assignment or event ID is unknown.

Prerequisites: `abtest.get`

Verify with: `abtest.analyze`

Retry guidance: Retry an identical event ID and payload; inspect a conflict before using a new ID.

## Create A/B test (`abtest.create`)

Contract maturity: `stable`; effects: `write:experiment, write:campaign, delivery:bulk:scheduled`; confirmation: `required`; retry: `conditional`.

Use when: A new A/B test must be created.

Avoid when: An existing test should be updated.

Prerequisites: none

Verify with: `abtest.get`

Retry guidance: Verify the outcome with abtest.list after an ambiguous create. Non-launching holdout creates converge on retry via the persisted seed and adopted tagged campaigns and lists; auto-launching and full-split creates need the remote campaigns and lists inspected before repeating.

## Analyze A/B test (`abtest.analyze`)

Contract maturity: `stable`; effects: `read:experiment`; confirmation: `never`; retry: `safe`.

Use when: A/B test results must be statistically evaluated.

Avoid when: The test has not started or has insufficient data.

Prerequisites: `abtest.get`

Verify with: none

Retry guidance: Retry is safe; the analysis is read-only.

## Launch A/B test (`abtest.launch`)

Contract maturity: `stable`; effects: `write:experiment, write:campaign, delivery:bulk:scheduled`; confirmation: `required`; retry: `reconcile`.

Use when: A draft A/B test is ready to go live.

Avoid when: The test has validation errors.

Prerequisites: `abtest.get`

Verify with: `abtest.get`

Retry guidance: Verify the launch with abtest.get before retrying; a recorded launch repeats as a no-op that returns the persisted test.

## Stop A/B test (`abtest.stop`)

Contract maturity: `stable`; effects: `write:experiment, write:campaign, delete:campaign, delete:list, suppression:audience`; confirmation: `required`; retry: `reconcile`.

Use when: A running or scheduled A/B test must be stopped.

Avoid when: The test has already reached a terminal status.

Prerequisites: `abtest.get`

Verify with: `abtest.get`

Retry guidance: Verify the stop with abtest.get before retrying; a completed stop repeats as a no-op and remote cleanup skips already-removed resources.

## Delete A/B test (`abtest.delete`)

Contract maturity: `stable`; effects: `delete:experiment, delete:campaign, delete:list, suppression:audience`; confirmation: `required`; retry: `reconcile`.

Use when: An A/B test must be permanently removed.

Avoid when: The test is still running.

Prerequisites: `abtest.get`

Verify with: `abtest.list`

Retry guidance: Verify the test is gone with abtest.list before retrying; a completed repeat reports deleted: false and skips already-removed remote resources.

## Recommend A/B test sample size (`abtest.recommend-sample-size`)

Contract maturity: `stable`; effects: `read:experiment`; confirmation: `never`; retry: `safe`.

Use when: A sample size recommendation is needed before creating a test.

Avoid when: The list sizes are unknown.

Prerequisites: `lists.list`

Verify with: none

Retry guidance: Retry is safe; the recommendation is read-only.

## Deploy A/B test winner (`abtest.deploy-winner`)

Contract maturity: `stable`; effects: `write:experiment, delivery:bulk:immediate`; confirmation: `required`; retry: `safe`.

Use when: A winning variant must be deployed to the holdout group.

Avoid when: No statistically significant winner has been identified.

Prerequisites: `abtest.analyze`

Verify with: `abtest.get`

Retry guidance: Retry directly: a campaign already tagged winner:deployed for the test is adopted rather than duplicated; verify the holdout campaign state with campaigns.list by the abtest tag when the outcome stays ambiguous.

## Run A/B test (`abtest.run`)

Contract maturity: `stable`; effects: `write:experiment, delivery:bulk:immediate`; confirmation: `required`; retry: `conditional`.

Use when: An A/B test must run through its lifecycle without manual steps.

Avoid when: The test requires manual review between stages.

Prerequisites: `abtest.get`

Verify with: `abtest.get`

Retry guidance: Echo the abtest.get output's status and updatedAt fields verbatim as the expected_status and expected_updated_at inputs so an ambiguous retry conflicts instead of acting on a moved test; without both guards, inspect abtest.get before retrying.

## Tick A/B tests (`abtest.tick`)

Contract maturity: `stable`; effects: `write:experiment, delivery:bulk:immediate, suppression:audience`; confirmation: `required`; retry: `conditional`.

Use when: Non-terminal A/B tests must be advanced by one lifecycle step. Opt-outs recorded on kept A/B temporary lists must be carried to the source lists on a schedule.

Avoid when: One test's opt-outs must be carried right now; use abtest.sync-optouts.

Prerequisites: `abtest.list`

Verify with: `abtest.list`

Retry guidance: Echo a failed tick's claim_steps output (or the structured recovery_set on its error) so an ambiguous retry re-attempts exactly the originally due tests at their pre-tick statuses; winner deployment is externally visible, so verify the test's campaigns before repeating. Without the echoed set, inspect abtest.list before another tick.

## Reconcile A/B test state (`abtest.reconcile`)

Contract maturity: `stable`; effects: `write:experiment`; confirmation: `required`; retry: `conditional`.

Use when: Persisted A/B test state must be checked or repaired.

Avoid when: No drift is suspected.

Prerequisites: `abtest.list`

Verify with: `abtest.list`

Retry guidance: Echo a prior reconcile's results output as recovery_set so an ambiguous retry re-examines exactly those tests; without the echoed set, inspect abtest.list before retrying.

## Export A/B test assignment manifest (`abtest.export-assignment`)

Contract maturity: `stable`; effects: `read:experiment`; confirmation: `never`; retry: `safe`.

Use when: A deterministic assignment manifest must be exported.

Avoid when: The test was not provisioned with deterministic assignments.

Prerequisites: `abtest.get`

Verify with: none

Retry guidance: Retry is safe; the export is read-only.

## Sync A/B test opt-outs (`abtest.sync-optouts`)

Contract maturity: `stable`; effects: `suppression:audience, write:experiment`; confirmation: `required`; retry: `safe`.

Use when: Recipients unsubscribed from A/B variant or winner emails and must stop receiving campaigns sent to the tests' source lists. Opt-outs on a completed, stopped, or deleted A/B test's kept temporary lists must be carried before the next campaign to its source lists.

Avoid when: The opt-outs only need inspecting; run it with dry_run instead.

Prerequisites: `abtest.list`

Verify with: `subscribers.get`

Retry guidance: Retry identical transient failures directly; carried opt-outs are recorded and skipped, and a dry run reports what is still pending.

## List bounces (`bounces.list`)

Contract maturity: `stable`; effects: `read:bounce`; confirmation: `never`; retry: `safe`.

Use when: Bounce records must be discovered, filtered by campaign or source, or audited before cleanup.

Avoid when: A specific bounce record is already known by ID.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Get bounce (`bounces.get`)

Contract maturity: `stable`; effects: `read:bounce`; confirmation: `never`; retry: `safe`.

Use when: A single bounce record must be inspected by its numeric ID, including its subscriber attribution and diagnostic metadata.

Avoid when: The bounce ID is not known and discovery is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Delete bounce (`bounces.delete`)

Contract maturity: `stable`; effects: `delete:bounce`; confirmation: `required`; retry: `reconcile`.

Use when: A bounce record must be removed from Listmonk's history.

Avoid when: The record is still needed for deliverability forensics or an audit trail.

Prerequisites: `bounces.get`

Verify with: `bounces.list`

Retry guidance: Verify the record is gone with bounces.list before repeating; Listmonk acknowledges an already-deleted ID with success.

## Prune bounce records (`bounces.prune`)

Contract maturity: `stable`; effects: `maintenance:prune:destructive`; confirmation: `required`; retry: `safe`.

Use when: Bounce history must be cleaned up after review, one bounded previewed batch at a time.

Avoid when: Bounce records are still needed for deliverability forensics or an audit trail.

Prerequisites: `bounces.list`

Verify with: `bounces.list`

Retry guidance: Run dry_run first, then echo the reported bounce_ids with dry_run false; repeating that exact request deletes nothing new. Acknowledgements are not existence proofs — verify the surviving set with bounces.list.

## Read server build identity (`system.about`)

Contract maturity: `stable`; effects: `read:system`; confirmation: `never`; retry: `safe`.

Use when: The exact Listmonk version or build must be confirmed before a version-sensitive operation.

Avoid when: Only reachability matters — prefer control.status.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Read server logs (`system.logs`)

Contract maturity: `stable`; effects: `read:system`; confirmation: `never`; retry: `safe`.

Use when: Server-side startup, messenger, or importer behavior must be diagnosed from the instance's own log.

Avoid when: Import-session detail is enough — prefer subscribers.import.logs.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Restart Listmonk to apply settings (`system.reload`)

Contract maturity: `stable`; effects: `maintenance:restart:destructive`; confirmation: `required`; retry: `unsafe`.

Use when: Saved settings must take effect, no campaign is running, and transactional sending can pause for the restart.

Avoid when: A campaign is running — the restart interrupts it, which is why Listmonk's own settings save skips its automatic restart while campaigns run. Transactional messages were accepted moments ago — messages still queued in memory are dropped by the restart. No settings changed since the last restart.

Prerequisites: `settings.get`, `campaigns.list`

Verify with: `system.about`

Retry guidance: Do not repeat blindly: every request restarts Listmonk again. After a lost response, wait until system.about answers before deciding whether another restart is still needed.

## Toggle the campaign archive page (`campaigns.archive`)

Contract maturity: `stable`; effects: `write:campaign`; confirmation: `never`; retry: `safe`.

Use when: A finished campaign's public archive page must be published or withdrawn.

Avoid when: The campaign is not finished — archive pages apply to sent campaigns.

Prerequisites: `campaigns.get`

Verify with: `campaigns.get`

Retry guidance: Repeat safely; verify the archive flag through campaigns.get after an ambiguous result.

## Resend the double opt-in email (`subscribers.send-optin`)

Contract maturity: `stable`; effects: `delivery:single:immediate`; confirmation: `never`; retry: `unsafe`.

Use when: A subscriber requested the double opt-in confirmation email again.

Avoid when: The subscriber never consented — an opt-in email is still a delivery.

Prerequisites: `subscribers.get`

Verify with: none

Retry guidance: Do not blindly repeat: each confirmed request re-sends the message. Verify the inbox before retrying.

## Read installation settings (redacted) (`settings.get`)

Contract maturity: `stable`; effects: `read:settings`; confirmation: `never`; retry: `safe`.

Use when: Delivery, privacy, upload, or security configuration must be inspected; credentials never are — they are redacted before the result leaves the executor.

Avoid when: The unredacted document is required — no shared surface exposes it.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Garbage-collect subscribers (`maintenance.gc-subscribers`)

Contract maturity: `stable`; effects: `maintenance:prune:destructive`; confirmation: `required`; retry: `reconcile`.

Use when: An operator has explicitly approved deleting every orphaned or blocklisted subscriber in one batch.

Avoid when: Any subscriber in the set might still be wanted — the server offers no preview, so review subscribers.list first.

Prerequisites: `subscribers.list`

Verify with: `subscribers.list`

Retry guidance: Verify with subscribers.list before repeating; a repeat reports count 0 when the first run completed.

## Garbage-collect unconfirmed subscriptions (`maintenance.gc-unconfirmed`)

Contract maturity: `stable`; effects: `maintenance:prune:destructive`; confirmation: `required`; retry: `reconcile`.

Use when: An operator has explicitly approved deleting every subscription unconfirmed before the cutoff.

Avoid when: Double opt-in campaigns may legitimately have pending confirmations — choose the cutoff with that window in mind.

Prerequisites: `subscribers.list`

Verify with: `subscribers.list`

Retry guidance: Verify with subscribers.list before repeating; a repeat reports count 0 when the first run completed.

## Send an SMTP configuration test message (`settings.test-smtp`)

Contract maturity: `stable`; effects: `delivery:single:immediate`; confirmation: `never`; retry: `unsafe`.

Use when: A candidate SMTP configuration must be verified against a real server before being applied to settings.

Avoid when: The already-configured pool only needs a health probe — prefer providers.status.

Prerequisites: `settings.get`

Verify with: none

Retry guidance: Do not blindly repeat: each request sends another message. Inspect the returned log lines before retrying.

## Get subscriber bounces (`subscribers.bounces.get`)

Contract maturity: `stable`; effects: `read:bounce`; confirmation: `never`; retry: `safe`.

Use when: A subscriber's full bounce history must be reviewed before cleanup or deliverability triage.

Avoid when: Bounce discovery across subscribers is required.

Prerequisites: none

Verify with: none

Retry guidance: Retry transient read failures with bounded backoff.

## Delete subscriber bounces (`subscribers.bounces.delete`)

Contract maturity: `stable`; effects: `delete:bounce`; confirmation: `required`; retry: `reconcile`.

Use when: A subscriber's bounce history must be cleared, typically before a redelivery attempt.

Avoid when: The bounce history is still needed for deliverability forensics or an audit trail.

Prerequisites: `subscribers.bounces.get`

Verify with: `subscribers.bounces.get`

Retry guidance: Verify the history is empty with subscribers.bounces.get before repeating; the acknowledgement is not an existence proof.

## Garbage-collect campaign analytics (`maintenance.gc-analytics`)

Contract maturity: `stable`; effects: `maintenance:prune:destructive`; confirmation: `required`; retry: `reconcile`.

Use when: An operator has explicitly approved deleting analytics older than the cutoff to reclaim database space.

Avoid when: Analytics reporting for the window is still needed — the deletion is irreversible and crosses every campaign.

Prerequisites: `campaigns.analytics`

Verify with: `campaigns.analytics`

Retry guidance: Verify with campaigns.analytics before repeating; the server reports only a boolean acknowledgement.

## Reconcile user-role manifest (`user-roles.reconcile`)

Contract maturity: `stable`; effects: `write:user-role`; confirmation: `required`; retry: `reconcile`.

Use when: A versioned least-privilege user-role manifest must be planned or applied.

Avoid when: A single role should be inspected without a full manifest. The protected Super Admin role is the intended target. Per-list access is needed — Listmonk 6.2 grants list:get and list:manage only through list roles, so a user-role manifest carrying them is rejected before any remote call.

Prerequisites: none

Verify with: none

Retry guidance: Re-run reconcile in dry-run mode after a partial apply to verify the remaining desired state before applying again.

# Typed playbooks

## `campaign.safe-start` — Safely start a campaign

Inspect and preflight a reviewed campaign, obtain human approval, start bulk delivery, and verify the resulting state.

Inputs:

- `campaign_id` (`number`, required): Listmonk campaign ID to start

Steps:

1. `inspect` → `campaigns.get` (none approval). Inspect the current campaign and its lifecycle status.
2. `preflight` → `ops.campaign.preflight` (none approval). Run pre-send checks against the final campaign. Guard: `summary.fail equals 0`; on failure: Do not start delivery while any preflight check fails.
3. `start` → `campaigns.start` (human approval). Begin bulk delivery after explicit human confirmation.
4. `verify` → `campaigns.get` (none approval). Verify that the campaign entered the running state. Guard: `status equals "running"`; on failure: Stop and reconcile the campaign state if running cannot be verified.

Recovery operation: `campaigns.get`

## `campaign.safe-schedule` — Safely schedule a campaign

Inspect and preflight a reviewed campaign, obtain human approval, schedule delivery, and verify the resulting state.

Inputs:

- `campaign_id` (`number`, required): Listmonk campaign ID to schedule
- `send_at` (`string`, required): Future delivery timestamp

Steps:

1. `inspect` → `campaigns.get` (none approval). Inspect the campaign and its current status.
2. `preflight` → `ops.campaign.preflight` (none approval). Run pre-send checks against the final campaign. Guard: `summary.fail equals 0`; on failure: Do not schedule while any preflight check fails.
3. `schedule` → `campaigns.schedule` (human approval). Schedule bulk delivery after explicit human confirmation.
4. `verify` → `campaigns.get` (none approval). Verify the campaign entered the scheduled state. Guard: `status equals "scheduled"`; on failure: Stop and reconcile if scheduling cannot be verified.

Recovery operation: `campaigns.get`

## `template.safe-promote` — Safely promote a template version

Inspect remote and stored template state, obtain human approval, promote an expected version, and verify the result.

Inputs:

- `template_id` (`number`, required): Listmonk template ID
- `version_id` (`string`, required): Stored registry version ID to promote

Steps:

1. `capture-remote` → `ops.templates.registry-sync` (none approval). Capture the current Listmonk template and its canonical content hash. Guard: `errors.length equals 0`; on failure: Do not promote when the remote template capture fails.
2. `inspect-history` → `ops.templates.registry-history` (none approval). Inspect stored template versions.
3. `promote` → `ops.templates.registry-promote` (human approval). Promote the selected version after explicit approval.
4. `verify` → `templates.get` (none approval). Re-read the remote template after promotion.

Recovery operation: `templates.get`

## `abtest.safe-run` — Safely advance one A/B test

Inspect an experiment, obtain human approval for its next lifecycle action, execute one step, and re-read persisted state.

Inputs:

- `test_id` (`string`, required): Persisted A/B test ID

Steps:

1. `inspect` → `abtest.get` (none approval). Inspect current experiment status and gates.
2. `run` → `abtest.run` (human approval). Advance exactly one lifecycle step after explicit approval.
3. `verify` → `abtest.get` (none approval). Read persisted experiment state after the action.

Recovery operation: `abtest.get`

## `campaign.deliverability-guard` — Guard campaign deliverability

Inspect a live campaign, evaluate deliverability metrics, pause on bounce breach and optionally on mature engagement breach, and verify the resulting state.

Inputs:

- `campaign_id` (`number`, required): Listmonk campaign ID to guard
- `pause_on_engagement_breach` (`boolean`, required): Explicitly allow pausing for open/click breaches after the observation gates; false pauses only for bounce breaches

Steps:

1. `inspect` → `campaigns.get` (none approval). Inspect the campaign and its current status. Guard: `status equals "running"`; on failure: Only guard campaigns that are currently running.
2. `evaluate` → `ops.campaign.deliverability-guard` (human approval). Evaluate deliverability metrics and pause for bounce breaches or approved mature engagement breaches.
3. `verify` → `campaigns.get` (none approval). Verify the campaign state after the guard decision.

Recovery operation: `campaigns.get`

## `provider.health-check` — Check provider health

Inspect provider status, test API access, and verify DNS records without sending mail.

Inputs:

- `provider_id` (`string`, required): Configured provider profile ID

Steps:

1. `status` → `providers.status` (none approval). Inspect the provider configuration and credential status.
2. `api-test` → `providers.test` (none approval). Test provider API access without sending mail.
3. `dns-check` → `deliverability.dns-check` (none approval). Verify DMARC, DKIM, and custom MAIL FROM DNS records.

Recovery operation: `providers.status`

## `webhook.retention` — Prune terminal webhook delivery history

Preview the oldest terminal webhook deliveries past a retention window, then delete exactly the previewed set inside the previewed cutoff.

Inputs:

- `older_than_days` (`number`, required): Retention age in days for terminal delivery records

Steps:

1. `preview` → `webhooks.prune` (human approval). Preview the bounded oldest terminal batch past the retention window and capture its exact delivery ids and cutoff. Guard: `dry_run equals true`; on failure: The retention preview must stay a dry run.
2. `delete` → `webhooks.prune` (human approval). Delete exactly the previewed delivery ids inside the previewed cutoff; repeating the same request is a no-op.

Recovery operation: `webhooks.delivery.list`

## `template.release` — Release templates from a manifest to a typed sender

Take versioned templates from a reviewed manifest to application code that sends them: check the manifest for drift, render it locally with sample data, plan and apply it after human approval, verify that nothing is left to change, and resolve the per-environment template IDs that a typed sender binds. Authoring the manifest (step 1 of the template release guide) happens before this playbook; sending through defineTransactionalTemplate (step 6) happens in the application afterwards.

Inputs:

- `templates` (`string`, required): The templates array of the versioned template manifest (schema_version 1), with inline body text, passed unchanged as the templates parameter of templates.check and templates.reconcile; CLI body_file entries must be inlined for MCP. Playbook inputs are declared as primitives, so this input carries the structured array.
- `locales` (`string`, required): The locales array of the locale map, passed unchanged as the locales parameter of templates.resolve. Playbook inputs are declared as primitives, so this input carries the structured array.
- `messages` (`string`, required): The messages record of the locale map, naming the exact tx template for each message key and locale, passed unchanged as the messages parameter of templates.resolve. Playbook inputs are declared as primitives, so this input carries the structured record.

Steps:

1. `check` → `templates.check` (none approval). Compare the manifest with the server using template reads only. No drift means the manifest already matches; drift lists the entries and fields that an apply would create or update.
2. `render-locally` → `templates.check` (none approval). Before applying, render the changed entries with sample data using the repository's local 'bun run test:tx-template' command against the loopback Compose stack and Mailpit. It is a local repository command, not an operations call, so this step repeats the read-only manifest check and does not replace the local render.
3. `plan` → `templates.reconcile` (human approval). Plan the manifest as a dry run and review which templates would be created or updated. Guard: `dry_run equals true`; on failure: The release plan must stay a dry run.
4. `apply` → `templates.reconcile` (human approval). Apply the reviewed manifest after explicit human approval. Listmonk has no multi-template transaction: if an apply fails part way, inspect the result, fix the cause, and run the same manifest again.
5. `verify` → `templates.check` (none approval). Confirm that the server now matches the manifest. Guard: `drift equals false`; on failure: Stop and inspect the apply result while the server still differs from the manifest.
6. `resolve` → `templates.resolve` (none approval). Resolve the locale map to exact tx template IDs for this environment. The application binds each resolved ID with defineTransactionalTemplate and sends through it.

Recovery operation: `templates.check`
