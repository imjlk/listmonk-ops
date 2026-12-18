# @listmonk-ops/openapi

Type-safe Listmonk v6.2 SDK generated from OpenAPI, with a higher-level client that flattens common Listmonk response nesting.

## Installation

```bash
npm install @listmonk-ops/openapi
# or
bun add @listmonk-ops/openapi
# or
yarn add @listmonk-ops/openapi
```

### TypeScript

The package ships ESM JavaScript with `.d.ts` declarations. It has no runtime
or peer dependency on TypeScript, so installing it never adds a compiler to
your project or conflicts with the version you pin. The declarations require
TypeScript 5.0 or newer and resolve, together with the `/sdk` and `/runtime`
subpath exports, with `"moduleResolution"` set to `"bundler"`, `"node16"`, or
`"nodenext"`.

## Quick Start

### 1) Using environment variables

```bash
export LISTMONK_API_URL="http://localhost:9000/api"
export LISTMONK_USERNAME="api-admin"
export LISTMONK_API_TOKEN="<token>"
```

```ts
import { createListmonkClient } from "@listmonk-ops/openapi";

const client = createListmonkClient();

const health = await client.getHealthCheck();
console.log(health.data); // true, fetched from the Listmonk origin /health endpoint

const lists = await client.list.list({ query: { page: 1, per_page: 10 } });
if ("error" in lists) {
  throw new Error(`List read failed: ${JSON.stringify(lists.error)}`);
}
console.log(lists.data.results.length);
```

### 2) Explicit config

```ts
import { createListmonkClient } from "@listmonk-ops/openapi";

const client = createListmonkClient({
  baseUrl: "http://localhost:9000/api",
  auth: {
    username: "api-admin",
    token: "<token>",
  },
});
```

An explicit `auth` object is used as given. An empty `username` or `token` is
rejected instead of being completed from `LISTMONK_USERNAME` /
`LISTMONK_API_TOKEN`, so environment credentials are never sent to an
explicitly configured server.

### 3) Raw header mode

```ts
import { createListmonkClient } from "@listmonk-ops/openapi";

const client = createListmonkClient({
  baseUrl: "http://localhost:9000/api",
  headers: {
    Authorization: "token api-admin:<token>",
  },
});
```

### Timeouts, retries, and redirects

Every construction mode accepts `timeout` (milliseconds, 1-2147483647) and
`retries` (0-10). When omitted they fall back to `LISTMONK_TIMEOUT` and
`LISTMONK_RETRIES`, then to 30000 ms and 3. Invalid values throw a
`RangeError` (explicit) or an error naming the variable (environment) instead
of silently disabling requests.

- The deadline applies per attempt and stays armed until the response body is
  read, cancelled, or fails, so a stalled body rejects with a `TimeoutError`
  ("Listmonk request timed out after N ms") instead of hanging.
- Only `GET`, `HEAD`, and `OPTIONS` are retried, after a 5xx or network error;
  the discarded 5xx body is cancelled first.
- Writes do not follow redirects: a 3xx answer to `POST`, `PUT`, `PATCH`, or
  `DELETE` becomes a `ListmonkRedirectError` result rather than a converted
  `GET` or a body replayed to another origin.

## Exported API

- `createListmonkClient(config?)`
- `createListmonkClientFromEnv(overrides?)` (deprecated alias)
- `createClient` (raw hey-api client factory)
- `transformResponse` (response flatten helper)
- `ListmonkRedirectError` (returned when a write receives a redirect)
- `SETTINGS_REDACTED_VALUE`, `isSettingsCredentialQueryParameter`
  (the settings redaction marker and credential parameter matcher)
- `assertNoRedactedSettingsPlaceholders(document, write)` and
  `RedactedSettingsPlaceholderError` (the guard `settings.update()` and
  `settings.testSmtp()` run before any request: it refuses a document in
  which a value still holds the `[redacted]` placeholder of a redacted
  settings read and names the offending key paths, such as
  `smtp[0].password`, in `error.paths`)
- Types: `ListmonkClient`, `ListmonkConfig`, `About`, `Campaign`, `List`, `Subscriber`, `Template`, `UserRole`, `UserRoleInput`, `UserRoleOperations`

