# Listmonk MCP Server

A Model Context Protocol (MCP) server for Listmonk, built with Hono. This server provides a standardized interface to interact with Listmonk's API through MCP tools.

## Features

- 🚀 Built with Hono for fast performance
- 📝 Core Listmonk workflows plus ops automation and A/B testing
- 🔧 Standard MCP over stdio and Streamable HTTP
- 🛡️ Type-safe with TypeScript
- 🌐 Backward-compatible RESTful HTTP endpoints
- 📊 Health monitoring and logging

## Supported Operations

### Shared Operation Discovery

- `listmonk_list_operations` - Read-only catalog of typed contracts shared by
  the CLI and MCP server. Pass an optional exact `family` filter (`lists`,
  `subscribers`, `campaigns`, `templates`, `media`, `bounces`, `dashboard`,
  `system`, `transactional`, `ops`, `abtest`, `discovery`, `webhooks`,
  `sequences`, `providers`, `user-roles`, `settings`, or `maintenance`) to
  discover operation schemas, safety hints, and execution policy. An unknown
  family returns an error result that lists the known families.
- `listmonk_schema_search` - Search operation contracts and agent guidance by
  intent, family, resource, or verb.
- `listmonk_schema_describe` - Describe one operation by shared ID or MCP tool
  name, including typed spec or migration coverage.
- `listmonk_list_playbooks` / `listmonk_playbook_get` - Discover typed,
  approval-aware multi-step workflows.
- `listmonk_capabilities` - Summarize operation families and spec coverage.
- `listmonk_prime` - Return goal-oriented operation and playbook
  recommendations.
- `listmonk_status` - Report MCP runtime, catalog/spec readiness, and live
  Listmonk connectivity, authentication, and optional scoped collection reads.
  Without a usable credential it still reports public health and returns setup
  `next_actions`, plus a path-free `listmonk.credential_error` when a configured
  token file cannot be read.
- `listmonk_config` - Inspect the active profile, configuration sources, authentication
  reference, and default state directory without reading secret values.

### Execution Safety for Shared Operations

The catalog's `execution` object reports `confirmationRequired`,
`auditRequired`, and `dryRunSupported` for each shared operation.

Destructive shared operations require the MCP-only `confirm: true` argument:

```json
{
  "name": "listmonk_delete_list",
  "arguments": { "id": 10, "confirm": true }
}
```

`confirm` is removed before the typed domain operation runs. `dry_run: true`
is accepted only for operations that explicitly advertise a real dry run;
unsupported dry-run requests are rejected rather than simulated. Mutating
shared operations append metadata-only `started`, `blocked`, `succeeded`, or
`failed` events to the audit store. Inputs, outputs, credentials, and remote
error text are never persisted. Every mutating MCP tool is a shared operation,
so this policy covers every write. The remaining transport-specific tools
(`listmonk_list_operations`, `listmonk_health_check`,
`listmonk_get_server_config`, and `listmonk_get_campaign_running_stats`) are
read-only. Every tool publishes `readOnlyHint`, `destructiveHint`,
`idempotentHint`, and `openWorldHint` annotations.

Legacy tools that bypassed confirmation and audit were removed:

- `listmonk_delete_subscribers_by_query` and
  `listmonk_blocklist_subscribers_by_query` applied an arbitrary SQL
  expression in one unconfirmed call. Resolve subscriber IDs with
  `listmonk_get_subscribers` (`query`), then call `listmonk_delete_subscriber`
  or `listmonk_blocklist_subscribers` with `confirm: true`.
- `listmonk_update_settings` passed any object to `PUT /api/settings`, which
  reloads Listmonk. There is no MCP replacement: read settings with the
  redacted `listmonk_get_settings` and change them in the Listmonk admin UI.
- `listmonk_send_subscriber_optin` duplicated `listmonk_send_optin` without an
  audit record. Call `listmonk_send_optin` with the same `id`.

### Lists

- `listmonk_get_lists` - Get all subscriber lists
- `listmonk_get_list` - Get specific list by ID
- `listmonk_create_list` - Create new subscriber list
- `listmonk_update_list` - Update existing list
- `listmonk_delete_list` - Delete list

