# Listmonk 7로 업그레이드

Listmonk 7은 일부 설정의 저장 형태, 받아들이는 native webhook event, API
사용자가 subscriber에게 transactional 메일을 보내는 데 필요한 권한을
바꿉니다. 이 문서는 listmonk-ops로 운영하는 Listmonk를 업그레이드하기 전과
후에 할 일과 listmonk-ops가 알려 주는 내용을 정리합니다. Listmonk 7은 아직
beta이며, 이 문서의 내용은 모두 v7.0.0-beta.3에서 확인했습니다. CI도 이
릴리즈를 테스트하지만, 그 항목은 실패해도 CI를 실패시키지 않습니다. 로컬
스택과 필수 체크는 Listmonk 6.2를 실행합니다.

## 업그레이드 전

- 데이터베이스를 백업하세요. Listmonk에는 다운그레이드가 없어서, Listmonk 7이
  데이터베이스를 마이그레이션한 뒤 6.2로 돌아가려면 그 백업을 복원해야
  합니다.
- 배포 환경이 언제 마이그레이션하는지 확인하세요. 정식 Listmonk 릴리즈는
  `listmonk --upgrade`가 대기 중인 마이그레이션을 실행하기 전까지 기동하지
  않습니다. Listmonk의 `docker-compose.yml`과 이 저장소의 로컬
  스택은 기동할 때마다 먼저 `--upgrade --yes`를 실행하므로, 새 이미지를
  기동하면 백업 확인 없이 곧바로 데이터베이스를 마이그레이션합니다. Beta와
  RC 빌드는 `--upgrade` 없이도 기동할 때마다 대기 중인 마이그레이션을
  실행합니다.
- 이미지를 특정 릴리즈로 고정하세요. Listmonk의 `docker-compose.yml`은
  `listmonk/listmonk:latest`를 쓰므로, 그대로 쓰면 새 이미지를 pull한 뒤 다음
  기동 때 데이터베이스가 업그레이드됩니다.
- 커스터마이즈한 template을 갱신하세요. Listmonk를 `--static-dir`로 실행하면
  그 안의 template은 Listmonk 7이 이름을 바꾼 i18n 키를 씁니다. 예를 들어
  opt-in 메일의 `email.optin.confirmSub`는 이제
  `globals.buttons.confirmSubscription`입니다. 배포할 Listmonk 7 릴리즈의
  `static` 디렉터리와 template을 비교하세요.

로컬 스택에서 Listmonk 7을 시험하려면 [CONTRIBUTING_ko.md](../CONTRIBUTING_ko.md)의
설명대로 `LISTMONK_IMAGE`를 설정하세요.

## 설정

