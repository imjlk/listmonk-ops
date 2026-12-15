# Email Operations Specification

> Generated from `@listmonk-ops/operations/specs`. Do not edit manually.

## `campaigns.get`

Get a campaign by ID

- Resource / verb: `campaign.get`
- MCP tool: `listmonk_get_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.6.0`

## `campaigns.schedule`

Schedule a campaign to send at a specific time. Validates the current status allows the transition. Destructive because a scheduled campaign will begin mass delivery at the configured time.

- Resource / verb: `campaign.schedule`
- MCP tool: `listmonk_schedule_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:bulk:scheduled`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.6.0`
- State: `draft | paused -> scheduled` (target-state no-op allowed)

## `subscribers.blocklist`

Add a batch of subscribers to the blocklist (action: add). Processes subscribers in chunks and supports dry-run, max-items cap, and continue-on-error. Destructive because blocklisting suppresses mail delivery for the entire batch.

- Resource / verb: `subscriber.blocklist`
- MCP tool: `listmonk_blocklist_subscribers`
- Contract source: input `typescript`, output `typescript`
- Effects: `suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.6.0`
- State: `enabled | disabled -> blocklisted` (target-state no-op allowed)

## `campaigns.start`

Transition a campaign into the running status. Validates the current status allows the transition. Destructive because this begins mass delivery immediately.

- Resource / verb: `campaign.start`
- MCP tool: `listmonk_start_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:bulk:immediate`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.7.0`
- State: `draft | paused -> running` (target-state no-op allowed)

## `campaigns.cancel`

Transition a campaign into the cancelled status. Validates the current status allows the transition. Destructive because the cancellation is irreversible.

- Resource / verb: `campaign.cancel`
- MCP tool: `listmonk_cancel_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.7.0`
- State: `running | paused -> cancelled` (target-state no-op allowed)

## `transactional.send`

Send a transactional email through Listmonk

- Resource / verb: `message.send`
- MCP tool: `listmonk_send_transactional`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:single:immediate`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.7.0`

## `transactional.list`

Inspect redacted idempotency records for the selected Listmonk target; only reads a Postgres claim store, but may create the file claim store or upgrade a version 1 file.

- Resource / verb: `message.list`
- MCP tool: `listmonk_transactional_records`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:message`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.18.0`

## `transactional.reconcile`

Record an explicit operator delivery decision or permit a later retry without sending mail.

- Resource / verb: `message.reconcile`
- MCP tool: `listmonk_reconcile_transactional`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:message`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `unsafe`
- Stability: `stable` since `0.18.0`

## `ops.campaign.preflight`

Run pre-send checks against a Listmonk campaign

- Resource / verb: `campaign.preflight`
- MCP tool: `listmonk_ops_preflight`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.7.0`

## `specs.search`

Search shared Listmonk operation contracts and agent guidance by intent, family, resource, or verb.

- Resource / verb: `spec.search`
- MCP tool: `listmonk_schema_search`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:spec`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `specs.describe`

Describe one shared operation by operation ID or MCP tool name, including safety, retry, and agent guidance.

- Resource / verb: `spec.describe`
- MCP tool: `listmonk_schema_describe`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:spec`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `playbooks.list`

List typed operation playbooks that encode safe multi-step Listmonk workflows.

- Resource / verb: `playbook.list`
- MCP tool: `listmonk_list_playbooks`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:playbook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `playbooks.get`

Get a typed operation playbook and the operation contracts referenced by its steps.

- Resource / verb: `playbook.get`
- MCP tool: `listmonk_playbook_get`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:playbook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `control.capabilities`

Summarize shared operation families, typed specification coverage, resources, and playbooks.

- Resource / verb: `control.capabilities`
- MCP tool: `listmonk_capabilities`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `control.prime`

Return installation capabilities and goal-oriented operation and playbook recommendations for an AI agent.

- Resource / verb: `control.prime`
- MCP tool: `listmonk_prime`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `control.status`

Check catalog integrity, typed specification coverage, runtime identity, public health, authentication, and selected collection read access.

- Resource / verb: `control.status`
- MCP tool: `listmonk_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `control.config`

Inspect the selected connection profile, configuration sources, credential reference, and default state directory without reading secret values.

- Resource / verb: `control.config`
- MCP tool: `listmonk_config`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.18.0`

## `webhooks.list`

