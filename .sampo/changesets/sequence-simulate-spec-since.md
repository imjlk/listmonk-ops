---
npm/@listmonk-ops/operations: patch (Fixed)
---

The `sequences.simulate` operation spec now reports `since: "0.21.0"`, the `@listmonk-ops/operations` release that first shipped the no-send sequence simulator, instead of `0.10.0`. The generated `operations.md`, `operations-spec.json` and schema snapshot are regenerated to match. The operation contract and behavior are unchanged.
