---
npm/@listmonk-ops/openapi: minor (Added)
---

New `defineTransactionalTemplate({ templateId, validate })` in `@listmonk-ops/openapi/runtime` binds a template ID to a caller-supplied type guard and returns a sender whose required `data` type is inferred from the guard; a per-call `templateId` is a type error and an `invalid_message` error from JavaScript. Each call validates one snapshot of the data and sends that same snapshot. Data the guard rejects, or a guard that throws, fails with `invalid_message` before Fetch, without data values or the guard's exception text. All existing body limits and JSON rules still apply. New exported types: `TransactionalTemplateDefinition` and `TransactionalTemplateEmailInput`. `sendExternalTransactionalEmail` is unchanged.