List configured outbound webhook endpoints without exposing signing secret values.

- Resource / verb: `webhook.list`
- MCP tool: `listmonk_webhooks_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:webhook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.create`

Create an HTTPS endpoint using an environment-variable secret reference and typed event filters.

- Resource / verb: `webhook.create`
- MCP tool: `listmonk_webhooks_create`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:webhook`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.8.0`

## `webhooks.update`

Update endpoint metadata, delivery policy, enabled state, or event filters without storing a secret value.

- Resource / verb: `webhook.update`
- MCP tool: `listmonk_webhooks_update`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:webhook`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.delete`

Delete an endpoint and exhaust its unfinished delivery records.

- Resource / verb: `webhook.delete`
- MCP tool: `listmonk_webhooks_delete`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:webhook`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.8.0`

## `webhooks.test`

Queue and immediately send one signed webhook.test event to a selected endpoint.

- Resource / verb: `webhook.test`
- MCP tool: `listmonk_webhooks_test`
- Contract source: input `typescript`, output `typescript`
- Effects: `webhook:single`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.dispatch`

Claim due outbox deliveries and send signed HTTPS requests with bounded retries.

- Resource / verb: `webhook.dispatch`
- MCP tool: `listmonk_webhooks_dispatch`
- Contract source: input `typescript`, output `typescript`
- Effects: `webhook:bulk`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.delivery.list`

Inspect redacted outbox delivery state, attempts, status codes, and stored-error presence.

- Resource / verb: `webhook.list`
- MCP tool: `listmonk_webhook_deliveries_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:webhook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.delivery.retry`

Requeue one retryable or exhausted delivery for a fresh bounded attempt cycle.

- Resource / verb: `webhook.retry`
- MCP tool: `listmonk_webhook_delivery_retry`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:webhook`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.reconcile`

Recover expired worker leases and exhaust deliveries whose endpoint is missing or disabled.

- Resource / verb: `webhook.reconcile`
- MCP tool: `listmonk_webhooks_reconcile`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:recover:recoverable`
- Policy: confirmation `never`, audit `required`, dry-run `true`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.prune`

Preview or delete bounded terminal delivery records older than a retention cutoff. Destructive runs echo the exact delivery ids and `before` cutoff a dry run reported, so a retry deletes nothing new.

- Resource / verb: `webhook.prune`
- MCP tool: `listmonk_webhooks_prune`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:prune:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.tick`

Reconcile expired leases, claim due outbox records, and send one bounded delivery batch.

- Resource / verb: `webhook.tick`
- MCP tool: `listmonk_webhooks_tick`
- Contract source: input `typescript`, output `typescript`
- Effects: `webhook:bulk`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.runtime.status`

Inspect durable schema, endpoint circuit, dead-letter, delivery, and worker heartbeat health.

- Resource / verb: `webhook.status`
- MCP tool: `listmonk_webhooks_runtime_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:webhook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.inbound.ingest`

Normalize a verified provider delivery event into the shared versioned event envelope and durable outbox; unsubscribe events require a subscriber UUID and metadata is limited to 16 KiB.

- Resource / verb: `webhook.ingest`
- MCP tool: `listmonk_webhooks_inbound_ingest`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:webhook`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.dlq.list`

List exhausted delivery records that require operator review.

- Resource / verb: `webhook.list`
- MCP tool: `listmonk_webhooks_dlq_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:webhook`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `webhooks.dlq.replay`

Preview or requeue a bounded set of reviewed dead-letter deliveries. Destructive runs echo the exact delivery ids a dry run reported.

- Resource / verb: `webhook.replay`
- MCP tool: `listmonk_webhooks_dlq_replay`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:replay:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `conditional`
- Stability: `stable` since `0.8.0`

## `webhooks.circuit.reset`

Close one endpoint circuit after the operator has corrected its failure.

- Resource / verb: `webhook.reset`
- MCP tool: `listmonk_webhooks_circuit_reset`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:webhook`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.8.0`

## `sequences.simulate`

Explain a bounded snapshot path with a fixed clock; never send, claim, enroll or predict delivery beyond the first send boundary.

- Resource / verb: `sequence.simulate`
- MCP tool: `listmonk_sequences_simulate`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `experimental` since `0.21.0`

## `sequences.validate`

Validate typed send, wait, wait-until, condition, and stop steps without persisting a sequence.