> The previous `rawSdk` namespace export has been removed. It forced the
> bundler to retain every generated SDK function, defeating tree-shaking for
> the enhanced client. Use `@listmonk-ops/openapi/sdk` for direct access to
> individual generated functions, or the enhanced client operations.

## Client Structure

`createListmonkClient()` returns namespaced operations:

- `getHealthCheck()`
- `list.*`
- `subscriber.*`
- `campaign.*`
- `template.*`
- `userRole.list()`, `userRole.create()`, `userRole.update()`
- `media.*`
- `import.*`
- `bounce.*`
- `transactional.*`
- `settings.*`
- `dashboard.*`
- `system.*`

Listmonk v6.2 additions include `system.getAbout()`, `subscriber.patch()`, and transactional `altbody` support.

Use `client.subscriber.listRaw()` when a caller must validate pagination
completeness itself. It preserves the original subscriber `results` and
`total` fields instead of applying the tolerant defaults used by `list()`.

`client.settings.update()` sends the whole settings document. Listmonk saves
every key of it and resets keys left out, so send a complete document with
real values. The client refuses, before any request, a value that still holds
the `[redacted]` placeholder of a redacted `settings.get` read. Only the
secrets Listmonk masks itself (SMTP, messenger, and bounce-mailbox passwords
of entries that keep their `uuid`, and the S3, SendGrid, Azure, Postmark,
ForwardEmail, Lettermint, hCaptcha, and OIDC secrets) keep their stored value
when sent as an empty string, which is how the Listmonk admin UI submits the
`•` masks that `client.settings.get()` returns for them.
`client.settings.testSmtp()` authenticates only with the credentials it is
given.

Listmonk 7 changed the shape of some settings: `app.from_email` is a list of
addresses, and `bounce.ses`, `bounce.sendgrid`, `upload.filesystem`, and
`upload.s3` are objects instead of Listmonk 6.2's flat keys, so the SendGrid
key moved from `bounce.sendgrid_key` to `bounce.sendgrid.key`. Send each key
in the shape the release you update returns from `client.settings.get()`.
Listmonk 7 refuses a value of the wrong JSON type with a bare `Bad Request`
that names no key, and refuses every update while it stores a SendGrid key
that is not a base64-encoded ECDSA public key; for both, `error.message` ends
with what to change.

Example:

```ts
const created = await client.list.create({
  body: {
    name: "Newsletter",
    type: "private",
    optin: "single",
  },
});

if ("error" in created) {
  throw new Error(`List create failed: ${JSON.stringify(created.error)}`);
}
console.log(created.data.id);
```

## Development Architecture

The public enhanced-client facade stays in `src/client/index.ts`. Its
handwritten implementation is split into named, graph-friendly modules:

- `contracts.ts`: enhanced client and boundary contracts
- `factory.ts`: config resolution, health check, and client assembly
- `resource-operations.ts`: list, subscriber, campaign, template, and media
  factories
- `service-operations.ts`: import, bounce, transactional, settings, dashboard,
  and system factories
- `role-operations.ts`: Listmonk 6.2 user-role endpoints omitted by the
  upstream OpenAPI document
- `crud.ts`, `response.ts`, `transport.ts`: shared CRUD resolver, response
  normalization, and retry/abort transport policy

`generated/` remains Hey API output and must not be edited by hand. Boundary
behavior that compensates for incomplete upstream schemas belongs in the
handwritten modules and realistic contract tests.

From the repository root, use the main graph for normal impact analysis and
the opt-in OpenAPI graph when generated SDK internals need investigation:

```bash
bun run graph:dump
bun run graph:openapi
bun run graph:openapi:dump
bun run graph:openapi:view
```

The main graph uses handwritten source and TypeScript tests as explicit roots.
The OpenAPI graph additionally makes every generated SDK TypeScript file an
explicit root, so generated call paths are discoverable without bloating the
normal project graph.

## Tree-Shakable SDK Entry

`@listmonk-ops/openapi` marks `sideEffects: false` and references each generated
SDK function through a named import. Bundlers can drop endpoints the enhanced
client never exposes (for example public subscription, maintenance, or i18n
helpers) without affecting runtime behavior.

If you want the leanest consumer bundle, import from
`@listmonk-ops/openapi/sdk` instead and use only the raw generated functions you
need.

