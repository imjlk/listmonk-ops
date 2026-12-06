---
npm/@listmonk-ops/automation: minor
npm/@listmonk-ops/operations: minor
npm/@listmonk-ops/cli: patch
npm/@listmonk-ops/mcp: patch
---

Accept Listmonk v7's `app.from_email` array in provider diagnostics without weakening From-domain checks. `providers.status` and `deliverability.doctor` still accept the v6 string, inspect every address in a list, and report a clear failure when the setting is an empty list or an unexpected type instead of treating those shapes as a missing setting. The shared TypeScript contract is widened to match: `from_email` may be a string or a list, and optional `from_domains` / `from_email_error` fields describe mixed domains and invalid shapes. TypeScript consumers that read `from_email` as a `string` must now also handle `string[]`.

A list that mixes valid and invalid mailboxes fails alignment instead of ignoring the invalid entries, and deliverability.doctor inspects DNS for every distinct From domain rather than falling back to a single profile domain.
