---
npm/@listmonk-ops/operations: patch (Fixed)
---

The `ops.health` operation spec no longer lists `sequences.status` and `webhooks.runtime.status` as related operations. Those commands open the runtime repositories, which can create or migrate the Postgres schema, while health is meant to be followed only by read-only steps. Its `since` now names 0.21.0, the release that first shipped it, instead of 0.10.0.
