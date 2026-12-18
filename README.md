# Listmonk Operations Monorepo

English | [한국어](./README_ko.md)

Production-oriented tooling for operating [Listmonk](https://listmonk.app/) with a single TypeScript/Bun monorepo.

Contribution guide: [CONTRIBUTING.md](./CONTRIBUTING.md) | [한국어](./CONTRIBUTING_ko.md)
Security policy: [SECURITY.md](./SECURITY.md)

This repository includes:
- OpenAPI-based SDK generation (Hey API)
- A/B testing domain logic
- MCP server for tool-based integrations
- Gunshi-based CLI with shell completions and standalone binary builds
- Dockerized local Listmonk environment (Listmonk + Postgres + Mailpit)

## Built Around Listmonk

This repository is designed for teams operating [Listmonk](https://listmonk.app/) in production.

- Listmonk project: [listmonk.app](https://listmonk.app/)
- Source code: [knadh/listmonk](https://github.com/knadh/listmonk)

The local stack and the required CI checks run Listmonk 6.2, and CI also tries
the Listmonk 7 beta. Before you upgrade a Listmonk you operate to 7, read
[Upgrading to Listmonk 7](docs/listmonk-7.md).

## Components

| Path | Purpose |
| --- | --- |
| `apps/cli` | `listmonk-cli` command line app (Gunshi) |
| `packages/openapi` | Generated API SDK and typed client wrappers |
| `packages/operations` | Shared typed operation contracts and executors, plus compiler-driven specs for CLI/MCP and agents |
| `packages/abtest` | A/B test services and analysis logic |
| `packages/automation` | `@listmonk-ops/automation` high-level operational workflows (preflight/guard/hygiene/drift/digest) |
| `packages/mcp` | MCP server exposing Listmonk operations |
| `packages/common` | Shared utilities, validation helpers, and atomic JSON persistence |

Runtime policy:
- Executable packages (`apps/cli`, `packages/mcp`) target the Bun runtime.
- Library packages are ESM. `openapi` and `operations` remain runtime-neutral; the file-backed APIs in `common`, `automation`, and `abtest` require a Node-compatible file-system runtime such as Bun.
- Library declarations resolve with TypeScript's `bundler`, `node16`, and `nodenext` module resolution. `openapi` and `common` support TypeScript 5.0 or newer; `operations`, `automation`, and `abtest` expose zod 4 types, whose declarations need TypeScript 5.4 or newer when `skipLibCheck` is off.

## Prerequisites

- Bun 1.3+ (CI/build: 1.4.2)
- Docker and Docker Compose

## Connect to an existing Listmonk

Install the latest CLI, point it at your Listmonk, and verify the connection:

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash

export LISTMONK_API_URL="https://listmonk.example.com/api"
export LISTMONK_USERNAME="api-admin"
export LISTMONK_API_TOKEN="your-token"
listmonk-cli status --check
```

`status` always prints a JSON report. `--check` exits nonzero unless catalog, specs, and Listmonk readiness all pass, which requires a readable API token and a reachable, authenticated target. Without a usable token the default exit is still 0.

`listmonk.configured` stays true when a target URL is resolved, including the default `http://localhost:9000/api`. That field is not a "ready to use" flag. Missing credentials set `listmonk.credentials_configured` to false and add `next_actions` naming `LISTMONK_API_URL`, `LISTMONK_USERNAME`, and `LISTMONK_API_TOKEN` or `LISTMONK_API_TOKEN_FILE`.

A configured credential that cannot be used, such as a missing or empty `LISTMONK_API_TOKEN_FILE`, is reported the same way, with `listmonk.credential_error` explaining why, for example `The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)`. The reason names the setting and, when a file cannot be opened or read, its error code; it never includes the file path, token, or file contents. Status then checks only public health and sends no credential.

The contributor Quick Start below is for the local Docker stack in this repository.

## Quick Start

```bash
# 1) Install dependencies
bun install

# 2) Start local Listmonk stack
docker compose up -d

# 3) Configure SMTP for Mailpit (waits until Listmonk is healthy)
./setup-smtp.sh

# 4) Provision the local API user and token
bun run stack:bootstrap-auth

# 5) Point the CLI at that token and check the connection
export LISTMONK_API_TOKEN_FILE=/tmp/listmonk-ops-api-token
bun run cli -- status
```

`stack:bootstrap-auth` refuses non-loopback URLs, and it stops unless
`/api/about` reports the expected Listmonk release: the `LISTMONK_IMAGE` tag,
otherwise the compose default (6.2.0). It keeps a still-valid cached token;
otherwise it signs in with the local admin credentials and recreates the
managed `api-admin` API user. The token is written to
`/tmp/listmonk-ops-api-token` with mode `0600` (override the path with
`LISTMONK_TEST_TOKEN_FILE`). The CLI and MCP server default to
`http://localhost:9000/api` and the `api-admin` username, so the token file is
the only setting they need for the local stack.

Local endpoints:
- Listmonk Admin: `http://localhost:9000/admin`
- Listmonk API: `http://localhost:9000/api`
- Mailpit UI: `http://localhost:8025`
- Mailpit SMTP: `localhost:1025`
- PostgreSQL: `localhost:15432` (Docker-internal `db:5432`)

Published ports bind to `127.0.0.1` by default because the local stack uses
fixed bootstrap credentials. Set `LISTMONK_BIND_ADDRESS` explicitly only when
you intend to expose Listmonk and Mailpit beyond the current machine. PostgreSQL
uses the separate `LISTMONK_DB_BIND_ADDRESS` and remains loopback-bound unless
that variable is explicitly changed.

Default admin credentials from `docker-compose.yml`:
- Username: `admin`
- Password: `adminpass`

## Environment Variables

CLI/OpenAPI client use token-based auth:

```bash
export LISTMONK_API_URL="http://localhost:9000/api"
export LISTMONK_USERNAME="api-admin"
export LISTMONK_API_TOKEN="<your-token>"
# Optional: per-attempt request deadline in ms (1-2147483647, default 30000).
# It covers the response body, so a stalled download fails instead of hanging.
export LISTMONK_TIMEOUT="30000"
# Optional: retries for idempotent reads after 5xx/network errors (0-10, default 3)
export LISTMONK_RETRIES="3"
# Optional: suppress A/B statistical diagnostics written to stderr in automation
export LISTMONK_OPS_ABTEST_SILENT="1"
# Optional: override shared CLI/MCP state files
export LISTMONK_OPS_ABTEST_STORE="$HOME/.listmonk-ops/abtests.json"
export LISTMONK_OPS_SEGMENT_STORE="$HOME/.listmonk-ops/ops/segment-drift.json"
export LISTMONK_OPS_TEMPLATE_REGISTRY="$HOME/.listmonk-ops/ops/template-registry.json"
# Optional: override the metadata-only MCP operation audit store
export LISTMONK_OPS_AUDIT_STORE="$HOME/.listmonk-ops/operation-audit.json"
# Optional: override the transactional idempotency store
export LISTMONK_OPS_TRANSACTIONAL_STORE="$HOME/.listmonk-ops/transactional.json"
# Optional: raise the transactional record cap for the file and sequence
# PostgreSQL stores (direct keyed sends are retained for their TTL; unresolved
# pending/unknown claims until reconciled)
# export LISTMONK_OPS_TRANSACTIONAL_STORE_MAX_RECORDS=10000
# Optional: override the keyed resource-create idempotency store
export LISTMONK_OPS_RESOURCE_CREATE_STORE="$HOME/.listmonk-ops/ops/resource-creates.json"
# Optional: raise the store's soft record cap (bindings are durable replays
# with no automatic expiry; archive or rotate the store file when full)
# export LISTMONK_OPS_RESOURCE_CREATE_STORE_MAX_RECORDS=10000
# Optional: override the signed outbound-webhook endpoint/outbox store
export LISTMONK_OPS_WEBHOOK_STORE="$HOME/.listmonk-ops/outbound-webhooks.json"
# Optional alternative for multi-process/multi-worker webhook durability.
# Configure this OR LISTMONK_OPS_WEBHOOK_STORE, never both.
# export LISTMONK_OPS_WEBHOOK_DATABASE_URL="postgres://user:password@host/database"
# Optional: override the headless sequence definition/enrollment store
export LISTMONK_OPS_SEQUENCE_STORE="$HOME/.listmonk-ops/sequences.json"
# Optional alternative for multi-process/multi-worker sequence durability.
# Configure LISTMONK_OPS_SEQUENCE_DATABASE_URL OR LISTMONK_OPS_SEQUENCE_STORE, never both.
# export LISTMONK_OPS_SEQUENCE_DATABASE_URL="postgres://user:password@host/database"
# Optional: versioned provider profile JSON for read-only diagnostics
export LISTMONK_OPS_PROVIDER_CONFIG="$HOME/.listmonk-ops/providers.json"
```

Path-valued variables (`LISTMONK_OPS_DATA_DIR`, `LISTMONK_API_TOKEN_FILE`,
`LISTMONK_OPS_AUDIT_STORE`, `LISTMONK_OPS_TRANSACTIONAL_STORE`,
`LISTMONK_OPS_RESOURCE_CREATE_STORE`, `LISTMONK_OPS_SEGMENT_STORE`,
`LISTMONK_OPS_TEMPLATE_REGISTRY`, `LISTMONK_OPS_SEQUENCE_STORE`, and
`LISTMONK_OPS_WEBHOOK_STORE`) ignore surrounding whitespace, expand a leading
`~` or `~/` (MCP client JSON configurations are not shell-expanded), and resolve
relative values from the home directory, never the working directory. A CLI run
from any directory and an MCP server launched elsewhere therefore share the same
state files.

File-backed stores serialize writers with a sibling `<store>.lock` file. A lock
whose owner is confirmed dead on the same host is recovered automatically, but a
lock recorded under another hostname (for example after a container is recreated
or a laptop's hostname changes) is never removed automatically. When a lock wait
times out, the error names the lock file and its recorded owner (pid, host, and
age); delete that lock file only after confirming the owning process is gone.

`LISTMONK_OPS_WEBHOOK_DATABASE_URL` and `LISTMONK_OPS_SEQUENCE_DATABASE_URL`
take a `postgres://` or `postgresql://` URL. Percent-encode reserved characters
in the user name, password and host: a literal `%` is `%25`, and a URL that does
not decode is rejected. Query parameters use libpq's names. `host` and `port`
replace the URL's host and port: a directory host connects to its Unix socket,
and a comma-separated `port` lists one port for each of several hosts. With
`host` in the query the URL's port no longer applies, so give `port` there too.
`sslmode`, `sslrootcert`, `sslcert` and `sslkey` configure TLS.
`sslrootcert=system` checks the server against the JavaScript runtime's default
trusted CAs, which need not match the operating system's store, and forces
`sslmode=verify-full` whatever `sslmode` says. The certificate files are read
when a store's client is created, and one that cannot be read rejects the URL.
Standard `PG*` environment variables fill in what the URL leaves out,
`PGSSLMODE` included. With no password in the URL or `PGPASSWORD`, a matching
entry in `~/.pgpass` (or the `PGPASSFILE` file) is used if the file grants no
access to group or others (for example mode `0600`).

You can create/manage tokens in the Listmonk admin UI.

`LISTMONK_TIMEOUT` and `LISTMONK_RETRIES` apply to both the CLI and the MCP
server and are validated strictly: values such as `30s` or `abc` fail with an
error that names the variable instead of silently disabling requests. Writes
(`POST`/`PUT`/`PATCH`/`DELETE`) are never retried and never follow redirects,
so point `LISTMONK_API_URL` at the final Listmonk origin rather than at a
redirecting proxy.

### Declarative template provisioning

`@listmonk-ops/operations` exposes read-only planning and explicit apply helpers
for versioned template manifests. `reconcileTemplate()` and
`reconcileTemplateManifest()` plan by default; pass `{ apply: true }` or use
`ensureTemplate()` to mutate Listmonk. Exact-name duplicates fail closed, and a
complete manifest is planned before its first mutation.

The same contract is available through `listmonk-cli templates reconcile` and
the `listmonk_reconcile_template_manifest` MCP tool. Both default to a dry run,
cap manifests at 500 entries and 1 MiB of serialized payload, omit template
bodies from results, and require explicit confirmation. Apply from the CLI
with `--no-dry-run --confirm`.

For release checks, `listmonk-cli templates check` and the
`listmonk_check_template_manifest` MCP tool compare a manifest with the server
read-only and report which managed fields differ (names only, never values);
the CLI exits 0 on a match, 2 on drift and 1 on failure.
`listmonk-cli templates resolve` and `listmonk_resolve_template_map` turn a
message/locale map of exact `tx` template names into the IDs of the selected
environment, failing as a whole on any missing, ambiguous or wrong-type entry.

Listmonk does not provide a multi-template transaction. If an apply fails after
earlier entries succeeded, `TemplateManifestApplyError` identifies the failed
template. Shared surface errors expose the completed entries as body-free
names, actions, and apply states for an explicit retry or rollback.
An omitted `body_source` is unmanaged because Listmonk preserves that field on
update; provide it when the manifest should enforce visual-template source.

Plans follow what Listmonk 6.2 actually stores, so an applied manifest
re-plans as unchanged. The subject is managed for `tx` templates only, where
Listmonk requires a non-blank one; it discards the subject of `campaign` and
`campaign_visual` templates (each campaign sets its own). Entries that break
either rule are rejected before any remote call, instead of planning a change
that never converges or fails partway through an apply. Listmonk also never
changes the type of an existing template, so a manifest that changes a type
fails during planning, before any write; delete that template and reconcile
again to recreate it with the new type.

After applying a manifest, `syncTemplateRegistry()` can capture the resulting
remote versions for promotion and rollback workflows. Keep release-time
template credentials separate from runtime delivery credentials. Before
promoting a transactional template, run the local Listmonk + Mailpit E2E suite.

### Least-privilege user roles

The enhanced client includes a handwritten `userRole` facade for Listmonk 6.2
role endpoints that are absent from its upstream OpenAPI document.
`reconcileUserRole()` and `reconcileUserRoleManifest()` plan by default;
`ensureUserRole()` or `{ apply: true }` performs the mutation. Permission names
are restricted to the Listmonk 6.2 user-role vocabulary
(`LISTMONK_USER_ROLE_PERMISSIONS`), exact-name duplicates fail closed, and the
reserved Super Admin role (ID 1) is never managed. The per-list `list:get` and
`list:manage` permissions belong to list roles, which Listmonk enforces by
rejecting them on user roles, so a manifest that grants them fails validation
before any remote call instead of failing partway through an apply.

The same contract is available through `listmonk-cli user-roles reconcile` and
the `listmonk_reconcile_user_role_manifest` MCP tool. Both default to a dry run,
cap manifests at 500 roles and 1 MiB of serialized payload, omit role IDs and
permission values from results, and require explicit confirmation. Apply from
the CLI with `--no-dry-run --confirm`.

Listmonk does not provide a multi-role transaction. If an apply fails after
earlier entries succeeded, `UserRoleManifestApplyError` identifies the failed
role. Shared surface errors expose the completed entries as body-free names,
actions, and apply states for an explicit retry or rollback.

Two generic permission presets cover common separation-of-duty boundaries:
transactional subscriber delivery uses only `tx:send`, `subscribers:get` and
`subscribers:manage`, while template provisioning uses only `templates:get`
and `templates:manage`. Listmonk 7 refuses a transactional send to a
subscriber unless the API user has `subscribers:get` (or
`subscribers:get_all`) and can read one of that subscriber's lists, so also
give the delivery user a list role with `list:get` on those lists, or
`lists:get_all`. Listmonk 6.2 checks only `tx:send`. When
Listmonk 7 refuses a send for either reason, the error from `tx send` and
`listmonk_send_transactional` names the missing grant. Sends in the external
subscriber mode (`subscriber_mode: "external"`), which the
`@listmonk-ops/openapi/runtime` helper uses, need only `tx:send`. The
credential running role reconciliation is a separate control-plane credential
and requires `roles:get` plus `roles:manage`; do not grant those permissions to
the runtime delivery role.

The runtime-neutral generated client under `@listmonk-ops/openapi/sdk` uses the
standard Fetch API and can be consumed from Workers-compatible runtimes;
file-backed registry automation remains a release/provisioning concern.
`@listmonk-ops/openapi/runtime` adds an opaque token-authenticated runtime handle
and a single-recipient external transactional helper for Worker request paths. The
transactional helper does not create subscribers, caps recipient addresses at 254 UTF-8 bytes and
subjects at 256 UTF-8 bytes, caps the successfully serialized transactional body
at 64 KiB, snapshots and bounds template data to 2,048 nodes and 32 nesting
levels, and projects remote failures to bounded errors. Callers can optionally
select an exact Listmonk messenger, rendered content type, plain-text
alternative, and a validated bare or display-name From address per message
without relying on the shared instance defaults. It rejects
sparse or extended arrays, callable/accessor serialization hooks, and HTTP
redirects before they can transform or replay a validated non-idempotent request.
Runtime base URLs also reject percent encoding, backslashes, and dot segments
before URL parsing; recipient domains use DNS-style labels with single-label
local domains retained for private Mailpit deployments.

For account-audience sync, `reconcileSubscriberMembership()` on the same runtime
entrypoint resolves an exact email, validates cached subscriber IDs, and reconciles
one explicitly application-owned list. It reports application eligibility/consent
separately from global blocklisting, membership status, and list opt-in mode.
Routine adds preserve concurrent unsubscriptions; deactivation unsubscribes without
deleting the suppression record. A later eligible job therefore cannot restore it:
explicit re-consent is a separate application workflow. Single opt-in permits an
unconfirmed membership; double opt-in remains pending and this helper never sends
an opt-in email. Unknown provider shapes fail closed with `provider_state_unknown`.
See the [runtime membership contract](packages/openapi/README.md#subscriber-membership-reconciliation)
for response bounds, errors, permissions, and caller-owned durable ordering,
email-change cleanup, account deletion, and restartable backfill.

The package root no longer exports the generated SDK as a `rawSdk` namespace,
because that namespace forced bundlers to retain every generated endpoint.
Raw SDK failures can lack `request` or `response`; guard them (for example,
`result.response?.status`) when inspecting transport errors.
Import individual generated functions from `@listmonk-ops/openapi/sdk` instead;
`createListmonkClient()` remains the ergonomic full-client entrypoint.
For subscriber pagination that must distinguish an explicitly empty page from
an incomplete response, `client.subscriber.listRaw()` preserves the original
`results` and `total` fields before the standard list normalizer fills defaults.

The A/B test, segment drift, and template registry stores use versioned JSON,
atomic replacement, and cross-process write locks so CLI and MCP processes can
share the same local state without losing concurrent updates. Invalid or newer
schemas are rejected instead of being overwritten.

Shared MCP operation audit events use the same atomic persistence mechanism.
They retain execution metadata only, never request inputs, outputs,
credentials, or remote error text.
Public automation results follow the same boundary: webhook delivery failures
are projected as bounded error codes, subscriber bulk/hygiene and template
registry failures omit remote error text (hygiene counts `failedSubscribers`
and summarizes each failed effect as `http_<status>`, `request_failed`, or
`negative_acknowledgement`), and hygiene samples omit subscriber IDs while
retaining masked email addresses.

## Workspace Commands

From repository root:

```bash
# CLI
bun run cli -- status
bun run cli -- campaigns list
bun run cli -- ops digest --hours 24

# OpenAPI package
bun run api generate
bun run api test

# MCP package
bun run mcp dev
bun run mcp test:e2e
```

## CLI Output Modes

The CLI supports a global `--format` flag that controls how output is
routed between stdout and stderr:

- `--format human` (default): human-readable messages and data on stdout.
- `--format json`: pretty-printed JSON data on stdout, human messages on stderr.
- `--format ndjson`: compact single-line JSON on stdout, human messages on stderr.
- `--format quiet`: data on stdout, all human messages suppressed.

```bash
listmonk-cli campaigns list --format json | jq .
listmonk-cli subscribers list --format ndjson
listmonk-cli ops guard --campaign-id 1 --format quiet --confirm
```

Machine-readable modes omit the CLI banner. Large JSON results, including the
full operation catalog, are drained to stdout before a normal CLI exit. Resource `list` commands emit an
array, including `[]` when no rows match; NDJSON writes each result as one JSON
line. Failures exit nonzero and emit a bounded `{ "error": { "code": "cli_error",
"message": "..." } }` diagnostic on stderr instead of runtime stack traces.
JSON mode buffers auxiliary diagnostics and emits them on completion in the
same stderr document under `diagnostics` (at most 20 messages of 1,024 characters).
NDJSON streams each bounded diagnostic immediately on stderr as
`{"diagnostic":{"level":"info","message":"..."}}`; parse that stream line by line.
Levels preserve success, info, warning, and error semantics. Error stacks and
arbitrary object details are omitted; quiet mode omits auxiliary diagnostics.
Console output that domain code or dependencies write while a command runs is
captured as info diagnostics instead of reaching stdout.
Long-running sequence/webhook workers accept NDJSON, human, or quiet mode and
reject buffered JSON mode. Keep stderr separate from stdout when parsing results.
Explicit help, version, and shell-completion requests retain their text formats.
Interactive prompts and `ops digest --markdown-only` require `--format human`.

### Campaign review package (no send)

Snapshot output is checked before anything is read from Listmonk: nothing may exist at the path yet (not even a symlink) and its directory must exist and be writable, so an unusable path fails at once instead of after the review. The review is printed before the snapshot is saved, so a failure that only saving can detect (for example, a file created at the path during the review) still prints the review and then exits nonzero. The snapshot is staged privately beside its destination, flushed to disk, and atomically published without replacing existing files or symlinks. A failed staging write leaves the destination absent; filesystems without hard-link support fail closed. Because snapshots are never overwritten, save a refreshed snapshot to a new path when comparing.

```bash
listmonk-cli ops campaign-review --campaign-id 42 --snapshot-output review-42.json
listmonk-cli ops campaign-review --campaign-id 42 --compare review-42.json
listmonk-cli ops campaign-review --campaign-id 42 --compare review-42.json --snapshot-output review-42-next.json
```

The shared MCP tool is `listmonk_ops_campaign_review` with `campaign_id`, optional
`max_audience` (default 200000), and optional `previous_snapshot` (the `snapshot`
object returned by an earlier call). Both surfaces return a versioned snapshot,
rendered preview, existing preflight checks, audience estimate, and readable
`comparison.changed_fields` / `comparison.messages`. CLI snapshot export creates
a **new**, owner-only JSON file and refuses to overwrite an existing path.
`--compare` accepts only snapshot JSON (not the whole result), at most 256 KiB.
MCP never reads or writes local snapshot paths: retain and pass the object yourself.

This is read-only evidence, **not approval** and not an atomic send guarantee.
No messages, test sends, link checks, schedule/status changes, registry writes or
subscriber exports occur. One kind of write happens inside Listmonk: it renders
the preview through its link tracking, which upserts each tracked link it has not
cached yet into its `links` table (`INSERT … ON CONFLICT (url) DO UPDATE`) unless
`privacy.disable_tracking` is on. The write is idempotent and `ops preflight` and
`campaigns preview` render the same way, so the review stays marked read-only.

Each review reads at most 100 target lists, a single preview (at most 2,000,000
characters), and the referenced template. It checks the campaign revision again
at the end and rejects detected edits. Preview failure produces failed preflight
findings and a null preview; missing `updated_at`, failed campaign/list reads, and
excessive bounds fail the operation. A target list deleted in Listmonk stays in
the campaign by name with a null ID: the review skips it like `ops preflight`,
names it in a `review_deleted_list` warning and adds `review_audience_incomplete`,
because the audience estimate covers only lists that still exist. A successful
review command does not mean preflight passed: inspect `preflight.summary`.

Snapshots contain sender, subject, schedule, campaign revision, list counts and
SHA-256 content/preview/template fingerprints. Unknown/oversized metadata is
`null`; a null schedule is not proof that a schedule was never configured.
Comparisons require matching campaign ID **and a present UUID**. Audience estimates
sum list counts and are neither deduplicated nor guaranteed deliverable counts.
Template revision/body are reported only when returned by the API; the local
registry is not consulted. Separate reads are not a transaction, and list membership
or template changes need not advance campaign `updated_at`.

The preview is **untrusted HTML in JSON**, not an HTML report. It can contain
personalized content and tracking/control URLs. Keep results and snapshots private;
do not inject the preview into an active page or render/load its resources without
isolation. No HTML report or automatic browser preview is produced. Preview uses
Listmonk's preview subscriber, not every recipient. Before separately authorized
delivery, re-review and use `snapshot.fields.updated_at` as the existing
`expected_updated_at` guard (CLI `--expected-updated-at`); that guard narrows a race
window, but does not atomically pin content, templates or audience.

### No-send sequence simulator

Incomplete membership entries (missing IDs/statuses or unsupported statuses) remain `unknown`, not consent or cancellation; explicit global suppression still cancels.

```bash
# Offline: no Listmonk credentials, network, repository or database initialization.
listmonk-cli sequences simulate --at 2026-01-01T00:00:00Z \
  --steps '[{"id":"wait","type":"wait","duration_seconds":60},{"id":"send","type":"send","template_id":3}]' \
  --subscriber '{"status":"enabled","lists":[]}'
# Read a stored definition, file or Postgres (fresh hypothetical enrollment):
listmonk-cli sequences simulate --id <sequence-uuid> --at 2026-01-01T00:00:00Z \
  --context '{"plan":"pro"}' --subscriber '{"status":"enabled","lists":[]}'
# Existing enrollment: use its pinned revision and stored context; never override them.
listmonk-cli sequences simulate --id <sequence-uuid> --enrollment-id <enrollment-uuid> \
  --at 2026-01-01T00:00:00Z
```

MCP `listmonk_sequences_simulate` shares the same inputs/results: exactly one of
`id` or `steps`, required timezone-bearing `at`, optional `enrollment_id`, `context`,
`subscriber`, `list_policies`, and `max_steps` (default 100, maximum 500). Steps use
`sequences create` syntax. `enrollment_id` requires `id` and forbids context overrides.
No enrollment is created. Definition/enrollment references work with both backends.
With `LISTMONK_OPS_SEQUENCE_DATABASE_URL`, simulation **never** opens the runtime
repository (it bootstraps schema and takes advisory locks). It uses one connection
and one `REPEATABLE READ, READ ONLY` transaction with 5 s statement / 1 s lock
timeouts and a 30 s overall deadline: it checks the `listmonk_ops` tables and
stored schema version, then selects only the `definition` (and, with `enrollment_id`, `enrollment`) jsonb
document by primary key, refusing documents over 4 MiB in SQL. Documents are parsed
exactly as the runtime repository parses them, so results match the file backend for
the same data. No DDL, migration, advisory or row lock, or row write is issued; plain
`SELECT`s still take normal `ACCESS SHARE` table locks. A missing (`schema_missing`),
older (`schema_outdated`) or newer (`schema_unsupported`) schema, and unreachable,
auth, timeout or permission failures (`postgres_unreachable`, `postgres_auth_failed`,
`postgres_timeout`, `postgres_permission_denied`, …) are refused with only that
sanitized code, never the connection string or server error text. The read-only role
recommended for `ops health` (USAGE on `listmonk_ops`, SELECT on its tables) is enough;
its column-scoped health-only variant also needs `SELECT (definition)` on
`listmonk_ops.sequence_definitions`.
Explicit `steps` snapshots never touch either backend. Existing redacted `sequences get` output
contains fingerprints, not executable steps: retain your original step definition;
do not treat those summaries as step snapshots.

The simulator follows the engine's actual `condition` (`equals`, `not_equals`,
`exists`), `wait`, `wait_until`, `send`, and `stop` semantics. Conditions inspect
**enrollment context only**, not subscriber attributes or send-step data. Relative
waits begin at simulated step execution; absolute waits use the later timestamp.
The timeline is a hypothetical **earliest eligibility path with frozen snapshots**,
not a worker schedule or delivery forecast. It stops at the **first send boundary**;
no downstream success, retries, rendering, provider acceptance or receipt state is
invented. `snapshot_cancelled` means the supplied fresh-send snapshot policy would
cancel, **not** that an enrollment was cancelled. Existing enrollment sends stop as
`unknown`: accepted/pending/unknown send receipts can bypass fresh consent checks.
Paused definitions, terminal/ambiguous enrollments, live leases and not-due work
are explained without claiming anything. Stored references from either backend report
`revision` and `current_revision`, plus `revision_changed` when an enrollment is
referenced; offline `steps` snapshots leave revision metadata null.

Subscriber input needs only `status` and `lists` (`id`, `subscription_status`), never
email or personal attributes. Statuses match case-insensitively, and a snapshot that
lists the same list `id` twice is rejected. Missing state remains unknown. Every scoped consent
list must permit receipt; unconfirmed memberships need explicit `list_policies`
with `{ "id": 7, "optin": "single" }` or `"double"`. Missing policies remain unknown;
legacy sends without consent-list scope retain the engine's legacy policy. Snapshots
are supplied evidence, not verified live subscriber state. Context values, subscriber
identity and message data are not returned. No Listmonk lookups, sends, claims,
receipt/sequence-store writes or subscriber exports occur; ordinary adapter audit
logging may still occur. Inputs and selected snapshots are each bounded to 256 KiB, depth 32,
10,000 JSON nodes and 500 definition/path steps. Unsupported types/topologies fail.

### Shared connection profiles

CLI and MCP read the same versioned configuration file, defaulting to
`~/.listmonk-ops/config.json`. Create it with credential references rather than
secret values:

```json
{
  "schemaVersion": 1,
  "defaultProfile": "local",
  "profiles": {
    "local": {
      "baseUrl": "http://localhost:9000/api",
      "username": "api-admin",
      "tokenEnv": "LOCAL_LISTMONK_TOKEN"
    },
    "production": {
      "baseUrl": "https://newsletter.example.com/api",
      "username": "ops",
      "tokenFile": "tokens/production"
    }
  }
}
```

```bash
listmonk-cli --profile production config show --format json
listmonk-cli --profile production status --check --format json
listmonk-mcp --stdio --profile production
```

Use `--config /absolute/path/profiles.json` or `LISTMONK_OPS_CONFIG` for another
file. Profile selection is `--profile`, then `LISTMONK_OPS_PROFILE`, then the
file's `defaultProfile`. A selected profile supplies its own URL, username, and
credential reference: it does not inherit legacy `LISTMONK_API_URL`,
`LISTMONK_USERNAME`, `LISTMONK_API_TOKEN`, or `LISTMONK_PASSWORD` values.
Explicit `--listmonk-url`, `--listmonk-username`, and `--token-file` overrides
still apply. The MCP entrypoint also retains its inline token/password flags.
Without a selected profile, existing environment-based configuration and defaults
continue to work; `LISTMONK_API_TOKEN_FILE` takes precedence over an inline token.

Both executables, including the standalone CLI binary, load `.env` files from the
current working directory through Bun; variables already set in the process
environment take precedence. Treat that `.env` as trusted configuration: it can
select another configuration file or profile (`LISTMONK_OPS_CONFIG`,
`LISTMONK_OPS_PROFILE`), API URL, credential source, or state location, so running
in an untrusted directory, such as a freshly cloned repository, can send your token
to a server you did not choose. Run the CLI and MCP server only from directories you
trust. The standalone binary never loads `bunfig.toml`. The npm packages run
through your `bun` runtime, which also applies a working-directory `bunfig.toml`,
including `preload` scripts that execute code.

`config show` and MCP `listmonk_config` return the selected profile, available
profile names, field sources, credential reference, and default state directory.
They do not read or return token values. Relative `tokenFile` and `dataDirectory`
values in a profile resolve from the configuration file's directory; `--token-file`
resolves from the working directory, and a relative `LISTMONK_API_TOKEN_FILE`
resolves from the home directory. `~/` is supported. Use only one of `tokenEnv`
and `tokenFile` per profile. Token files must be regular UTF-8 files, at most
16 KiB, containing one nonempty token; a trailing newline is accepted. Keep token
files private, for example with mode `0600`.

Replace a token file atomically to rotate it. The next CLI command or MCP tool
call reads the new value; an in-flight command/tool call retains its credential
snapshot. Restart long-running workers to change their credential snapshot.
A missing or invalid replacement fails the next call instead of reusing a cached
token; `status` and `listmonk_status` report it as `listmonk.credential_error`.
Profile-file changes require a new CLI command or MCP process restart.

Profiles use separate default state directories under
`~/.listmonk-ops/profiles/<name>-<identity>/`; the identity includes the config
path, profile, target URL, and username, but not the token. Existing state is not
copied automatically. Set a profile's `dataDirectory` to use an explicit location.
Without a profile, `LISTMONK_OPS_DATA_DIR` selects the default state root, otherwise
`~/.listmonk-ops` remains the default. Explicit per-store environment paths and
Postgres runtime database settings retain precedence over these defaults; review
those overrides when switching environments.

## CLI Binary Install (GitHub Release + curl)

Prebuilt releases support Linux x64/arm64 and Apple silicon macOS (arm64).
Intel Macs are not supported.

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash
```

Optional version pin:

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash -s -- --version <version>
```

Replace `<version>` with a published CLI version (for example `0.21.0`). Omit `--version` to install the latest release.


Before installing, the script downloads the release's `checksums.txt` and
compares the archive's SHA-256 digest using `sha256sum` or `shasum -a 256`.
It installs nothing when `checksums.txt` is missing, does not list the archive,
or does not match, or when neither tool is available. Every CLI release
publishes `checksums.txt`; there is no option to skip the check.

## MCP Runtime Endpoint Override

`listmonk-mcp` supports runtime flags, so local Docker Listmonk is not required.
The published npm package still requires `bun` on `PATH` at runtime:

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

Use `listmonk-mcp --stdio` for command-based MCP clients. In stdio mode stdout
carries only JSON-RPC messages; console output, including dependency logging
and A/B statistical diagnostics, goes to stderr. The default HTTP
runtime exposes the standard Streamable HTTP endpoint at `/mcp` while retaining
the legacy REST endpoints. Local HTTP keeps working without extra settings.
Non-loopback binding requires a separate MCP Bearer token plus explicit allowed
hosts and browser origins. Use TLS at the reverse proxy when exposing HTTP.

`listmonk-mcp` also starts without a usable Listmonk API credential, for example
on first run or when the configured token file is missing, and prints a warning
on stderr. `listmonk_status` then returns setup `next_actions`, plus
`listmonk.credential_error` when a configured token file cannot be read.
Tools that never call Listmonk keep working: discovery tools such as
`listmonk_config`, the operation catalog, `listmonk_ops_health`, the outbound
webhook tools, `listmonk_sequences_simulate`, and the local transactional-record
tools. Every other tool fails before sending any Listmonk request, with an error
that names the settings to configure. A token file is read again on every call,
so creating or fixing it needs no restart; environment changes need a server
restart. An invalid Listmonk URL, username, or profile still stops startup.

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

`--port` and `MCP_SERVER_PORT` must be decimal integers from 1 to 65535. An
invalid value stops startup instead of falling back to port 3000; stdio ignores
`MCP_SERVER_PORT`. Unknown options and invalid values exit with status 1 and a
short error that points to `--help`, instead of a runtime stack trace. Legacy
REST requests with malformed JSON or invalid `/tools/call` params return `400`
with a short JSON `error` message.

## Sampo Changesets + npm OIDC Publish

This repo uses Sampo for release planning/changelog management and automated npm publishing on `main`.

```bash
# 1) Add a changeset in feature PR
bun run release:add

# 2) Validate release impact (dry-run)
bun run release:plan

# 3) (Optional local) Apply version/changelog updates
bun run release:apply

# 4) (Optional local) Publish through npm
bun run release:publish
```

After a PR is merged into `main` and its CI succeeds, workflow
`.github/workflows/sampo-release-publish.yml` runs:

1. With pending changesets, Sampo opens or refreshes the release PR with package
   versions, changelogs, and the regenerated Bun lockfile. The same workflow
   then runs the full CI jobs on that release commit and posts the checks on
   the PR, because a `GITHUB_TOKEN`-created PR does not reliably trigger
   `pull_request` CI. The release PR's own `CI` check can show
   `action_required` or `UNSTABLE`; that is expected and is not the gate.
   The checks that must pass are `build-and-test` and `local-stack-smoke`
   on the release commit, posted by `verify-release-pr` /
   `report-release-pr-ci`. Using a personal access
   token or GitHub App token so ordinary `pull_request` CI runs is an owner
   decision and is not configured here.
2. After that release PR is merged, the workflow builds, checks, and tests the
   workspaces before publishing npm packages through trusted publishing (OIDC).
3. Successful publishing creates tags and dispatches the separate native CLI
   release workflow. Native CLI contract tests also run on ordinary PRs.

The release action requires successful lockfile regeneration. Bun 1.4.2 is used
consistently for CI, publishing, and native CLI builds.

CI guard:
- PRs changing releasable packages (`apps/cli`, `packages/openapi`, `packages/operations`, `packages/automation`, `packages/common`, `packages/abtest`, `packages/mcp`) must include `.sampo/changesets/*.md`
- Workflow: `.github/workflows/sampo-changeset-check.yml`
- Renovate PRs that touch releasable packages receive a bot-generated changeset via `.github/workflows/renovate-changeset.yml`

npm Trusted Publishing setup required (one-time on npm):
- Provider: GitHub Actions
- Repository: `imjlk/listmonk-ops`
- Workflow file: `.github/workflows/sampo-release-publish.yml`

Manual runs (`workflow_dispatch`) of the release workflow act only on `main`;
a dispatch from any other branch or tag skips every job. The workflow pins
Sampo's release branch to `main`, so this ref guard is what stops a manual run
from publishing another branch.

Recommended owner hardening, not configured in this repository: create a
protected GitHub environment that only `main` can deploy to, set it as the
publishing job's `environment:`, and enter the same environment name in the npm
trusted publisher settings. Change the workflow and the npm setting together:
once npm expects an environment, it rejects OIDC tokens from runs without it.

## Dependency Automation

This repository uses Renovate for npm/Bun/GitHub Actions updates.

- Config: `renovate.json`
- Schedule: first and third Monday morning in `Asia/Seoul` (bi-weekly approximation)
- Automerge: npm/Bun patch, pin, and digest updates and lockfile maintenance, after required checks pass
- GitHub Actions updates never automerge. A maintainer reviews each one, and Renovate waits until a new action release is at least 7 days old (`minimumReleaseAge`) before proposing it. Keep that `github-actions` rule after the automerge rules in `renovate.json`, because later `packageRules` override earlier ones.
- `gunshi` and `@gunshi/plugin-completion` updates require dependency dashboard approval and should pass CLI contract, binary, and package-size checks
- A weekly, non-blocking `Dependency audit` workflow runs `bun audit --audit-level=high` on a schedule (and `workflow_dispatch`). It is not a pull-request or required check.

GitHub Actions in `.github/workflows` are pinned to full commit SHAs. `renovate.json` already sets `pinDigests: true` for the `github-actions` manager so those pins stay current.

## Operational Baseline

For sustainable operation, keep these checks in your regular loop:

```bash
# Lint/typecheck with TypeScript 7 and ttsc
bun run check

# Build every workspace package
bun run build

# Run package tests
bun run test

# Run integration/E2E tests (requires local stack)
bun run test:e2e

# Quick local stack smoke (read-only checks)
bun run ops:smoke

# Full smoke (includes create/analyze flows)
bun run ops:smoke:full
```

The [template release guide](docs/template-release.md) shows the whole flow
from a manifest to a typed sender: `templates check`, this local test,
`reconcile`, `resolve` and `defineTransactionalTemplate`.

Test one transactional template with sample data before deploying it (local
stack only):

```bash
bun run test:tx-template --manifest-file templates.json --name Welcome \
  --fixture sample.json
```

```json
{"data":{"name":"Sam"},"expect":{"subject":"Welcome","html_contains":"Hello Sam"}}
```

The command takes one `tx` entry from the manifest (an inline `body` /
`body_source`, or `body_file` / `body_source_file` relative to the manifest,
as in `templates reconcile`), creates a uniquely
named temporary copy, sends it in external mode to a generated
`@example.test` address using the returned template ID, and checks the message
Mailpit captured: the subject, and optional `html_contains` / `text_contains`
strings (each a string or a list). Before any write it requires loopback
`LISTMONK_API_URL` and `MAILPIT_API_URL` and that every enabled Listmonk SMTP
server is the local Mailpit route (`mailpit:1025`, set by `./setup-smtp.sh`);
no remote override is honored and there is no recipient option. Exit codes: 0
pass, 1 setup or request error, 3 no mail within `--timeout-ms` (default
15000), 4 more than one message for the send, 5 content mismatch, 6 cleanup
failed, 130 / 143 stopped by SIGINT / SIGTERM. Failures name the failed check, never the message or fixture values.
The temporary template and the captured mail are deleted afterwards, also when
the run is stopped with Ctrl-C or SIGTERM (a second signal exits without
cleanup); pass `--keep-mail` to keep a passing message and print its Mailpit
link for visual review.

Smoke script details:
- File: `scripts/ops-smoke.sh`
- Supports mode switch with `LISTMONK_OPS_SMOKE_MODE=quick|full`
- Runs every CLI step with a generated empty profile configuration, blank
  `LISTMONK_OPS_PROFILE` and `LISTMONK_API_TOKEN_FILE`, and a temporary state
  directory, so a `defaultProfile`, `LISTMONK_OPS_CONFIG`, per-store path, or
  runtime database URL from your shell cannot redirect it
- Resolves the target with `listmonk-cli config show` before the first request
  and refuses a target other than `localhost`, `127.0.0.1`, or `[::1]`; set
  `LISTMONK_OPS_SMOKE_ALLOW_REMOTE=1` only for an explicitly authorized target
  (a remote run requires `LISTMONK_API_TOKEN`)
- For a local target, always runs `bun run stack:bootstrap-auth`, which validates
  `LISTMONK_API_TOKEN` or the cached token file and reprovisions the managed
  test user when both are stale (for example after `docker compose down -v`)
- Full mode deletes the subscriber, template, and A/B test it creates, including
  when the run is interrupted; fixture names are unique per run, so concurrent
  runs never share or delete each other's fixtures, but they do share step logs
  and the report unless each sets its own `LISTMONK_OPS_SMOKE_LOG_DIR`
- Writes JSON report to `${LISTMONK_OPS_SMOKE_REPORT:-/tmp/listmonk-ops-smoke/report.json}`
  and the operation audit log to `operation-audit.json` in
  `${LISTMONK_OPS_SMOKE_LOG_DIR:-/tmp/listmonk-ops-smoke}`

MCP E2E (`bun run test:e2e`) applies the same isolation to CLI and MCP
subprocesses. The harness resolves their target while loading and fails every
test file before the first request unless the target is loopback; set
`LISTMONK_E2E_ALLOW_REMOTE=1` only for an explicitly authorized target.

CI now enforces:
- OpenAPI generation drift detection
- Workspace build/test
- Docker-based local stack smoke on every push/PR

## CLI Build Pipeline (JS + Single Binary)

`apps/cli` uses Gunshi and supports both a Bun runtime bundle and native standalone binaries.

```bash
# Build everything
bun run --cwd apps/cli build

# Outputs
# - dist/js/index.js          (runtime bundle)
# - dist/bin/listmonk-cli     (native single binary for current platform)
```

Additional scripts:

```bash
# JS-only bundle
bun run --cwd apps/cli build:js

# Native binary for current platform
bun run --cwd apps/cli build:bin

# Native binaries for all supported targets
bun run --cwd apps/cli build:bin:all
# - dist/bin/listmonk-cli-linux-x64
# - dist/bin/listmonk-cli-linux-arm64
# - dist/bin/listmonk-cli-darwin-arm64
```

## Shell Completions (CLI)

```bash
# Generate completion script
listmonk-cli complete zsh
listmonk-cli complete bash
listmonk-cli complete fish
listmonk-cli complete powershell

# Example (zsh)
source <(listmonk-cli complete zsh)
```

The deprecated `completions` spelling remains an alias for migration compatibility.

## Subscriber Lists

The CLI exposes the same typed subscriber-list operations as the MCP server.
Partial updates keep what you do not change: `lists update` carries the stored
name and tags forward (Listmonk 6.2 requires a name and always overwrites
tags), and `campaigns update`/`campaigns schedule` resend the stored target
lists, media attachments, and attributes, which Listmonk's campaign `PUT`
does not pre-fill (it rejects a missing list set and detaches unsent media).
Pass `--media ""` to `campaigns update` to clear every attachment; callers
without `campaigns:get` can pair it with explicit `--lists` and `--attribs`
values so the complete update does not need a pre-read.
`campaigns archive` resends the stored archive slug, template, and metadata so
toggling the archive page keeps its public link. Callers with `campaigns:manage`
but without `campaigns:get` can provide all three values directly to skip the
pre-read. `campaigns clone` derives a fresh archive slug for an archived source
the way Listmonk's own clone action does, because slugs are unique. Lifecycle transitions accept Listmonk
6.2's updated-campaign echo as the acknowledgement:

```bash
listmonk-cli lists list --page 1 --per-page 20
listmonk-cli lists get --id 10
listmonk-cli lists create --name "Product updates" --type private --optin single
# Pass --idempotency-key so an ambiguous retry replays the same list.
listmonk-cli lists create --name "Product updates" --idempotency-key "launch-2026-08-product-updates"
listmonk-cli lists update --id 10 --name "Product updates" --confirm
listmonk-cli lists delete --id 10 --confirm
```

Campaign, subscriber, and template CRUD now use the same typed operations on
both surfaces. Uploaded media read/delete operations use the same contracts as
well. The CLI includes the full CRUD command set where Listmonk exposes it:

Campaign filters accept `--tags news,updates` (MCP: `tags: ["news", "updates"]`). The client sends repeated `tag` query parameters required by Listmonk 6.2; campaigns must contain all requested tags.

ID flags such as `--id` and `--campaign-id`, and comma-separated ID lists such as
`--lists 10,11` or `--media`, accept only positive decimal integers. A malformed
entry such as `12,O4`, `0x10`, or `1e1` fails the command before Listmonk is
called instead of being dropped or reinterpreted, so an update never replaces
memberships with a truncated list.

```bash
listmonk-cli campaigns list --page 1 --per-page 20
# --no-body omits bodies; campaigns list and templates list accept it too.
listmonk-cli campaigns get --id 42 --no-body
```

Campaign and subscriber lists sort with `--order asc|desc` (MCP: `order`).
Listmonk 6.2 honors only the lowercase directions and silently sorts
descending for any other value, so the legacy uppercase `ASC`/`DESC` spellings
remain accepted and are sent lowercase.

```bash
listmonk-cli campaigns list --page 1 --per-page 20
listmonk-cli campaigns list --order-by created_at --order asc
```
```bash
listmonk-cli campaigns create --name "Weekly update" --subject "News" \
  --from-email ops@example.com --body "<p>Hello</p>" \
  --template-id 1 --lists 10
# Pass --idempotency-key so an ambiguous retry replays the same campaign.
listmonk-cli campaigns create --name "Weekly update" --subject "News" \
  --from-email ops@example.com --body "<p>Hello</p>" \
  --template-id 1 --lists 10 --idempotency-key "newsletter-2026-08-weekly"
listmonk-cli campaigns update --id 42 --subject "Updated news"
listmonk-cli campaigns delete --id 42 --confirm
listmonk-cli campaigns schedule --id 42 --send-at 2026-08-01T09:00:00Z \
  --expected-updated-at <campaignUpdatedAt-from-preflight> --confirm
listmonk-cli campaigns unschedule --id 42
listmonk-cli campaigns start --id 42 --expected-updated-at <updated_at> --confirm
listmonk-cli campaigns pause --id 42 --expected-updated-at <updated_at>
listmonk-cli campaigns cancel --id 42 --expected-updated-at <updated_at> --confirm
listmonk-cli campaigns clone --id 42 --name "Copy of Weekly update"
listmonk-cli campaigns stats --id 42
listmonk-cli campaigns preview --id 42
# Recipients must be existing subscribers; each run sends a real message.
listmonk-cli campaigns test --id 42 --subscribers reviewer@example.com
# --from and --to are inclusive days in the database time zone, so
# --from 2026-08-31 --to 2026-08-31 reads that whole day.
listmonk-cli campaigns analytics --type views --from 2026-08-01 \
  --to 2026-08-31 --campaign-ids 42,43
listmonk-cli campaigns archive --id 42 --archive=true
# With campaigns:manage-only credentials, pass every archive field to skip the read.
listmonk-cli campaigns archive --id 42 --archive=true --archive-slug spring-sale \
  --archive-template-id 4 --archive-meta '{"title":"Spring sale"}'

listmonk-cli dashboard counts
listmonk-cli dashboard charts
listmonk-cli system about
listmonk-cli system logs --lines 50
# Credentials, including auth usernames, are recursively replaced by
# [redacted]. URL values keep their scheme, host, and path, but their
# userinfo and secret query or fragment values (token, api_key, signature,
# access_token, ...) are replaced too.
# Credential assignments in free-form values (token=..., api_key=...) are
# also redacted; unrelated non-URL text remains visible.
listmonk-cli settings get
# Every run sends a real message to the recipient. Pass the real username and
# password: Listmonk's SMTP test never falls back to the stored ones, and a
# server copied from `settings get` is refused before any request, naming
# each field that still holds [redacted].
listmonk-cli settings test-smtp --email reader@example.com \
  --host mailpit --port 1025
# Restarts Listmonk: running campaigns are interrupted and queued
# transactional messages are dropped. Check for running campaigns first.
listmonk-cli system reload --confirm
# One-shot destructive collection: no server-side preview exists.
listmonk-cli maintenance gc-subscribers --type orphan --confirm
listmonk-cli maintenance gc-unconfirmed \
  --before-date 2026-01-01T00:00:00Z --confirm
listmonk-cli maintenance gc-analytics --type views \
  --before-date 2026-01-01T00:00:00Z --confirm

listmonk-cli subscribers create --email reader@example.com --name Reader
listmonk-cli subscribers update --id 7 --status enabled
listmonk-cli subscribers delete --id 7 --confirm
listmonk-cli subscribers add-to-lists --subscriber-ids 1,2,3 --list-ids 10,20
listmonk-cli subscribers remove-from-lists --subscriber-ids 1,2 --list-ids 10 --confirm
# Keep an opt-out record instead of deleting the memberships.
listmonk-cli subscribers unsubscribe-from-lists --subscriber-ids 1,2 --list-ids 10 --confirm
listmonk-cli subscribers blocklist --subscriber-ids 1,2,3 --confirm
listmonk-cli subscribers unblocklist --subscriber-ids 1,2

# Import a CSV asynchronously; poll progress; cancel if needed.
# --subscription-status takes unconfirmed, confirmed, or unsubscribed
# (omitted: Listmonk picks unconfirmed for subscribe mode); the former
# `pending` value is a deprecated alias sent as unconfirmed.
listmonk-cli subscribers import --mode subscribe --lists 1 \
  --subscription-status confirmed --file ./subscribers.csv --confirm
listmonk-cli subscribers export --id 7
# Every run sends a real opt-in message.
listmonk-cli subscribers send-optin --id 7
listmonk-cli subscribers import-status
listmonk-cli subscribers import-logs
listmonk-cli subscribers import-stop

listmonk-cli templates create --name "Campaign HTML" --body "<p>Hello</p>"
listmonk-cli templates update --id 3 --body "<p>Updated</p>"
listmonk-cli templates delete --id 3 --confirm
listmonk-cli templates set-default --id 3
listmonk-cli templates preview --id 3
listmonk-cli templates reconcile --manifest-file ./templates.json --confirm
listmonk-cli templates reconcile --manifest-file ./templates.json \
  --no-dry-run --confirm
listmonk-cli templates check --manifest-file ./templates.json --format json
listmonk-cli templates resolve --map-file ./locales.json --format json

listmonk-cli user-roles reconcile --manifest-file ./roles.json --confirm
listmonk-cli user-roles reconcile --manifest-file ./roles.json \
  --no-dry-run --confirm

listmonk-cli media list --page 1 --per-page 20
listmonk-cli media list --page 2 --query banner
listmonk-cli media get --id 9
listmonk-cli media delete --id 9 --confirm
listmonk-cli media upload --file ./banner.png

listmonk-cli bounces list --page 1 --per-page 20
listmonk-cli bounces list --campaign-id 42 --source api \
  --order-by created_at --order desc
listmonk-cli bounces get --id 7
listmonk-cli bounces delete --id 7 --confirm
listmonk-cli bounces list-subscriber --subscriber-id 7
listmonk-cli bounces delete-subscriber --subscriber-id 7 --confirm

# Preview one bounded batch, then delete exactly the echoed ids.
listmonk-cli bounces prune --per-page 100 --confirm
listmonk-cli bounces prune --no-dry-run --bounce-ids 5,6,7 --confirm
```

Campaign lifecycle transitions are validated client-side against Listmonk
6.2's status rules (`draft → scheduled/running`, `running →
paused/cancelled`, `paused → running/scheduled/cancelled`,
`finished`/`cancelled` are terminal). Listmonk starts a `scheduled` campaign
itself at its `send_at`, so to send one early run `campaigns unschedule`
(`scheduled → draft`) and then start it, and a campaign the deliverability guard paused can be
cancelled directly. Subscriber
bulk operations chunk IDs (default 500 per chunk) and support
`--dry-run`, `--max-items`, and `--continue-on-error`. Media uploads
enforce a MIME allowlist and a 10 MiB size cap. Listmonk 7 also applies its
own `upload.max_file_size`, which can be lower; see
[Upgrading to Listmonk 7](docs/listmonk-7.md#settings). Media listing is paginated by
Listmonk (newest first, 20 per page by default): `--page`/`--per-page` (MCP:
`page`/`per_page`, positive integers only) select the page, `--query` (MCP:
`query`) filters by a case-insensitive filename substring, and MCP results carry
the server's `total`, `page`, and `per_page`.

`subscribers update` is a partial update (Listmonk `PATCH`): fields you omit
keep their stored values, `--lists`/`--list-uuids` replace list memberships
only when given, and `--attribs` keys are merged into the stored attributes.
List UUIDs are resolved to list IDs before a create or update, because
Listmonk 6.2 accepts `list_uuids` on its subscriber API but never applies
them. Listmonk 6.2 has no bulk unblocklist endpoint (its blocklist endpoint
ignores `action` and always blocklists), so `subscribers unblocklist` returns
each blocklisted subscriber to `enabled` one at a time and leaves other
statuses unchanged. Blocklisting already set every list subscription to
`unsubscribed`, and unblocklisting does not restore them: re-add lists only
with fresh consent.

A campaign test send (`campaigns.test`) derives its form from the stored
campaign, including the plain-text alternative, custom headers, and
attachments, then applies the explicit overrides. A `--template-id`
(`template_id`) override is sent as the query parameter Listmonk 6.2 reads, so
the test message renders with the chosen template.

Bounce reads mirror the Listmonk `/api/bounces` filters (`--campaign-id`,
`--source`, `--order-by`, `--order`). Listmonk has no subscriber filter on
that endpoint, so the legacy `subscriber_id` argument — which never reached
the API — was dropped from the shared contract.

`subscribers unsubscribe-from-lists` (MCP:
`listmonk_unsubscribe_subscribers_from_lists`) ends list memberships the way a
subscriber's own unsubscribe does: Listmonk keeps each membership with the
status `unsubscribed` instead of deleting it. The opt-out record survives, so
list campaigns skip those subscribers and a later add without an explicit
status or a non-overwriting import does not resubscribe them. Use it instead
of `remove-from-lists` when someone asked to stop receiving a list; use
`blocklist` only to stop mail across every list. It requires `--confirm` and
supports `--dry-run`, `--max-items`, and `--continue-on-error`.

The corresponding MCP resource tools include
`listmonk_get_campaigns`, `listmonk_get_campaign`,
`listmonk_create_campaign`, `listmonk_update_campaign`,
`listmonk_delete_campaign`, the preview and test-send tools
`listmonk_preview_campaign` and `listmonk_test_campaign`, the equivalent
`subscriber` and `template` names,
and `listmonk_get_media`, `listmonk_get_media_file`, and
`listmonk_delete_media`. Their results include structured content while
retaining compatible legacy success text for destructive mutations.
The bounce read tools `listmonk_get_bounces` and `listmonk_get_bounce` and
the single-delete tool `listmonk_delete_bounce` keep their legacy names but
now project the same shared operations with structured content.
`bounces.delete` requires explicit confirmation, and Listmonk acknowledges
an already-deleted ID with the same success, so a retry is a documented
no-op verified through `bounces.list`.

`bounces.prune` replaces the legacy ungated bulk
`listmonk_delete_bounces` tool (explicit ids or `all=true`) with a
preview-then-echo contract: a dry run reports the exact bounce ids of its
bounded selection window (at most 100), and the destructive run echoes
that set as `bounce_ids`. Listmonk rejects a bulk delete naming any
missing ID, so the destructive run is issued as per-id deletes whose
missing-ID acknowledgement is the same success — an echoed repeat deletes
nothing new. Like the hygiene preview, the prune requires explicit
confirmation even for its dry run.

## Shared Operation Discovery

Use the credential-free catalog command to see the typed operations available
through both surfaces, including each operation's MCP name, input/output
schema, safety hints, and execution policy (`confirmationRequired`,
`auditRequired`, and `dryRunSupported`):

```bash
listmonk-cli operations
listmonk-cli operations --family campaigns
listmonk-cli specs search --query "schedule a reviewed campaign"
listmonk-cli specs describe --operation campaigns.schedule
listmonk-cli playbooks get --id campaign.safe-start
listmonk-cli playbooks get --id campaign.safe-schedule
listmonk-cli playbooks get --id template.safe-promote
listmonk-cli playbooks get --id abtest.safe-run
listmonk-cli capabilities
listmonk-cli prime --goal "schedule a reviewed campaign"
listmonk-cli status
```

MCP clients can call the read-only `listmonk_list_operations` tool with the
same optional `family` filter. The catalog intentionally covers shared typed
operations only; legacy transport-specific tools remain available separately.
An unknown family, such as `campaign` instead of `campaigns`, is rejected with
the list of known families instead of returning an empty catalog. The `family`
filter of `specs search` and `listmonk_schema_search` is validated the same way.
Agents can use the corresponding `listmonk_schema_search`,
`listmonk_schema_describe`, `listmonk_list_playbooks`,
`listmonk_playbook_get`, `listmonk_capabilities`, `listmonk_prime`, and
`listmonk_status` tools. Search and prime results include typed-spec coverage,
effect-derived safety, execution requirements, and `useWhen`/`avoidWhen`
guidance. Status reports public connectivity/health, authentication, and selected
collection read access separately without returning credentials or remote error bodies.

```bash
listmonk-cli status --check --permissions lists,subscribers,campaigns --format json
```

`--check` exits with code 1 unless health, authentication, local catalog/spec checks,
and every requested collection read succeed. Without it, diagnostic failures remain
in the JSON result and the command exits normally. MCP `listmonk_status` accepts
`{"permissions":["lists","subscribers","campaigns"]}` and returns the same readiness
fields. Omit `permissions` to check health and authentication only. Each probe is a
read-only GET with a deadline of at most five seconds, no retries, and a 64 KiB response limit.
`not_checked` means credentials or a preceding authentication check are missing;
`unavailable` or `invalid_response` is inconclusive, never permission approval.
A successful collection check only verifies access to the visible collection: it
does not establish access to every subscriber/list, mutation rights, or send permission.
Public health alone no longer makes `readiness.listmonk` true. Target URLs omit
inline credentials, query strings, and fragments.

All 141 public shared operations now include a `spec` descriptor. Specs define
product resources and states, effects and derived safety, retry/reconciliation,
agent context, and typed playbooks independently of Listmonk endpoint shapes.
The maintenance boundary is:

```text
Listmonk OpenAPI -> handwritten adapter -> normalized shared executor -> spec
```

All 141 contracts are standalone TypeScript/Typia product contracts. The
existing 137 remain `stable`; `abtest.conversion.record`, `ops.health`, `ops.campaign.review`, and `sequences.simulate` are experimental. The
stable set includes the bounce family (`bounces.list`, `bounces.get`,
`bounces.delete`, `bounces.prune`, `subscribers.bounces.get`,
`subscribers.bounces.delete`), the campaign preview, test-send, and
analytics operations (`campaigns.preview`, `campaigns.test`,
`campaigns.analytics`), the dashboard aggregate reads
(`dashboard.counts`, `dashboard.charts`), the subscriber import
lifecycle (`subscribers.import.start`, `subscribers.import.status`,
`subscribers.import.stop`, `subscribers.import.logs`), the template
preview read (`templates.preview`), the subscriber data-portability
export (`subscribers.export`), the system identity and diagnostics
reads (`system.about`, `system.logs`), the campaign archive toggle
(`campaigns.archive`), the opt-in resend
(`subscribers.send-optin`), and the credential-redacted settings read
(`settings.get`), the SMTP configuration test
(`settings.test-smtp`), the one-shot maintenance collections
(`maintenance.gc-subscribers`, `maintenance.gc-unconfirmed`,
`maintenance.gc-analytics`), and the confirmation-gated
settings restart (`system.reload`) joined the accepted stable
compatibility baseline after their observed Listmonk 6.2 response
shapes were verified against the local stack. The runtime-operation
bridge infrastructure is now empty — all operations have standalone
product-domain contracts. Upstream API changes are therefore absorbed at the
generated transport and handwritten adapter first; the product spec
changes only when the normalized operation contract or email-operation
meaning changes. Static governance rejects OpenAPI/generated SDK imports
from `src/specs`.

One hundred and four reviewed core operations are `stable`: the existing
`campaigns.get`, `campaigns.schedule`, `campaigns.start`, `campaigns.cancel`,
`subscribers.blocklist`, `transactional.send`, and
`ops.campaign.preflight`, plus the first read-only promotion batch:
`lists.list`, `lists.get`, `subscribers.list`, `subscribers.get`,
`campaigns.list`, `campaigns.stats`, `templates.list`, `templates.get`,
`media.list`, and `media.get`, and the static agent-discovery batch:
`specs.search`, `specs.describe`, `playbooks.list`, `playbooks.get`,
`control.capabilities`, and `control.prime`, plus the provider and
deliverability inspection batch: `providers.list`, `providers.status`,
`providers.test`, `providers.quota`, `providers.webhook-status`,
`deliverability.dns-check`, and `deliverability.doctor`. Their contracts and
policy semantics are checked against an accepted compatibility baseline.
Provider and deliverability operations are stable open-world reads: the
normalized output shape, redaction boundary, and retry semantics are stable,
but provider availability, quota values, DNS answers, and diagnostic outcomes
are observations rather than guarantees. Every diagnostic result is checked
fail-closed for credential references, AWS access keys, and forbidden secret
fields before it leaves the shared executor. Existing stable closed-world
control-plane reads include pure `sequences.validate` and aggregate-only
`sequences.status` and `webhooks.runtime.status`. This release newly promotes
the redacted `webhooks.list`, `webhooks.delivery.list`, and
`webhooks.dlq.list`, taking the stable baseline from 33 to 36 operations.
Webhook endpoint projections expose only the HTTPS origin, a deterministic
configuration fingerprint, and secret-reference presence. Delivery projections
expose subject and stored-error presence without returning their values.
This release also promotes the redacted `sequences.list`, `sequences.get`,
`sequences.enrollments.list`, and `sequences.enrollments.get` reads, taking the
stable baseline from 36 to 40 operations. Sequence revisions expose step counts,
step types, and deterministic content fingerprints without arbitrary step
payloads; enrollment reads expose subscriber-reference and stored-error
presence without their values.
`control.status` and `control.config` have stable typed contracts. Stable mutations also include `sequences.pause`,
`sequences.resume`, `webhooks.circuit.reset`, `templates.update`,
`templates.set-default`, and `templates.reconcile`. A follow-up batch
promoted the five read-only A/B test operations, `webhooks.update`,
`webhooks.inbound.ingest`, `ops.digest.daily`, and
`ops.templates.registry-history`. A second batch promoted the safe-retry
mutations `lists.update`, `subscribers.update`, `campaigns.update`,
`campaigns.pause`, `subscribers.add-to-lists`, `subscribers.unblocklist`,
and `ops.templates.registry-sync`. A third batch promoted `control.status`,
`subscribers.remove-from-lists`, and `ops.campaign.deliverability-guard`,
bringing the current stable baseline to 65 operations. A fourth batch
promoted the four idempotent delete operations (`lists.delete`,
`subscribers.delete`, `campaigns.delete`, `media.delete`) where retry on an
already-deleted resource is a documented no-op. A fifth batch promoted
`user-roles.reconcile`, whose plan-then-apply manifest convergence is
declared idempotent and previewable through dry-run. A sixth batch made
`webhooks.prune` destructive runs echo the exact delivery set and `before`
cutoff a dry run reported, so a retry deletes nothing new, and promoted
it. A seventh batch promoted the remaining deletes (`webhooks.delete`,
`sequences.delete`, `abtest.delete`, `templates.delete`) after making an
already-deleted resource a documented no-op that reports `deleted:
false`. An eighth batch promoted `abtest.launch` and `abtest.stop`,
whose repeats now return the persisted lifecycle state instead of
rescheduling delivery or repeating remote cleanup. A ninth batch promoted the purely local-store creates:
`webhooks.create` and `sequences.create` replay an identically
configured existing name as `created: false` (a conflicting
configuration still fails). A tenth batch made `abtest.create` commit
its replay intent (key, request fingerprint, and payload) before any
remote provisioning, so ambiguous retries resume the same test. A
follow-up checkpointed each provisioning phase, reconciles campaigns by
their deterministic `abtest:` tags on resume, stamps the assignment
seed and auto-launch window before their remote effects, adopts the
crashed attempt's tagged audience lists under the persisted seed, and
rolls back only confirmed deletions — closing the crash windows and
promoting the operation. An eleventh batch promoted `subscribers.create` — subscriber
emails are unique in Listmonk, so an ambiguous retry replays an
identically configured subscriber as `created: false` (verified
against the local stack). A twelfth batch promoted `ops.segments.drift` with
conditional retry semantics — an exactly identical keyed request
replays the period's committed measurement, unkeyed appends stay
unsafe. `webhooks.delivery.retry`
gained a pending no-op (`retried: false`) but stays experimental: a
dispatcher can complete the pending delivery first, so a repeat can
still start another delivery cycle. A thirteenth batch promoted
`sequences.update` with conditional retry semantics (a repeat whose
steps the latest revision already carries reports `updated: false`
without an equivalent revision; a superseded repeat appends and is
unsafe).
`sequences.enroll` gained conflict-replay machinery (an ambiguous retry
replays a provably untouched matching enrollment as `created: false`)
which kept it experimental at the time — once an enrollment reaches a
terminal status, the same request starts a fresh lifecycle — until the
thirty-first batch promoted it with a generation guard. A fourteenth batch gave `ops.templates.registry-rollback` an optional
`to_version_id` pin (a moved registry makes a pinned repeat conflict,
and an already-applied pin reports `rolled_back: false`) but it stays
experimental: ABA transitions and remote drift outside the registry are
indistinguishable without a source-version pin. A fifteenth batch gave `webhooks.test` keyed-probe
deduplication — a `correlation_id` derives a deterministic event id so
the outbox collapses an identical retry onto the queued delivery and
resumes or replays it (`replayed: true`) — which kept it experimental
at the time (a retry or expired lease whose first attempt reached the
endpoint redelivers the ping, the same at-least-once ambiguity as the
dispatch family) until the thirtieth batch promoted it with honest
reconcile semantics. A sixteenth batch applied the prune echo pattern to
`webhooks.dlq.replay`: destructive runs echo the exact dead-letter ids
a dry run reported (modeled as a discriminated contract union) and
already-requeued records are skipped in both stores — but it stays
experimental, because a worker can re-exhaust a replayed record before
the retry and make the identical echoed request eligible again. A
seventeenth batch gave `ops.subscribers.hygiene` echoed candidate sets
(CLI `--subscriber-ids`, required for destructive runs, enforced in the
exported workflow too) which kept it experimental at the time — a
subscriber that re-enters eligibility is re-selected by the identical
echoed request — until the thirty-second batch promoted it with an
updated_at generation guard.
A nineteenth batch gave `lists.create` a durable
`idempotency_key` (CLI `--idempotency-key`): the key is atomically claimed
in the file-backed resource-create store (configured with
`LISTMONK_OPS_RESOURCE_CREATE_STORE`) before the create is issued and then
bound to the created list id, namespaced by the Listmonk target. An
identical retry replays that list as `created: false`, a concurrent
same-key create waits for the in-flight one instead of issuing a second
POST, and conflicting payloads or targets under the same key are rejected
explicitly. A live same-host claim (verified past PID reuse) is never
stolen by age, and an attempt that ends ambiguously marks its claim
unknown so later same-key creates fail fast with reconciliation guidance
— the key is intentionally not reused, because no name-based check can
prove which same-named list a create produced (only an immutable uuid
correlates one). A 4xx answer or a proven pre-dispatch transport failure,
such as a refused connection that the client reports without any HTTP
response, never created anything and releases the claim, so the same key can
be retried. A keyed create requires
that store, so surfaces without one reject the key instead of silently
dropping the guarantee — promoting the operation with
testing-mode-independent conditional semantics (unkeyed creates stay
honestly unsafe because Listmonk list names are not unique). A twentieth
batch promoted `campaigns.create` with the same contract through a shared
keyed-create executor (CLI `--idempotency-key`, `{campaign, created}`
envelope, uuid correlation for id-less responses), a twenty-first promoted
`templates.create` the same way (template records carry no uuid, so
binding requires the id in the create response), a twenty-second promoted
`media.upload` with the payload hash taken over the filename, effective
MIME type, and the base64 content in its decoded-then-re-encoded
canonical form (so equivalent encodings, including pad-bit variants,
replay), and a twenty-third promoted `campaigns.clone` (the key binds
the source campaign and clone name; the unkeyed name-snapshot fallback
is never used for keyed clones). Twenty-fourth and twenty-fifth
batches promoted `sequences.tick` and `webhooks.tick` with the same
echoed-claim-set recovery contract, and a twenty-sixth promoted
`abtest.tick` (the echo carries each originally-due test's pre-tick
status, a retry re-attempts exactly that set, and a failed tick
surfaces its claim set as structured error details — winner
deployment is externally visible, so that recovery case still
classifies as reconcile): the output echoes the exact claimed
records with their originally claimed position (step for sequences,
attempt count for webhooks), and a retry carrying that echoed set as
`recovery_set` (CLI `--recovery-set`) runs a convergent position-bound
recovery pass over exactly those records — entries that already moved
on, hold a live lease, sit in backoff, or face an open circuit are
skipped (live ones reported as pending) — instead of claiming new due
work; a failed sequence tick surfaces the claim set on its error for
exactly this recovery. Webhook delivery stays honestly at least once in
every mode — the echoed set bounds a retry to the originally claimed
deliveries, but the POST itself can still duplicate an
accepted-but-unobserved attempt (the event-id header enables receiver
deduplication), so both webhook retry cases classify as reconcile. A
twenty-eighth batch promoted `webhooks.delivery.retry` and
`webhooks.dlq.replay` with generation-bound retries: the retry result
carries a dedicated `retry_generation` field — the count observed
BEFORE the request moved it — and a retry repeats by echoing THAT
field as `expected_manual_retry_count` (the `manual_retry_count` on
the returned `delivery` is already incremented; echoing it after a
worker cycle would pass the guard and start a second delivery cycle).
A repeat bound to the echoed generation only fires while the delivery
still sits at that generation — a worker cycle in between moves the
generation and the repeat reports the current state instead of
starting another delivery cycle; the dead-letter replay echoes each
candidate's generation and
replays only records still exhausted at it, closing the re-exhaustion
re-entry hazard. A
twenty-ninth batch promoted `abtest.run` (both revision guards —
expected_status and expected_updated_at — make an identical retry
converge, verified inside the store transaction), `abtest.deploy-winner`
(a retry adopts the single campaign tagged winner:deployed for the test
— validating its variant tag against the freshly analyzed winner,
rejecting ambiguous or multiple tagged campaigns, and finishing an
interrupted auto-launch before completing — instead of creating a
second holdout campaign), `webhooks.dispatch`
(the tick's attempt-bound recovery_set contract on the standalone
dispatch, capped at 100 entries like the dispatch limit), and
`ops.templates.registry-promote`/`-rollback` (promotion is conditional on
its `expected_remote_hash` pin — any intervening remote change, another
operator's promotion included, conflicts instead of being silently
overwritten, an already-current target is a `promoted: false` no-op that
issues no write or head advance, and an unpinned or forced retry keeps
the honest unsafe
classification; rollback accepts a
from_version_id source pin, an expected_head_revision pin over the
monotonic registry-head counter — every registry-managed write advances
it, a same-version re-promotion that restores drifted remote content
included, so an A → X → A cycle that restores both the version id
and the remote hash still conflicts — and an expected_remote_hash
out-of-registry drift pin, all checked inside the store lock. An
already-applied rollback is a no-op only when the remote actually
carries the target content — a target that drifted away while staying
active is repaired by re-promoting it instead. Listmonk
offers no conditional update, so the hash pins stay best-effort; a
successful promote or rollback changes the remote hash and advances the
head, so a pinned retry of the original request conflicts even after
its own success — that conflict is the documented reconciliation signal
to re-inspect, which is why both pinned cases classify as reconcile
instead of safe). A
thirty-second batch promoted `ops.subscribers.hygiene`, the last
experimental descriptor: the dry run now reports each selected
subscriber's raw `updated_at` observation as a `subscriberUpdatedAt`
array parallel to `subscriberIds`, and the destructive echo pairs them
in order as `subscriber_guards` (CLI `--subscriber-guards`). Listmonk advances `updated_at` when
the workflow blocklists (a list add leaves it unchanged, so an
already-present target membership is skipped structurally instead), so
the guard is the durable per-subscriber completion signal the spec's
graduation criterion asked for: a guarded destructive retry skips
everyone its own first attempt blocklisted and everyone whose profile
changed externally, while untouched members of the echoed set still
run. Because Listmonk offers no conditional mutation the guard is a
check-then-act read — the case classifies as reconcile with a
subscribers.list verification, a partially applied subscriber (list add
landed, blocklist failed) is counted in `failedSubscribers` and recovers
on a guarded retry or a fresh dry run while the already-present
membership is skipped structurally, and a missing updated_at fails the
run instead of fabricating a token. Dry runs stay
trivially safe, and a destructive run without guards keeps the honest
unsafe classification. A
thirty-first batch promoted `sequences.enroll` with a generation
guard: the caller echoes the number of enrollments (any status) that
already existed for the sequence and subscriber — observed via
`sequences.enrollments.list` — as `expected_prior_enrollments`, and the
create verifies the count inside the store transaction so concurrent
guarded retries cannot double-create. A guarded ambiguous retry then
converges across the whole lifecycle: it creates only while the count
still matches, replays the single landed enrollment as `created:
false` even after it reached a terminal status (the exact hazard that
kept the operation experimental — an unguarded repeat restarts a
terminal lifecycle), and conflicts when more than one landed or the
landed enrollment carries a different context. Intentional
re-enrollment stays explicit: a request without the guard still starts
a fresh lifecycle after a terminal enrollment. A
thirtieth batch promoted `webhooks.test`: the keyed probe's event id
derivation is now an HMAC over a server-generated high-entropy probe id
key persisted with the webhook store — the file store or the Postgres
runtime meta table — giving key separation from every endpoint signing
credential: probe identity is decoupled from the signing secret, and a
low-entropy signing secret cannot be brute-forced from known probe
message/id pairs. The derivation stays bound to the
configuration revision so a repeat after a URL or secret change still
tests the new configuration, and a keyed probe fails fast when the
signing secret is unavailable or blank. A keyed retry still collapses
onto the queued delivery, but the delivery itself is honestly
at-least-once — the keyed case
classifies as reconcile, verified through `webhooks.delivery.list` with
the event-id header enabling receiver deduplication — while an unkeyed
probe sends a fresh ping on every attempt and stays unsafe. A
twenty-seventh batch promoted all three reconcile operations
(`sequences.reconcile`, `webhooks.reconcile`, `abtest.reconcile`) with
echoed-scanned-set recovery: each scan echoes the exact ids it
considered (`scanned_ids`), and a retry carrying that echo as
`recovery_set` re-examines exactly that batch — leases already
recovered are no longer expired and drift already repaired no longer
matches, so the retry converges instead of selecting the next backlog
batch. The sequences ambiguous-send resolution mode is independently
convergent (it requires the enrollment to still be ambiguous).

The spec publishes eight typed playbooks: `campaign.safe-start`,
`campaign.safe-schedule`, `template.safe-promote`, `abtest.safe-run`,
`campaign.deliverability-guard`, `provider.health-check`,
`webhook.retention`, and `template.release`.
Every public shared operation binds a descriptor, and the migration exemption
manifest is empty. Coverage rejects missing, dangling, overlapping, or
mismatched declarations.

Operations Spec artifacts are checked in under
`packages/operations/generated/specs`. Run `bun run operations:specs:generate`
after changing a contract or descriptor; `bun run check` rejects generated
drift and verifies that every described operation remains connected to its
named operation invoker and executor in the compiler graph. `bun run build`
also verifies all 128 shared operations, the API boundary rule, the 0
runtime bridges, the 128 stable compatibility baselines, and 389 direct
spec-to-runtime graph edges.

All 128 shared operations now use standalone TypeScript contracts. There are
no governed runtime-bridge inputs or snapshots to regenerate.

The spec API is published from the existing operations package through the
`@listmonk-ops/operations/specs` subpath; it is not a separate npm package.

For a destructive shared MCP operation, include the MCP-only
`"confirm": true` input. The adapter removes that control before invoking the
typed domain operation. A `dry_run: true` request is accepted only when the
cataloged operation explicitly supports a real dry run; unsupported dry-run
requests are rejected instead of being simulated. Mutating shared MCP
operations append `started`, `blocked`, `succeeded`, or `failed` metadata-only
events to `<resolved-data-directory>/operation-audit.json` by default. Every
mutating MCP tool is a shared operation behind this confirmation and audit
gate. The remaining transport-specific tools (`listmonk_list_operations`,
`listmonk_health_check`, `listmonk_get_server_config`, and
`listmonk_get_campaign_running_stats`) are read-only, and every MCP tool
publishes `readOnlyHint`, `destructiveHint`, `idempotentHint`, and
`openWorldHint` annotations. Legacy tools that bypassed the server-level audit
store and confirmation gate were removed:

- `listmonk_update_campaign_status`: use the shared lifecycle operations
  `listmonk_schedule_campaign` (with `send_at`), `listmonk_start_campaign`,
  `listmonk_unschedule_campaign`, `listmonk_pause_campaign`, and
  `listmonk_cancel_campaign`.
- `listmonk_delete_subscribers_by_query` and
  `listmonk_blocklist_subscribers_by_query`, which applied an arbitrary SQL
  expression in one unconfirmed call: resolve subscriber IDs with
  `listmonk_get_subscribers` (`query`), then call
  `listmonk_delete_subscriber` or `listmonk_blocklist_subscribers`
  (`subscriber_ids`, optional `dry_run`) with `confirm: true`.
- `listmonk_update_settings`, which passed any object to
  `PUT /api/settings` and reloaded Listmonk: there is no MCP replacement.
  Read settings with the redacted `listmonk_get_settings` and change them in
  the Listmonk admin UI; `listmonk_test_smtp` refuses a server copied from
  that read, naming each field that still holds `[redacted]`, because
  Listmonk's SMTP test never falls back to the stored credentials. Code that
  saves settings with
  `client.settings.update()` from `@listmonk-ops/openapi` cannot write a
  redacted read back either: the client refuses, before any request, a
  document in which a value still holds `[redacted]` (as the whole value, URL
  userinfo, or a credential parameter) and names those keys. Replace each with
  the real value. Leaving a key out does not keep it, because Listmonk saves
  the whole document and resets omitted keys; only the secrets it masks
  itself (SMTP, messenger, and bounce-mailbox passwords of entries that keep
  their `uuid`, and the S3, SendGrid, Azure, Postmark, ForwardEmail,
  Lettermint, hCaptcha, and OIDC secrets) keep their stored value when sent as
  an empty string.
- `listmonk_send_subscriber_optin`: use the audited `listmonk_send_optin`,
  which takes the same `id`.

The CLI applies the same policy to its shared operations. Pass the global
`--confirm` flag for any cataloged command whose `confirmationRequired` policy
is true; it is consumed at the CLI boundary and never forwarded to the domain
input. Writes append the same metadata-only audit events to the same default
store. Set `LISTMONK_OPS_AUDIT_STORE` to use a different local audit path.
For example, the hygiene preview is still a destructive-capable operation and
therefore needs explicit confirmation:

```bash
listmonk-cli ops hygiene --mode winback --dry-run true --confirm
```

## Transactional Email

The CLI and MCP server share one typed transactional-send operation. Both
surfaces accept the same recipient, template data, content type, messenger,
subject override, plain-text alternative, and custom header payloads:

```bash
listmonk-cli tx send \
  --template-id 42 \
  --subscriber-email recipient@example.com \
  --from-email "Ops <ops@example.com>" \
  --content-type html \
  --messenger email \
  --subject "Welcome, {{ .Subscriber.Name }}" \
  --altbody "Welcome to the service." \
  --data '{"name":"Ada"}' \
  --headers '[{"X-Trace-ID":"example-trace"}]'
```

The email or ID selector targets an existing Listmonk subscriber.
Sender overrides must resolve to one well-formed bare or display-name mailbox;
the same validation is applied to stored sequence send steps before dispatch.
Legacy version 1 sequence stores remain readable; an invalid stored sender is
quarantined as a failed enrollment before Listmonk is called.
Custom headers are limited to application metadata. Message identity,
authentication results and signatures, routing and delivery trace metadata,
and all `ARC-*` and `Resent-*` headers remain owned by Listmonk and the SMTP
transport and are rejected before dispatch.

The corresponding MCP tool is `listmonk_send_transactional`. It returns
structured content like `{"sent": true, "status": "accepted"}` and keeps the
legacy boolean text result for existing clients.

When Listmonk declines the message, the result is `{"sent": false, "status":
"failed"}`. `tx send` still prints that JSON result on stdout, reports the
rejection as a warning, and exits nonzero; a replayed rejection behaves the same.

### Idempotent transactional sends

Listmonk's `/api/tx` endpoint acknowledges a send with only a boolean, so a
client that times out and retries cannot tell whether the message already left.
Supply an `idempotency_key` to make retries safe:

```bash
listmonk-cli tx send \
  --template-id 42 \
  --subscriber-email recipient@example.com \
  --idempotency-key "$(uuidgen)"
```

The wrapper:

- Persists a `pending` record keyed on `idempotency_key` before dispatch.
- Replays the stored result on an identical retry (`status: "replayed"`,
  `duplicate: true`) instead of re-sending.
- Rejects a different payload under the same key as a conflict.
- Reserves the `sequence:` key prefix for sequence workers; direct sends must
  choose another idempotency key.
- Records an ambiguous transport failure (timeout, connection reset) as
  `unknown` and blocks automatic retry — inspect Listmonk and the idempotency
  record, then reconcile manually. `pending` and `unknown` records remain
  blocked after their TTL; time alone never permits a second delivery.

Inspect records for the selected Listmonk target with `listmonk-cli tx records
--status unknown --format json` or MCP `listmonk_transactional_records`.
These responses contain metadata, including an opaque `revision`, but no
recipient, message body, or raw transport error.
Use the returned `next_cursor` with `tx records --cursor CURSOR` (or the MCP
`cursor` input) to inspect every page. These local commands remain available
when the API token file is unavailable; `--interactive` can select the same
target that an earlier interactive send used.
Check Listmonk, the delivery provider, or local Mailpit independently before
deciding. To record verified delivery, run:

```bash
listmonk-cli tx reconcile --key ORDER_KEY --expected-revision REVISION \
  --decision accepted --reason "Verified delivery in provider logs" --confirm
```

If delivery definitely did not occur, choose `--decision retry` instead. This
only removes the blocking claim; it does not send mail. The next explicit send
with the same key can dispatch. A retry decision requires its TTL to have
passed and `--quiesced` after the sender has stopped. A verified `accepted`
decision does not wait for TTL because it cannot dispatch mail. The MCP equivalent is
`listmonk_reconcile_transactional` with `confirm: true`. Both surfaces require
the observed revision and a 10–500 character reason; the store atomically
checks the target and revision. It retains the latest decision for each sequence
claim so delayed enrollment recovery remains possible, while bounding direct-send history. Never
approve retry while an earlier sender may still be active.
When `LISTMONK_OPS_SEQUENCE_DATABASE_URL` is set, direct transactional sends,
inspection, and reconciliation use the sequence PostgreSQL claim store. The
version 3 schema migration preserves existing claims. Inspection only reads
this store: it never creates or migrates the schema, so a role with the
table-wide `SELECT` grant shown for `ops health` can run it. Before anything is
stored it lists no records. On an older schema it fails and names both versions
until the next write, such as a keyed send or a sequence worker, migrates it; on
a newer or incomplete schema it fails and names the problem. Like the sequence
read commands, each process keeps its first successful schema check or setup,
so a long-running process such as the MCP server notices a schema that another
release changes later only after it restarts.

Without a sequence database, the store path defaults to
`<resolved-data-directory>/transactional.json`; override it with
`LISTMONK_OPS_TRANSACTIONAL_STORE`. Inspection may create or migrate this
store. Version 1 files migrate to version 2 on the next store access; older binaries reject version 2 instead of
silently discarding unresolved claims or decision history. Because of this
file-store behavior, the MCP tool `listmonk_transactional_records` stays marked
as mutating and audited, even though inspection only reads a PostgreSQL claim
store.

Both stores retain at most 10,000 records by default. Accepted and failed direct
sends stay for their 24-hour TTL, accepted sequence-step receipts until their
enrollment advances, and pending or unknown claims until reconciled. At the cap,
a new keyed send fails with an error that reports the retained counts by status
instead of evicting a record; replays of retained keys still work.
Reconcile ambiguous claims, or set `LISTMONK_OPS_TRANSACTIONAL_STORE_MAX_RECORDS`
to a larger positive integer when an installation makes more keyed sends per TTL
window. Every claim rewrites the whole file store, so prefer the sequence
PostgreSQL store for sustained high volume.

## A/B Test Operations

CLI `abtest` group now supports full lifecycle operations:

```bash
listmonk-cli abtest list
listmonk-cli abtest get --test-id <id>
listmonk-cli abtest create ... --confirm
listmonk-cli abtest launch --test-id <id> --confirm
listmonk-cli abtest stop --test-id <id> --confirm
listmonk-cli abtest analyze --test-id <id>
listmonk-cli abtest record-conversion \
  --event-id order-123 --test-id <id> --variant-id <variant-id> \
  --subscriber-uuid <uuid> --event purchase --value 25 --currency USD \
  --occurred-at 2026-09-23T12:00:00Z --confirm
listmonk-cli abtest recommend-sample-size \
  --lists 123,456 --test-group-percentage 10 --variant-count 2
listmonk-cli abtest deploy-winner --test-id <id> --confirm
listmonk-cli abtest delete --test-id <id> --confirm
listmonk-cli abtest run --test-id <id> \
  --expected-status <status-from-get> \
  --expected-updated-at <updatedAt-from-get> --confirm
listmonk-cli abtest tick --dry-run true --confirm
listmonk-cli abtest tick --confirm
listmonk-cli abtest sync-optouts --dry-run --confirm
listmonk-cli abtest sync-optouts --test-id <id> --confirm
listmonk-cli abtest reconcile --test-id <id>
listmonk-cli abtest reconcile --all --repair --confirm
```

Creating with `--auto-launch true` starts the backing campaigns immediately;
review that flag as a sending operation before using it in automation.

`abtest tick` advances every non-terminal test one lifecycle step (for
cron/systemd timers), then carries the opt-outs due for sync from the tests'
temporary lists to their source lists (see "Opt-outs survive cleanup" below).
Use `--dry-run true` to preview both without mutating. `abtest sync-optouts`
carries those opt-outs on demand for one test or every tracked test, and
exits with status 1 when a list could not be carried.
`abtest run` progresses a single test. Copy `status` and `updatedAt` from the
preceding `abtest get` result into its revision options so an intervening tick
cannot invalidate the approved state silently. `abtest reconcile` reports
local drift and can repair with `--repair --confirm`.

`record-conversion` accepts events only after launch, through the test end plus
the pre-registered attribution window (or the test's end time when no window is
registered; 72 hours after launch if neither is set), and only while that
deadline has not passed at recording time, and
for a subscriber still verifiable in the provisioned variant list. The event
ID is globally unique in the local store: identical retries return
`duplicate`, while a changed payload with the same ID is rejected. CLI and MCP
share the transactional `abtest-conversions.sqlite` store in the Listmonk data directory;
set `LISTMONK_OPS_ABTEST_CONVERSION_STORE` to override its path. The store keeps
UUIDs, event names, timestamps, and optional value/currency, without emails or
names. Because subscriber UUIDs work as tokens on Listmonk's public
subscription pages, the store rejects symbolic links at its database and
SQLite companion paths. On POSIX, missing directories are created `0700` and
the database and its SQLite journal files `0600`; a store created by an earlier
version is tightened on its next use. If the OS refuses to tighten an existing
file, the store warns with its path and error code and leaves the permissions
unchanged. Existing parent directories keep their mode. Analysis counts unique
converting subscribers per variant and sums event values as revenue. Keep
variant lists available until the attribution window closes so new events can
be verified. Recording is append-only, so the CLI requires `--confirm` and
MCP requires `confirm: true` for each event. Automated `abtest run` and
`abtest tick` wait for that attribution tail before analyzing or deploying a
winner.

`abtest deploy-winner` (MCP `listmonk_abtest_deploy_winner`) only deploys from
an `analyzing` test, or from a `completed` test whose significant winner has
not been deployed yet. A `cancelled`, `inconclusive`, or `failed` test, or one
that has not reached analysis, is refused with `AbTestInvalidStatusError`
before any analysis or Listmonk call, so one CLI or MCP call cannot override an
operator stop or a finalized no-decision. The error names the status and the
reason; MCP error results also carry `test_id`, `status`, and
`allowed_statuses` details. Repeating it for a test that already records its
winner campaign is a no-op and never delivers to the holdout twice.

MCP now also exposes A/B test lifecycle tools:

```text
listmonk_abtest_list
listmonk_abtest_get
listmonk_abtest_create
listmonk_abtest_analyze
listmonk_abtest_conversion_record
listmonk_abtest_launch
listmonk_abtest_stop
listmonk_abtest_delete
listmonk_abtest_recommend_sample_size
listmonk_abtest_deploy_winner
listmonk_abtest_run
listmonk_abtest_tick
listmonk_abtest_reconcile
listmonk_abtest_sync_optouts
```

### A/B test correctness hardening

The A/B test domain fixed several correctness issues that could distort
send results. Summary of the current behavior:

- **Exact allocation**: test/holdout and per-variant sizes are computed with
  the largest-remainder method so they always sum to the audience total.
  The previous `Math.floor` equal split ignored variant percentages and
  dropped leftover recipients.
- **Paginated audience resolution**: each source list is paginated with the
  `list_id` server filter and deduplicated by UUID. This replaces summing
  `subscriber_count` (which double-counted) and the `per_page: "all"`
  fetch-then-client-filter.
- **Source-list consent**: a subscriber joins the audience only when its
  top-level `status` is `enabled` and its membership in a source list still
  permits delivery under Listmonk's campaign rule — `unsubscribed`
  memberships are excluded, double opt-in lists require `confirmed`, and
  single opt-in lists accept `unconfirmed` or `confirmed`. A subscriber in
  several source lists qualifies through any of them. Each list's opt-in mode
  is read from `GET /lists/{id}`, so the API user needs read access to every
  source list; an unreadable list, an unknown opt-in mode, or a member
  without a recognizable membership fails the resolution before any list is
  created instead of guessing. Create-time validation, sample-size
  recommendation, and holdout/full-split provisioning all share this rule.
  New audience snapshots record `eligibilityPolicyVersion: 2`; tests stored
  with legacy version 1 snapshots still load.
- **Fail-closed metrics**: a Listmonk fetch failure throws
  `AbTestMetricsUnavailableError` instead of falling back to `Math.random()`
  mock data. Clicks are no longer copied into conversions.
- **Status-aware cleanup**: stop/cleanup branches on each campaign's actual
  status. Listmonk v6.2.0 only allows cancelling `running` campaigns, so
  `draft`/`scheduled` campaigns are deleted instead. Campaign names are
  preserved. Temporary lists are retained as long as any campaign still
  references them (unobservable, preserved-terminal, or failed-delete
  campaigns). A campaign or list that is already gone (HTTP 404, or
  Listmonk 6.2's HTTP 400 "Campaign not found" / "List not found" answer)
  counts as cleaned up, so a retry can finish a partial cleanup.
- **Bounded opt-out confirmation**: reads select at most 500 validated
  recipient IDs per query, then make one final full scan to detect new opt-outs
  before allowing list cleanup. Missing, duplicated, unexpected or incomplete
  confirmation rows fail closed; earlier confirmed progress is retained. This
  bounds page-request growth linearly, not transaction duration or concurrent
  remote changes.

- **Opt-outs survive cleanup**: variant and winner campaigns go only to
  temporary lists, and Listmonk's unsubscribe link marks only the
  campaign's lists, so deleting a temporary list used to erase the opt-out
  while the recipient stayed subscribed to the source lists. Stop, delete,
  a provisioning rollback, and the legacy cleanup helpers now carry the
  unsubscribed members of each temporary variant or holdout list to the
  test's source lists (the `manageLists` `unsubscribe` action, which never
  adds a membership) and confirm the result before deleting the list. An
  empty opt-out query is accepted only after the list itself is readable or
  Listmonk confirms that it has already been removed; permission or API errors
  keep the list. A list whose opt-outs cannot be carried, including one from
  a test that records no source lists, is kept: stop and delete fail with the
  list and the reason so they can be retried, after recording the opt-outs
  they did carry so the retry skips them, and a rollback keeps the list
  mapped.
  Lists that are not deleted (a completed test's variant lists and the
  holdout list its winner went to, and lists a stop keeps for cancelled or
  finished campaigns) keep receiving opt-outs from those campaigns, so they
  are synced as well: `abtest tick` carries them at most hourly while a test
  runs and for 30 days after it ends, then at most daily for as long as the
  list exists; `abtest sync-optouts` (MCP `listmonk_abtest_sync_optouts`)
  carries them on demand, with `--dry-run` to preview; stop carries the
  lists it keeps too; and deleting a terminal test carries them first, then
  keeps a hidden record of the test so its lists keep being synced until
  they are deleted in Listmonk. Each carried opt-out is recorded and never
  carried again, so a person who later re-subscribes to a source list stays
  subscribed, and a source membership created after the opt-out is left
  alone. Before the first confirmed carry, however, re-subscribing an existing
  membership may leave no timestamp evidence: it cannot reliably be distinguished
  from the old opt-out and may still be unsubscribed by that first carry.
  Tests sharing a source list reconcile private subscriber/list-scoped checkpoints
  before applying another test's older opt-out. Checkpoints use read-confirmed
  Listmonk membership/opt-out timestamps, never the local machine's clock, and
  a no-op sync cannot advance them; strictly newer opt-outs still propagate.
  With an existing source checkpoint, missing opt-out chronology or legacy
  records without source evidence require operator reconciliation: that recipient
  is not modified or settled, while unrelated known opt-outs still carry. The
  list remains failed/retained and its successful-sync time does not advance.
  Without a checkpoint, absent timestamps cannot prove later membership creation,
  so the old opt-out may still carry. Stop/delete use the same reconciliation.
  Checkpoints may outlive their own temporary lists while another existing test
  still references that source; they are not included in CLI/MCP test output.
  This is not an atomic consent lock: concurrent remote changes require rechecking.
  The first tick after upgrading carries the backlog on kept lists only for
  tests whose local records still exist. Records already deleted by an older
  version cannot be rediscovered: reconcile those remote lists manually.
  An unsubscribe link whose campaign or list
  was removed no longer records anything.
- **Confidence threshold honored**: the stored `confidenceThreshold` drives
  alpha so the significance decision and reported confidence level match.
- **Statistical hardening**: Holm-Bonferroni correction for A/B/C (3+
  variant) tests, fixed-horizon eligibility gate (endsAt, minimum
  duration, minimum sample per variant), and SRM (Sample Ratio
  Mismatch) detection via chi-square goodness-of-fit. The reported
  `srmPValue` is the exact chi-square tail probability, and SRM is
  flagged exactly when it falls below 0.001. Expected and observed counts
  are paired by variant id, results are listed in the declared variant
  order, and the first declared variant is always the control, even after
  a resumed create reconciled campaigns out of order. Holm correction
  refuses non-finite or out-of-range p-values instead of counting them as
  significant. When the gate fails or SRM is detected, `isSignificant` is
  suppressed and no winner is declared. The `analyze` output includes
  `correctedPValue`, `holmCorrected`, `srmPassed`, `srmPValue`, and
  `fixedHorizonReasonCodes` fields for operator diagnostics.
- **Click-count guard**: click rate decides tests without conversions. When
  any variant's campaign click total exceeds its sends, the total cannot be a
  count of clicking recipients, so analysis declares no winner and reports
  `clicks_exceed_sends:<variant>:<clicks>/<sent>` in `fixedHorizonReasonCodes`
  instead of running the test (run/tick then finalize it as `inconclusive`).
  Record conversions to decide such tests.
- **Readable Listmonk errors**: failures name the HTTP status and Listmonk's
  message (for example `HTTP 404: Campaign not found.`) instead of
  `[object Object]`.

See [`packages/abtest/README.md`](packages/abtest/README.md) for the
underlying Listmonk API behavior and spike rationale.

### Hypothesis pre-registration and recipient-domain stratification

`abtest create` accepts two advanced experimentation inputs:

- `--hypothesis '{...}'` — a pre-registration hypothesis (objective, primary
  metric, expected lift, owner, experiment scope). The service locks it
  (SHA-256 checksum) before recipient assignment so the metadata cannot
  change after recipients are set.
- `--enable-stratification` — classify subscribers by email-domain provider
  and apply a constrained quota matrix so each provider stratum gets a
  proportional share of every variant/holdout group. The actual recipient
  slices realize the stored quota matrix: within each stratum members are
  ranked by the same deterministic digest ordering and each group consumes
  its quota cell, so test/holdout and per-variant totals still come from
  the largest-remainder manifest and the assignment stays reproducible
  under the persisted seed. When any resolved subscriber lacks an email,
  or the quota solver fails, provisioning falls back to the unstratified
  manifest assignment with an undefined stratification.

```bash
listmonk-cli abtest create \
  --name "Subject Line Test" \
  --campaign-id 1 \
  --variants '[...]' --lists 1,2 \
  --enable-stratification \
  --hypothesis '{"objective":"Increase CTR","hypothesis":"Shorter subject lifts CTR","primary_metric":{"type":"click_rate","direction":"maximize"},"expected_lift":{"kind":"relative","value":0.1},"owner":{"id":"user-1"},"experiment_scope":{"channel":"email","experiment_family_key":"onboarding.welcome","attribution_window_hours":72,"exclusion_window_hours":168}}'
```

See [`packages/abtest/README.md`](packages/abtest/README.md) for the full
validation rules, the stratified quota solver, and bilingual (EN/KO)
guidance.

### Hypothesis-driven analysis

When a test carries a pre-registered hypothesis, `abtest analyze` uses the
declared primary metric (`click_rate`, `conversion_rate`) and direction
(`maximize`/`minimize`) to drive winner selection — not the observed-data
heuristic. Reports include the hypothesis objective, expected lift, and a
pre-registration status (`verified`/`not_available`/`checksum_mismatch`).
Tests with a checksum-mismatched hypothesis are rejected before analysis.

`revenue_per_recipient` is not accepted as a primary metric: the significance
test only analyzes rates, so a test pre-registered on revenue could never
reach a decision. `abtest create` rejects it with an explicit error before
touching the store or Listmonk; the value stays in the published input schema
for compatibility with tests created by earlier versions. Pre-register
`conversion_rate` and record revenue with conversion events instead.

When revenue data is present, the report includes `Revenue` and
`Rev/Recipient` columns with an optional currency suffix (e.g.
`Revenue (USD)`). Tests that an earlier version created with a
`revenue_per_recipient` primary metric always show these columns even before
metrics are collected.

### Preview and seed send gate

The preview gate requires content preview checks and optional seed sends
before launch. Content changes invalidate prior approvals. See
[`packages/abtest/README.md`](packages/abtest/README.md) for the full API.

### Experiment collision guard

The collision guard prevents overlapping experiments in the same family
from exposing the same subscribers. It uses an installation-level HMAC key
(`LISTMONK_OPS_COLLISION_KEY`) to derive stable cross-test subject keys and
an atomic check-and-reserve participation store.

**Multi-node note:** `InMemoryExperimentParticipationStore` is suitable for
single-node deployments and tests. In a multi-node deployment (multiple CLI
or MCP processes), every process gets its own in-memory store, so collision
checks are not shared across nodes. For multi-node production, implement a
shared `ExperimentParticipationStore` (e.g. backed by Postgres with an
exclusion constraint on `(subject_key, family_key, active_window)`).

See [`packages/abtest/README.md`](packages/abtest/README.md) for the full
API, policies, and bilingual guidance.

## Ops Automation Commands

```bash
# 1) Pre-send gate
listmonk-cli ops preflight --campaign-id 123 --check-links true --fail-on-warn false

# 2) Deliverability guard
listmonk-cli ops guard --campaign-id 123 --pause-on-breach true --confirm
# Engagement breaches (open/click rate) require a minimum of 100 sends
# before they are evaluated. Override with --minimum-sent.

# 3) Subscriber hygiene (preview)
listmonk-cli ops hygiene --mode winback --dry-run true --inactivity-days 90 --confirm
# Echo --subscriber-ids from the dry run for the destructive execution.
# "Inactive" means the profile's updated_at is old, not that the reader
# stopped opening or clicking; sunset blocklisting cannot be undone for
# list subscriptions (see below).

# 4) Segment drift snapshot
# An unchanged count never alerts, even with both thresholds at 0.
listmonk-cli ops segment-drift --threshold 0.2 --min-absolute-change 50
# Use --baseline-mode lookback-mean to compare against the lookback
# window average instead of the previous snapshot. Pass a stable
# --sample-key (for example the UTC date) so an identical retry
# replays that period's committed measurement instead of appending
# a duplicate sample.

# 5) Template registry/versioning
listmonk-cli ops templates-sync
listmonk-cli ops templates-history --template-id 10
listmonk-cli ops templates-promote --template-id 10 --version-id v_... --confirm
listmonk-cli ops templates-rollback --template-id 10 --confirm
# Pin the target with --to-version-id so an ambiguous retry replays or
# fails explicitly instead of rolling to a different version.

# 6) Daily digest
listmonk-cli ops digest --hours 24 --output /tmp/listmonk-ops-digest.md
```

`ops hygiene` selects enabled subscribers whose profile `updated_at` is older
than `--inactivity-days`. Listmonk advances `updated_at` only on profile edits
and API blocklisting — sends, opens, clicks, opt-in confirmations,
unsubscribes, and list additions leave it untouched — so the threshold
measures how long nobody modified a profile, not how long a reader has been
disengaged: an engaged reader whose profile was never edited is selected too.
A candidate must also still hold a membership Listmonk would deliver to —
confirmed on any list, or unconfirmed on a single opt-in list, and on one of
the `--source-list-ids` lists when given — so a subscriber who unsubscribed
everywhere is never added to a winback list. Opt-in modes come from the list
endpoint, and unconfirmed memberships on lists the token cannot read fail
closed; the run warns how many subscribers that skipped. Winback adds
candidates to `--target-list-id` (required with `--no-dry-run`) as unconfirmed
members, which a single opt-in list delivers to. An existing unsubscribed
membership on the target list stays unsubscribed to preserve the opt-out; the
run skips that add on retries. **Sunset blocklisting is irreversible for list
subscriptions:** Listmonk marks every membership unsubscribed, and removing the
blocklist does not restore them. Destructive results report
`processedSubscribers` (every mutation acknowledged by Listmonk),
`failedSubscribers` (error responses or missing acknowledgements, including a
subscriber whose list add landed before its blocklist failed), and
`skippedAlreadyApplied` (no mutation was needed because an active target
membership already existed, or an unsubscribed target membership was left
unchanged to preserve consent when no other mutation was requested).

A template's active registry version is the stored version whose content is
live in Listmonk. `templates-sync` records the live content: it keeps an active
version that already holds it (for example, an older version you promoted),
activates the latest observed version when that matches, and otherwise records
a new version and activates it. Promote and rollback activate the version they
write;
Listmonk stores a non-transactional template's name as its subject on every
update, and the registry still treats that as the written version. Because
Listmonk keeps a template's `body_source` when an update omits or clears it,
promote and rollback refuse to write a version without one over a live template
that has one instead of leaving a mix of both versions.
Each new capture stores a `previousVersionId`: the preceding capture in
observation order within the same registry-write revision, or the active
version sampled before the first capture in that revision. Overlapping syncs
repair these links by capture order even if their registry merges finish out of
order. Each capture stores its previous observation watermark, so delayed merges
cannot move a predecessor across an intervening unchanged observation. The
registry also persists which version matched the latest current observation or
managed write; older schema-v1 stores without that pointer retain history-tail
resolution until their next observation. CLI and MCP history output includes
the predecessor link; older stored versions without one use capture order. An
unpinned rollback re-reads the live template
inside the registry lock and restores that predecessor. This preserves an older
version promoted before a new edit as the rollback target. A
`--to-version-id` pin must match the resolved predecessor, and authorizes
overwriting drifted live content. When the live content matches neither the
active version nor the latest observed version — it changed outside the
registry since the last sync — the rollback fails closed instead of guessing a
target: run `templates-sync` to record the live content first, or pin
`--to-version-id` to explicitly choose the rollback target.

Preflight link checking now blocks private/internal hosts (loopback,
`localhost`/`*.localhost` names, private CIDRs, link-local, cloud metadata IPs)
and follows redirects manually with per-hop revalidation. Each hop is resolved
once and its HTTP(S) connection is pinned to the validated addresses, so DNS
rebinding cannot steer a check to an internal address. A host that cannot be
resolved is reported as unverifiable and is never fetched. Broken-link details
contain policy reasons, status codes, and local error codes, not remote error
text. Template promote supports
optimistic concurrency via `--expected-remote-hash`. MCP/CLI operation outputs
no longer expose absolute filesystem paths.

### Consolidated action-needed health (read-only)

```bash
listmonk-cli ops health --format json
listmonk-cli ops health --scope sequences --at 2026-11-07T00:00:00Z --worker-stale-ms 90000 --scan-limit 1000 --check --format json
# MCP: listmonk_ops_health({ scope: "all", at: "2026-11-07T00:00:00Z", scan_limit: 1000 })
```

Shared `ops.health` inspects **existing local sequence/webhook files or Postgres stores through a dedicated read-only reader**, without Listmonk client authentication/network calls, file or advisory locks, schema initialization or migration, claims, recovery, retry, replay, circuit reset, worker start or sends. CLI/MCP use the same collector. MCP honors programmatic store/backend overrides as well as environment configuration; ordinary MCP startup configuration validation still applies. `--scope all|sequences|webhooks` defaults to both; an unused or missing scoped store is **unknown**, not an invented empty healthy store.

Each regular, non-symlink file is capped at **4 MiB**. Each collection scans its stored-order prefix, at most `scan_limit` rows (default 1000, maximum 10000). `coverage` reports total/scanned/truncated separately for every collection; truncated counts are lower bounds, and `complete` describes scan completeness, not worker or delivery readiness. Malformed selected metadata, version mismatch, missing/oversized/unreadable files and changing-in-place reads are unavailable. This metadata projection does not validate complete payloads or revision topology.

When `LISTMONK_OPS_SEQUENCE_DATABASE_URL` / `LISTMONK_OPS_WEBHOOK_DATABASE_URL` selects Postgres, health **never** opens the runtime repositories (their writes set up the schema under advisory locks). Instead each store is read with a single connection in one `REPEATABLE READ, READ ONLY` transaction with 5 s statement / 1 s lock timeouts and a 30 s overall deadline, after which a read still running is abandoned and its connection force-closed (`postgres_timeout`): it first checks the `listmonk_ops` tables and stored schema version, then runs bounded `SELECT`s (`LIMIT scan_limit`, plus exact `count(*)` totals for `coverage`) of only the columns the classifiers need: definition `id`/`status`; enrollment `sequence_id`, `status`, `next_run_at`, `lease_expires_at` and the `retryCount` key of the `enrollment` jsonb; endpoint `id`, `enabled`, `circuit_state`, `circuit_open_until`; delivery `endpoint_id`, `status`, `next_attempt_at`, `last_attempt_at`, `lease_expires_at`; worker `status`/`heartbeat_at`. IDs are used only to join records and are not reported. Definitions/enrollments/endpoints are scanned in creation order, deliveries by next attempt, and workers newest heartbeat first. No DDL, migration, advisory or row lock, or row write is issued; plain `SELECT`s still take the normal `ACCESS SHARE` table locks, so concurrent DDL can make health wait up to its lock timeout (reported as `postgres_timeout`). The reader rejects any non-`SELECT` statement before it is sent: inside its transaction it sends only single `SELECT`/`WITH` queries, over the extended protocol so that one string cannot carry a second command, and it refuses `SELECT … INTO`, row locks, and functions whose effects READ ONLY does not stop, such as advisory locks, `pg_notify`, signalling other backends, `dblink` and large objects. A missing (`schema_missing`), older (`schema_outdated`) or newer/unrecognized (`schema_unsupported`) schema, and unreachable, auth, timeout or permission failures (`postgres_unreachable`, `postgres_auth_failed`, `postgres_timeout`, `postgres_permission_denied`, …) are **unknown** with only that sanitized code; connection strings and server error text never appear in the report. A malformed connection string, one with options the driver rejects, or one naming a certificate file that cannot be read, is `configuration_invalid`; percent-encode reserved characters in the user name, password and host (a literal `%` is `%25`). Health never falls back to a different backend. A dedicated read-only role is recommended (not required):

```sql
CREATE ROLE listmonk_ops_health LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA listmonk_ops TO listmonk_ops_health;
GRANT SELECT ON ALL TABLES IN SCHEMA listmonk_ops TO listmonk_ops_health;
```

`GRANT … ON ALL TABLES` covers only the tables that exist when it runs. Run it after the runtime repositories have created the schema, which happens the first time a sequence or webhook worker or a command that writes to that store opens that database. Read commands never create it: `ops health`, `sequences simulate`, the runtime status, list and get commands below, and `tx records` on the sequence claim store. Those runtime reads and `tx records` also work with this role. Run it again after any upgrade that adds a table: for example, webhook schema v2 added `webhook_workers`. Until then, health on that store can fail with `postgres_permission_denied`. To cover future tables as well, the role that creates the runtime tables (the one in the runtime connection string), or a superuser, can run the following, with `listmonk_ops_runtime` replaced by that role:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE listmonk_ops_runtime IN SCHEMA listmonk_ops
  GRANT SELECT ON TABLES TO listmonk_ops_health;
```

If `CONNECT` on the database has been revoked from `PUBLIC`, also grant `CONNECT ON DATABASE` to the role.

For a role used only by `ops health`, column grants can replace the table-wide `SELECT`. The role then reads only the columns that health uses, but the whole `enrollment` document stays readable, because health reads its `retryCount` key. Default privileges do not cover columns, so add a grant whenever an upgrade adds a column that health reads. `sequences simulate` also needs `SELECT (definition)` on `listmonk_ops.sequence_definitions`. These grants leave out the transactional claim tables, so such a role cannot run `tx records`.

```sql
GRANT SELECT (key, value) ON listmonk_ops.sequence_runtime_meta, listmonk_ops.webhook_runtime_meta TO listmonk_ops_health;
GRANT SELECT (id, status, created_at) ON listmonk_ops.sequence_definitions TO listmonk_ops_health;
GRANT SELECT (id, sequence_id, status, next_run_at, lease_expires_at, enrollment, created_at) ON listmonk_ops.sequence_enrollments TO listmonk_ops_health;
GRANT SELECT (id, status, heartbeat_at) ON listmonk_ops.sequence_workers, listmonk_ops.webhook_workers TO listmonk_ops_health;
GRANT SELECT (id, enabled, circuit_state, circuit_open_until, created_at) ON listmonk_ops.webhook_endpoints TO listmonk_ops_health;
GRANT SELECT (id, endpoint_id, status, next_attempt_at, last_attempt_at, lease_expires_at) ON listmonk_ops.webhook_deliveries TO listmonk_ops_health;
```

Severity precedence is `critical > unknown > warning > healthy`. Ambiguous sequence results, failed enrollments at the engine retry ceiling, webhook exhausted/DLQ records, and observed active/enabled due candidates without fresh workers need inspection. Expired/missing in-flight leases, retained failed enrollments, open circuits and disabled/orphaned targets are surfaced with reasons and **read-only** next actions. Due counts are scheduling candidates, **not** runnable-step, pinned-revision, consent or future delivery predictions. Paused definitions do not count as active due candidates. Webhook expired leases do not establish whether a remote endpoint received an event.

File stores are compared against `checked_at`. Without `--at`, each Postgres store is compared against a clock read just after its snapshot, never earlier than `checked_at`, so a heartbeat written while the connection opened does not look like a future one. `--at` fixes every comparison to that instant but does not replay historical store state. Heartbeat age equal to the threshold is fresh, and older is stale. Workers stamp heartbeats with their own clocks, so a heartbeat up to 5 s ahead of the comparison clock still counts as fresh. One further ahead (`future_heartbeat`) cannot prove liveness. While a running worker record has one, due work without a fresh worker is reported as `unknown` rather than `critical`, because that record may belong to a live worker. Empty queues without fresh heartbeats remain unknown. Fresh workers cover retained stale/failed worker history without a false liveness alarm. Reports omit subscriber identities/context, endpoint URLs/secrets, event/message bodies, worker IDs and raw errors. Each store is observed independently: **no atomic/cross-store health or approval/delivery guarantee**. Safe next commands only recheck bounded health or inspect the offline operation catalog; the runtime status commands are not suggested, because from MCP a CLI command can resolve a different backend than the server that ran the check. Unavailable sources suggest only offline catalog inspection.

Ordinary inspection exits zero even for warnings/unknown/critical findings, because the query succeeded. `--check` preserves the complete JSON report and exits **1** unless every scoped component is complete and healthy (including supported liveness evidence); bad arguments retain normal CLI validation errors. Read-only adapter paths do not audit or enqueue lifecycle events. This is not SMTP/provider/Listmonk connectivity monitoring.

## Signed Outbound Event Webhooks

CLI and MCP share a versioned event envelope, endpoint registry, and durable
outbox. Endpoint records contain only a `secret_ref`; the HMAC secret itself is
resolved from that environment variable at delivery time and is never written
to the store.

```bash
export LISTMONK_OPS_WEBHOOK_SECRET="<random-secret>"

listmonk-cli webhooks create \
  --name operations \
  --url https://events.example.com/listmonk \
  --secret-ref LISTMONK_OPS_WEBHOOK_SECRET \
  --event-filters 'operation.*,campaign.*,abtest.*' \
  --circuit-failure-threshold 5 \
  --circuit-cooldown-ms 300000

listmonk-cli webhooks test --id <endpoint-uuid> --confirm
listmonk-cli webhooks tick --dispatch-limit 25 --confirm
listmonk-cli webhooks reconcile
listmonk-cli webhooks reconcile --no-dry-run
listmonk-cli webhooks prune --older-than-days 30 --dry-run
listmonk-cli webhooks prune --before <cutoff> --ids <ids-from-dry-run> --no-dry-run --confirm
listmonk-cli webhooks deliveries list --status exhausted
listmonk-cli webhooks deliveries retry --id <delivery-uuid> --confirm
listmonk-cli webhooks runtime status
listmonk-cli webhooks runtime worker --interval-ms 5000 --confirm
listmonk-cli webhooks dlq list
listmonk-cli webhooks dlq replay --dry-run
listmonk-cli webhooks dlq replay --delivery-ids <ids-from-dry-run> --no-dry-run --confirm
listmonk-cli webhooks circuit reset --id <endpoint-uuid> --confirm
listmonk-cli webhooks inbound ingest \
  --provider ses \
  --provider-event-id <stable-provider-event-id> \
  --kind bounced \
  --message-id <provider-message-id>
```

Filters accept an exact event type, a family wildcard such as `campaign.*`, or
`*`. Initial contracts cover operation, campaign, subscriber, delivery, A/B
test, sequence, and test events. Payload fields with credential, personal-data,
or recipient-address names are recursively redacted before persistence,
including plural, camelCase, snake_case, and kebab-case spellings such as
`apiKeys`, `refresh_tokens`, and `subscriberEmails`, and SES-style
`destination`, `source`, `to`, and `from` fields. String values that contain an
email address (including the URL-encoded `%40` form) and object keys that are
addresses are redacted as well, while the surrounding object and array
structure is preserved.
Audited CLI and MCP operations automatically enqueue `operation.started`,
`operation.blocked`, `operation.succeeded`, and `operation.failed` with the
same execution ID. Event projection is best-effort after the durable audit
write, so an unavailable webhook store cannot replace an operation result or
invite an unsafe retry. A targeted `webhooks test` diagnostic bypasses the
endpoint's normal event filters without changing them.
Successful campaign schedule/start/pause/cancel operations, subscriber
create/update/blocklist operations, A/B lifecycle operations, and sequence
definition/enrollment controls also project typed domain events from the same
CLI/MCP execution boundary. Subscriber
payloads contain resource IDs or a batch checksum and counts, never addresses.

Each request includes `X-Listmonk-Ops-Event-Id`,
`X-Listmonk-Ops-Event-Type`, `X-Listmonk-Ops-Timestamp`, and
`X-Listmonk-Ops-Signature: v1=<hex>`. Verify the signature over
`<timestamp>.<exact-body>` and reject timestamps outside the receiver's replay
window (five minutes is the provided verifier default). Delivery is
at-least-once with a stable event ID, exponential backoff, delivery history,
terminal `exhausted` state, and confirmed manual retry.
If another worker reclaims an expired lease, the original dispatch reports
that attempt as `skipped` while preserving sibling results; inspect the shared
delivery log for the final state.

`exhausted` records form the dead-letter queue. Replay defaults to a dry run,
and circuit breakers pause endpoint claims after repeated failures until their
cooldown expires or an operator resets them. `webhooks runtime status` reports
schema, backlog, circuit, DLQ, and running, stale, stopped, or failed worker
health. Verified provider
adapters can ingest delivered, bounced, complained, unsubscribed, delayed, and
rejected events into the same envelope; stable provider event IDs make
ingestion idempotent, and provider metadata passes through the same redaction
before it is stored or forwarded to any endpoint. Unsubscribe
events require a subscriber UUID, and provider metadata is capped at 16 KiB.

The JSON store remains the zero-configuration single-host default. Existing v1
files are read compatibly and persisted as v2 on the next mutation. For
multiple CLI/MCP/worker processes, set `LISTMONK_OPS_WEBHOOK_DATABASE_URL`
instead. The Postgres repository uses normalized endpoint and delivery tables,
transactional enqueue deduplication, `FOR UPDATE SKIP LOCKED` claims, and
lease-token fencing. Ordered, advisory-lock-protected migrations upgrade the
runtime schema before a worker or a command that writes touches the store.
Read commands (`webhooks runtime status`, `webhooks list`, `webhooks deliveries
list`, `webhooks dlq list`, and their MCP tools) never create or migrate it, so
a role with only the read grants shown for `ops health` can run them. Before
anything is stored they report an empty store. On an older schema they fail
and name both versions until the next write migrates it; on a newer or
incomplete schema they fail and name the problem. `webhooks tick` first reconciles expired leases and then
dispatches a bounded batch. `webhooks reconcile` previews recovery by default
and applies it with `--no-dry-run`. Reconciliation is bounded by a per-call
limit, so an ambiguous retry can process the next batch of expired deliveries
rather than being a pure no-op; re-run in dry-run mode to verify the remaining
backlog before retrying. In contrast,
`webhooks prune` defaults to a dry run. Destructive runs echo the exact
delivery ids and `--before` cutoff the dry run reported, so a confirmed
deletion can never drift with the clock and a retry deletes nothing new.

Only public HTTPS endpoints without credentials, query strings, or fragments
are accepted; `localhost`, `localhost.`, and `*.localhost` names are rejected
when an endpoint is created or updated. Destination DNS/IP safety is rechecked
against globally routable
address ranges when dispatching, each validated address is tried in order and
pinned for its HTTPS connection, and redirects are disabled. Use `webhooks
tick` from a scheduler or run the heartbeat-tracked
`webhooks runtime worker --confirm` process under a service manager. Endpoint
management alone does not start a background daemon. The worker retries
transient tick failures with bounded exponential backoff before failing for
its process supervisor to restart. See the
[production worker deployment guide](docs/worker-deployment.md) for systemd,
Docker Compose, persistence, and recovery examples for both worker types.

## Headless Email Sequences

Sequences are typed, revisioned workflows shared by the CLI and MCP server.
Each enrollment is pinned to the revision that existed when it was created, so
later edits do not mutate running subscriber journeys. The MVP supports
`send`, `wait`, absolute `wait_until`, `condition`, and `stop` steps.
Send steps can pin the messenger and sender, override the subject and content
type, and supply a multipart plain-text alternative; all delivery options are
part of the deterministic idempotency payload.

```bash
listmonk-cli sequences validate \
  --steps '[{"id":"welcome","type":"send","template_id":12},{"id":"delay","type":"wait","duration_seconds":86400},{"id":"stop","type":"stop"}]'

listmonk-cli sequences create \
  --name welcome \
  --steps '[{"id":"welcome","type":"send","template_id":12},{"id":"delay","type":"wait","duration_seconds":86400},{"id":"stop","type":"stop"}]'

listmonk-cli sequences enroll \
  --id <sequence-uuid> \
  --subscriber-id 42 \
  --context '{"plan":"pro"}'

listmonk-cli sequences enrollments list --status ambiguous
listmonk-cli sequences enrollments get --id <enrollment-uuid>
listmonk-cli sequences status
listmonk-cli sequences tick --limit 25 --confirm
listmonk-cli sequences reconcile --dry-run --confirm
listmonk-cli sequences reconcile --no-dry-run --confirm
listmonk-cli sequences worker --interval-ms 5000 --confirm
```

Before every `send`, the worker reloads the subscriber and cancels delivery
when the subscriber is blocklisted, disabled, or unsubscribed from every
returned list. Transactional sends use a deterministic enrollment/revision/step
idempotency key. Definitive pre-dispatch failures retry with jittered, bounded
exponential backoff for at most 24 attempts, exposed as `retry_count` on
enrollment list/get output.
A response-lost send becomes `ambiguous` and is never retried automatically;
after checking Listmonk/Mailpit/provider evidence, resolve it explicitly with
`sequences reconcile --enrollment-id ... --resolution sent` or `not_sent`,
plus `--no-dry-run --confirm`. A still-`pending` send claim cannot be resolved
through `sequences reconcile` while delivery may remain in flight. For a
stranded claim, inspect it with `tx records`, verify delivery independently,
and use `tx reconcile` with its observed revision. Then resolve the enrollment
as `sent` after an `accepted` decision, or as `not_sent` after a TTL-expired,
quiesced `retry` decision.
Repeated `pending` replays move the enrollment to `ambiguous` before the
retry limit would make it terminal; a verified `accepted` sequence claim is
retained until enrollment recovery, preventing a resumed worker from sending again.

The default file store is `~/.listmonk-ops/sequences.json`. Set
`LISTMONK_OPS_SEQUENCE_DATABASE_URL` for concurrent workers; Postgres uses
`FOR UPDATE SKIP LOCKED`, lease-token fencing, and advisory-lock-protected
schema initialization before a worker or a command that writes touches the
store. As with the webhook runtime, the read commands (`sequences status`,
`sequences list`, `sequences get`, `sequences enrollments list`, `sequences
enrollments get`, and their MCP tools) never create or migrate the schema.
It also stores transactional idempotency claims in the
same database so every worker observes one shared send decision; inspecting
them with `tx records` does not create or migrate the schema either. Like the
webhook runtime, it avoids named prepared statements for transaction-mode
poolers such as PgBouncer and discards server notices instead of printing them.
`sequences status` reports due work, ambiguity, leases,
and running/stale/stopped/failed worker health. As with the webhook runtime,
`running` counts only workers with a fresh heartbeat, a crashed worker's record
is reported as `stale`, and the runtime stays healthy while a fresh worker
covers due work (it is unhealthy only when due work has no fresh worker). Old
worker records are pruned after the retention window. Sequence create/revise/enroll/pause/resume and
operator reconciliation also project typed `sequence.*` outbound events.

## Provider and Deliverability Doctor

Provider profiles describe the expected delivery setup without storing raw
credentials. The SES integration uses the standard AWS credential chain or a
named local AWS profile, performs read-only account and identity calls, and
never sends a message.

```json
{
  "schema_version": 1,
  "profiles": [
    {
      "id": "marketing-primary",
      "kind": "ses",
      "messenger": "email",
      "sending_domain": "news.example.com",
      "from_email": "newsletter@news.example.com",
      "smtp_hosts": ["email-smtp.ap-northeast-2.amazonaws.com"],
      "smtp_username_fingerprints": [
        "sha256:<sha256-of-the-listmonk-smtp-username>"
      ],
      "mail_from_domain": "bounce.news.example.com",
      "region": "ap-northeast-2",
      "secret_ref": "aws:default",
      "webhook_source": "ses",
      "webhook_max_age_hours": 168
    }
  ]
}
```

`secret_ref` accepts only `aws:default` or `aws:profile:<name>` for SES. The
profile list, audit events, CLI output, and MCP results never include the
reference or resolved credentials.
SES profiles also require a SHA-256 fingerprint for every distinct SMTP
username used by the enabled Listmonk pool. Generate one without writing the
username to the provider config:

```bash
printf '%s' "$LISTMONK_SMTP_USERNAME" | shasum -a 256
```

Store the result as `sha256:<hex>` in `smtp_username_fingerprints`; the raw
username and the configured fingerprints are never returned by the doctor.
Of the Listmonk settings, the doctor echoes only the SMTP hosts and
`app.from_email`, and never reads a password, key, or URL-valued setting. An
SMTP URL pasted into a host field (`smtps://user:pass@host:465`) is shown
with its userinfo replaced by `[redacted]`.

```bash
listmonk-cli providers list
listmonk-cli providers status --provider-id marketing-primary
listmonk-cli providers test --provider-id marketing-primary
listmonk-cli providers quota --provider-id marketing-primary
listmonk-cli providers webhook-status --provider-id marketing-primary
listmonk-cli deliverability dns-check --provider-id marketing-primary
listmonk-cli deliverability doctor --provider-id marketing-primary
```

The doctor composes Listmonk messenger and bounce settings, SES account quota
and identity state, DMARC/DKIM/custom MAIL FROM DNS, From-domain alignment, and
the latest matching Listmonk bounce event. If no provider event exists yet,
webhook freshness is reported as `unknown` rather than inventing a failure.
It verifies the selected Listmonk messenger and real `app.from_email` (a
string in Listmonk v6, a list of addresses in v7; both are accepted and every
address is checked against the provider sending domain), follows
the bounded DMARC DNS tree walk for inherited policy and strict/relaxed
alignment, and accepts an unambiguous delegated CNAME or direct TXT DKIM
record. Provider profiles that reuse a messenger name fail the binding check
even when their SMTP endpoints differ, because campaign execution selects the
messenger rather than a provider profile. Provider profiles therefore accept
only Listmonk's built-in `email` messenger; custom HTTP messengers are separate
delivery backends and cannot prove an SMTP provider binding. Describe one
Listmonk SMTP pool with one profile and list every expected pool endpoint in
`smtp_hosts`. Readiness requires the complete enabled host set and configured
SMTP username fingerprint set to match exactly; each expected host must appear
once, so duplicate, partial, and unexpected enabled routes fail closed. For
generic SMTP direct SPF policies, configure every possible sender range in
`expected_spf_ip_ranges`, or configure the provider's `expected_spf_include`
instead. Direct-range validation follows SPF term order, CIDR containment, and
the shared DNS and void-lookup budgets recursively through nested includes.
Partial range authorization is preserved across include paths, and `a`/`mx`
mechanisms must resolve to the configured sender ranges rather than merely
publishing address records. IPv4 and IPv6 void-lookup budgets are evaluated
independently, and an MX exchange with more than ten addresses fails closed.
Scoped IPv6 literals are rejected because they are not valid SPF network
terms. Provider-returned DKIM selectors are validated before any DNS query.
When SES identity inspection succeeds, its custom MAIL FROM result is
authoritative; `mail_from_domain` is only fallback evidence when identity
inspection is unavailable. When multiple profiles share one webhook source,
event freshness remains `unknown` because Listmonk cannot attribute that
evidence to one profile.
Transient DNS failures remain `unknown`, while SES sandbox access blocks the
aggregate readiness result.
Generic SMTP profiles support Listmonk, DNS, and webhook diagnostics; provider
API and quota probes report `unsupported`.
The native bounce checks read both Listmonk 6.2 and Listmonk 7 settings.
[Upgrading to Listmonk 7](docs/listmonk-7.md#native-bounce-webhooks) lists
what each source needs on Listmonk 7.

## OpenAPI Regeneration (Hey API)

The SDK is generated by `@hey-api/openapi-ts`.

1. Update the tagged upstream file or project overlay described in:
   - `packages/openapi/spec/README.md`
2. Regenerate client/SDK:

```bash
bun run --cwd packages/openapi generate
```

Generated artifacts are written to:
- `packages/openapi/generated/*`

The default compiler graph keeps handwritten OpenAPI modules and TypeScript
tests as explicit roots. Use `bun run graph:coverage` to verify that shared
operation registries remain connected to MCP adapters and direct-import tests.
To inspect generated SDK internals as graph roots, use the separate debug
configuration:

```bash
# Verify shared operation registry, MCP adapter, and direct test anchors
bun run graph:coverage

# Inspect generated SDK internals as explicit graph roots
bun run graph:openapi:dump
bun run graph:openapi:view
```

## MCP Server

Start development server:

```bash
bun run --cwd packages/mcp dev
```

Common endpoints:
- `GET /health`
- `/mcp` (standard MCP Streamable HTTP)
- `POST /tools/list`
- `POST /tools/call`

See [packages/mcp/README.md](./packages/mcp/README.md) for detailed tool coverage and E2E workflow.

## Troubleshooting

- If CLI requests fail with auth errors, verify `LISTMONK_API_TOKEN` and `LISTMONK_USERNAME`.
- If local Listmonk is not ready, check logs:

```bash
docker compose logs -f listmonk
docker compose logs -f db
```

- Re-run SMTP setup after recreating containers:

```bash
./setup-smtp.sh
```

### Rendered campaign preflight

Preflight now requests the server-rendered campaign preview, including the shared
template footer, instead of searching raw body words or counting braces. A native
Listmonk subscription URL must appear in an HTML anchor (or as a URL in a plain
text preview). Preview errors and empty/oversized content fail closed.

Link health checks inspect ordinary rendered anchors and bare URLs in plain-text
previews. Native subscription,
opt-in and tracking routes, recognized authentication paths and credential-bearing
query links are excluded; they are never visited by this check. Keep `check_links`
disabled for messages containing custom action links whose behavior is unknown.

This is a sample-render check, not a guarantee for all subscriber-specific
conditional branches, CSS visibility or custom unsubscribe services. It verifies
native route presence, not the ownership/reachability of a remote unsubscribe
endpoint. It does not create a durable approval token or make later sends atomic.

### List-scoped sequence consent

Add `consent_list_ids` to each newsletter send step in the JSON passed to
`sequences create/update` (MCP uses the same step schema):

```json
{"id":"newsletter","type":"send","template_id":1,"consent_list_ids":[42]}
```

Every listed membership must currently permit delivery. Unsubscribed or missing
membership cancels the enrollment before sending; an unrelated subscribed list
cannot substitute for it. Confirmed members are eligible; unconfirmed members
are eligible only when a fresh list lookup reports single opt-in. Unknown policy
or missing list-read permission fails closed. Global suppression always wins.
This check runs before every send, including later steps after enrollment.

**Migration:** policy absence retains legacy transactional behavior; old sequences
are not silently assigned a mailing purpose. Add the scope explicitly. Existing
enrollments remain pinned to their old revision; updating a definition protects
new enrollments, not already-enrolled recipients. Pause/drain old enrollments and
review re-enrollment before enabling newsletter automation. Upgrade every worker
and writer before using the new field; older binaries do not enforce it.

### Deliverability guard observation policy

`ops guard --pause-on-breach` automatically pauses **running** campaigns for
bounce breaches only. Open/click breaches remain advisory by default and are
evaluated only after both `--minimum-sent` (100) and
`--minimum-observation-seconds` (3600) are satisfied. Missing, invalid or future
`started_at` values cannot authorize engagement evaluation.

To deliberately enable engagement-based pausing, provide
`--pause-on-breach --pause-on-engagement-breach --confirm`. MCP uses the matching
`pause_on_breach`, `pause_on_engagement_breach` and
`minimum_observation_seconds` fields.
The `campaign.deliverability-guard` playbook requires an explicit boolean
`pause_on_engagement_breach` input. Set it to `false` for bounce-only pausing or
`true` to allow mature open/click breaches to pause after approval.

The guard lists a campaign's bounces before reading the campaign, so the bounce
rate never divides by a `sent` count older than the bounce count. Every reported
metric and breach, and the pause decision, come from that one read; a campaign
that is no longer running by then is reported with its current status instead
of being paused. A guard pause is bound to that observed `running` status rather
than the campaign revision: Listmonk advances a running campaign's `updated_at`
on every send batch, so a revision match would routinely fail during a fast,
high-bounce send. The shared lifecycle rules re-read the campaign immediately
before the write. A still-running campaign is paused, an already paused campaign
is a no-op, and one that finished or was cancelled in that instant fails closed
without a status write. Scheduled campaigns are never directly paused. Manual
`campaigns pause --expected-updated-at` keeps its exact revision check, so omit
the flag to pause a campaign that is still sending.

## License

[MIT](LICENSE) © imjlk
