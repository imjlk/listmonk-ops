---
npm/@listmonk-ops/automation: patch (Fixed)
---

`ops health` and Postgres-backed `sequences simulate` now report a connection string with a raw `%` in the user name, password or host (for example the password `50%off`) as `configuration_invalid`, with a hint to write `%25`, instead of a generic failed read. Other connection options the driver rejects when the client is created, such as an unsupported `target_session_attrs`, are reported the same way. `createPostgresReadOnlyClient` now throws a `PostgresReadOnlyError` for these instead of the driver's error, whose message could include the rejected value.
