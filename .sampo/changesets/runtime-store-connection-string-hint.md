---
npm/@listmonk-ops/automation: patch (Fixed)
---

The Postgres sequence and webhook runtime stores now reject a connection string that the driver cannot parse, such as one with a raw `%` in the user name, password or host (for example the password `50%off`), with a `TypeError` whose message says to percent-encode a literal `%` as `%25`, matching the `configuration_invalid` hint that `ops health` already gives. Before, a raw `%` failed with the driver's bare `URIError` ("URI error"), and other options the driver rejected, such as an unsupported `target_session_attrs`, failed with the driver's own message, which could include the rejected value. This applies to every command and worker that opens a runtime store.
