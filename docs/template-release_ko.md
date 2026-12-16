# Template 릴리스: manifest에서 typed send까지

이 가이드는 transactional template 하나가 버전 관리에서 그것을 보내는 worker까지
가는 과정을 따라갑니다. 각 단계는 다른 문서에 설명된 명령이나 helper를 쓰며, 이
페이지는 그것들이 어떻게 이어지는지와 어느 단계가 쓰기를 하는지를 보여 줍니다.

| 단계 | 명령 또는 helper | Listmonk에 쓰기 |
| --- | --- | --- |
| 1. manifest로 template 관리 | `body_file`을 쓰는 `templates.json` | 없음 |
| 2. PR을 drift로 검사 | `listmonk-cli templates check` | 없음 |
| 3. 샘플 데이터로 로컬 렌더링 | `bun run test:tx-template` | 로컬 스택만 |
| 4. 적용 | `listmonk-cli templates reconcile --no-dry-run --confirm` | 있음 |
| 5. worker용 ID 게시 | `listmonk-cli templates resolve` | 없음 |
| 6. typed sender로 발송 | `defineTransactionalTemplate` | 메일 발송 |

에이전트와 MCP 클라이언트는 같은 흐름을 타입드 플레이북 `template.release`로
찾을 수 있습니다(`listmonk-cli playbooks get --id template.release` 또는 MCP 도구
`listmonk_list_playbooks`, `listmonk_playbook_get`). 이 플레이북의 단계는 drift
검사, 로컬 렌더링, dry-run 계획, 승인 후 적용, 적용 후 drift 확인, template 맵
resolve를 다룹니다. manifest 작성은 플레이북 전에, typed send는 이후 애플리케이션에서
진행합니다.

## 1. manifest로 template 관리

리뷰에서 실제 diff가 보이도록 HTML을 manifest 옆에 둡니다:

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

`body_file`과 `body_source_file`은 manifest 기준 상대 경로이며 CLI와
`test:tx-template`이 읽습니다. MCP 클라이언트는 기본적으로 inline `body` 텍스트를 보내며,
운영자가 MCP 서버에서 `LISTMONK_MCP_TEMPLATE_ROOT` 또는 `--template-root`로 template
root를 지정한 경우에만 파일 참조를 쓸 수 있습니다. 이때 MCP 경로는 그 root 기준 상대
경로입니다. MCP README의 "Template body files"를 참고하세요.
경로와 크기 규칙은 CLI README에 있습니다.

## 2. PR을 drift로 검사

`templates check`는 template 읽기만으로 manifest와 서버를 비교하며 `--confirm`이
필요 없습니다. 모두 일치하면 0, 생성이나 수정이 필요하면 2, 검사 자체가 실패하면
1로 끝나므로 CI 단계는 drift에서 실패하면서도 drift와 장애를 구분할 수 있습니다:

```bash
status=0
listmonk-cli templates check --manifest-file templates/templates.json --format json || status=$?
if [ "$status" -eq 2 ]; then echo "Templates differ from the server; apply after review" >&2; fi
exit "$status"
```

보고서는 값이 아니라 필드 이름(`subject`, `body`, `body_source`)만 담습니다.
template 읽기만 가능한 role의 토큰을 쓰세요.

## 3. 샘플 데이터로 로컬 렌더링

적용 전에 항목 하나를 샘플 데이터로 loopback Compose 스택과 Mailpit을 통해
렌더링합니다:

```bash
bun run test:tx-template --manifest-file templates/templates.json \
  --name "Welcome EN" --fixture templates/fixtures/welcome.json
```

```json
{ "data": { "name": "Sam" }, "expect": { "subject": "Welcome", "html_contains": "Hello Sam" } }
```

생성된 `@example.test` 주소로 로컬 Mailpit 경로를 통해서만 보내며, Ctrl-C로
중단해도 임시 template과 받은 메일을 삭제합니다. 종료 코드는 메인 README에 있습니다.

## 4. 적용

먼저 계획을 보고, 리뷰 후 적용합니다:

```bash
listmonk-cli templates reconcile --manifest-file templates/templates.json --confirm
listmonk-cli templates reconcile --manifest-file templates/templates.json --no-dry-run --confirm
```

Listmonk에는 여러 template에 걸친 transaction이 없습니다. 적용이 중간에 실패하면
원인을 고친 뒤 같은 명령을 다시 실행하고, `templates check`로 바꿀 것이 남지
않았는지 확인하세요.

## 5. worker용 ID 게시

template ID는 환경마다 다릅니다. 환경마다 한 번 이름을 ID로 바꿔 두면 worker에
template 목록 권한이 필요 없습니다:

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

누락, 중복, 잘못된 type, 잘못된 항목이 하나라도 있으면 명령 전체가 실패하고 일부
map도 출력하지 않습니다. 언어 fallback은 없으니 locale 선택은 애플리케이션에서
하세요.

## 6. typed sender로 발송

resolve한 ID를 type guard와 한 번 묶고 runtime entrypoint로 보냅니다:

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

`sendOutcome`은 실패한 호출이 Listmonk에 닿았을 수 있는지(`not_started`,
`rejected`, `unknown`)를 알려 줍니다. 재시도 규칙과 `onComplete` 진단 callback은
openapi README를 보세요. 발송 이후의 bounce와 수신 거부는
[외부 수신자: 발송, 반송, 수신 거부](external-recipient-events_ko.md)를 참고하세요.