```ts
import { createClient, getLists } from "@listmonk-ops/openapi/sdk";

const client = createClient({
	baseUrl: "http://localhost:9000/api",
	headers: {
		Authorization: "token api-admin:your-token",
	},
});

const result = await getLists({
	client,
	query: { page: 1, per_page: 10 },
});
```

The `/sdk` entrypoint's `createClient` also accepts `errorBody`. The generated
client reads a whole error body before it returns, even with
`parseAs: "stream"`, so a large or stalled error page can use memory or delay
the status. With `errorBody: "discard"` the body of every non-success response
is cancelled without being read: `result.response.status` and the headers
(for example `Retry-After`) are kept, `result.error` is `{ status }`, and success
bodies are untouched. The default, `"auto"`, keeps the generated behavior. Set
it for a whole client, or for one request by adding `errorBody` to the call's
options, for example `getLists({ client, errorBody: "discard" })`. Importing
`/sdk` adds the option to the generated option types, but only clients made by
this `createClient` act on it; the default generated client ignores it.

```ts
import { createClient, transactWithSubscriber } from "@listmonk-ops/openapi/sdk";

const client = createClient({ baseUrl: "https://example.com/api", errorBody: "discard" });
const result = await transactWithSubscriber({ client, body: { template_id: 1 }, parseAs: "stream" });
console.log(result.response?.status, result.error); // 503 { status: 503 }
```

Workers-compatible transactional consumers can use the dedicated runtime
entrypoint. It normalizes the API URL, creates the token authorization header,
requires HTTPS, rejects percent encoding, backslashes, and dot segments in base
URLs, keeps the generated SDK client behind an opaque frozen handle, and sends
to one external address without creating a Listmonk subscriber:

```ts
import {
	createListmonkRuntimeClient,
	sendExternalTransactionalEmail,
} from "@listmonk-ops/openapi/runtime";

const runtime = createListmonkRuntimeClient({
	baseUrl: env.LISTMONK_BASE_URL,
	username: env.LISTMONK_USERNAME,
	accessToken: env.LISTMONK_ACCESS_TOKEN,
	fetch,
});

await sendExternalTransactionalEmail({
	client: runtime,
	templateId: Number(env.LISTMONK_TEMPLATE_ID),
	recipient: "recipient@example.com",
	fromEmail: "Example App <noreply@example.com>",
	messenger: "email-example-app",
	subject: "Your verification code",
	contentType: "html",
	altBody: "Your verification code is 123456.",
	data: { code: "123456" },
});
```

A resolved send is Listmonk's acceptance, not delivery, and it carries no
provider message ID or subscriber UUID. For what happens after the send
(bounces, duplicate notifications and unsubscribes for external recipients), see
[External recipients: sends, bounces and unsubscribes](../../docs/external-recipient-events.md).

The helper fixes `subscriber_mode` to `external`, accepts exactly one recipient,
validates DNS-style domain labels while preserving single-label local domains,
limits the recipient address to 254 UTF-8 bytes, and requires Listmonk's
explicit `data: true` acknowledgement. Subjects are limited to 256 UTF-8 bytes,
and the complete request body must serialize successfully within 64 KiB.
Callers may select an exact Listmonk SMTP messenger with `messenger` and
override the message identity with either a bare address or
`Display Name <address>` through `fromEmail`. Both values are optional,
snapshotted once, bounded, and rejected when they contain malformed Unicode,
control characters, invisible formatting, or an invalid mailbox. Display names
that contain mailbox punctuation such as commas must use a quoted display name.
`contentType` selects HTML, Markdown, or plain rendering, while `altBody`
provides the plain-text part of a multipart HTML message. Both are included in
the same 64 KiB serialized request bound and snapshotted before dispatch.
Template data is snapshotted and limited to JSON-standard values, dense arrays
without extra properties, 2,048 nodes, and 32 levels of nesting before
serialization. Callable or accessor `toJSON` hooks are rejected; an ordinary
literal field named `toJSON` remains valid JSON data.
Failures are
reported as `ListmonkRuntimeError` with bounded `code`, `reason`, and `status` fields;
remote response bodies, credentials, and recipient addresses are not copied
into the error message. HTTP status remains available when either a success or
error response body cannot be read. Provision templates and least-privilege
roles outside the request path with `@listmonk-ops/operations`. The runtime helper dispatches
once and does not retry; the consuming service remains responsible for rate
limits and request-level idempotency. An `aborted` error means delivery is
unknown, so it must not be treated as proof that retrying is safe. Requests
time out after 30 seconds by default; a `timed_out` result is equally ambiguous.
HTTP redirects are rejected rather than replaying the non-idempotent body. A
redirect the runtime can observe (a visible 3xx status) is reported as
`reason: "http_error"` with its `status` (for example 302), so it can be told
apart from a connection failure (`network_error`) that a caller may retry; the
body and the `Location` destination are discarded. An opaque or already
followed redirect remains a `network_error` without a status. Before this
release a visible redirect was also a `network_error`; code that detected
redirects that way should now match `http_error` with a 3xx `status` and treat
it as a configuration error rather than retrying it. Acknowledgement
bodies must be valid UTF-8: damaged bytes, or a character cut off at the end,
are reported as `response_parse_failed` with the original HTTP status, and
delivery should be treated as uncertain.