- Resource / verb: `sequence.validate`
- MCP tool: `listmonk_sequences_validate`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `sequences.create`

Create an active sequence with an immutable first revision.

- Resource / verb: `sequence.create`
- MCP tool: `listmonk_sequences_create`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:sequence`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `sequences.update`

Append an immutable revision while existing enrollments stay pinned to their original revision.

- Resource / verb: `sequence.update`
- MCP tool: `listmonk_sequences_update`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:sequence`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `sequences.list`

List redacted sequence definitions and revision summaries.

- Resource / verb: `sequence.list`
- MCP tool: `listmonk_sequences_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `sequences.get`

Get one redacted sequence definition with immutable revision summaries.

- Resource / verb: `sequence.get`
- MCP tool: `listmonk_sequences_get`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `sequences.delete`

Delete a sequence only after all of its enrollments have reached terminal states.

- Resource / verb: `sequence.delete`
- MCP tool: `listmonk_sequences_delete`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:sequence`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `sequences.enroll`

Pin one subscriber to the current immutable sequence revision and schedule its first step.

- Resource / verb: `sequence.enroll`
- MCP tool: `listmonk_sequences_enroll`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:single:scheduled`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `sequences.enrollments.list`

List redacted sequence enrollments so operators can discover pending, failed, or ambiguous work.

- Resource / verb: `sequence.list`
- MCP tool: `listmonk_sequences_enrollments_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `sequences.enrollments.get`

Get one redacted sequence enrollment including its current step, status, and error presence.

- Resource / verb: `sequence.get`
- MCP tool: `listmonk_sequences_enrollments_get`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `sequences.pause`

Pause new enrollment execution while preserving durable enrollment state.

- Resource / verb: `sequence.pause`
- MCP tool: `listmonk_sequences_pause`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:sequence`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`
- State: `active -> paused` (target-state no-op allowed)

## `sequences.resume`

Resume claiming due enrollments for a paused sequence.

- Resource / verb: `sequence.resume`
- MCP tool: `listmonk_sequences_resume`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:sequence`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`
- State: `paused -> active` (target-state no-op allowed)

## `sequences.tick`

Claim a bounded due-enrollment batch and execute one typed step per enrollment.

- Resource / verb: `sequence.tick`
- MCP tool: `listmonk_sequences_tick`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:bulk:immediate`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `sequences.reconcile`

Preview or recover expired enrollment leases, or explicitly resolve one ambiguous send.

- Resource / verb: `sequence.reconcile`
- MCP tool: `listmonk_sequences_reconcile`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:recover:recoverable, maintenance:resolve:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `sequences.status`

Inspect durable schema, definitions, enrollment states, due work, leases, and worker heartbeats.

- Resource / verb: `sequence.status`
- MCP tool: `listmonk_sequences_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:sequence`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `providers.list`

List configured provider profiles without exposing credential references.

- Resource / verb: `provider.list`
- MCP tool: `listmonk_providers_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `providers.status`

Inspect provider account, identity, and Listmonk delivery configuration.

- Resource / verb: `provider.status`
- MCP tool: `listmonk_providers_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `providers.test`

Run a bounded read-only provider API authentication and connectivity probe without sending mail.

- Resource / verb: `provider.test`
- MCP tool: `listmonk_providers_test`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `providers.quota`

Read provider daily quota, rate limit, usage, sandbox, and enforcement status.

- Resource / verb: `provider.quota`
- MCP tool: `listmonk_providers_quota`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `providers.webhook-status`

Inspect Listmonk bounce webhook configuration and the latest provider event freshness.

- Resource / verb: `provider.webhook-status`
- MCP tool: `listmonk_providers_webhook_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `deliverability.dns-check`

Resolve DMARC, DKIM, custom MAIL FROM SPF/MX, and alignment records for a provider profile.

- Resource / verb: `provider.dns-check`
- MCP tool: `listmonk_deliverability_dns_check`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `deliverability.doctor`

Compose provider, Listmonk, quota, webhook, and DNS diagnostics into one readiness report.

- Resource / verb: `provider.doctor`
- MCP tool: `listmonk_deliverability_doctor`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:provider`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `lists.list`

Get subscriber lists from Listmonk

- Resource / verb: `list.list`
- MCP tool: `listmonk_get_lists`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:list`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `lists.get`

Get a specific subscriber list by ID

