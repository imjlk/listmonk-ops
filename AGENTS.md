# Repository agent guide

This is the only agent instruction file; `GEMINI.md` links to it. It keeps the
judgment that checks cannot enforce. Before committing, run `bun run format`,
`bun run check`, and `bun run test`: tooling, version, and file rules live in
those checks, and their failure messages say what to change.
`CONTRIBUTING.md` covers commands, the local stack, CI, and releases.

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
- Run OpenCodeReview (`ocr`) on each logical commit and address valid
  high/medium findings.
