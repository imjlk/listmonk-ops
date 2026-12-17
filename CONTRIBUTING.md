# Contributing

English | [한국어](./CONTRIBUTING_ko.md)

This repository uses a PR-first workflow.

Security reports: see [SECURITY.md](./SECURITY.md). Do not open a public issue for a suspected vulnerability.

## Default Flow

1. Start from the latest `main`.
2. Create a feature branch.
3. Make your changes.
4. If you touched a releasable package, add a Sampo changeset.
5. Open a PR targeting `main`.
6. Merge the PR after CI passes.
7. Let GitHub Actions handle release versioning, npm publish, and tags.

Do not push feature work directly to `main`.

## Releasable Packages

Changesets are required when a PR changes any of these:

- `apps/cli`
- `packages/openapi`
- `packages/operations`
- `packages/common`
- `packages/abtest`
- `packages/automation`
- `packages/mcp`

Add one with:

```bash
bun run release:add
```

Check the release plan locally if needed:

```bash
bun run release:plan
```

Both scripts call the Sampo CLI, which `bun install` does not provide. CI uses
`cargo install sampo --version 0.21.0 --locked`. Without it, add
`.sampo/changesets/<name>.md` by hand, for example:

```md
---
npm/@listmonk-ops/cli: patch (Fixed)
---

Describe the user-facing change.
```

Renovate PRs are the exception:

- Renovate opens dependency PRs automatically.
- If a Renovate PR changes a releasable package, `.github/workflows/renovate-changeset.yml` commits a generic changeset onto the PR branch.
- Human-authored PRs should still add their own changesets directly.

## CI And Release

PR validation:

- `CI`
- `Sampo Changeset Check`

The `local-stack-smoke` job of `CI` also runs as
`local-stack-smoke (Listmonk v7 beta)` against the next Listmonk release.
A failure there does not fail `CI`. The job reports it in its run summary,
and the release checks below do not copy it.

After a merge to `main`:

1. `CI` runs on `main`. `.github/workflows/sampo-release-publish.yml` starts
   through `workflow_run` only when that CI run succeeds for this repository
   (not a fork), and it checks out the exact commit CI tested.
2. While changesets are pending, Sampo opens or refreshes the `sampo/release`
   PR ("chore(release): publish packages") with the version bumps and
   changelogs. Nothing is published at this step.
3. The same workflow then calls the `CI` workflow on that release-branch
   commit and posts the `build-and-test` and `local-stack-smoke` checks on
   it. This does not depend on a `pull_request` event: a PR opened or
   updated with the default `GITHUB_TOKEN` does not reliably start other
   workflows. The release PR's own `CI` check can therefore show
   `action_required` or `UNSTABLE`. That is expected and is not the gate.
   Merge when the `build-and-test` and `local-stack-smoke` checks posted
   on the release commit (by `verify-release-pr` / `report-release-pr-ci`)
   have passed. A posted check's Details link does not open the run; use the
   run and job links in its summary. Using a personal access token or GitHub
   App token so ordinary `pull_request` CI also runs is an owner decision and
   is not configured in this repository.
4. Merge the release PR when those checks have passed and the accumulated
   changes are ready to ship.
5. After CI succeeds on that merge, the workflow builds the workspaces, runs
   `bun run check` and `bun run test`, publishes the npm packages with OIDC
   trusted publishing and provenance, and pushes the package version tags.

A maintainer can also start the workflow manually (`workflow_dispatch`) from
`main`. That skips the CI-success gate, but the build, check, and test steps
still run before anything is published. A dispatch from any other branch or
tag skips every job.

CLI release binaries:

- `.github/workflows/cli-github-release.yml` builds the scoped
  `@listmonk-ops/cli-v*` tag on tag pushes or explicit dispatches and attaches
  the platform archives with a SHA-256 `checksums.txt`. It rejects a tag that
  is not `@listmonk-ops/cli-v<semver>` before building, and a dispatch builds
  `refs/tags/<tag>`, never a branch with the same name.
- The release workflow dispatches it after Sampo publishes a new CLI tag;
  tags created with `GITHUB_TOKEN` do not start another workflow by themselves.

## Local Development

Typical commands:

```bash
bun install
bun run check
bun run build
bun run test
```

### TypeScript 7 and ttsc