### Subscribers

- `listmonk_get_subscribers` - Get all subscribers
- `listmonk_get_subscriber` - Get specific subscriber by ID
- `listmonk_create_subscriber` - Create new subscriber
- `listmonk_update_subscriber` - Update existing subscriber
- `listmonk_delete_subscriber` - Delete subscriber (requires `confirm: true`)
- `listmonk_blocklist_subscribers` - Blocklist subscribers by ID in chunks,
  with optional `dry_run` and `max_items` (requires `confirm: true`)
- `listmonk_send_optin` - Resend the double opt-in email (every call sends a
  real message)

### Campaigns

- `listmonk_get_campaigns` - Get all campaigns
- `listmonk_get_campaign` - Get specific campaign by ID
- `listmonk_create_campaign` - Create new campaign
- `listmonk_update_campaign` - Update an existing campaign
- `listmonk_delete_campaign` - Delete campaign (requires `confirm: true`)
- `listmonk_schedule_campaign` - Schedule a campaign to send at a specific time (requires `confirm: true`, `send_at`)
- `listmonk_unschedule_campaign` - Return a scheduled campaign to draft so it can be sent early
- `listmonk_start_campaign` - Start a campaign immediately (requires `confirm: true`)
- `listmonk_pause_campaign` - Pause a running campaign
- `listmonk_cancel_campaign` - Cancel a campaign (requires `confirm: true`)
- `listmonk_clone_campaign` - Clone an existing campaign under a new name
- `listmonk_get_campaign_stats` - Read delivery stats for a campaign
- `listmonk_test_campaign` - Send test campaign
- `listmonk_get_campaign_running_stats` - Get live run metrics
- `listmonk_get_campaign_analytics` - Get timeseries analytics over inclusive
  `from`/`to` dates (a single day works with `from` equal to `to`)

### Templates

