---
npm/@listmonk-ops/automation: patch (Fixed)
---

The deliverability doctor reads Listmonk 7's `bounce.ses` and `bounce.sendgrid` settings. Before, it reported its native bounce and webhook configuration checks for them as `unknown`. On Listmonk 7 both checks now fail an enabled SES source with no topic in `bounce.ses.topic_arns`, and an enabled Azure source with an empty `bounce.azure.shared_secret`, because Listmonk then rejects every event from it. On Listmonk 6.2, Azure without a shared secret is a warning, because Listmonk accepts those events unauthenticated.
