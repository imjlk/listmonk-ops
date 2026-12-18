---
npm/@listmonk-ops/openapi: patch (Fixed)
---

`client.settings.update()` explains the two 400s Listmonk 7 answers without saying what to change. For a bare `Bad Request`, which Listmonk 7 sends for a value of the wrong JSON type, `error.message` now adds that Listmonk 7 takes `app.from_email` as a list and `bounce.ses`, `bounce.sendgrid`, `upload.filesystem`, and `upload.s3` as objects. For `bounce.sendgrid.key: must be a base64-encoded ECDSA public key`, it adds that a stored key in another format blocks every update even when the key is sent empty, and how to clear it. The redaction guard counts Listmonk 7's `bounce.sendgrid.key` among the secrets Listmonk keeps when sent empty, like Listmonk 6.2's `bounce.sendgrid_key`, and its message no longer ties the whole-document save to Listmonk 6.2, since Listmonk 7 also resets keys left out.
