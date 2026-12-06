# Repository agent guide

This file applies to the entire repository and is the single source of agent
instructions. `GEMINI.md` must remain a symbolic link to this file so supported
coding agents receive the same instructions.

## Project snapshot

`listmonk-ops` is a TypeScript/Bun monorepo for operating Listmonk. Its two
user-facing surfaces are a Gunshi CLI and an MCP server. They should share
domain behavior rather than grow separate implementations.

There is no web dashboard in this repository. Do not introduce or document one
unless the task explicitly adds it.

### Repository map

- `apps/cli`: Bun/Gunshi CLI, shell completion, JS bundle, and native binaries.
- `packages/openapi`: generated Listmonk SDK plus handwritten client wrappers.
- `packages/operations`: shared typed operation contracts and runtime-neutral
  executors used by CLI and MCP adapters. Its `src/specs` subtree contains the
  compiler-driven resource, effect, policy, retry, playbook, and agent
  declarations projected through `@listmonk-ops/operations/specs`.
- `packages/automation`: high-level operational workflows such as campaign
  preflight, deliverability guard, hygiene, drift, templates, and digest.
- `packages/abtest`: A/B test lifecycle, Listmonk integration, and statistics.
- `packages/mcp`: stdio and Streamable HTTP MCP server and tool handlers.
- `packages/common`: shared utilities, including Node-compatible atomic JSON
  persistence.
- `scripts`: repository checks, local-stack bootstrap, and smoke tests.
- `docker-compose.yml`: local Listmonk 6.2.0, PostgreSQL, and Mailpit stack.

Executable packages (`apps/cli` and `packages/mcp`) target Bun. Library
packages are ESM. `packages/openapi` and `packages/operations` remain
runtime-neutral; the file-backed persistence APIs in `packages/common`,
`packages/automation`, and `packages/abtest` require a Node-compatible file
system runtime such as Bun.

## Working agreement

1. Start from an up-to-date `main` and work on a feature branch. Never push
   feature work directly to `main`.
2. Inspect the working tree before editing. Preserve unrelated user changes and
   local-only files.
3. Keep each commit focused and reviewable. Run the checks appropriate to its
   scope before committing.
4. If a PR changes a releasable workspace under `apps/cli` or the listed
   `packages/*`, add a Sampo changeset with `bun run release:add`. The current
   guard treats package READMEs and other package documentation as releasable
   changes too. Package test files do not need a changeset: paths under
   `tests/` or `__tests__/`, and files named `*.test.*` or `*.spec.*` with a
   TypeScript or JavaScript suffix (`ts`, `tsx`, `js`, `jsx`, `mts`, `cts`).
   Root documentation and repository infrastructure outside those workspaces
   also do not need a changeset.
5. Open a PR against `main`, wait for CI and review, address actionable
   findings, and request review again. Merge only after required checks pass.
6. After merge, fast-forward local `main` from `origin/main`. The release
   workflow may add another commit to `main` after publishing.

## Toolchain and quality gates

The first-party compiler workflow pins TypeScript 7 and uses `ttsc`,
`@ttsc/lint`, and `@ttsc/graph`. Biome, ESLint, and Prettier are not part of the
toolchain. `packages/openapi` intentionally keeps a nested TypeScript 5.9
dependency because `@hey-api/openapi-ts` still imports the legacy compiler API
during generation. Do not remove or upgrade that compatibility dependency as
part of routine TypeScript 7 maintenance. Because ttsc builds with the nearest
package's own TypeScript, that package also declares native TypeScript 7 as the
`@typescript/native` npm alias (`npm:typescript@7.x`); keep that alias on the
same version as the root `typescript` when upgrading.

Run commands from the repository root unless noted otherwise:

```bash
bun install                 # install the locked workspace
bun run format              # write first-party TS/JS formatting
bun run lint                # ttsc lint diagnostics
bun run typecheck           # TypeScript 7 monorepo type check
bun run check               # lint + typecheck + graph integrity
bun run build               # build every workspace
bun run test                # package unit/contract tests
bun run test:e2e            # MCP E2E tests; local Listmonk required
```