The repository pins TypeScript 7 and uses `ttsc` for compiler-powered type
checking, linting, and formatting. Biome, ESLint, and Prettier are not part of
the development toolchain.

```bash
# Format first-party TypeScript and JavaScript files
bun run format

# Check lint rules without semantic type diagnostics
bun run lint

# Apply safe lint fixes and formatting, then re-run lint
bun run lint:fix

# Type-check every workspace with TypeScript 7
bun run typecheck

# Local quality gate: lint, typecheck, operations spec, and graph checks
# (CI checks formatting separately)
bun run check
```

Lint and formatter behavior lives in `lint.config.ts`. `tsconfig.quality.json`
defines the first-party TypeScript and JavaScript files covered by formatting
and linting; generated and build output remain excluded. Formatting is a write
operation, so CI runs `bun run format` and rejects the resulting diff before
running `bun run check`.

`tsconfig.typecheck.json` maps internal workspace packages to their source
entry points and checks the monorepo as one program. A clean checkout therefore
does not need prebuilt `dist/*.d.ts` files before `bun run typecheck`.
The program covers workspace sources, CLI and package tests, type tests, and
repository scripts. `bun test` strips types without checking them, so a type
error in a test is reported by `bun run typecheck` (and `bun run check`), and
`bun run graph:check` fails when a test file falls outside the program.

Workspace compiler and declaration builds invoke `ttsc`. The Bun-bundled CLI's
top-level build runs `ttsc --noEmit` before bundling, and the native release
workflow repeats that gate before producing artifacts.

The `packages/openapi` workspace keeps a nested TypeScript 5.9 compatibility
runtime solely because `@hey-api/openapi-ts` imports the legacy JavaScript
compiler API while generating code. Bun's isolated workspace linker keeps that
runtime and its peer resolution inside the OpenAPI package. Its `build`,
`lint`, and `typecheck` scripts still invoke `ttsc` and therefore compile with
TypeScript 7: ttsc uses the nearest package's own compiler, so the package
also declares native TypeScript 7 as the `@typescript/native` npm alias
(`npm:typescript@7.x`), which ttsc prefers over the legacy `typescript` entry.
Keep that alias on the same version as the root `typescript` when upgrading.

For VS Code, install the recommended `samchon.ttsc` extension. The checked-in
workspace settings use it for TypeScript format-on-save.

### Published npm package shape

npm users install the Bun-bundled CLI together with the `@listmonk-ops/*`
packages it depends on. Every published bundle keeps those workspace
dependencies external so each package is loaded once and `instanceof` checks
work across packages; only the native binary build inlines them. Runtime
packages never depend or peer on `typescript`, including `packages/openapi`,
whose TypeScript 5.9 runtime is a development dependency for code generation.
`bun test scripts` enforces these rules.

After `bun run build`, verify the installed shape with:

```bash
bun run check:cli-npm-install
```

It packs the CLI and its workspace dependencies with `bun pm pack` as the
release workflow does, installs the tarballs into a temporary npm project, and
runs the installed `listmonk-cli` offline. Third-party dependencies come from
the configured npm registry or cache, and the check is skipped when npm is not
installed. The install prefers cached registry metadata; when npm reports
`ETARGET` (no version matches a range, for example because the metadata was
cached before a dependency published that version), the check logs a retry and
installs once more with `--prefer-online`. CI runs it after the workspace build.

### Published declarations

Library sources import sibling modules without file extensions because they
compile with `bundler` resolution, and `ttsc` copies those specifiers into the
declarations it emits. After emitting declarations, each library build runs
`scripts/rewrite-declaration-specifiers.ts`, which rewrites every relative
import in `dist/**/*.d.ts` to the runtime name of the file it resolves to, such
as `./client.js` or `./client/index.js`. The published types therefore resolve
with `bundler`, `node16`, and `nodenext` alike without extension edits in
source. The script fails the build when a declaration imports a file that was
not emitted, and it never modifies runtime JavaScript.

After `bun run build`, type-check the packed declarations the way consumers
compile them with:

```bash
bun run check:package-types
```

It packs every package that ships declarations with `bun pm pack`, installs
the tarballs into temporary npm projects for TypeScript 5.0, 5.4, 5.9, and the
repository's TypeScript 7 release, and compiles a module that imports every
public entry point and subpath export with `skipLibCheck: false` under
`bundler`, `node16`, and `nodenext` resolution. TypeScript 5.0 skips
`operations`, `automation`, and `abtest` because their zod 4 types need
TypeScript 5.4. Like the CLI install check, it reads packages from the npm
registry or cache with the same single `--prefer-online` retry on `ETARGET`, is
skipped when npm is not installed, and runs in CI after the workspace build.