- Resource / verb: `list.get`
- MCP tool: `listmonk_get_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:list`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.list`

Get subscribers from Listmonk

- Resource / verb: `subscriber.list`
- MCP tool: `listmonk_get_subscribers`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:subscriber`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.get`

Get a subscriber by ID

- Resource / verb: `subscriber.get`
- MCP tool: `listmonk_get_subscriber`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:subscriber`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `campaigns.list`

Get campaigns from Listmonk

- Resource / verb: `campaign.list`
- MCP tool: `listmonk_get_campaigns`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `campaigns.stats`

Read delivery stats (views, clicks, bounces, to_send, sent, started_at) for a campaign from Listmonk.

- Resource / verb: `campaign.stats`
- MCP tool: `listmonk_get_campaign_stats`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `templates.list`

Get templates from Listmonk

- Resource / verb: `template.list`
- MCP tool: `listmonk_get_templates`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `templates.get`

Get a template by ID

- Resource / verb: `template.get`
- MCP tool: `listmonk_get_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `media.list`

Get uploaded media files from Listmonk

- Resource / verb: `media.list`
- MCP tool: `listmonk_get_media`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:media`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `media.get`

Get an uploaded media file by ID

- Resource / verb: `media.get`
- MCP tool: `listmonk_get_media_file`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:media`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `templates.reconcile`

Plan or apply a versioned template manifest against exact-name Listmonk templates

- Resource / verb: `template.reconcile`
- MCP tool: `listmonk_reconcile_template_manifest`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `reconcile`
- Stability: `stable` since `0.12.0`

## `templates.create`

Create a template in Listmonk

- Resource / verb: `template.create`
- MCP tool: `listmonk_create_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `templates.update`

Update a template in Listmonk

- Resource / verb: `template.update`
- MCP tool: `listmonk_update_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `templates.delete`

Delete a template from Listmonk

- Resource / verb: `template.delete`
- MCP tool: `listmonk_delete_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:template`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `templates.set-default`

Set a template as the Listmonk default

- Resource / verb: `template.set-default`
- MCP tool: `listmonk_set_default_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `templates.preview`

Render the stored template to HTML exactly as campaign content would appear inside it, without sending anything.

- Resource / verb: `template.preview`
- MCP tool: `listmonk_preview_template`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `templates.check`

Compare a versioned template manifest with exact-name Listmonk templates and report which managed fields differ, without writing anything

- Resource / verb: `template.check`
- MCP tool: `listmonk_check_template_manifest`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.24.0`

## `templates.resolve`

Resolve declared message and locale template names to exact, unique tx template IDs for the selected target, without writing anything

- Resource / verb: `template.resolve`
- MCP tool: `listmonk_resolve_template_map`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.24.0`

## `lists.create`

Create a new subscriber list

- Resource / verb: `list.create`
- MCP tool: `listmonk_create_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:list`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `lists.update`

Update an existing subscriber list

- Resource / verb: `list.update`
- MCP tool: `listmonk_update_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:list`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `lists.delete`

Delete a subscriber list

- Resource / verb: `list.delete`
- MCP tool: `listmonk_delete_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:list`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `subscribers.create`

Create a subscriber in Listmonk

- Resource / verb: `subscriber.create`
- MCP tool: `listmonk_create_subscriber`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `subscribers.update`

Partially update a subscriber in Listmonk. Only provided fields change; lists (or list_uuids) replace memberships when provided, and attribs keys are merged into the stored attributes.

- Resource / verb: `subscriber.update`
- MCP tool: `listmonk_update_subscriber`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.delete`

Delete a subscriber from Listmonk

- Resource / verb: `subscriber.delete`
- MCP tool: `listmonk_delete_subscriber`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:subscriber`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `subscribers.add-to-lists`

Add a batch of subscribers to one or more lists. Processes subscribers in chunks and supports dry-run, max-items cap, and continue-on-error.

- Resource / verb: `subscriber.add-to-lists`
- MCP tool: `listmonk_add_subscribers_to_lists`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `never`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.remove-from-lists`

Remove a batch of subscribers from one or more lists. Processes subscribers in chunks and supports dry-run, max-items cap, and continue-on-error. Destructive because re-adding subscribers does not guarantee their previous per-list subscription state is reconstructed.

- Resource / verb: `subscriber.remove-from-lists`
- MCP tool: `listmonk_remove_subscribers_from_lists`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.unsubscribe-from-lists`