Listmonk 7은 `app.from_email`을 주소 목록으로 저장하고, `bounce.ses`,
`bounce.sendgrid`, `upload.filesystem`, `upload.s3`를 6.2의 개별 키 대신
객체로 저장합니다. `listmonk-cli settings get`, MCP 도구
`listmonk_get_settings`, deliverability doctor는 두 형태를 모두 읽습니다.
`client.settings.update()`를 호출하는 코드는 서버가 돌려준 형태로 보내야
합니다. Listmonk 7이 무엇을 거부하고 클라이언트가 오류에 무엇을 덧붙이는지는
[openapi README](../packages/openapi/README.md#client-structure)를 참고하세요.

Listmonk 7은 키 하나만 바꾸는 갱신을 포함해 모든 설정 갱신에서 설정 문서
전체를 검증합니다. 따라서 저장된 값 하나가 유효하지 않으면 고칠 때까지 모든
갱신이 막힙니다. 6.2 설치에서 넘어올 수 있는 그런 값은 두 가지입니다. 다른
형식의 SendGrid 키와 secret이 없는 Azure source입니다(아래 참고).

Listmonk 7은 `upload.max_file_size`도 적용해, 이보다 큰 media 업로드에 HTTP
413으로 응답합니다. Listmonk 6.2는 이 설정을 저장했지만(기본값 5000 KB) API
업로드에는 적용하지 않았습니다. 업그레이드는 저장된 값을 유지하며, Listmonk
2.5 이전에 만든 설치처럼 저장된 값이 없을 때만 새 Listmonk 7 설치의 기본값인
25000 KB를 넣습니다. 5000 KB가 남은 설치에서는 10 MiB까지 받는
`listmonk-cli media upload`와 `listmonk_upload_media`도 한도를 올리기 전까지
5000 KB를 넘는 파일에서 `File exceeds the maximum upload size of 5000 KB.`로
실패합니다. 한도는 예를 들어 `PUT /api/settings/upload.max_file_size`에 새
값을 KB 단위로 보내 올립니다.

## Native bounce webhook

Listmonk 7은 deliverability doctor가 점검하는 native bounce webhook에 더 많은
설정을 요구합니다. 업그레이드는 각 source의 활성화 상태를 유지하므로, 6.2에서
동작하던 source가 업그레이드 후 모든 event를 거부할 수 있습니다.

- **Amazon SES.** Listmonk 7은 topic이 `bounce.ses.topic_arns`에 없는 SNS
  메시지를 subscription confirmation까지 포함해 모두 거부합니다. 업그레이드는
  이 목록을 비워 두므로, SES 알림이 쓰는 SNS topic의 ARN을 추가하세요.
- **Azure Event Grid.** Listmonk 7은 `bounce.azure.shared_secret`이 비어
  있으면 모든 event를 거부합니다. 6.2는 이런 event를 인증 없이
  받아들였습니다. Event Grid는 secret을 webhook URL의 `code` query
  parameter나 `bounce.azure.shared_secret_header`가 지정한 header(기본값
  `X-Listmonk-Webhook-Secret`)로 보내야 합니다. `bounce.enabled`,
  `bounce.webhooks_enabled`, `bounce.azure.enabled`가 모두 켜져 있고 secret이
  비어 있는 동안 Listmonk 7은 모든 설정 갱신을
  `bounce.azure.shared_secret: is required`로 거부합니다. Secret을 설정하거나
  source를 끄세요.
- **SendGrid.** `bounce.sendgrid.key`(6.2에서는 `bounce.sendgrid_key`)는
  base64로 인코딩한 ECDSA 공개 키, 즉 SendGrid가 서명된 event webhook
  검증용으로 제공하는 키여야 합니다. 유효한 키가 없으면 두 릴리즈 모두
  SendGrid webhook을 구성하지 않으며, Listmonk는 모든 SendGrid event에
  `Unknown service.`(HTTP 400)로 응답합니다. Listmonk 6.2는 어떤 형식의 키든
  저장했습니다. Listmonk 7은 다른 형식의 키가 저장되어 있는 동안 모든 설정
  갱신을 거부하며, `client.settings.update()`의 오류가 키를 바꾸거나 지우는
  방법을 알려 줍니다.

Listmonk 7에서 deliverability doctor는 topic ARN이 없는 활성 SES source와
secret이 없는 활성 Azure source를 실패로 판정하고, 두 릴리즈 모두에서 키가
없는 활성 SendGrid source를 실패로 판정합니다. Listmonk는 키와 secret을
가려서 돌려주므로 doctor는 설정된 값이 맞는지 알 수 없습니다.
[Provider and deliverability diagnostics](../packages/automation/README.md#provider-and-deliverability-diagnostics)를
참고하세요.

## Subscriber 대상 transactional 전송

Listmonk 7은 API 사용자에게 `subscribers:get` 또는 `subscribers:get_all`이
있고 subscriber가 속한 list 중 하나를 읽을 수 있을 때만 그 subscriber에게
transactional 메시지를 보냅니다. Listmonk 6.2는 `tx:send`만 확인합니다. 이
조건은 subscriber에게 보내는 `tx send`, `listmonk_send_transactional`,
sequence 전송에 적용되고, external subscriber mode 전송에는 적용되지
않습니다. 부여할 권한은
[최소 권한 user role](../README_ko.md#최소-권한-user-role)에 있으며,
`tx send`와 `listmonk_send_transactional`의 오류가 빠진 권한을 알려 줍니다.

## 공개 구독 API

Listmonk 6.2는 공개 구독 페이지(`app.enable_public_subscription_page`)가
켜져 있으면 `POST /api/public/subscription`도 제공합니다. Listmonk 7은 이
API에 별도 스위치 `app.enable_public_subscription_api`를 두며, 새로 설치할
때와 업그레이드한 뒤 모두 꺼져 있습니다. 꺼져 있는 동안 이 API는
`That feature is not available.`(HTTP 400)로 응답하고, 구독 폼은 계속
`app.enable_public_subscription_page`를 따릅니다. 이 API를 호출하는 CLI
명령이나 MCP 도구는 없으므로, 운영하는 사이트가 생성된 SDK의
`handlePublicSubscription` 등으로 이 API에 요청을 보낼 때만 스위치를 켜세요.

## 서명된 링크

Listmonk 7은 메시지에 넣는 subscriber 링크, 즉 수신 거부·환경설정 페이지,
opt-in 페이지, 캠페인의 브라우저 보기 링크에 서명할 수 있습니다.
`security.signed_links.enabled`가 켜져 있는 동안 Listmonk는 유효한 서명이
없거나 만료된 링크에 HTTP 403으로 응답하며, 서명을 켜기 전에 보낸 메시지의
링크도 여기에 해당합니다. 서명된 링크는 `security.signed_links.ttl`(기본값
`120d`, `0`이면 만료 없음)이 지나면 만료됩니다. 새로 설치하면 서명이 켜져
있고, 업그레이드하면 꺼진 상태로 남습니다.

listmonk-ops는 이런 링크를 만들지 않습니다. 렌더링된 캠페인 preflight는 수신
거부 링크를 경로로 찾으므로 서명된 링크도 그대로 인정되며, 링크 검사는
subscription, opt-in, 서명된 링크를 요청하지 않습니다.

## 관리자 UI

Listmonk 7은 관리자 UI를 교체했고 일부 페이지의 주소가 바뀌었습니다.
예를 들어 template은 `/admin/campaigns/templates` 대신 `/admin/templates`에
있으며, Listmonk 7은 예전 경로에 오류 페이지로 응답합니다. 관리자 UI를
가리키는 북마크와 runbook 링크를 갱신하세요. `/admin`과
`stack:bootstrap-auth`가 로그인에 쓰는 `/admin/login` 폼은 두 릴리즈에서
모두 동작합니다.