Client options:

- `authScheme: "basic"` sends `Authorization: Basic` built from the same
  username and access token. The default, `"token"`, sends
  `token username:token`. Credential validation, HTTPS and the redirect checks
  are the same for both schemes.
- `allowLoopbackHttp: true` lets local test code use `http:` for the exact hosts
  `localhost`, `127.0.0.1` and `[::1]`. Names such as `localhost.example.org`,
  embedded credentials, queries and redirects stay rejected, and HTTPS remains
  the default. `normalizeListmonkApiBaseUrl(baseUrl, { allowLoopbackHttp })`
  accepts the same option.

To tie a template ID to the data its template reads, bind them once with
`defineTransactionalTemplate` and a type guard. The returned sender infers its
`data` type from the guard and does not accept a per-call `templateId`:

```ts
import { defineTransactionalTemplate } from "@listmonk-ops/openapi/runtime";

const sendCode = defineTransactionalTemplate({
	templateId: 42,
	validate: (data: Record<string, unknown>): data is { code: string } =>
		typeof data.code === "string" && data.code.length > 0,
});

await sendCode({ client: runtime, recipient: "reader@example.com", data: { code: "1234" } });
```

Each call snapshots `data` once, runs the guard on the snapshot and sends that
same snapshot, so values that change between reads cannot slip past the guard.
Data the guard rejects, and a guard that throws, are `invalid_message` errors
before any request (`sendOutcome: "not_started"`), without data values or the
guard's exception text. Every other check of `sendExternalTransactionalEmail`
still applies, even when the guard accepts everything. The guard is yours: the
helper parses no template and loads no schema library. The
[template release guide](../../docs/template-release.md) shows how to load the
IDs from `listmonk-cli templates resolve` into such senders.

Failed sends carry `sendOutcome` on the `ListmonkRuntimeError`, so a worker
can choose a next step without guessing:

- `not_started`: this call never invoked Fetch (invalid input, or a signal or
  timeout that fired before the request started). Nothing reached Listmonk, so
  rescheduling cannot duplicate this attempt.
- `rejected`: Listmonk answered with an explicit `data: false`.
- `unknown`: Fetch started and the result is ambiguous (timeout, cancellation,
  network failure, any HTTP error status, or an unreadable or missing
  acknowledgement). The message may have been delivered; check before resending.

`sendOutcome` is set only by `sendExternalTransactionalEmail`; membership errors
leave it undefined. The helper still sends at most one request and never retries.

```ts
function nextStep(error: unknown) {
	if (error instanceof ListmonkRuntimeError) {
		if (error.sendOutcome === "not_started" && error.code === "aborted") {
			return "reschedule_if_still_needed";
		}
		if (error.sendOutcome === "unknown") return "check_before_resending";
	}
	return "review_failure";
}
```

For diagnostics, `onComplete` is called once per call with its final result:
`code` (`accepted` or the error code), `status`, `sendOutcome` on failure,
whole-millisecond `elapsedMs`, and `requestId` when the response carried an
`X-Request-ID` of 1 to 128 characters from `A-Z a-z 0-9 . _ -` (redirects and any
other value are ignored). It never receives message content, credentials, URLs,
raw headers or exception text. A callback that throws, rejects or never settles
cannot change or delay the result. Attach your own trace context through the
closure:

