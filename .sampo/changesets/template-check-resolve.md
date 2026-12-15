---
npm/@listmonk-ops/operations: minor (Added)
npm/@listmonk-ops/cli: minor (Added)
npm/@listmonk-ops/mcp: minor (Added)
---

Two read-only template release operations. `templates.check` (CLI `templates check --manifest-file`, MCP `listmonk_check_template_manifest`) compares a versioned template manifest with the server through the same planner as `templates.reconcile` and returns `{ drift, results: [{ name, action, changed_fields }] }`, with field names (`subject`, `body`, `body_source`) but never values; it needs no confirmation, accepts no apply controls and never writes. The CLI exits 0 on a match, 2 on drift and 1 on failure. `templates.resolve` (CLI `templates resolve --map-file`, MCP `listmonk_resolve_template_map`) turns `{ locales, messages: { key: { locale: name } } }` into `{ messages: { key: { locale: id } } }` against exact, unique `tx` template names, failing as a whole with the message and locale named on any missing, ambiguous, wrong-type or invalid entry. Plan results from `reconcileTemplate` and `reconcileTemplateManifest` now also carry `changedFields`; the `templates.reconcile` output is unchanged.
