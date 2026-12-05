---
npm/@listmonk-ops/abtest: patch
npm/@listmonk-ops/automation: patch
npm/@listmonk-ops/cli: patch
npm/@listmonk-ops/mcp: patch
npm/@listmonk-ops/operations: patch
---

Update pinned runtime dependencies to patched releases. `@listmonk-ops/mcp` moves `@modelcontextprotocol/sdk` from 1.30.0 to 1.32.2, which bounds HTTP request body size and JSON-RPC batch length, fixes request-validation memory exhaustion, and scopes tasks to their session, and moves `hono` from 4.13.8 to 4.13.23. `zod` moves from 4.6.5 to 4.6.7 in `@listmonk-ops/abtest`, `@listmonk-ops/automation`, `@listmonk-ops/cli` and `@listmonk-ops/operations`, fixing memory exhaustion when validating oversized constrained collections. No API or behavior changes are intended.
