---
npm/@listmonk-ops/openapi: minor (Added)
---

The `createClient` exported from `@listmonk-ops/openapi/sdk` takes a new `errorBody` option, `"auto"` (the default, unchanged) or `"discard"`, set for the whole client or for one request through the call's options. With `"discard"`, the body of a non-success response is cancelled without being read, even with `parseAs: "stream"`, so a large or stalled error page cannot use memory or delay access to the status. `result.response.status` and the response headers are kept and `result.error` is `{ status }`; success responses are never touched. The new types `ErrorBodyMode`, `ErrorBodyConfig` and `DiscardedErrorBody` are exported from the same entrypoint. The generated client files are unchanged, so `bun run generate` cannot undo this.
