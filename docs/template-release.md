# Template releases: from a manifest to a typed send

This guide follows one transactional template from version control to a
worker that sends it. Each step uses a command or helper documented elsewhere;
this page shows how they fit together and which step may write.

| Step | Command or helper | Writes to Listmonk |
| --- | --- | --- |
| 1. Keep templates in a manifest | `templates.json` with `body_file` | no |
| 2. Gate pull requests on drift | `listmonk-cli templates check` | no |
| 3. Render with sample data locally | `bun run test:tx-template` | local stack only |
| 4. Apply | `listmonk-cli templates reconcile --no-dry-run --confirm` | yes |
| 5. Publish IDs for workers | `listmonk-cli templates resolve` | no |
| 6. Send with a typed sender | `defineTransactionalTemplate` | sends mail |

Agents and MCP clients can discover the same flow as the typed playbook
`template.release` (`listmonk-cli playbooks get --id template.release`, or the
MCP tools `listmonk_list_playbooks` and `listmonk_playbook_get`). Its steps
cover the drift check, the local render, a dry-run plan, the approved apply, a
post-apply drift check, and resolving the template map. Authoring the manifest
happens before it, and the typed send happens in the application afterwards.

## 1. Keep templates in a manifest

Keep the HTML next to the manifest so reviews show real diffs:

```text
templates/
  templates.json
  locales.json
  html/welcome-en.html
  html/welcome-fr.html
  fixtures/welcome.json
```

```json
{
	"schema_version": 1,
	"templates": [
		{ "name": "Welcome EN", "type": "tx", "subject": "Welcome", "body_file": "html/welcome-en.html" },
		{ "name": "Welcome FR", "type": "tx", "subject": "Bienvenue", "body_file": "html/welcome-fr.html" }
	]
}
```

`body_file` and `body_source_file` are relative to the manifest and are read
by the CLI and by `test:tx-template`. MCP clients send inline `body` text
unless the operator enables a template root on the MCP server with
`LISTMONK_MCP_TEMPLATE_ROOT` or `--template-root`; MCP paths are then
relative to that root. See "Template body files" in the MCP README. The CLI
README lists the path and size rules.

## 2. Gate pull requests on drift

`templates check` compares the manifest with a server using template reads
only and needs no `--confirm`. It exits 0 when everything matches, 2 when
anything would be created or updated, and 1 when the check itself fails, so a
CI step fails on drift and can still tell it from an outage:

```bash
status=0
listmonk-cli templates check --manifest-file templates/templates.json --format json || status=$?
if [ "$status" -eq 2 ]; then echo "Templates differ from the server; apply after review" >&2; fi
exit "$status"
```

The report names fields (`subject`, `body`, `body_source`), never values.
Use a token whose role can only read templates.

## 3. Render with sample data locally

Before applying, render one entry with sample data through the loopback
Compose stack and Mailpit:

```bash
bun run test:tx-template --manifest-file templates/templates.json \
  --name "Welcome EN" --fixture templates/fixtures/welcome.json
```

```json
{ "data": { "name": "Sam" }, "expect": { "subject": "Welcome", "html_contains": "Hello Sam" } }
```

It sends only to a generated `@example.test` address through the local Mailpit
route, and deletes the temporary template and the captured mail afterwards,
also when stopped with Ctrl-C. Exit codes are listed in the main README.

## 4. Apply

Plan first, then apply after review:

```bash
listmonk-cli templates reconcile --manifest-file templates/templates.json --confirm
listmonk-cli templates reconcile --manifest-file templates/templates.json --no-dry-run --confirm
```

Listmonk has no multi-template transaction. If an apply fails part way, fix
the cause and run the same command again; `templates check` then confirms that
nothing is left to change.

## 5. Publish IDs for workers

Template IDs differ between environments. Resolve the names once per
environment, so workers need no permission to list templates:

```json
{
	"locales": ["en", "fr"],
	"messages": { "welcome": { "en": "Welcome EN", "fr": "Welcome FR" } }
}
```

```bash
listmonk-cli templates resolve --map-file templates/locales.json --format json > template-ids.json
```

```json
{ "messages": { "welcome": { "en": 42, "fr": 57 } } }
```

Any missing, duplicated, wrong-type or invalid entry fails the whole command
and prints no partial map. There is no language fallback; choose the locale in
the application.

## 6. Send with a typed sender

Bind each resolved ID to a type guard once, and send through the runtime
entrypoint:

```ts
import {
	createListmonkRuntimeClient,
	defineTransactionalTemplate,
	ListmonkRuntimeError,
} from "@listmonk-ops/openapi/runtime";
import ids from "./template-ids.json" with { type: "json" };

const runtime = createListmonkRuntimeClient({
	baseUrl: "https://mail.example.com",
	username: "tx-worker",
	accessToken: process.env.LISTMONK_API_TOKEN ?? "",
});

const sendWelcome = {
	en: defineTransactionalTemplate({
		templateId: ids.messages.welcome.en,
		validate: (data: Record<string, unknown>): data is { name: string } =>
			typeof data.name === "string",
	}),
	fr: defineTransactionalTemplate({
		templateId: ids.messages.welcome.fr,
		validate: (data: Record<string, unknown>): data is { name: string } =>
			typeof data.name === "string",
	}),
};

try {
	await sendWelcome.en({
		client: runtime,
		recipient: "reader@example.com",
		data: { name: "Sam" },
		idempotencyKey: "welcome:account-123",
	});
} catch (error) {
	if (error instanceof ListmonkRuntimeError && error.sendOutcome === "unknown") {
		// The message may have been delivered: check before resending.
	}
	throw error;
}
```

`sendOutcome` tells a worker whether a failed call can have reached Listmonk
(`not_started`, `rejected` or `unknown`); see the openapi README for the
retry rules and the `onComplete` diagnostics callback. For bounces and
unsubscribes after the send, see
[External recipients: sends, bounces and unsubscribes](external-recipient-events.md).
