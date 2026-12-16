# Email Operations Playbooks

> Generated from `@listmonk-ops/operations/specs`. Do not edit manually.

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
