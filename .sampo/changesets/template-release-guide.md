---
npm/@listmonk-ops/cli: patch (Changed)
npm/@listmonk-ops/openapi: patch (Changed)
---

A new guide, docs/template-release.md (Korean: docs/template-release_ko.md), follows one transactional template from a versioned manifest with `body_file` through `templates check` as a CI drift gate (exit 0, 2 or 1), the local `test:tx-template` render, `templates reconcile`, `templates resolve` for per-environment IDs, and a `defineTransactionalTemplate` sender with `idempotencyKey` and `sendOutcome` handling. The CLI and openapi READMEs link it, and `listmonk-cli examples` now lists the template release commands. No behavior changes.
