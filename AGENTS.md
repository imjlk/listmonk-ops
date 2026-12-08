# Repository agent guide

This is the only agent instruction file; `GEMINI.md` links to it. It keeps the
judgment that checks cannot enforce. Before committing, run `bun run format`,
`bun run check`, and `bun run test`: tooling, version, and file rules live in
those checks, and their failure messages say what to change.
`CONTRIBUTING.md` covers commands, the local stack, CI, and releases.

## Architecture

- Put operational behavior in a domain package (`packages/operations`,
  `automation`, `abtest`). CLI commands and MCP handlers stay thin: parse
  input, call a named operation, serialize its result. A behavior offered by
  both surfaces shares one input/output contract and executor.
- Prefer small named exports with direct-import tests to anonymous switches and
  object-literal callbacks. The compiler graph and its checks see only direct
  calls.
- Keep runtime context, authentication, and transport out of domain functions.
- Listmonk's upstream OpenAPI schema is incomplete and sometimes wrong. Do not
  bend domain types to silence generated or test-only diagnostics; use narrow
  handwritten adapters, runtime guards, and realistic fixtures at the boundary.
- State that the CLI and MCP share goes through one persistence contract:
  schema-versioned, written atomically, and locked when concurrent MCP
  requests can update it.

## Local stack and safety

- Run integration tests of Listmonk-dependent behavior, such as CLI/MCP
  parity, against the loopback Compose stack rather than mocks. Tests that
  send mail assert delivery through Mailpit, so no test sends real mail.
- Never aim destructive, send, or cleanup actions at a non-local Listmonk
  unless the user authorized that exact target.
- CLI/MCP parity tests compare stable contract fields, not timestamps or
  generated IDs, and use uniquely prefixed fixtures that they clean up.

## Changes and pull requests

- Follow `CONTRIBUTING.md` for branches, changesets, and pull requests.
- When you change a document that has a `_ko.md` counterpart, update the Korean
  text in the same change; tests check only that the structure matches.
- Never hand-edit `packages/openapi/generated` (regenerate with
  `bun run --cwd packages/openapi generate`), changelogs, or package versions.
- Run OpenCodeReview (`ocr`) on each logical commit and address valid
  high/medium findings.
- For changes that cross packages, ask the `ttsc-graph` MCP server for callers
  and blast radius. It snapshots the graph at client start, so restart the
  client after switching branches.
