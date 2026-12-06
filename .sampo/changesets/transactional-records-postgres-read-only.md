---
npm/@listmonk-ops/automation: patch (Fixed)
npm/@listmonk-ops/operations: patch (Fixed)
npm/@listmonk-ops/cli: patch (Fixed)
npm/@listmonk-ops/mcp: patch (Fixed)
---

With a Postgres sequence database, `tx records` (CLI) and `listmonk_transactional_records` (MCP) no longer create or migrate the `listmonk_ops` schema. Inspection opened the sequence claim store, which sets the schema up under its advisory lock before any query, so it created the schema on an empty database, migrated an older one, and failed for a role with the table-wide read grant documented for `ops health`. It now reads through a read view of the claim store that checks the schema the way the sequence read commands do: before anything is stored it lists no records, and on an older, newer or incomplete schema it fails with the `PostgresRuntimeSchemaError` message (`schema_outdated`, `schema_unsupported` or `schema_missing`) and leaves the schema unchanged. An older schema can be inspected again once the next write, such as a keyed send or a sequence worker, migrates it. Sends, reconciliation and workers still create and migrate the schema as before. The file claim store is unchanged: its first inspection may still create `transactional.json` or upgrade a version 1 file so that older releases fail closed, so the operation stays marked as mutating and audited, and its description now says which store it may write. Library callers get the read view from the new optional `forReads()` method of `TransactionalIdempotencyStore`, which the Postgres claim store implements.
