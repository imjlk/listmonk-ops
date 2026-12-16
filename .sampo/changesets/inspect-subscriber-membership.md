---
npm/@listmonk-ops/openapi: minor (Added)
---

New `inspectSubscriberMembership({ client, email, ownedListId, cachedSubscriberId?, signal?, timeoutMs? })` in `@listmonk-ops/openapi/runtime` reads one subscriber's state on one list with GET requests only and returns `subscriberId`, `listId` and `provider` (`subscriber`, `membership`, `optIn`). It shares the exact lookup, cached-ID fallback, response validation, timeout, cancellation and redaction of `reconcileSubscriberMembership`, takes no consent decision, and never creates, adds, unsubscribes or sends mail. Invalid input, including an `eligible` or `consented` decision, throws `ListmonkRuntimeError` with the new code `invalid_inspection`, added to `ListmonkRuntimeErrorCode`; `reconcileSubscriberMembership` keeps `invalid_reconciliation`. New exported types: `SubscriberMembershipInspectionInput`, `SubscriberMembershipInspectionResult` and `SubscriberMembershipLookup`.