Mark the list memberships of a batch of subscribers as unsubscribed, keeping each membership as an opt-out record instead of deleting it, so a later add or import does not quietly resubscribe them. Processes subscribers in chunks and supports dry-run, max-items cap, and continue-on-error. Destructive because re-subscribing requires fresh consent.

- Resource / verb: `subscriber.unsubscribe-from-lists`
- MCP tool: `listmonk_unsubscribe_subscribers_from_lists`
- Contract source: input `typescript`, output `typescript`
- Effects: `suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.20.0`

## `subscribers.unblocklist`

Return blocklisted subscribers to enabled, one subscriber at a time (Listmonk 6.2 has no bulk unblocklist endpoint). Subscribers that are not blocklisted are left unchanged, and list subscriptions that blocklisting set to unsubscribed stay unsubscribed. Supports dry-run, max-items cap, and continue-on-error.

- Resource / verb: `subscriber.unblocklist`
- MCP tool: `listmonk_unblocklist_subscribers`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `never`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `subscribers.import.start`

Upload a CSV and start an asynchronous subscriber import. The importer upserts rows by email, so a repeated identical import converges; poll subscribers.import.status for progress.

- Resource / verb: `subscriber.start`
- MCP tool: `listmonk_start_subscriber_import`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.17.0`

## `subscribers.import.status`

Read the current asynchronous subscriber-import session status, including progress counters.

- Resource / verb: `subscriber.status`
- MCP tool: `listmonk_get_subscriber_import_status`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:subscriber`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `subscribers.import.stop`

Send the stop signal to the running subscriber importer and read the reset session status.

- Resource / verb: `subscriber.stop`
- MCP tool: `listmonk_stop_subscriber_import`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `subscribers.import.logs`

Read the raw importer log lines from the most recent subscriber-import session.

- Resource / verb: `subscriber.logs`
- MCP tool: `listmonk_get_subscriber_import_logs`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:subscriber`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `subscribers.export`

Read the complete data-portability export for one subscriber: profile, list subscriptions, campaign views, and link clicks.

- Resource / verb: `subscriber.export`
- MCP tool: `listmonk_export_subscriber`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:subscriber`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `campaigns.create`

Create a campaign in Listmonk

- Resource / verb: `campaign.create`
- MCP tool: `listmonk_create_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `campaigns.update`

Update a campaign in Listmonk

- Resource / verb: `campaign.update`
- MCP tool: `listmonk_update_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `campaigns.delete`

Delete a campaign from Listmonk

- Resource / verb: `campaign.delete`
- MCP tool: `listmonk_delete_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:campaign`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `campaigns.pause`

Transition a campaign into the paused status. Validates the current status allows the transition.

- Resource / verb: `campaign.pause`
- MCP tool: `listmonk_pause_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`
- State: `running -> paused` (target-state no-op allowed)

## `campaigns.unschedule`

Return a scheduled campaign to draft so it no longer sends at its send_at. Validates the current status allows the transition; an already draft campaign is a no-op.

- Resource / verb: `campaign.unschedule`
- MCP tool: `listmonk_unschedule_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.20.0`
- State: `scheduled -> draft` (target-state no-op allowed)

## `campaigns.clone`

Create a new campaign by copying the body, lists, template, and metadata of an existing campaign under a new name. The clone starts in draft status.

- Resource / verb: `campaign.clone`
- MCP tool: `listmonk_clone_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `campaigns.preview`

Render the stored campaign body to HTML exactly as recipients would see it, without sending anything.

- Resource / verb: `campaign.preview`
- MCP tool: `listmonk_preview_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.16.0`

## `campaigns.test`

Deliver the campaign to a bounded set of existing-subscriber emails for review. Each confirmed run sends a real message.

- Resource / verb: `campaign.test`
- MCP tool: `listmonk_test_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:single:immediate`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `unsafe`
- Stability: `stable` since `0.16.0`

## `campaigns.analytics`

Read view, click, link, or bounce analytics for a bounded set of campaigns over a date range.

- Resource / verb: `campaign.analytics`
- MCP tool: `listmonk_get_campaign_analytics`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.16.0`

## `dashboard.counts`

Read aggregate subscriber, list, campaign, and message counters from the Listmonk dashboard.

