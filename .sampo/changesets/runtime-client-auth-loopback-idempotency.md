---
npm/@listmonk-ops/openapi: minor (Added)
---

The `@listmonk-ops/openapi/runtime` client takes three new opt-ins. `createListmonkRuntimeClient({ authScheme: "basic" })` sends HTTP Basic credentials built from the same username and access token for servers that accept only Basic; the default stays `token`. `allowLoopbackHttp: true`, also accepted by `normalizeListmonkApiBaseUrl(baseUrl, { allowLoopbackHttp })`, allows `http:` for the exact hosts `localhost`, `127.0.0.1` and `[::1]` so local tests can run without TLS; every other host must still use HTTPS, and embedded credentials and redirects are still rejected. `sendExternalTransactionalEmail({ idempotencyKey })` sends a per-call `Idempotency-Key` header (1 to 255 printable ASCII characters) so a gateway can suppress a duplicate on retry; Listmonk itself ignores the header.
