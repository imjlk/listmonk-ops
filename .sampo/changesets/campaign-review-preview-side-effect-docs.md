---
npm/@listmonk-ops/automation: patch (Fixed)
npm/@listmonk-ops/operations: patch (Fixed)
npm/@listmonk-ops/mcp: patch (Fixed)
---

Document the one write that a campaign review causes inside Listmonk. Listmonk renders the preview through its link tracking, which upserts each tracked link it has not cached yet into its `links` table unless `privacy.disable_tracking` is on; `ops preflight` and `campaigns preview` render the same way. The write is idempotent, so `ops.campaign.review` (`listmonk_ops_campaign_review`) stays marked read-only, and its description and the review's `limitations` now state it. The retry reasons of `ops.campaign.review`, `ops.campaign.preflight` and `campaigns.preview` state it too, so the operation catalog no longer claims that preflight and preview never change Listmonk. The `ops.campaign.review` spec now reports `since` 0.21.0, the release that introduced it, instead of 0.10.0. The MCP README lists `listmonk_ops_campaign_review` and `listmonk_ops_health`, and the automation README mentions the campaign review exports.