- Resource / verb: `dashboard.counts`
- MCP tool: `listmonk_get_dashboard_counts`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:dashboard`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `dashboard.charts`

Read the daily campaign-view and link-click series shown on the Listmonk dashboard.

- Resource / verb: `dashboard.charts`
- MCP tool: `listmonk_get_dashboard_charts`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:dashboard`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `media.delete`

Delete an uploaded media file from Listmonk

- Resource / verb: `media.delete`
- MCP tool: `listmonk_delete_media`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:media`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.9.0`

## `media.upload`

Upload a media file to Listmonk from base64-encoded contents. Validates an allowlist of MIME types and a 10 MiB size cap before sending.

- Resource / verb: `media.upload`
- MCP tool: `listmonk_upload_media`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:media`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `ops.campaign.review`

Collect bounded read-only campaign evidence, rendered preview and preflight; compare an earlier snapshot. Never approves, sends or schedules. Like ops.campaign.preflight and campaigns.preview, rendering the preview lets Listmonk upsert tracked links it has not cached into its links table (idempotent; skipped when privacy.disable_tracking is on).

- Resource / verb: `campaign.review`
- MCP tool: `listmonk_ops_campaign_review`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign, read:list, read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `experimental` since `0.21.0`

## `ops.segments.drift`

Snapshot list sizes and detect subscriber-count drift

- Resource / verb: `audience.drift`
- MCP tool: `listmonk_ops_segment_drift`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:recover:recoverable`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `ops.digest.daily`

Generate a metrics and deliverability summary for an operations window

- Resource / verb: `control.daily`
- MCP tool: `listmonk_ops_daily_digest`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `ops.health`

Inspect bounded file or read-only Postgres sequence and webhook evidence without recovery or remote mutations

- Resource / verb: `control.health`
- MCP tool: `listmonk_ops_health`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:control`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `experimental` since `0.21.0`

## `ops.campaign.deliverability-guard`

Evaluate campaign deliverability metrics and optionally pause a breached campaign

- Resource / verb: `campaign.deliverability-guard`
- MCP tool: `listmonk_ops_deliverability_guard`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:campaign, write:campaign`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `ops.subscribers.hygiene`

Preview or apply the winback or sunset workflow for enabled subscribers whose profile updated_at is older than inactivity_days and who still hold a list membership Listmonk would deliver to. Listmonk advances updated_at on profile edits and blocklisting, not on sends, opens, or clicks, so this selects unmodified profiles rather than disengaged readers. A sunset blocklist is irreversible for list subscriptions: every membership becomes unsubscribed and unblocklisting does not restore them.

- Resource / verb: `subscriber.hygiene`
- MCP tool: `listmonk_ops_subscriber_hygiene`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:subscriber, suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `ops.templates.registry-sync`

Capture Listmonk templates in the local version registry

- Resource / verb: `template.registry-sync`
- MCP tool: `listmonk_ops_template_registry_sync`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `ops.templates.registry-history`

Show stored template versions and each capture's rollback predecessor

- Resource / verb: `template.registry-history`
- MCP tool: `listmonk_ops_template_registry_history`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:template`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.9.0`

## `ops.templates.registry-promote`

Promote a stored template version back to Listmonk

- Resource / verb: `template.registry-promote`
- MCP tool: `listmonk_ops_template_registry_promote`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `ops.templates.registry-rollback`

Rollback a Listmonk template to the version that preceded its live version

- Resource / verb: `template.registry-rollback`
- MCP tool: `listmonk_ops_template_registry_rollback`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:template`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.9.0`

## `abtest.list`

List persisted A/B tests, optionally filtered by status

- Resource / verb: `experiment.list`
- MCP tool: `listmonk_abtest_list`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:experiment`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.get`

Get a specific A/B test by ID

- Resource / verb: `experiment.get`
- MCP tool: `listmonk_abtest_get`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:experiment`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.conversion.record`

Record one attributed conversion event for a test variant and subscriber

- Resource / verb: `experiment.record`
- MCP tool: `listmonk_abtest_conversion_record`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `experimental` since `0.18.0`

## `abtest.create`

Create a new A/B test with variants and configuration

- Resource / verb: `experiment.create`
- MCP tool: `listmonk_abtest_create`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, write:campaign, delivery:bulk:scheduled`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.10.0`

## `abtest.analyze`

Analyze A/B test results and produce statistical recommendations