```ts
await sendExternalTransactionalEmail({
	client: runtime,
	templateId: 42,
	recipient: "reader@example.com",
	onComplete({ requestId, elapsedMs, status, code }) {
		recordMetric({ traceId, requestId, elapsedMs, status, code });
	},
});
```

Per-call option: `idempotencyKey` (1 to 255 printable ASCII characters) is sent
as the `Idempotency-Key` HTTP header for that call only, so reuse the key when
retrying one send. Whether duplicates are suppressed depends on the receiving
server or gateway; Listmonk itself ignores the header. Authorization and content
type stay under the client's control.

### Subscriber membership reconciliation

`reconcileSubscriberMembership` is a separate Fetch-only runtime helper for
Listmonk 6.2 account-audience sync. It sends no email and uses no file persistence.
Provision an API user with subscriber read/manage and SQL-query permissions plus
read/manage access to the application-owned lists. The delivery-only role above
is not sufficient. Unrelated lists need to remain visible to validate the response.

```ts
import { reconcileSubscriberMembership } from "@listmonk-ops/openapi/runtime";

const result = await reconcileSubscriberMembership({
  client: runtime,
  email: account.email,
  ownedListId: APP_LIST_ID, // Explicitly owned by this application.
  cachedSubscriberId: account.listmonkSubscriberId ?? undefined,
  eligible: account.active,
  consented: account.marketingConsent,
  timeoutMs: 30_000,
});
// Persist result.subscriberId only under the application's current email/version.
// result.application is separate from result.provider and deliveryEligible.
```

The helper lowercases a validated email, looks up at most two rows with an exact
escaped SQL equality, and rejects inconsistent totals or mismatched records. A
cached ID is accepted only after reading its current email; a missing/mismatched
ID falls back to exact lookup. Each successful response is capped at 64 KiB and
subscriber snapshots at 100 memberships. The timeout covers the whole workflow,
including stalled response streams or Fetch implementations that ignore abort.
HTTPS, redirect rejection, token handling and bounded response reads are shared
with transactional delivery. No remote response body, address, or credential is
included in an error.

When both application flags are true, an absent account is inserted without
memberships or preconfirmation; existing names, attributes and unrelated lists
are never updated. Only the named owned list is added, with **no `status` field**,
so the provider preserves any existing or concurrently created suppression.
Global blocklisting and list unsubscription always prevent restoration. New
memberships remain `unconfirmed`: `single` opt-in allows delivery, while `double`
requires a separate consent/confirmation workflow. Neither opt-in emails nor
explicit re-consent are part of routine reconciliation.

When either application flag is false, an existing active owned membership is
unsubscribed. It is **not physically removed**: deleting a suppression record would
allow a later add job to restore it. Repeated deactivate/activate jobs retain this
tombstone. Re-enrollment requires a separately authorized, current re-consent
workflow; never run unconditional status updates in background reconciliation.
An absent membership/account stays absent, and a blocklisted account is untouched.

The result reports `subscriberId`, `listId`, `application`, `provider.subscriber`
(`absent`, `enabled`, `blocklisted`), `provider.membership` (`absent`, `unconfirmed`,
`confirmed`, `unsubscribed`), `provider.optIn`, `subscriberCreated`, and `action`.
`deliveryEligible` is only a point-in-time combination of these states, never a
proof of consent, future delivery, or atomicity. Mutations require `data: true`
(or a validated inserted subscriber for creation); subsequent reads verify the
identity, membership and current opt-in mode. Unknown/malformed/oversized states
throw `ListmonkRuntimeError` with `provider_state_unknown`; explicit false mutation
acks use `membership_rejected`. Invalid input uses `invalid_reconciliation`;
configuration, request, abort and timeout codes retain the runtime error contract.
Errors must never be interpreted as absence or permission to send.

#### Read-only inspection

`inspectSubscriberMembership` answers "what does Listmonk say about this address on
this list right now?" without a consent decision. It uses the same lookup,
cached-ID check, response limits, timeout, cancellation and redaction as
reconciliation, but sends **only GET requests**: it never creates a subscriber,
adds or unsubscribes a membership, or sends mail. An API user with subscriber read,
SQL-query and list read permissions is enough.

