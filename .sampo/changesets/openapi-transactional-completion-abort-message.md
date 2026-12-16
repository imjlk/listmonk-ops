---
npm/@listmonk-ops/openapi: patch (Fixed)
---

Fixed two transactional send errors in the runtime client. A bound sender from `defineTransactionalTemplate` now calls `onComplete` once with `invalid_message` and `not_started` when it rejects a per-call template ID override, and a throwing or rejecting callback cannot replace that error. A cancellation before Fetch started, such as an already aborted signal, now reports "Request was aborted before it was sent." instead of saying that delivery is unknown; a cancellation after Fetch started still says that delivery is unknown. Neither message includes the abort reason or input values.
