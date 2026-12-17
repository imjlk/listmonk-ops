---
npm/@listmonk-ops/operations: patch (Fixed)
---

`LISTMONK_USER_ROLE_PERMISSION_PRESETS.transactionalSubscriberRuntime` now includes `subscribers:get`. Listmonk 7 refuses a transactional send to a subscriber unless the API user has `subscribers:get` (or `subscribers:get_all`) and can read one of that subscriber's lists, through a list role with `list:get` on it or `lists:get_all`. Listmonk 6.2 checks only `tx:send`, so a role built from the old preset worked there and fails on Listmonk 7. Give the API user such a list role as well. When Listmonk 7 refuses a send for either reason, the transactional send error that `tx send` and `listmonk_send_transactional` report now names the missing grant. Sends in the external subscriber mode still need only `tx:send`.
