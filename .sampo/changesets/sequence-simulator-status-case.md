---
npm/@listmonk-ops/automation: patch (Fixed)
npm/@listmonk-ops/cli: patch (Fixed)
npm/@listmonk-ops/mcp: patch (Fixed)
---

`sequences simulate` (CLI) and `listmonk_sequences_simulate` (MCP) now treat subscriber and list statuses case-insensitively through the whole fresh-send consent check. Before, a snapshot such as `"Enabled"` or `"Confirmed"` passed the simulator's own checks but was then compared case-sensitively, so a consent-scoped send reported `snapshot_cancelled` instead of `send_boundary`, and an `"UNCONFIRMED"` membership was cancelled without consulting the supplied list policy. Unsupported values still report `unknown`. A subscriber snapshot that lists the same list ID twice, which Listmonk never returns, is now rejected like duplicate list policies instead of being explained as a cancellation.
