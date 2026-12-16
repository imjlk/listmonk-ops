# Listmonk OpenAPI provenance

The generated SDK targets Listmonk `v6.2.0`.

- Upstream tag: `v6.2.0`
- Upstream commit: `ef0a75872463f10a4848af6c547d1c057405453a`
- Source: <https://github.com/knadh/listmonk/blob/ef0a75872463f10a4848af6c547d1c057405453a/docs/swagger/collections.yaml>
- Vendored SHA-256: `b9bacc15711f1e9c34260075f7226f81ddb672678b1b7c6f9b90757c21295c53`

Files:

- `upstream/listmonk-v6.2.0.yaml` is the unmodified tagged upstream specification.
- `listmonk-v6.2.0.overlay.patch` contains project-owned corrections and selected routes that exist in the tagged server but are absent or incorrect upstream.
- `listmonk.yaml` is the deterministic composed input consumed by Hey API.

Run `bun run --cwd packages/openapi compose:spec` after changing the overlay. The composer verifies the upstream checksum before applying the patch.

The overlay currently:

- corrects campaign filtering to repeated singular `tag` query parameters;
- corrects the campaign, subscriber, and list `order` enums to the lowercase
  `asc`/`desc` Listmonk 6.2 honors (any other value, including uppercase,
  silently sorts descending);
- documents `GET /media` pagination (`page`, a positive-integer `per_page`
  because `all` returns no rows, and the filename `query` filter) and its
  paginated response envelope;

- keeps the optional `no_body` query parameter for `GET /templates`;
- documents `GET /about` so tests can verify the running Listmonk version;
- documents the v6.1+ `PATCH /subscribers/{id}` route;
- aligns campaign request/response fields with the tagged Go models, including
  visual content, test recipients, headers, media, and nullable timestamps;
- accepts `draft` on `PUT /campaigns/{id}/status`, which Listmonk allows from
  `scheduled` (unschedule);
- documents the `archive_slug` field that `PUT /campaigns/{id}/archive` reads
  (and clears when it is sent empty);
- moves the campaign test send's `template_id` override from an unused form
  field to the query parameter the tagged handler reads (`c.FormValue` sees
  only the query string of a JSON request);
- aligns transactional messages with the tagged `TxMessage` model, including
  recipient arrays, subscriber mode, subject, headers, and `altbody`.
- documents the user role routes `GET`/`POST /roles/users` and
  `PUT /roles/users/{id}` that the tagged `cmd/handlers.go` registers, with
  `UserRole`/`UserRoleInput` schemas taken from the tagged `auth.Role` model.

The upstream specification does not cover every registered `/api` handler.
