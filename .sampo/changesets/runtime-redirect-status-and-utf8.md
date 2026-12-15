---
npm/@listmonk-ops/openapi: patch (Fixed)
---

The `@listmonk-ops/openapi/runtime` helpers now report a refused redirect as `ListmonkRuntimeError` with `reason: "http_error"` and the visible 3xx `status` (for example 302) instead of `network_error` with no status, so a caller that retries network errors no longer mistakes a redirect for a connection failure and repeats a write. The body and the destination URL are still discarded and the request is never replayed; an opaque or already followed redirect remains a `network_error`. Transactional acknowledgements are now decoded as strict UTF-8, so a response with damaged bytes, or a multibyte character cut off at the end, is reported as `response_parse_failed` with its original HTTP status instead of a successful send. A character split across stream chunks is still accepted.