### TypeScript code graph

`@ttsc/graph` is available for local architecture inspection and, as an opt-in
MCP server, to coding agents. `tsconfig.graph.json` maps workspace packages to
their source entry points so graph results follow source-to-source
relationships instead of built artifacts.

```bash
# Stream the compiler-resolved graph as JSON
bun run graph:dump

# Open the local interactive graph viewer
bun run graph:view

# Verify shared operation registry, MCP adapter, and direct test anchors
bun run graph:coverage

# Include generated OpenAPI SDK files as explicit debugging roots
bun run graph:openapi:dump

# Verify graph and type-check roots and the CLI/MCP -> operation -> OpenAPI call contract
bun run graph:check
```

The list-operation pilot intentionally exposes named operation invokers. The
main graph contract verifies that CLI and MCP adapters reach those invokers,
the handwritten OpenAPI boundary, and direct-import tests through real call
edges. Keep these named boundaries when extending the registry; callback-only
registration is not a substitute because the compiler graph cannot follow the
runtime dispatch across that callback.

The repository does not register the graph MCP server with any client: in a
blinded evaluation of the agent instructions, agents that had the server never
called it. To use it, register a server that runs the locked dependency through
`bun run graph:mcp` in your checkout. For example, run
`claude mcp add ttsc-graph -- bun run graph:mcp` from the repository root, or
add an `[mcp_servers.ttsc-graph]` table to `~/.codex/config.toml` with
`command = "bun"`, `args = ["run", "graph:mcp"]`, and `cwd` set to the
checkout's absolute path. That table applies to every Codex session and always
reads that one checkout, so point `cwd` at the clone or worktree you work in.
Restart the client after the first `bun install` if the graph tool is not
visible. The MCP process snapshots the graph at startup, so restart
the client after switching branches or changing graph configuration if results
look stale. Use the dump commands for a fresh snapshot before restarting.

If you need the local Listmonk stack:

```bash
docker compose up -d
./setup-smtp.sh               # waits until Listmonk is healthy
bun run stack:bootstrap-auth  # API user + token in /tmp/listmonk-ops-api-token
```

To run another pinned Listmonk release, export `LISTMONK_IMAGE` (for example
`listmonk/listmonk:v7.0.0-beta.3`) before these commands: `docker compose`
starts that image, and `stack:bootstrap-auth` expects the release its tag
names (set `LISTMONK_EXPECTED_VERSION` when the tag names none). Listmonk
migrates the database when it starts and has no downgrade, so run
`docker compose down -v` before going back to an older image.

Optional checks:

```bash
bun run test:e2e
bun run ops:smoke
```

Both checks ignore shared connection profiles (`defaultProfile`,
`LISTMONK_OPS_CONFIG`, `LISTMONK_OPS_PROFILE`) and stop before the first request
unless the target they resolve is `localhost`, `127.0.0.1`, or `[::1]`. Set
`LISTMONK_OPS_SMOKE_ALLOW_REMOTE=1` or `LISTMONK_E2E_ALLOW_REMOTE=1` only for an
explicitly authorized remote target.

## After Merge

Every merge adds a commit to `main`, including the bot-authored release commit
when the `sampo/release` PR is merged; publishing afterwards only adds tags.

That means your local `main` falls behind `origin/main` as soon as your PR is merged.

Before starting the next task, update locally:

```bash
git checkout main
git pull --ff-only origin main
```

## Reusing builds in CI

After `bun run check` and `bun run build`, run `bun run test:built` to execute
the same unit-test directories in separate package processes without rebuilding
workspace dependencies. It rejects missing build entrypoints; it does not verify build freshness. Keep using `bun run test` for standalone local checks;
native CLI tests and the local-stack PostgreSQL/MCP integration jobs remain
separate required coverage. Rebuild after source changes before using `test:built`.

CI cancels superseded pull-request runs, but does not cancel main-branch runs.
Smoke logs are uploaded only on failure and retained for seven days. Intermediate
CLI release artifacts are retained for one day; GitHub Release assets are unchanged.