```ts
import { inspectSubscriberMembership } from "@listmonk-ops/openapi/runtime";

const state = await inspectSubscriberMembership({
  client: runtime,
  email: "reader@example.com",
  ownedListId: APP_LIST_ID,
  timeoutMs: 5_000,
});
// state.subscriberId, state.listId and state.provider, for example
// { subscriber: "enabled", membership: "unsubscribed", optIn: "double" }
```

The result describes one point in time. Whether the application has consent, and
whether to send a message, remain separate decisions. Absence is reported only
after an exact email lookup; a stale cached ID falls back to that lookup.
Ambiguous, inaccessible or malformed responses throw (`provider_state_unknown` or
`request_failed`) and must never be read as absence or permission to send. Invalid
input, including passing `eligible` or `consented`, uses its own
`invalid_inspection` code.

A reconciliation is a bounded multi-request operation, not a provider transaction.
A failure may occur after account creation or a membership change. Retried adds
preserve suppression, but callers still own a durable outbox, idempotent job
processing and per-account/email version ordering. Serialize jobs with email
changes and explicit re-consent; a cached ID check cannot lock the provider's
email against later edits. On email change or account deletion, explicitly clean
up only the application's old memberships and handle shared-account retention.
Backfills must be paged, checkpointed and restartable, use current consent/version
state, and never assume a failed or timed-out call had no effect. Provisioning and
re-consent stay outside this helper; no delivery engine or scheduler is added.

Use the raw SDK when a different transactional mode or lower-level endpoint is
required:

```ts
import { transactWithSubscriber } from "@listmonk-ops/openapi/sdk";

await transactWithSubscriber({
	client,
	body: {
		subscriber_mode: "external",
		subscriber_emails: ["recipient@example.com"],
		template_id: 42,
	},
});
```

The default `createListmonkClient()` entry is ergonomic, but it references the full enhanced client surface and is therefore the heavier option.

## Error Handling

Client methods resolve a failure instead of rejecting. A success is
`{ data, request, response }`; an HTTP error status, a refused connection or a
timeout is `{ error, request?, response? }`, where `error` is the parsed error
body (Listmonk sends `{ message }`) or the thrown error, and `response` is
missing when no response arrived. Every method the generated client backs
declares this as `CrudResult<T>`, so narrow with `"error" in result` before
reading `data`:

```ts
import type { CrudResult, List } from "@listmonk-ops/openapi";

const result: CrudResult<List> = await client.list.getById({
  path: { list_id: 1 },
});

if ("error" in result) {
  console.error(result.response?.status, result.error);
} else {
  console.log(result.data.name);
}
```

List-style reads resolve `ListResult<T>`. A failed read keeps its `error` and
still carries an empty `data` page, so check `"error" in result` before taking
an empty page to mean "no rows".

`getHealthCheck()` is the exception: it rejects when Listmonk is unreachable
or answers with an error status.

The package root exports the result types: `CrudResult<T>`,
`FlattenedResponse<T>` (a success), `ErrorEnvelope` (a failure),
`ListResult<T>` and `ListPayload<T>` (the normalized page).

## Regeneration

The tagged upstream v6.2.0 specification and the project overlay are composed before Hey API runs. See [`spec/README.md`](./spec/README.md) for provenance and update instructions.

```bash
bun run --cwd packages/openapi generate
```

## Build & Test

```bash
bun run --cwd packages/openapi build
bun run --cwd packages/openapi test
bun run graph:check
```

Campaign listing accepts `query.tags` as a compatibility alias for `query.tag` (an array). Both serialize as repeated `tag` parameters; `tag` takes precedence when both are supplied. The public `/sdk` entry point also retains the deprecated `query.tags` alias; regenerated internals use `query.tag`.

Campaign, subscriber, and list queries type `order` as lowercase `asc | desc`, the only values Listmonk 6.2 honors: it silently sorts descending for anything else, including uppercase `ASC`. `media.list` accepts `query.page`, a positive-integer `query.per_page` (`all` returns no media rows), and a case-insensitive filename `query.query`, and returns the server's paginated envelope.

With the refreshed raw SDK, `RequestResult.request` and `RequestResult.response` may be absent on request-construction or network failures. Check for their presence (for example, `result.response?.status`) when inspecting errors.