`bun run format` is a write operation. After running it, inspect the diff and
make sure it did not touch unrelated files. CI runs the formatter and rejects a
resulting diff.

Use the narrowest useful test while iterating, then run the broader gate that
matches the change. Examples:

```bash
bun test packages/automation/tests/workflows.test.ts
bun run --cwd apps/cli test
bun run --cwd packages/mcp test
```

## Compiler graph workflow

Use the `ttsc-graph` MCP server early when a change crosses packages or affects
shared symbols. The checked-in Codex and MCP configurations start it through
`bun run graph:mcp` with `tsconfig.graph.json`.

Useful local equivalents:

```bash
bun run graph:dump
bun run graph:view
bun run graph:check
bun run graph:coverage
bun run graph:openapi
bun run graph:openapi:dump
bun run graph:openapi:view
```

Use graph queries to:

- map package and symbol dependencies before changing shared code;
- find callers, public APIs, hotspots, and likely blast radius;
- connect named implementation symbols to direct-import tests;
- verify new TypeScript tests remain part of the graph program.

`bun run graph:check` also validates direct architecture paths for the shared
list-operation pilot. If that contract fails, keep CLI/MCP adapters, named
operation invokers, domain actions, OpenAPI methods, and their direct-import
tests connected by real function calls rather than weakening the assertion.

The graph complements, rather than replaces, `rg`, source inspection, and
runtime tests. Text/config references, object-literal callbacks, dynamically
dispatched commands, and subprocess-based CLI tests can have weak or no static
symbol edges. Prefer named exported actions and direct-import unit tests for
new shared behavior while retaining black-box CLI and MCP integration tests.

`tsconfig.graph.json` intentionally includes first-party TypeScript tests as
usage anchors and excludes `packages/openapi/generated` from its explicit root
files. Generated modules can still appear as imported dependencies of the
handwritten client; do not promote them to main roots merely to increase
coverage. For generated SDK debugging, use the opt-in
`tsconfig.graph.openapi.json` through `graph:openapi:*`. It makes the entire
generated SDK, handwritten boundary, and direct-import tests explicit roots.

The MCP process snapshots its graph when the coding client starts. Restart the
client after switching branches or changing graph configuration when results
look stale. If the tool is unavailable after the first install, restart as
well. Until then, use a fresh `bun run graph:dump` or
`bun run graph:openapi:dump` and `rg` without blocking the task.

## Architecture rules

### Shared operations

- Put reusable operational behavior in a domain package, not directly in a CLI
  command or MCP transport handler.
- Keep surface adapters thin: parse and validate input, invoke a named domain
  operation, and serialize its result.
- When a behavior is available through both CLI and MCP, share its input/output
  contract and executor. Do not maintain two subtly different workflows.
- Prefer small named exports over large anonymous switches or object-literal
  callbacks. This improves direct testing and graph impact analysis.
- Keep runtime context, authentication, and transport concerns outside domain
  functions.

For new or migrated MCP operations, define human-readable titles, explicit
input and output schemas, structured results, and safety metadata such as
read-only, destructive, and idempotent behavior. Destructive tools must not be
made to look like read-only queries.

### OpenAPI boundary

`packages/openapi/generated` is generated by Hey API. Do not edit it manually.
Regenerate with:

```bash
bun run --cwd packages/openapi generate
```

Update the versioned upstream specification or the documented overlay under
`packages/openapi/spec` when generation inputs change. CI verifies that
regeneration produces no diff.

Listmonk's upstream schema may be incomplete or inconsistent with observed
responses. Do not distort production domain types merely to silence generated
or test-only diagnostics. Prefer narrow handwritten adapters, runtime guards,
and realistic test fixtures at the OpenAPI boundary.

### Persistence and concurrency

CLI and MCP flows that use the same state must use one persistence contract.
Avoid duplicate read/modify/write implementations. File-backed state should be
schema-versioned and written atomically; consider locking when concurrent MCP
requests can update it.

