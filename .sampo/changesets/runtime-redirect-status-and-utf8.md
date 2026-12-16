---
npm/@listmonk-ops/openapi: minor (Changed)
---

**Behavior change:** the `@listmonk-ops/openapi/runtime` helpers now report a refused redirect as `ListmonkRuntimeError` with `reason: "http_error"` and the visible 3xx `status` (for example 302) instead of `reason: "network_error"` with no status, so a caller that retries network errors no longer mistakes a redirect for a connection failure and repeats a write. The body and the destination URL are still discarded and the request is never replayed; an opaque or already followed redirect remains a `network_error`. Transactional acknowledgements are now decoded as strict UTF-8, so a response with damaged bytes, or a multibyte character cut off at the end, is reported as `response_parse_failed` with its original HTTP status instead of a successful send. A character split across stream chunks is still accepted.

Migration: if your code detects a redirect (usually a wrong base URL or a proxy sending you to a login page) by matching `reason === "network_error"`, match `reason === "http_error"` with `status >= 300 && status < 400` instead, and treat it as a configuration error rather than retrying it. Retry logic keyed on `network_error` no longer sees refused redirects, which is the intended fix. Code that only checks `error.code` (`request_failed`) is unaffected.
