---
npm/@listmonk-ops/operations: minor
npm/@listmonk-ops/cli: minor
npm/@listmonk-ops/mcp: minor
---

Improve first-run `control.status` / `listmonk-cli status` / `listmonk_status` guidance when no API token is configured. `listmonk.configured` still means a target URL was resolved (including the default localhost API), so existing consumers keep that meaning. The additive `listmonk.credentials_configured` field is false when `target.auth` is `none`, and `next_actions` names `LISTMONK_API_URL`, `LISTMONK_USERNAME`, and `LISTMONK_API_TOKEN` or `LISTMONK_API_TOKEN_FILE`, then suggests `status --check` (or `listmonk_status` on MCP). Default exit remains 0 after printing the report; `--check` still exits nonzero unless readiness passes. MCP `listmonk_status` no longer fails closed when a credential provider returns no token.