### MCP transports

Stdio is the preferred local integration. The HTTP transport is loopback-bound
by default. Do not expose it beyond localhost without explicit origin
validation, authentication, and deployment guidance. Keep authorization and
safety checks at the request boundary, not only in documentation.

## Local Listmonk and Mailpit tests

The existing Compose stack is the canonical integration environment. Reuse it
for CLI/MCP parity and operation-registry tests instead of inventing mocks for
behavior that depends on Listmonk.

```bash
docker compose up -d
bun run stack:bootstrap-auth
./setup-smtp.sh
```

Local endpoints:

- Listmonk health/API: `http://localhost:9000/health` and `/api`
- Listmonk admin: `http://localhost:9000/admin`
- Mailpit UI/HTTP API: `http://localhost:8025`
- Mailpit SMTP: `localhost:1025`

The checked-in credentials and permissive Mailpit SMTP settings are test-only.
Compose binds published ports to `127.0.0.1` by default. Never aim destructive,
send, or cleanup tests at a non-local Listmonk instance unless the user has
explicitly authorized that exact target.

Available integration levels:

```bash
bun run ops:smoke       # quick, read-oriented CLI smoke checks
bun run test:e2e        # MCP tests against the local stack
bun run ops:smoke:full  # creates resources and exercises send/lifecycle flows
```

Use Mailpit for delivery assertions so integration tests never send real mail.
When adding CLI/MCP parity coverage, run the same shared operation through both
adapters against the local stack and compare stable contract fields rather than
timestamps or generated IDs. Ensure created fixtures are uniquely prefixed and
cleaned up when the API supports it.

CI starts this Compose stack, bootstraps an API token, runs the quick CLI smoke,
and then runs MCP E2E. Keep the local commands aligned with `.github/workflows/ci.yml`.

The Sampo release workflow (`sampo-release-publish.yml`) triggers on CI
completion via `workflow_run` and only publishes when CI succeeds and the
CI run originated from the same repository (not a fork). When it opens or
refreshes the `sampo/release` PR, it also calls the `CI` workflow on that
commit and posts the `build-and-test` and `local-stack-smoke` checks there,
because a PR created with the default `GITHUB_TOKEN` does not reliably
trigger `pull_request` workflows. The release PR's own `CI` check can show
`action_required` or `UNSTABLE`; that is expected and is not the gate.
The checks that must pass are `build-and-test` and `local-stack-smoke`
on the release commit, which `verify-release-pr` / `report-release-pr-ci`
post there. Configuring a personal access
token or GitHub App token so ordinary `pull_request` CI also runs is an
owner decision and is not done from this documentation. It also runs
`bun run check` and `bun run test` internally before publishing. A manual
`workflow_dispatch` from `main` can bypass the CI-success gate but the
internal checks still run; a dispatch from any other branch or tag skips
every job.

## Documentation and generated artifacts

- Update both English and Korean user documentation when user-visible behavior
  changes: `README.md` / `README_ko.md` and, when applicable,
  `CONTRIBUTING.md` / `CONTRIBUTING_ko.md`.
- Keep `GEMINI.md` as a relative symbolic link to `AGENTS.md`, and do not add
  per-agent copies such as `CLAUDE.md`; do not duplicate agent instructions.
- Do not commit `dist`, package archives, logs, local environment files, or
  generated smoke reports unless the task explicitly requires an artifact
  update and the file is intentionally tracked.
- Do not hand-edit generated OpenAPI files or Sampo release outputs.

## Before handing off a PR

At minimum:

1. Review `git diff` and verify only intended files are present.
2. Run formatting, checks, tests, and builds in proportion to the change.
3. Run OpenCodeReview on each logical commit and address valid high/medium
   findings.
4. Add a Sampo changeset when a releasable package changed. Test-only
   package changes do not need one.
5. Push the branch and open the PR as ready for review, not draft, unless work
   is intentionally incomplete.
6. Verify all required CI checks and unresolved review threads before merging.
