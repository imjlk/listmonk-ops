---
npm/@listmonk-ops/abtest: patch
npm/@listmonk-ops/automation: patch
npm/@listmonk-ops/cli: patch
npm/@listmonk-ops/mcp: patch
npm/@listmonk-ops/operations: patch
---

Update pinned runtime dependencies to patched releases. `@listmonk-ops/mcp` moves `@modelcontextprotocol/sdk` from 1.30.0 to 1.32.2 and `hono` from 4.13.8 to 4.13.23. The SDK update bounds HTTP request bodies and JSON-RPC batches, fixes a request-validation memory exhaustion, keeps tasks within the session that created them, and rejects bearer tokens issued for other services. The SDK's default 4 MiB body limit would refuse media uploads above about 3 MiB (the media tool accepts 10 MiB, sent as base64), so `/mcp` now sets an explicit finite limit of about 16 MiB; larger bodies get `413` and batches above 100 messages get `400`. `zod` moves from 4.6.5 to 4.6.7 in `@listmonk-ops/abtest`, `@listmonk-ops/automation`, `@listmonk-ops/cli` and `@listmonk-ops/operations`, fixing memory exhaustion when validating oversized constrained collections.
