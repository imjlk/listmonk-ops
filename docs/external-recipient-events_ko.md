# 외부 수신자: 발송, 반송, 수신 거부

이 문서는 외부 주소로 보낸 transactional 메시지 하나를 발송부터 나중에 도착하는
반송까지 따라가며, 각 단계가 무엇을 알려 주고 무엇을 알려 주지 않는지 설명합니다.
`@listmonk-ops/openapi/runtime`과 `@listmonk-ops/automation`의 export만 사용하며
특정 메일 제공자나 애플리케이션을 가정하지 않습니다.

## 서로 다른 세 가지 사실

| 사실 | 아는 쪽 | 확인하는 곳 |
| --- | --- | --- |
| API 수락 | Listmonk | `sendExternalTransactionalEmail`이 resolve됨(`data: true`) |
| 제공자 전달 | SMTP 제공자 | 제공자의 전달 알림 |
| 나중의 반송·신고 | SMTP 제공자 | 몇 분 또는 며칠 뒤의 제공자 알림 |

발송이 resolve되었다는 것은 Listmonk가 요청을 받았다는 뜻입니다. 메시지가 전달됐다는
증거가 아니며, 나중에 반송되어도 발송 호출이 실패로 바뀌지 않습니다.

## 1. 발송하고 자체 기록 남기기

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
	templateId: 42,
	recipient: "reader@example.com",
	data: { code: "123456" },
	onComplete({ code, requestId }) {
		// Store this in your own database next to the address and template.
		recordSendAttempt({ code, requestId });
	},
});
```

External mode는 Listmonk subscriber를 만들지 않으므로 이 주소에는 subscriber UUID가
없습니다. 발송 결과에는 Listmonk의 acknowledgement와 HTTP status가 있고, proxy가
`X-Request-ID`를 설정했다면 `onComplete`에 `requestId`가 들어올 수 있습니다. 어느 것도
**제공자 message ID**가 아닙니다. 제공자는 Listmonk가 메시지를 넘긴 뒤에 그 ID를
부여합니다. 나중의 알림을 이 발송과 연결하려면 주소, template, 시각, 자체 request ID를
직접 기록하고, 제공자가 알려 준다면 제공자 message ID도 함께 저장하세요.

## 2. 검증된 반송 기록하기

제공자 알림을 검증(서명, 출처)한 뒤 정규화된 이벤트로 바꿉니다. 아래 예시는 합성
데이터입니다.

```ts
import {
	getOutboundWebhookStoreOptionsFromEnvironment,
	ingestInboundDeliveryEvent,
} from "@listmonk-ops/automation";

const webhookStore = getOutboundWebhookStoreOptionsFromEnvironment();

const first = await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-17",
	kind: "bounced",
	messageId: "message-42",
}, webhookStore);
```

| 필드 | 출처 |
| --- | --- |
| `provider`, `providerEventId`, `kind`, `messageId`, `occurredAt` | 제공자 알림 |
| `subscriberUuid` | 자체 기록, 검증된 Listmonk subscriber일 때만 |
| `campaignId` | 자체 기록, 메시지가 campaign에 속할 때 |

Ingestion은 webhook endpoint로 보낼 `delivery.bounced` 이벤트를 큐에 넣을 뿐이며
Listmonk subscriber나 list는 바꾸지 않습니다.

제공자가 `messageId`를 주지 않으면 이벤트의 `subject.key`는 provider와 event ID로
만든 키로 대체됩니다. 이 키는 메시지가 아니라 **이벤트**를 식별합니다. 제공자 message
ID로 되돌릴 수 없고, 같은 메시지에 대한 두 이벤트는 서로 다른 키를 받습니다. 발송과
연결하려면 제공자 message ID나 자체 기록이 필요합니다.

## 3. 같은 이벤트가 두 번 올 때

제공자는 알림을 재시도합니다. 같은 provider와 event ID를 다시 ingest하면 같은 event
ID가 나옵니다.

```ts
const second = await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-17",
	kind: "bounced",
	messageId: "message-42",
}, webhookStore);

second.event.id === first.event.id; // true
second.queuedDeliveries; // 0 while the first delivery record is kept
second.duplicateDeliveries; // one per matching endpoint
```

중복 제거는 저장된 delivery 기록에 의존합니다. 그 기록이 prune된 뒤에는 같은 이벤트가
다시 큐에 들어가며, webhook 전달은 어차피 at-least-once이므로 수신 측도 event ID로
중복을 제거해야 합니다.

저장되는 이벤트 데이터는 redaction됩니다. 이메일 주소, 수신자 필드, 개인정보 키는
저장·전달 전에 제거되므로 이벤트 로그로는 어느 주소가 반송됐는지 알 수 없고 주소록으로
쓰면 안 됩니다. 주소는 자체 기록에 보관하세요.

## 4. 수신 거부

**알려진 subscriber.** 자체 기록에 검증된 Listmonk subscriber UUID가 있으면
ingestion으로 요청을 기록할 수 있습니다.

```ts
await ingestInboundDeliveryEvent({
	provider: "mail",
	providerEventId: "event-18",
	kind: "unsubscribed",
	subscriberUuid: verifiedSubscriberUuid,
}, webhookStore);
```

이것은 `subscriber.unsubscribed` 이벤트를 큐에 넣을 뿐 list membership은 바꾸지
않습니다. membership 변경은 별도로 승인된 작업입니다. 예:

```bash
listmonk-cli subscribers unsubscribe-from-lists --subscriber-ids 7 --list-ids 3 --confirm
```

또는 갱신된 애플리케이션 결정으로 `@listmonk-ops/openapi/runtime`의
`reconcileSubscriberMembership`을 호출합니다. 둘 다 수신 거부 기록을 지우지 않고
유지합니다.

**subscriber가 없는 외부 주소.** UUID가 없으며, `ingestInboundDeliveryEvent`는 UUID
없는 `unsubscribed` 이벤트를 거부합니다. 입력을 맞추려고 UUID를 지어내지 마세요.
수신 거부를 애플리케이션에 저장하고 그 주소로 보내기 전에 매번 확인하세요. Listmonk에는
바꿀 것이 없습니다. 반송은 UUID가 필요 없으므로 위와 같이 기록할 수 있습니다.

[runtime 발송 문서](../packages/openapi/README.md)와
[automation webhook 문서](../packages/automation/README.md)도 참고하세요.
