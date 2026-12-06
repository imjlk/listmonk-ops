---
npm/@listmonk-ops/automation: patch (Fixed)
---

`ops campaign-review` (CLI) and `listmonk_ops_campaign_review` (MCP) no longer fail when a target list was deleted. Listmonk keeps a deleted target list in the campaign with its name and a null ID; the review threw a raw validation error for it and the CLI exited 1, while `ops preflight` on the same campaign succeeded. The review now skips such entries like preflight does, reports each one as a `review_deleted_list` warning that keeps the list's name, and adds the `review_audience_incomplete` warning because the audience estimate covers only lists that still exist.
