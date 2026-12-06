---
npm/@listmonk-ops/automation: patch (Fixed)
npm/@listmonk-ops/cli: patch (Fixed)
npm/@listmonk-ops/mcp: patch (Fixed)
---

`sequences simulate` (CLI) and `listmonk_sequences_simulate` (MCP) no longer reject inputs that are within the documented 256 KiB, depth 32 and 10,000 JSON-node limits. The simulator re-checked those limits on its snapshot and options wrapped in one object, and the options still carried the input `steps`, so explicit steps were counted twice and every option sat one level deeper than the operation's own check saw it: a 150 KB `steps` input failed as over 256 KiB, step `data` with 5,500 keys failed the node limit, and a `context` nested to depth 32 failed the depth limit. `simulateSequenceSnapshot` now receives only the simulator options and bounds the selected snapshot and the options each on its own, and `assertSequenceSimulationBounds` no longer counts undefined object fields (such as unset optional step fields) as JSON nodes, so a 500-step definition is measured by its JSON. Inputs over the limits are still rejected.