- Resource / verb: `experiment.analyze`
- MCP tool: `listmonk_abtest_analyze`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:experiment`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.launch`

Schedule every variant campaign for delivery and transition a draft A/B test to scheduled

- Resource / verb: `experiment.launch`
- MCP tool: `listmonk_abtest_launch`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, write:campaign, delivery:bulk:scheduled`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.10.0`

## `abtest.stop`

Stop a running or scheduled A/B test, cancel or delete its backing campaigns, carry its temporary lists' opt-outs to the source lists, clean up eligible temporary lists, and transition it to cancelled

- Resource / verb: `experiment.stop`
- MCP tool: `listmonk_abtest_stop`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, write:campaign, delete:campaign, delete:list, suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.10.0`

## `abtest.delete`

Delete a persisted A/B test and clean up its non-terminal backing campaigns and temporary lists; a terminal test's opt-outs are carried to its source lists first, and its kept temporary lists stay tracked for later opt-outs

- Resource / verb: `experiment.delete`
- MCP tool: `listmonk_abtest_delete`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:experiment, delete:campaign, delete:list, suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.10.0`

## `abtest.recommend-sample-size`

Recommend a sample size and test group percentage for an upcoming A/B test

- Resource / verb: `experiment.recommend-sample-size`
- MCP tool: `listmonk_abtest_recommend_sample_size`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:experiment`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.deploy-winner`

Deploy a statistically significant winner to the holdout group

- Resource / verb: `experiment.deploy-winner`
- MCP tool: `listmonk_abtest_deploy_winner`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, delivery:bulk:immediate`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.run`

Advance an A/B test by one lifecycle step (launch, analyze, or deploy winner)

- Resource / verb: `experiment.run`
- MCP tool: `listmonk_abtest_run`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, delivery:bulk:immediate`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.10.0`

## `abtest.tick`

Advance all non-terminal A/B tests by one step and carry the opt-outs due for sync from temporary lists to their tests' source lists

- Resource / verb: `experiment.tick`
- MCP tool: `listmonk_abtest_tick`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment, delivery:bulk:immediate, suppression:audience`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `conditional`
- Stability: `stable` since `0.10.0`

## `abtest.reconcile`

Reconcile persisted A/B test state against expected lifecycle state

- Resource / verb: `experiment.reconcile`
- MCP tool: `listmonk_abtest_reconcile`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:experiment`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `conditional`
- Stability: `stable` since `0.10.0`

## `abtest.export-assignment`

Export the subscriber assignment manifest for a test with deterministic provisioning

- Resource / verb: `experiment.export-assignment`
- MCP tool: `listmonk_abtest_export_assignment`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:experiment`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.10.0`

## `abtest.sync-optouts`

Carry opt-outs recorded on A/B test temporary lists, including the lists of completed, stopped, and deleted tests, to each test's source lists, confirm them, and record each carried opt-out so it is never carried again

- Resource / verb: `experiment.sync-optouts`
- MCP tool: `listmonk_abtest_sync_optouts`
- Contract source: input `typescript`, output `typescript`
- Effects: `suppression:audience, write:experiment`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.21.0`

## `bounces.list`

Get recorded bounce events from Listmonk with optional campaign, source, and ordering filters

- Resource / verb: `bounce.list`
- MCP tool: `listmonk_get_bounces`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:bounce`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.16.0`

## `bounces.get`

Get a recorded bounce event by its numeric ID

- Resource / verb: `bounce.get`
- MCP tool: `listmonk_get_bounce`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:bounce`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.16.0`

## `bounces.delete`

Delete a recorded bounce event by its numeric ID

- Resource / verb: `bounce.delete`
- MCP tool: `listmonk_delete_bounce`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:bounce`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.16.0`

## `bounces.prune`

Preview or delete a bounded selection of bounce records. Destructive runs echo the exact bounce ids a dry run reported, so a retry deletes nothing new.

- Resource / verb: `bounce.prune`
- MCP tool: `listmonk_prune_bounces`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:prune:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `safe`
- Stability: `stable` since `0.16.0`

## `system.about`

Read the running Listmonk version, build, Go runtime, and host summary without any credentials.

- Resource / verb: `system.about`
- MCP tool: `listmonk_get_about`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:system`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `system.logs`

Read the recent Listmonk server log lines as recorded by the running instance.