- `listmonk_reconcile_template_manifest` - Plan or apply up to 500 exact-name
  templates from a versioned manifest whose serialized payload is at most
  1 MiB. `dry_run` defaults to `true`; pass `dry_run: false` and `confirm: true`
  to apply. Results omit template bodies and expose only names, actions, and
  apply state.
  Both manifest tools accept `body_file` / `body_source_file` only when the
  operator enables a template root; see
  [Template body files](#template-body-files).
- `listmonk_check_template_manifest` - Read-only comparison of the same inline
  manifest with the server: `{ drift, results: [{ name, action, changed_fields }] }`.
  Drift is a successful report. It takes no `dry_run` or confirmation, never
  writes, and reports field names (`subject`, `body`, `body_source`), never values.
- `listmonk_resolve_template_map` - Read-only resolution of
  `{ locales, messages: { key: { locale: name } } }` to
  `{ messages: { key: { locale: id } } }` against exact, unique `tx` template
  names. Any missing, ambiguous, wrong-type or invalid entry fails the whole call
  with the message and locale named; no partial map and no language fallback.

### User Roles

- `listmonk_reconcile_user_role_manifest` - Plan or apply up to 500 exact-name
  least-privilege user roles from a versioned manifest whose serialized payload
  is at most 1 MiB. `dry_run` defaults to `true`; pass `dry_run: false` and
  `confirm: true` to apply. Results omit role IDs and permission values and
  expose only names, actions, and apply state. The protected Super Admin role
  (ID 1) is never managed.

### Media

- `listmonk_get_media` - List uploaded media files, paginated by Listmonk
  (`page`, positive-integer `per_page`, filename `query`)
- `listmonk_get_media_file` - Get an uploaded media file by ID
- `listmonk_delete_media` - Delete an uploaded media file (requires
  `confirm: true`)

### Transactional Email

- `listmonk_send_transactional` - Send a transactional template to an existing
  subscriber email or ID with optional template data, content type, messenger,
  sender, subject override, plain-text alternative, and custom headers
- `listmonk_transactional_records` - Inspect redacted, target-bound send records
  and their revision without exposing recipients or message contents. Pass its
  `next_cursor` back as `cursor` to read later pages; no API token refresh is
  needed for this local operation. It only reads a PostgreSQL claim store and
  never creates or migrates its schema, but the first inspection of the file
  claim store may create it or upgrade a version 1 file, so the MCP tool is
  marked as mutating.
- `listmonk_reconcile_transactional` - Record a verified delivery decision or
  explicitly unblock a later retry; requires `confirm: true`, a reason, and the
  observed revision. It never sends a message and does not refresh the Listmonk
  API credential; MCP transport authorization and audit still apply.
  With `LISTMONK_OPS_SEQUENCE_DATABASE_URL`, these tools and direct sends use
  the same PostgreSQL claim store as sequence workers. Reconcile an ambiguous
  sequence claim here before resolving its enrollment.

### A/B Tests

- `listmonk_abtest_list` - List persisted A/B tests
- `listmonk_abtest_get` - Get a specific A/B test
- `listmonk_abtest_create` - Create and persist an A/B test
- `listmonk_abtest_analyze` - Analyze A/B test results
- `listmonk_abtest_launch` - Launch a draft A/B test
- `listmonk_abtest_stop` - Stop a running A/B test
- `listmonk_abtest_delete` - Delete an A/B test
- `listmonk_abtest_recommend_sample_size` - Get sample-size recommendations
- `listmonk_abtest_deploy_winner` - Deploy winning variant for holdout tests

### Ops Automation

- `listmonk_ops_preflight` - Run campaign preflight gate checks
- `listmonk_ops_campaign_review` - Collect read-only campaign review evidence
  (rendered preview, preflight checks, versioned snapshot, and a comparison
  with a `previous_snapshot`); never approves, sends, or schedules
- `listmonk_ops_health` - Inspect bounded, read-only sequence and webhook
  health (file or Postgres stores); never recovers, claims, or sends
- `listmonk_ops_deliverability_guard` - Evaluate deliverability guard and optional pause
- `listmonk_ops_subscriber_hygiene` - Run winback/sunset hygiene for deliverable subscribers whose profile `updated_at` is stale (not engagement-based; sunset blocklisting is irreversible for list subscriptions)
- `listmonk_ops_segment_drift` - Snapshot list sizes and detect drift
- `listmonk_ops_template_registry_sync` - Sync template registry versions
- `listmonk_ops_template_registry_history` - Get template version history
- `listmonk_ops_template_registry_promote` - Promote stored template version
- `listmonk_ops_template_registry_rollback` - Rollback template to previous version
- `listmonk_ops_daily_digest` - Generate operational daily digest

### Signed Outbound Webhooks

- `listmonk_webhooks_list` - List endpoint metadata
- `listmonk_webhooks_create` / `listmonk_webhooks_update` - Manage public
  HTTPS endpoints using an environment-variable `secret_ref`
- `listmonk_webhooks_delete` - Delete an endpoint and exhaust unfinished
  deliveries (requires `confirm: true`)
- `listmonk_webhooks_test` - Enqueue and deliver one signed `webhook.test`
  event (requires `confirm: true`)
- `listmonk_webhooks_dispatch` - Claim and deliver due outbox entries
  (requires `confirm: true`)
- `listmonk_webhooks_reconcile` - Preview or recover expired worker leases
- `listmonk_webhooks_prune` - Preview or delete old terminal delivery history
  (deletion requires `confirm: true`)
- `listmonk_webhooks_tick` - Reconcile leases and deliver one bounded batch
  (requires `confirm: true`)
- `listmonk_webhook_deliveries_list` - Inspect redacted delivery history
- `listmonk_webhook_delivery_retry` - Requeue one retryable or exhausted
  delivery (requires `confirm: true`)
- `listmonk_webhooks_runtime_status` - Inspect schema, backlog, circuits, DLQ,
  and worker heartbeat health
- `listmonk_webhooks_inbound_ingest` - Normalize a verified provider delivery
  event into the shared idempotent envelope (unsubscribe requires a subscriber
  UUID; metadata is capped at 16 KiB)
- `listmonk_webhooks_dlq_list` / `listmonk_webhooks_dlq_replay` - Inspect or
  replay exhausted deliveries (replay apply requires `confirm: true`)
- `listmonk_webhooks_circuit_reset` - Close a corrected endpoint circuit
  (requires `confirm: true`)

Endpoint records persist only `secret_ref`, never the HMAC value. Delivery uses
the same versioned JSON outbox as the CLI, stable event IDs, at-least-once
semantics, exponential retry, terminal exhaustion, replay-protected signatures,
public-HTTPS validation, and disabled redirects.
Audited MCP operations automatically enqueue matching `operation.*` lifecycle
events with the same execution ID. This projection is best-effort after the
durable audit write and does not turn an observability failure into a remote
operation retry.
Successful campaign, subscriber, A/B lifecycle, and sequence operations also enqueue
their typed domain events. Set `LISTMONK_OPS_WEBHOOK_DATABASE_URL` instead of
the JSON store path when multiple worker processes share the outbox.
The long-running worker is intentionally a CLI process; MCP exposes typed
health, ingestion, DLQ, and circuit control operations without owning a daemon
inside an MCP request.

### Headless Email Sequences

- `listmonk_sequences_validate` - Validate typed steps without writing state
- `listmonk_sequences_simulate` - Explain a fixed-clock path for explicit steps
  or a stored sequence/enrollment, stopping at the first send boundary; never
  sends, claims, enrolls, or writes sequence state
- `listmonk_sequences_create` / `listmonk_sequences_update` - Create a
  sequence or append an immutable revision
- `listmonk_sequences_list` / `listmonk_sequences_get` - Inspect definitions
  and revision history
- `listmonk_sequences_delete` - Delete a sequence with no non-terminal
  enrollments (requires `confirm: true`)
- `listmonk_sequences_enroll` - Pin one subscriber to the current revision
- `listmonk_sequences_enrollments_list` /
  `listmonk_sequences_enrollments_get` - Discover and inspect individual
  enrollment IDs, states, steps, and errors
- `listmonk_sequences_pause` / `listmonk_sequences_resume` - Control due-work
  claiming
- `listmonk_sequences_tick` - Execute one step for a bounded due batch
  (requires `confirm: true`)
- `listmonk_sequences_reconcile` - Preview expired leases or resolve one
  operator-reviewed ambiguous send (requires `confirm: true`)
- `listmonk_sequences_status` - Inspect durable state, leases, ambiguity, and
  worker health

The long-running sequence worker remains a confirmed CLI process. MCP and CLI
share the same file/Postgres repository and transactional idempotency records.

### Provider and Deliverability Diagnostics

- `listmonk_providers_list` - List redacted provider profile summaries
- `listmonk_providers_status` - Inspect provider identity and matching
  Listmonk delivery settings
- `listmonk_providers_test` - Run a bounded read-only provider API probe
- `listmonk_providers_quota` - Inspect provider quota, usage, sandbox, and
  enforcement state
- `listmonk_providers_webhook_status` - Inspect Listmonk bounce configuration
  and latest matching provider-event freshness
- `listmonk_deliverability_dns_check` - Resolve DMARC, DKIM, custom MAIL FROM
  SPF/MX, and domain alignment
- `listmonk_deliverability_doctor` - Compose all provider, Listmonk, DNS,
  quota, and webhook checks

Set `LISTMONK_OPS_PROVIDER_CONFIG` to a versioned JSON profile file. SES
profiles accept only `aws:default` or `aws:profile:<name>` references and use
read-only SES account/identity APIs; they never send mail. Raw credentials,
secret references, subscriber emails, and bounce addresses are not exposed in
tool results. Generic SMTP profiles return `unsupported` for provider API and
quota probes while retaining Listmonk, DNS, and webhook diagnostics. DNS checks
follow inherited DMARC policy, strict/relaxed alignment, and both CNAME and
direct TXT DKIM while keeping transient resolver errors distinct from missing
records. Shared messenger/SMTP bindings fail closed, and webhook sources shared
by multiple profiles report freshness as `unknown` rather than borrowing
another profile's event.

### Operations & Observability

- `listmonk_health_check` - Verify API health
- `listmonk_get_server_config` - Read server configuration
- `listmonk_get_dashboard_counts` - Get dashboard summary counts
- `listmonk_get_dashboard_charts` - Get dashboard chart series
- `listmonk_get_logs` - Fetch server logs
- `listmonk_reload_app` - Restart Listmonk to apply saved settings
  (confirmation required; interrupts running campaigns and drops queued
  transactional messages)
- `listmonk_test_smtp` - Validate SMTP settings payload

## Installation

```bash
# Recommended global install
bun add -g @listmonk-ops/mcp

# npm install is also supported, but Bun must be available on PATH
npm install -g @listmonk-ops/mcp
```

This package is published on npm, but the executable itself targets the Bun runtime.

## Template body files

`listmonk_reconcile_template_manifest` and `listmonk_check_template_manifest`
take the manifest inline. By default they accept only inline `body` and
`body_source` text, because the MCP server may run on a different machine
from the files. `body_file` and `body_source_file` are **disabled by
default**: a manifest that uses them fails before Listmonk is contacted with
an `isError` result whose text starts with `[template_files_disabled]` and
whose `structuredContent` is
`{ "error": { "code": "template_files_disabled", "message": ... } }`.
The message explains how to enable the feature.

To enable it, the operator names a directory on the server, either with the
`LISTMONK_MCP_TEMPLATE_ROOT` environment variable or with
`listmonk-mcp --template-root <dir>` (the flag wins). Embedders can pass the
`templateRoot` server option, which also wins over the environment. The
directory must exist at startup; otherwise the server refuses to start. A
relative root is resolved from the server's working directory.

When enabled:

- Relative paths are resolved against the configured root, not the client's
  working directory or the manifest's location.
- Absolute paths must be written under the root, either as configured or as
  its real path, and must resolve inside it. With
  `LISTMONK_MCP_TEMPLATE_ROOT=/tmp/templates` on macOS, where `/tmp` links to
  `/private/tmp`, both `/tmp/templates/welcome.html` and
  `/private/tmp/templates/welcome.html` work. Other absolute paths are
  rejected without being looked up.
- Paths that leave the root through `..` or a symlink are rejected. Both the
  path and its `realpath` must stay inside the root, whose real path is
  resolved once at startup.
- Only regular files are read, as strict UTF-8, and the referenced files may
  total at most 1 MiB. The text is used byte for byte.
- An entry that sets both `body` and `body_file` (or `body_source` and
  `body_source_file`) is rejected.

Every entry is checked before Listmonk is contacted. A rejected file fails
with `[template_file_rejected]`, and a root that became unavailable after
startup fails with `[template_root_unavailable]`, both in the same structured
shape. Errors name the entry and field without printing file contents.
`listmonk_resolve_template_map` takes a locale map of template names, not
bodies, so it never reads files.

The `tools/list` input schemas of both manifest tools advertise `body_file`
and `body_source_file` and accept an entry with either `body` or
`body_file`. The shared operations still validate the expanded manifest,
which must contain inline text.

## Configuration

Create a `.env` file with your Listmonk configuration:

```env
# Listmonk API Base URL
LISTMONK_API_URL=http://localhost:9000/api

# Listmonk API authentication (recommended)
LISTMONK_USERNAME=api-admin
LISTMONK_API_TOKEN=<token>

# Optional legacy fallback if you cannot use an API token yet
# LISTMONK_PASSWORD=adminpass

# Optional: suppress the A/B statistical diagnostics written to stderr
LISTMONK_OPS_ABTEST_SILENT=1

# Optional: override state shared with listmonk-cli
LISTMONK_OPS_ABTEST_STORE=/absolute/path/to/abtests.json
LISTMONK_OPS_SEGMENT_STORE=/absolute/path/to/segment-drift.json
LISTMONK_OPS_TEMPLATE_REGISTRY=/absolute/path/to/template-registry.json

# Optional: override metadata-only operation audit persistence
LISTMONK_OPS_AUDIT_STORE=/absolute/path/to/operation-audit.json

# Optional: override signed outbound-webhook endpoint/outbox persistence
LISTMONK_OPS_WEBHOOK_STORE=/absolute/path/to/outbound-webhooks.json
# Alternative for concurrent CLI/MCP/worker processes; do not set both
# LISTMONK_OPS_WEBHOOK_DATABASE_URL=postgres://user:password@host/database
# Example signing secret referenced by an endpoint's secret_ref
LISTMONK_OPS_WEBHOOK_SECRET=<random-secret>

# Optional headless sequence persistence
LISTMONK_OPS_SEQUENCE_STORE=/absolute/path/to/sequences.json
# Alternative for concurrent workers; do not set both
# LISTMONK_OPS_SEQUENCE_DATABASE_URL=postgres://user:password@host/database

# Optional versioned provider profile JSON for read-only diagnostics
LISTMONK_OPS_PROVIDER_CONFIG=/absolute/path/to/providers.json

# Optional: let template manifest tools read body_file / body_source_file
# from this directory on the MCP server (disabled when unset)
# LISTMONK_MCP_TEMPLATE_ROOT=/srv/listmonk-templates

# MCP Server Configuration
MCP_SERVER_PORT=3000
MCP_SERVER_HOST=localhost

# Required together when binding HTTP beyond loopback
# MCP_HTTP_AUTH_TOKEN=<separate-random-bearer-token>
# MCP_HTTP_ALLOWED_HOSTS=mcp.example.com
# MCP_HTTP_ALLOWED_ORIGINS=https://mcp.example.com

# Enable debug logging
DEBUG=false
```

## Usage

### Standard MCP Over stdio

Use stdio for local MCP clients such as Codex and Claude:

```bash
LISTMONK_API_URL=http://localhost:9000/api \
 LISTMONK_USERNAME=api-admin \
 LISTMONK_API_TOKEN=<token> \
 listmonk-mcp --stdio
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "listmonk": {
      "command": "listmonk-mcp",
      "args": ["--stdio"],
      "env": {
        "LISTMONK_API_URL": "http://localhost:9000/api",
        "LISTMONK_USERNAME": "api-admin",
        "LISTMONK_API_TOKEN": "<token>"
      }
    }
  }
}
```

In stdio mode stdout carries only JSON-RPC messages. The server routes console
output, including dependency logging and A/B statistical diagnostics, to
stderr, which MCP clients typically collect as server logs.

The server also starts without a usable Listmonk API credential, for example on
first run or when the configured token file is missing, and prints a warning on
stderr. `listmonk_status` then returns setup `next_actions`. Tools that never
call Listmonk keep working: discovery tools such as `listmonk_config`, the
operation catalog, `listmonk_ops_health`, the outbound webhook tools,
`listmonk_sequences_simulate`, and the local transactional-record tools. Every
other tool fails before sending any Listmonk request, with an error that names
the settings to configure. A token file is read again on every call, so creating
or fixing it needs no restart; environment changes need a server restart. An
invalid Listmonk URL, username, or profile still stops startup.

### Standard MCP Over Streamable HTTP

The default HTTP runtime exposes the standard MCP endpoint at
`http://localhost:3000/mcp`.

#### Run With Environment Variables

```bash
LISTMONK_API_URL=http://localhost:9000/api \
 LISTMONK_USERNAME=api-admin \
 LISTMONK_API_TOKEN=<token> \
 listmonk-mcp
```

#### Bind Beyond Loopback

```bash
MCP_HTTP_AUTH_TOKEN=<separate-random-bearer-token> \
MCP_HTTP_ALLOWED_HOSTS=mcp.example.com \
MCP_HTTP_ALLOWED_ORIGINS=https://mcp.example.com \
listmonk-mcp \
  --listmonk-url https://listmonk.example.com/api \
  --listmonk-username api-admin \
  --listmonk-api-token <token> \
  --host 0.0.0.0 \
  --port 3000
```

The HTTP listener refuses a non-loopback host unless all three MCP HTTP
security variables are configured. Allowed hosts are comma-separated hostnames
without schemes or ports; allowed origins are comma-separated exact `http(s)`
origins. Put a TLS reverse proxy in front of the listener.

`/mcp` and the legacy `/tools/list` and `/tools/call` endpoints read at most
about 16 MiB per request body, enough for the largest media upload (10 MiB
decoded, sent as base64), and a JSON-RPC batch may hold at most 100 messages.
Larger bodies are refused with `413 Payload Too Large` before they are buffered
(with a short JSON `error` on the legacy endpoints) and larger batches with
`400`.

When `MCP_HTTP_AUTH_TOKEN` is set, authentication is default-deny: every
request must send `Authorization: Bearer <MCP_HTTP_AUTH_TOKEN>`, including
`/mcp`, `/tools/list`, `/tools/call`, and unknown paths. Only `GET` and `HEAD`
requests to `/` and `/health`, plus CORS preflight `OPTIONS` requests, are
exempt; they expose no Listmonk data. Paths are checked after percent-decoding,
exactly as the router matches them, so encoded variants such as `/%6Dcp` also
require the token.

All HTTP modes reject untrusted `Host` and browser `Origin` headers. Loopback
hosts and origins are allowed by default so existing local clients need no new
configuration. CLI flags still override Listmonk and listener settings, and
`--transport http` may be passed explicitly.

`--port` and `MCP_SERVER_PORT` must be decimal integers from 1 to 65535. An
invalid value stops startup instead of falling back to port 3000; stdio ignores
`MCP_SERVER_PORT`. Unknown options and invalid values exit with status 1 and a
short error that points to `--help`, instead of a runtime stack trace. Legacy
REST requests with malformed JSON or invalid `/tools/call` params return `400`
with a short JSON `error` message.

### Development

```bash
bun run dev
```

### Runtime

```bash
bun ./bin/listmonk-mcp.js --help
```

## API Endpoints

- `GET /` - Server information and available endpoints
- `GET /health` - Health check endpoint
- `/mcp` - Standard MCP Streamable HTTP endpoint
- `POST /tools/list` - Legacy REST endpoint to list tools
- `POST /tools/call` - Legacy REST endpoint to call a tool

## Example Usage

### List all subscriber lists

```bash
curl -X POST http://localhost:3000/tools/call \
  -H "Content-Type: application/json" \
  -d '{
    "method": "tools/call",
    "params": {
      "name": "listmonk_get_lists",
      "arguments": {
        "page": 1,
        "per_page": 10
      }
    }
  }'
```

### Create a new subscriber

```bash
curl -X POST http://localhost:3000/tools/call \
  -H "Content-Type: application/json" \
  -d '{
    "method": "tools/call",
    "params": {
      "name": "listmonk_create_subscriber",
      "arguments": {
        "email": "user@example.com",
        "name": "John Doe",
        "lists": [1]
      }
    }
  }'
```

## Testing

### Prerequisites for E2E Tests

- Docker and Docker Compose
- Bun runtime
- Available ports: 9000 (Listmonk), 5432 (PostgreSQL), 8025 (Mailpit)

### Running E2E Tests

The project includes comprehensive E2E tests that verify the MCP server works correctly with a real Listmonk instance.

#### Quick Test (using existing Listmonk)

If you have Listmonk running on `http://localhost:9000`:

```bash
# Install dependencies and build
bun install && bun run build

# Run fast unit/runtime checks
bun run test

# Run E2E tests against existing Listmonk
bun test tests/e2e
```

#### Full Test Suite (with Docker)

Run the complete test suite using the project's Docker environment:

```bash
# From project root, start the Docker environment
docker compose up -d

# Point Listmonk SMTP at the Compose Mailpit service
./setup-smtp.sh

# Run E2E tests from MCP package
cd packages/mcp
bun test:e2e

# Or run from project root
bun run mcp test:e2e
```

#### Test Configuration

The MCP E2E harness loads `tests/.env.test` first and then `tests/.env.test.local` (if present), while keeping explicit process env values as highest priority.

Create `tests/.env.test.local` to customize test settings:

```bash
# Copy template and modify as needed
cp tests/.env.test tests/.env.test.local

# Edit configuration (default values work with the project Docker setup)
LISTMONK_API_URL=http://localhost:9000/api
LISTMONK_USERNAME=api-admin
LISTMONK_API_TOKEN=<token>

# Only set this when you intentionally want to hit a non-local target.
LISTMONK_E2E_ALLOW_REMOTE=0
```

CLI and MCP subprocesses started by the harness use a generated empty profile
configuration, blank `LISTMONK_OPS_PROFILE` and `LISTMONK_API_TOKEN_FILE`, and a
temporary `LISTMONK_OPS_DATA_DIR`, so a shared connection profile or your
`~/.listmonk-ops` state cannot redirect them. The harness resolves that target
while loading and fails every E2E file before the first request unless it is
`localhost`, `127.0.0.1`, or `[::1]`, or `LISTMONK_E2E_ALLOW_REMOTE=1` is set.

#### Test Coverage

The E2E tests cover:

- **Lists**: Create, read, update, delete operations
- **Campaigns**: Full campaign lifecycle including status updates
- **Subscribers**: Subscriber management and validation
- **Templates**: Template operations and default settings
- **Media**: CLI/MCP read and confirmed-delete parity against Listmonk uploads
- **Transactional Email**: Shared operation invocation and Mailpit delivery
- **A/B Tests**: Create/list/get/analyze/launch/stop/delete lifecycle
- **Ops Automation**: Preflight/guard/hygiene/drift/template-registry/digest workflows
- **Server Integration**: Tool discovery, error handling, pagination
- **Validation**: Parameter validation and error scenarios

### Manual Testing

You can also test individual tools manually:

```bash
# Start the MCP server
bun run dev

# Test in another terminal
curl -X POST http://localhost:3000/tools/call \
  -H "Content-Type: application/json" \
  -d '{
    "method": "tools/call",
    "params": {
      "name": "listmonk_get_lists",
      "arguments": { "page": 1, "per_page": 5 }
    }
  }'
```

## Architecture

```text
src/
├── index.ts          # Main entry point
├── server.ts         # Hono server setup and MCP implementation
├── types/            # TypeScript type definitions
│   ├── mcp.ts        # MCP protocol types
│   ├── shared.ts     # Shared types and interfaces
│   └── index.ts      # Type exports
├── handlers/         # MCP tool handlers
│   ├── abtest.ts     # A/B test lifecycle tools
│   ├── ops.ts        # Ops automation tools
│   ├── lists.ts      # List management tools
│   ├── subscribers.ts # Subscriber management tools
│   ├── campaigns.ts  # Campaign management tools
│   ├── templates.ts  # Template management tools
│   ├── bounces.ts    # Bounce management tools
│   ├── settings.ts   # Read-only health and server-config tools
│   ├── media.ts      # Media management tools
│   ├── transactional.ts # Transactional email tools
│   └── index.ts      # Handler exports
├── utils/           # Utility functions
│   ├── response.ts   # Response helpers and validation
│   ├── typeHelpers.ts # Type conversion and validation helpers
│   └── index.ts      # Utility exports
└── tests/           # Test suite
    ├── setup.ts      # Test environment setup
    ├── mcp-helper.ts # MCP testing utilities
    └── e2e/          # End-to-end tests
        ├── abtest.test.ts
        ├── ops.test.ts
        ├── lists.test.ts
        ├── campaigns.test.ts
        ├── subscribers.test.ts
        ├── transactional.test.ts
        └── server.test.ts
```

## Integration with Project Root

This MCP package is part of the larger listmonk-ops project and integrates with the root-level Docker setup:

- Uses `docker-compose.yml` from project root for testing
- Leverages shared PostgreSQL and Mailpit services
- Shares domain operations and versioned local persistence with the Gunshi CLI

## Shared connection profiles

Start with `listmonk-mcp --stdio --profile NAME` and optional `--config PATH`.
The CLI reads the same versioned profile file. Profiles use `tokenEnv` or
`tokenFile`; `--token-file` supplies an explicit override. The server reads the
current token for each tool call and keeps that snapshot for the call. Atomically
replace token files to rotate between calls; restart long-running workers and
restart the server after changing the profile document. Local metadata tools,
including `listmonk_config`, remain available if a token file is missing at
startup or disappears later, and `listmonk_status` reports it as
`listmonk.credential_error`. Profile defaults isolate file-backed state, while
explicit per-store paths and Postgres settings retain precedence.

See the root [English](https://github.com/imjlk/listmonk-ops#shared-connection-profiles)
and [Korean](https://github.com/imjlk/listmonk-ops/blob/main/README_ko.md) guides for
configuration fields and precedence.
