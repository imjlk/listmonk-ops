# Upgrading to Listmonk 7

Listmonk 7 changes how some settings are stored, which native webhook events
it accepts, and what an API user needs to send transactional mail to a
subscriber. This page lists what to do before and after upgrading the
Listmonk you operate with listmonk-ops, and what listmonk-ops reports.
Listmonk 7 is still in beta, and everything here was checked against
v7.0.0-beta.3. CI also tries that release in an entry whose failure does not
fail CI; the local stack and the required checks run Listmonk 6.2.

## Before you upgrade

- Back up the database. Listmonk has no downgrade: once Listmonk 7 has
  migrated the database, going back to 6.2 means restoring that backup.
- Know when your deployment migrates. A final Listmonk release refuses to
  start until `listmonk --upgrade` has run its pending migrations.
  Listmonk's own `docker-compose.yml` and this repository's local stack run
  `--upgrade --yes` before every start, so starting a newer image migrates the
  database at once, without the backup prompt. Beta and RC builds also run
  pending migrations at every start, without `--upgrade`.
- Pin the image to a release. Listmonk's `docker-compose.yml` uses
  `listmonk/listmonk:latest`, so with it, pulling a newer image upgrades the
  database at the next start.
- Update customized templates. If Listmonk runs with `--static-dir`, the
  templates there use i18n keys that Listmonk 7 renamed: the opt-in e-mail's
  `email.optin.confirmSub`, for example, is now
  `globals.buttons.confirmSubscription`. Compare your templates with the
  `static` directory of the Listmonk 7 release you deploy.

To try Listmonk 7 on the local stack, set `LISTMONK_IMAGE` as
[CONTRIBUTING.md](../CONTRIBUTING.md) describes.

## Settings

Listmonk 7 stores `app.from_email` as a list of addresses, and `bounce.ses`,
`bounce.sendgrid`, `upload.filesystem` and `upload.s3` as objects instead of
6.2's flat keys. `listmonk-cli settings get`, the MCP tool
`listmonk_get_settings` and the deliverability doctor read both forms.
Code that calls `client.settings.update()` must send the form the server
returns; the [openapi README](../packages/openapi/README.md#client-structure)
describes what Listmonk 7 refuses and what the client adds to its error.

Listmonk 7 validates the whole settings document on every update, a
single-key update included, so one invalid stored value blocks every update
until it is fixed. A 6.2 install can carry over two such values: a SendGrid
key in another format and an Azure source without a secret (see below).

Listmonk 7 also applies `upload.max_file_size` and answers a larger media
upload with HTTP 413. Listmonk 6.2 stored that setting, 5000 KB by default,
without applying it to API uploads. The upgrade keeps the stored value. It
sets 25000 KB, the default of a new Listmonk 7 install, only where no value is
stored, as in an install created before Listmonk 2.5. Where 5000 KB remains,
`listmonk-cli media upload` and `listmonk_upload_media`, which accept files up
to 10 MiB, fail for a file over 5000 KB with
`File exceeds the maximum upload size of 5000 KB.` until you raise the limit,
for example with `PUT /api/settings/upload.max_file_size` and the new value in
KB as the body.

## Native bounce webhooks

Listmonk 7 requires more of the native bounce webhooks that the deliverability
doctor inspects. The upgrade keeps each source enabled, so a source that
worked on 6.2 can reject every event afterwards.

- **Amazon SES.** Listmonk 7 rejects every SNS message, the subscription
  confirmation included, whose topic is not listed in `bounce.ses.topic_arns`.
  The upgrade leaves the list empty, so add the ARN of the SNS topic your SES
  notifications use.
- **Azure Event Grid.** Listmonk 7 rejects every event while
  `bounce.azure.shared_secret` is empty, where 6.2 accepted it
  unauthenticated. Event Grid must send the secret as the `code` query
  parameter of the webhook URL, or in the header that
  `bounce.azure.shared_secret_header` names (`X-Listmonk-Webhook-Secret` by
  default). While `bounce.enabled`, `bounce.webhooks_enabled` and
  `bounce.azure.enabled` are on and the secret is empty, Listmonk 7 refuses
  every settings update with `bounce.azure.shared_secret: is required`; set
  the secret or turn the source off.
- **SendGrid.** `bounce.sendgrid.key` (`bounce.sendgrid_key` on 6.2) must be
  a base64-encoded ECDSA public key: the key SendGrid gives you to verify its
  signed event webhook. Without a valid key, neither release sets up the
  SendGrid webhook, and Listmonk answers every SendGrid event with
  `Unknown service.` (HTTP 400). Listmonk 6.2 saved a key in any format.
  Listmonk 7 refuses every settings update while it stores a key in another
  format, and the error from `client.settings.update()` says how to replace
  or clear it.

On Listmonk 7, the deliverability doctor fails an enabled SES source with no
topic ARN and an enabled Azure source without a secret, and on both releases
it fails an enabled SendGrid source without a key. Listmonk returns the key
and the secret masked, so the doctor cannot tell whether a set value is right;
see
[Provider and deliverability diagnostics](../packages/automation/README.md#provider-and-deliverability-diagnostics).

## Transactional sends to subscribers

Listmonk 7 sends a transactional message to a subscriber only when the API
user has `subscribers:get` or `subscribers:get_all` and can read one of that
subscriber's lists; Listmonk 6.2 checks only `tx:send`. This applies to
`tx send`, `listmonk_send_transactional` and sequence delivery, which send to
subscribers, but not to sends in the external subscriber mode.
[Least-privilege user roles](../README.md#least-privilege-user-roles) lists
the grants, and the error from `tx send` and `listmonk_send_transactional`
names the missing one.

## Public subscription API

Listmonk 6.2 serves `POST /api/public/subscription` whenever the public
subscription page (`app.enable_public_subscription_page`) is on. Listmonk 7
gives the API its own switch, `app.enable_public_subscription_api`, which is
off on new installs and after the upgrade. While it is off, the API answers
`That feature is not available.` (HTTP 400); the subscription form keeps
following `app.enable_public_subscription_page`. No CLI command or MCP tool
calls this API, so turn the switch on only if a site of yours posts to it, for
example through the generated SDK's `handlePublicSubscription`.

## Signed links

Listmonk 7 can sign the subscriber links it puts in messages: the
unsubscribe and preferences page, the opt-in page and the campaign's browser
view. While `security.signed_links.enabled` is on, Listmonk answers such a
link with HTTP 403 when it has no valid signature or has expired, and that
includes the links in messages sent before signing was turned on. A signed
link expires after `security.signed_links.ttl` (`120d` by default, `0` for
never). New installs turn signing on; the upgrade leaves it off.

listmonk-ops builds none of these links. The rendered campaign preflight finds
the unsubscribe link by its path, so a signed link still counts, and its link
check never requests subscription, opt-in or signed links.

## Admin UI

Listmonk 7 replaces the admin UI, and some pages moved: templates, for
example, are at `/admin/templates` instead of `/admin/campaigns/templates`,
and Listmonk 7 answers the old path with an error page. Update bookmarks and
runbook links into the admin UI. `/admin` and the `/admin/login` form that
`stack:bootstrap-auth` signs in through work on both releases.