- Resource / verb: `system.logs`
- MCP tool: `listmonk_get_logs`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:system`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `system.reload`

Restart the Listmonk process so saved settings take effect. Listmonk 6.2 re-executes itself shortly after acknowledging, interrupting running campaigns and dropping transactional messages still queued in memory; each request restarts it again.

- Resource / verb: `system.reload`
- MCP tool: `listmonk_reload_app`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:restart:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `unsafe`
- Stability: `stable` since `0.17.0`

## `campaigns.archive`

Enable or disable the campaign's public archive page. Repeating the same toggle is a documented no-op. Supplying all three archive settings (slug, template ID, and metadata) together skips the pre-read of the campaign.

- Resource / verb: `campaign.archive`
- MCP tool: `listmonk_archive_campaign`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:campaign`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `subscribers.send-optin`

Resend the double opt-in confirmation email to one subscriber. Every run sends a real message.

- Resource / verb: `subscriber.send-optin`
- MCP tool: `listmonk_send_optin`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:single:immediate`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `unsafe`
- Stability: `stable` since `0.17.0`

## `settings.get`

Read the Listmonk installation settings with every credential-bearing field (passwords, secrets, API keys, tokens, and auth usernames) and every credential embedded in a URL value (userinfo and secret query or fragment parameters) recursively replaced by [redacted].

- Resource / verb: `settings.get`
- MCP tool: `listmonk_get_settings`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:settings`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.17.0`

## `maintenance.gc-subscribers`

One-shot deletion of every orphaned (listless) or blocklisted subscriber. The server offers no preview; one confirmed request deletes the full matching set.

- Resource / verb: `maintenance.gc-subscribers`
- MCP tool: `listmonk_gc_subscribers`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:prune:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.17.0`

## `maintenance.gc-unconfirmed`

One-shot deletion of every subscription still unconfirmed before an RFC3339 cutoff. The server offers no preview; one confirmed request deletes the full matching set.

- Resource / verb: `maintenance.gc-unconfirmed`
- MCP tool: `listmonk_gc_unconfirmed_subscriptions`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:prune:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.17.0`

## `settings.test-smtp`

Deliver a real test message through one candidate SMTP server configuration to a single recipient, returning the server log lines captured around the attempt.

- Resource / verb: `settings.test-smtp`
- MCP tool: `listmonk_test_smtp`
- Contract source: input `typescript`, output `typescript`
- Effects: `delivery:single:immediate`
- Policy: confirmation `never`, audit `required`, dry-run `false`
- Retry: `unsafe`
- Stability: `stable` since `0.17.0`

## `subscribers.bounces.get`

List the bounce records Listmonk attributes to one subscriber. An unknown subscriber answers with an empty collection, not an error.

- Resource / verb: `bounce.get`
- MCP tool: `listmonk_get_subscriber_bounces`
- Contract source: input `typescript`, output `typescript`
- Effects: `read:bounce`
- Policy: confirmation `never`, audit `optional`, dry-run `false`
- Retry: `safe`
- Stability: `stable` since `0.18.0`

## `subscribers.bounces.delete`

Delete every bounce record attributed to one subscriber in a single confirmed request.

- Resource / verb: `bounce.delete`
- MCP tool: `listmonk_delete_subscriber_bounces`
- Contract source: input `typescript`, output `typescript`
- Effects: `delete:bounce`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.18.0`

## `maintenance.gc-analytics`

One-shot deletion of campaign analytics (views and/or link clicks) recorded before an RFC3339 cutoff, across every campaign. The server offers no preview and reports no count.

- Resource / verb: `maintenance.gc-analytics`
- MCP tool: `listmonk_gc_analytics`
- Contract source: input `typescript`, output `typescript`
- Effects: `maintenance:prune:destructive`
- Policy: confirmation `required`, audit `required`, dry-run `false`
- Retry: `reconcile`
- Stability: `stable` since `0.18.0`

## `user-roles.reconcile`

Plan or apply a versioned least-privilege user-role manifest against exact-name Listmonk user roles

- Resource / verb: `user-role.reconcile`
- MCP tool: `listmonk_reconcile_user_role_manifest`
- Contract source: input `typescript`, output `typescript`
- Effects: `write:user-role`
- Policy: confirmation `required`, audit `required`, dry-run `true`
- Retry: `reconcile`
- Stability: `stable` since `0.12.0`
