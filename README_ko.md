# Listmonk 운영 모노레포

[English](./README.md) | 한국어

[Listmonk](https://listmonk.app/) 운영 자동화를 위한 TypeScript/Bun 기반 모노레포입니다.

기여 가이드: [English](./CONTRIBUTING.md) | [한국어](./CONTRIBUTING_ko.md)
보안 정책: [SECURITY.md](./SECURITY.md)

이 저장소에는 다음이 포함되어 있습니다.
- OpenAPI 스펙 기반 SDK 생성 (Hey API)
- A/B 테스트 도메인 로직
- 도구 연동용 MCP 서버
- Gunshi 기반 CLI (completion + standalone 바이너리 빌드)
- Docker 로컬 개발 환경 (Listmonk + Postgres + Mailpit)

## Listmonk 기반

이 저장소는 [Listmonk](https://listmonk.app/)를 운영 환경에서 활용하는 팀을 위한 도구 모음입니다.

- Listmonk 프로젝트: [listmonk.app](https://listmonk.app/)
- 소스 코드: [knadh/listmonk](https://github.com/knadh/listmonk)

로컬 스택과 필수 CI 체크는 Listmonk 6.2를 실행하며, CI는 Listmonk 7 beta도
테스트합니다. 운영 중인 Listmonk를 7로 업그레이드하기 전에
[Listmonk 7로 업그레이드](docs/listmonk-7_ko.md)를 읽어 주세요.

## 구성 요소

| 경로 | 역할 |
| --- | --- |
| `apps/cli` | `listmonk-cli` 커맨드라인 앱 (Gunshi) |
| `packages/openapi` | 생성형 API SDK 및 타입드 클라이언트 래퍼 |
| `packages/operations` | CLI/MCP가 공유하는 타입드 Operation 계약·실행기와 컴파일러 기반 spec |
| `packages/abtest` | A/B 테스트 서비스 및 분석 로직 |
| `packages/automation` | `@listmonk-ops/automation` 고수준 운영 워크플로 (preflight/guard/hygiene/drift/digest) |
| `packages/mcp` | Listmonk 작업을 노출하는 MCP 서버 |
| `packages/common` | 공통 유틸/검증 헬퍼 및 atomic JSON persistence |

런타임 정책:
- 실행 패키지(`apps/cli`, `packages/mcp`)는 Bun 런타임을 대상으로 합니다.
- 라이브러리 패키지는 ESM입니다. `openapi`와 `operations`는 런타임 중립을 유지하며, `common`, `automation`, `abtest`의 파일 저장 API는 Bun 같은 Node 호환 파일 시스템 런타임이 필요합니다.
- 라이브러리 선언 파일은 TypeScript의 `bundler`, `node16`, `nodenext` 모듈 해석에서 모두 해석됩니다. `openapi`와 `common`은 TypeScript 5.0 이상을 지원합니다. `operations`, `automation`, `abtest`는 zod 4 타입을 노출하며, `skipLibCheck`를 끄면 zod 선언 파일 때문에 TypeScript 5.4 이상이 필요합니다.

## 사전 요구사항

- Bun 1.3+ (CI/빌드: 1.4.2)
- Docker, Docker Compose

## 이미 운영 중인 Listmonk에 연결

최신 CLI를 설치한 뒤 Listmonk를 가리키고 연결을 확인합니다:

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash

export LISTMONK_API_URL="https://listmonk.example.com/api"
export LISTMONK_USERNAME="api-admin"
export LISTMONK_API_TOKEN="your-token"
listmonk-cli status --check
```

`status`는 항상 JSON 보고서를 출력합니다. `--check`는 catalog, specs, Listmonk 준비 상태가 모두 통과할 때만 성공 종료하며, 이를 위해서는 읽을 수 있는 API 토큰이 있고 대상이 도달 가능하며 인증되어야 합니다. 사용할 수 있는 토큰이 없어도 기본 종료 코드는 0입니다.

대상 URL이 해석되면(기본값은 `http://localhost:9000/api`) `listmonk.configured`는 true로 남습니다. 이 필드는 "바로 사용 가능"을 뜻하지 않습니다. 자격 증명이 없으면 `listmonk.credentials_configured`는 false이고, `next_actions`에 `LISTMONK_API_URL`, `LISTMONK_USERNAME`, 그리고 `LISTMONK_API_TOKEN` 또는 `LISTMONK_API_TOKEN_FILE`이 안내됩니다.

`LISTMONK_API_TOKEN_FILE`이 없거나 비어 있는 경우처럼 설정된 자격 증명을 사용할 수 없을 때도 같은 방식으로 보고하며, `listmonk.credential_error`에 이유를 담습니다. 예: `The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)`. 이유에는 설정 이름과, 파일을 열거나 읽지 못한 경우의 오류 코드만 들어가며 파일 경로, 토큰, 파일 내용은 들어가지 않습니다. 이때 status는 자격 증명을 보내지 않고 공개 health만 확인합니다.

아래 빠른 시작은 이 저장소의 로컬 Docker 스택을 위한 기여자용 경로입니다.

## 빠른 시작

```bash
# 1) 의존성 설치
bun install

# 2) 로컬 Listmonk 스택 기동
docker compose up -d

# 3) Mailpit SMTP 설정 적용 (Listmonk가 healthy 상태가 될 때까지 대기)
./setup-smtp.sh

# 4) 로컬 API 사용자와 토큰 준비
bun run stack:bootstrap-auth

# 5) CLI가 이 토큰을 쓰도록 설정하고 연결 확인
export LISTMONK_API_TOKEN_FILE=/tmp/listmonk-ops-api-token
bun run cli -- status
```

`stack:bootstrap-auth`는 loopback이 아닌 URL을 거부하고, `/api/about`이 기대한
Listmonk 릴리즈(`LISTMONK_IMAGE` 태그, 없으면 compose 기본값 6.2.0)를 보고하지
않으면 중단합니다. 아직 유효한 캐시 토큰은 그대로 쓰고, 그렇지 않으면 로컬
관리자 계정으로 로그인해 관리용 `api-admin` API 사용자를 다시 만듭니다. 토큰은
`/tmp/listmonk-ops-api-token`에 `0600` 권한으로 저장됩니다(경로는
`LISTMONK_TEST_TOKEN_FILE`로 변경). CLI와 MCP 서버의 기본값이
`http://localhost:9000/api`와 `api-admin` 사용자명이므로, 로컬 스택에서는 토큰
파일만 지정하면 됩니다.

로컬 접근 주소:
- Listmonk Admin: `http://localhost:9000/admin`
- Listmonk API: `http://localhost:9000/api`
- Mailpit UI: `http://localhost:8025`
- Mailpit SMTP: `localhost:1025`
- PostgreSQL: `localhost:15432` (Docker 내부 `db:5432`)

로컬 스택은 고정된 부트스트랩 자격증명을 사용하므로 공개 포트는 기본적으로
`127.0.0.1`에 바인딩됩니다. 현재 머신 밖으로 테스트 스택을 노출하려는 경우에만
`LISTMONK_BIND_ADDRESS`를 명시적으로 설정하세요. PostgreSQL은 별도
`LISTMONK_DB_BIND_ADDRESS`를 사용하므로 이 변수를 직접 바꾸지 않는 한
루프백에 계속 바인딩됩니다.

`docker-compose.yml` 기본 관리자 계정:
- Username: `admin`
- Password: `adminpass`

## 환경 변수

CLI/OpenAPI 클라이언트는 토큰 인증을 사용합니다.

```bash
export LISTMONK_API_URL="http://localhost:9000/api"
export LISTMONK_USERNAME="api-admin"
export LISTMONK_API_TOKEN="<your-token>"
# 선택: 요청 시도당 제한 시간(ms, 1-2147483647, 기본값 30000).
# 응답 본문까지 포함하므로 다운로드가 멈추면 무한 대기 대신 실패합니다.
export LISTMONK_TIMEOUT="30000"
# 선택: 멱등 조회의 5xx/네트워크 오류 재시도 횟수(0-10, 기본값 3)
export LISTMONK_RETRIES="3"
# 선택: 자동화에서 stderr로 출력되는 A/B 통계 진단 억제
export LISTMONK_OPS_ABTEST_SILENT="1"
# 선택: CLI/MCP가 공유하는 상태 파일 경로 재정의
export LISTMONK_OPS_ABTEST_STORE="$HOME/.listmonk-ops/abtests.json"
export LISTMONK_OPS_SEGMENT_STORE="$HOME/.listmonk-ops/ops/segment-drift.json"
export LISTMONK_OPS_TEMPLATE_REGISTRY="$HOME/.listmonk-ops/ops/template-registry.json"
# 선택: 메타데이터 전용 MCP Operation 감사 저장소 경로 재정의
export LISTMONK_OPS_AUDIT_STORE="$HOME/.listmonk-ops/operation-audit.json"
# 선택: 트랜잭션 멱등성(idempotency) 저장소 경로 재정의
export LISTMONK_OPS_TRANSACTIONAL_STORE="$HOME/.listmonk-ops/transactional.json"
# 선택: 파일 저장소와 sequence PostgreSQL 저장소의 트랜잭션 레코드 상한 상향
# (직접 키 기반 발송은 TTL 동안, 미확정 pending/unknown claim은 재조정할 때까지 보존)
# export LISTMONK_OPS_TRANSACTIONAL_STORE_MAX_RECORDS=10000
# 선택: 키 기반 resource-create 멱등성 저장소 경로 재정의
export LISTMONK_OPS_RESOURCE_CREATE_STORE="$HOME/.listmonk-ops/ops/resource-creates.json"
# 선택: 저장소 레코드 상한 상향(바인딩은 자동 만료가 없는 지속 재생 매핑이며,
# 가득 차면 저장소 파일을 보관/순환해야 합니다)
# export LISTMONK_OPS_RESOURCE_CREATE_STORE_MAX_RECORDS=10000
# 선택: 서명형 outbound webhook endpoint/outbox 저장소 경로 재정의
export LISTMONK_OPS_WEBHOOK_STORE="$HOME/.listmonk-ops/outbound-webhooks.json"
# 선택 대안: 다중 프로세스/worker용 PostgreSQL durable 저장소
# LISTMONK_OPS_WEBHOOK_STORE와 동시에 설정하면 안 됩니다.
# export LISTMONK_OPS_WEBHOOK_DATABASE_URL="postgres://user:password@host/database"
# 선택: headless sequence definition/enrollment 저장소 경로 재정의
export LISTMONK_OPS_SEQUENCE_STORE="$HOME/.listmonk-ops/sequences.json"
# 선택 대안: 다중 프로세스/worker용 PostgreSQL sequence 저장소
# LISTMONK_OPS_SEQUENCE_STORE와 동시에 설정하면 안 됩니다.
# export LISTMONK_OPS_SEQUENCE_DATABASE_URL="postgres://user:password@host/database"
# 선택: 읽기 전용 진단에 사용할 versioned provider profile JSON
export LISTMONK_OPS_PROVIDER_CONFIG="$HOME/.listmonk-ops/providers.json"
```

경로 값을 받는 변수(`LISTMONK_OPS_DATA_DIR`, `LISTMONK_API_TOKEN_FILE`,
`LISTMONK_OPS_AUDIT_STORE`, `LISTMONK_OPS_TRANSACTIONAL_STORE`,
`LISTMONK_OPS_RESOURCE_CREATE_STORE`, `LISTMONK_OPS_SEGMENT_STORE`,
`LISTMONK_OPS_TEMPLATE_REGISTRY`, `LISTMONK_OPS_SEQUENCE_STORE`,
`LISTMONK_OPS_WEBHOOK_STORE`)는 앞뒤 공백을 무시하고, 맨 앞의 `~` 또는 `~/`를
홈 디렉터리로 확장하며(MCP 클라이언트 JSON 설정은 셸 확장을 거치지 않습니다),
상대 경로는 실행 디렉터리가 아닌 홈 디렉터리를 기준으로 해석합니다. 따라서
어느 디렉터리에서 실행한 CLI와 다른 위치에서 시작한 MCP 서버도 같은 상태
파일을 공유합니다.

파일 기반 저장소는 옆에 두는 `<store>.lock` 파일로 쓰기를 직렬화합니다. 같은
호스트에서 소유 프로세스가 종료된 것이 확인된 잠금은 자동으로 복구하지만, 다른
호스트 이름으로 기록된 잠금(예: 컨테이너를 다시 만들었거나 노트북의 호스트
이름이 바뀐 경우)은 자동으로 제거하지 않습니다. 잠금 대기 시간이 초과되면 오류
메시지에 잠금 파일 경로와 기록된 소유자(pid, 호스트, 경과 시간)가 표시됩니다.
소유 프로세스가 더 이상 실행 중이지 않음을 확인한 뒤에만 해당 잠금 파일을
삭제하세요.

`LISTMONK_OPS_WEBHOOK_DATABASE_URL`과 `LISTMONK_OPS_SEQUENCE_DATABASE_URL`에는
`postgres://` 또는 `postgresql://` URL을 지정합니다. 사용자 이름, 비밀번호,
호스트의 예약 문자는 퍼센트 인코딩하세요(`%` 문자 자체는 `%25`). 디코딩되지 않는
URL은 거부됩니다. 쿼리 파라미터 이름은 libpq를 따릅니다. `host`와 `port`는 URL의
호스트와 포트를 대체합니다. 디렉터리 호스트는 그 안의 Unix 소켓에 연결하고,
쉼표로 구분한 `port`는 여러 호스트에 호스트마다 포트 하나씩을 지정합니다. 쿼리에
`host`를 쓰면 URL의 포트도 적용되지 않으므로 `port`도 쿼리에 지정하세요.
`sslmode`, `sslrootcert`, `sslcert`, `sslkey`로 TLS를 설정합니다.
`sslrootcert=system`은 JavaScript 런타임의 기본 신뢰 CA로 서버를 검증하며(운영체제
인증서 저장소와 다를 수 있습니다), `sslmode` 값과 관계없이 `sslmode=verify-full`을
적용합니다. 인증서 파일은 저장소의 클라이언트를 만들 때 읽으며, 읽을 수 없는
파일이 있으면 URL이 거부됩니다. URL에 없는 값은 표준 `PG*` 환경 변수(`PGSSLMODE`
포함)로 채웁니다. URL과 `PGPASSWORD`에 비밀번호가 없으면 `~/.pgpass`(또는
`PGPASSFILE`이 가리키는 파일)에서 일치하는 항목을 사용하며, 이 파일에는 그룹과
다른 사용자에 대한 권한이 없어야 합니다(예: 모드 `0600`).

토큰은 Listmonk 관리자 UI에서 생성/관리할 수 있습니다.

`LISTMONK_TIMEOUT`과 `LISTMONK_RETRIES`는 CLI와 MCP 서버 모두에 적용되며 엄격하게
검증됩니다. `30s`나 `abc` 같은 값은 요청을 조용히 막는 대신 변수 이름을 알려 주는
오류로 실패합니다. 쓰기 요청(`POST`/`PUT`/`PATCH`/`DELETE`)은 재시도하지 않고
리다이렉트도 따라가지 않으므로, `LISTMONK_API_URL`은 리다이렉트하는 프록시가 아닌
최종 Listmonk origin을 가리켜야 합니다.

### 선언형 template provisioning

`@listmonk-ops/operations`는 버전이 지정된 template manifest를 위한 읽기 전용
계획과 명시적 적용 helper를 제공합니다. `reconcileTemplate()`과
`reconcileTemplateManifest()`는 기본적으로 계획만 수행합니다. Listmonk를
변경하려면 `{ apply: true }`를 전달하거나 `ensureTemplate()`을 사용합니다.
정확한 이름이 중복되면 실패하며, 전체 manifest를 먼저 계획한 뒤 첫 변경을
적용합니다.

같은 계약을 `listmonk-cli templates reconcile`과
`listmonk_reconcile_template_manifest` MCP 도구에서도 사용할 수 있습니다.
두 표면 모두 기본값은 dry run이며 manifest를 500개 항목과 직렬화 payload
1 MiB로 제한하고 결과에서 template body를 제외하며 명시적 확인을 요구합니다.
CLI 실제 적용에는 `--no-dry-run --confirm`을 사용합니다.

릴리스 점검에는 `listmonk-cli templates check`와
`listmonk_check_template_manifest` MCP 도구를 사용합니다. manifest를 서버와
읽기 전용으로 비교하고, 달라진 관리 필드의 이름만 보고합니다(값은 출력하지
않음). CLI는 일치하면 0, drift가 있으면 2, 점검 자체가 실패하면 1로 종료합니다.
`listmonk-cli templates resolve`와 `listmonk_resolve_template_map`은 메시지/로케일별
정확한 `tx` template 이름을 선택한 환경의 ID로 바꿉니다. 누락, 중복, 잘못된
타입이 하나라도 있으면 전체가 실패합니다.

Listmonk는 여러 template을 묶는 transaction을 제공하지 않습니다. 앞선 항목이
성공한 뒤 apply가 실패하면 `TemplateManifestApplyError`가 실패한 template과 이미
완료된 결과를 제공합니다. Shared surface 오류는 완료된 항목의 이름, action,
적용 상태만 body 없이 노출하므로 명시적으로 재시도하거나 rollback할 수 있습니다.
`body_source`를 생략하면 Listmonk update가 기존 값을 유지하므로 해당 필드는 관리
대상에서 제외됩니다. Visual template source를 강제하려면 값을 명시하세요.

계획은 Listmonk 6.2가 실제로 저장하는 값을 기준으로 하므로 적용한 manifest를
다시 계획하면 unchanged로 표시됩니다. Subject는 `tx` template에서만 관리하며,
Listmonk는 이때 비어 있지 않은 subject를 요구합니다. 반면 `campaign`과
`campaign_visual` template의 subject는 버립니다(각 campaign이 자체 subject를
지정). 이 규칙을 어기는 항목은 수렴하지 않거나 apply 도중 실패하는 변경을
계획하는 대신 원격 호출 전에 거부됩니다. Listmonk는 기존 template의 type도
변경하지 않으므로 type을 바꾸는
manifest는 쓰기 전에 계획 단계에서 실패합니다. 해당 template을 삭제한 뒤 다시
reconcile하여 새 type으로 생성하세요.

Manifest 적용 후 `syncTemplateRegistry()`로 원격 버전을 capture하여 승격과
rollback workflow에 사용할 수 있습니다. 릴리스 시점 template credential과
런타임 전송 credential은 분리하세요. Transactional template을 승격하기 전에는
로컬 Listmonk + Mailpit E2E를 실행합니다.

### 최소 권한 user role

Enhanced client는 upstream OpenAPI 문서에 없는 Listmonk 6.2 role endpoint를
위해 handwritten `userRole` facade를 제공합니다. `reconcileUserRole()`과
`reconcileUserRoleManifest()`는 기본적으로 계획만 수행하고,
`ensureUserRole()` 또는 `{ apply: true }`가 실제 변경을 수행합니다. 권한 이름은
Listmonk 6.2 user role vocabulary(`LISTMONK_USER_ROLE_PERMISSIONS`)로 제한하며,
정확한 이름 중복은 실패하고 예약된 Super Admin role(ID 1)은 절대 관리하지
않습니다. 목록 단위 권한인 `list:get`과 `list:manage`는 list role 전용이며
Listmonk가 user role에서 거부하므로, 이를 부여하는 manifest는 apply 도중
실패하는 대신 원격 호출 전에 검증 단계에서 거부됩니다.

같은 계약을 `listmonk-cli user-roles reconcile` CLI 명령과
`listmonk_reconcile_user_role_manifest` MCP tool로 사용할 수 있습니다. 둘 다
기본적으로 dry-run이며, manifest를 500 role과 1 MiB 직렬화 페이로드로
제한하고 결과에서 role ID와 권한 값을 생략하며 명시적 확인을 요구합니다. CLI에서
`--no-dry-run --confirm`으로 적용합니다.

Listmonk는 다중 role 트랜잭션을 제공하지 않습니다. Apply가 일부 entry 성공 후
실패하면 `UserRoleManifestApplyError`가 실패한 role을 식별합니다. Shared surface
오류는 완료된 entry를 body가 없는 이름/작업/적용 상태로 노출하여 명시적 재시도
또는 롤백에 사용합니다.

일반적인 역할 분리를 위한 preset도 제공합니다. Transactional subscriber 전송
runtime에는 `tx:send`, `subscribers:get`, `subscribers:manage`만, template
provisioning에는 `templates:get`과 `templates:manage`만 부여합니다.
Listmonk 7은 API 사용자에게 `subscribers:get`(또는 `subscribers:get_all`)이
있고 subscriber가 속한 list 중 하나를 읽을 수 있어야 그 subscriber에게
transactional 메시지를 보냅니다.
따라서 전송용 사용자에게 해당 list에 `list:get`을 주는 list role이나
`lists:get_all`도 부여하세요. Listmonk 6.2는 `tx:send`만 확인합니다.
Listmonk 7이 둘 중 하나가 없어 전송을 거부하면 `tx send`와
`listmonk_send_transactional`의 오류가 빠진 권한을 알려 줍니다.
`@listmonk-ops/openapi/runtime` helper가 쓰는 external subscriber
mode(`subscriber_mode: "external"`) 전송에는 `tx:send`만 필요합니다. Role
reconcile을 실행하는 credential은 `roles:get`과 `roles:manage`가 필요한 별도
control-plane credential입니다. 이 권한을 runtime delivery role에 부여하지
마세요.

`@listmonk-ops/openapi/sdk`의 runtime-neutral 생성 클라이언트는 표준 Fetch API를
사용하므로 Workers 호환 런타임에서 소비할 수 있습니다. 파일 기반 registry
자동화는 릴리스/provisioning 경계에만 둡니다.
`@listmonk-ops/openapi/runtime`은 Worker 요청 경로용으로 불투명한 token 인증 runtime
handle과 단일 외부 수신자 transactional helper를 제공합니다. 생성 SDK client는
handle 내부에 숨기며 이 transactional helper는 Subscriber를 생성하지 않습니다.
수신자 주소는 UTF-8 254바이트, 제목은 256바이트, 정상 직렬화되는 transactional
body는 64 KiB로 제한합니다. Template data는 최대 2,048개 node와 32단계 중첩으로
제한하고 원격 오류를 제한된 오류 코드와 상태로 투영합니다. 호출자는 공유 인스턴스
기본값에 의존하지 않고 메시지마다 정확한 Listmonk messenger, 렌더링 콘텐츠 형식,
plain-text 대체 본문과 검증된 단일 From 주소(일반 주소 또는 표시 이름 포함)를
선택적으로 지정할 수 있습니다. Template data를
snapshot한 뒤 검증하며, 비멱등 요청이 달라지거나 다른 origin으로 재전송되지
않도록 sparse/확장 array, callable/accessor 직렬화 hook, HTTP redirect를 거부합니다.
Runtime base URL은 URL 파싱 전에 percent encoding, backslash, dot segment를
거부합니다. 수신자 domain은 DNS label 규칙을 검증하되 private Mailpit 배포를 위한
single-label local domain은 허용합니다.

계정 대상 목록 동기화에는 같은 runtime entrypoint의
`reconcileSubscriberMembership()`을 사용합니다. 정확한 이메일과 캐시된 Subscriber ID를
검증하고 앱이 소유한 목록 하나만 동기화합니다. 앱의 자격·동의와 서버의 전체 차단,
목록 구독 상태, 옵트인 방식을 별도로 반환합니다. 추가 중 발생한 구독 취소를 보존하며,
비활성화는 기록을 삭제하지 않고 구독 취소로 남깁니다. 이후 자격이 다시 생겨도 자동
재구독하지 않으므로 명시적 재동의는 별도 앱 흐름으로 처리해야 합니다. 단일 옵트인은
미확인 멤버십도 발송 대상이지만 이중 옵트인은 확인 대기 상태이며, helper는 확인
메일을 보내지 않습니다. 알 수 없는 서버 응답은 `provider_state_unknown` 오류로 중단합니다.
응답 크기 제한, 오류, 권한 및 앱이 책임지는 outbox·버전 순서, 이메일 변경 정리,
계정 삭제, 재시작 가능한 backfill은 [runtime 멤버십 계약](packages/openapi/README.md#subscriber-membership-reconciliation)을 참고하세요.

패키지 root에서는 더 이상 생성 SDK를 `rawSdk` namespace로 export하지 않습니다.
이 namespace가 bundler로 하여금 모든 생성 endpoint를 유지하게 했기 때문입니다.
Raw SDK의 요청 생성·네트워크 오류에는 `request`나 `response`가 없을 수 있으므로
`result.response?.status`처럼 존재 여부를 확인하세요.
개별 생성 함수는 `@listmonk-ops/openapi/sdk`에서 import하세요.
`createListmonkClient()`는 전체 client를 위한 편의 entrypoint로 계속 제공됩니다.
구독자 페이지네이션에서 명시적 빈 페이지와 불완전한 응답을 구분해야 한다면
`client.subscriber.listRaw()`를 사용하세요. 표준 list 정규화가 기본값을 채우기 전에
원본 `results`와 `total` 필드를 유지합니다.

A/B 테스트, segment drift, template registry 저장소는 버전이 지정된 JSON,
atomic 교체, 프로세스 간 쓰기 잠금을 사용합니다. 따라서 CLI와 MCP 프로세스가
같은 로컬 상태를 공유해도 동시 업데이트를 잃지 않으며, 잘못되었거나 더 최신인
스키마는 덮어쓰지 않고 거부합니다.

공용 MCP Operation 감사 이벤트도 같은 atomic 저장 방식을 사용합니다. 요청 입력,
출력, 자격 증명, 원격 오류 텍스트는 저장하지 않고 실행 메타데이터만 보관합니다.
공개 자동화 결과에도 같은 경계를 적용합니다. Webhook 전송 실패는 제한된 오류
코드로 투영하고, 구독자 bulk/hygiene 및 template registry 실패에서는 원격 오류
텍스트를 제거합니다(hygiene은 `failedSubscribers`를 집계하고 실패한 효과마다
`http_<status>`, `request_failed`, `negative_acknowledgement` 코드로만
요약합니다). Hygiene sample은 마스킹된 이메일만 유지하고 구독자 ID는
노출하지 않습니다.

## 워크스페이스 명령어

저장소 루트에서 실행:

```bash
# CLI
bun run cli -- status
bun run cli -- campaigns list
bun run cli -- ops digest --hours 24

# OpenAPI 패키지
bun run api generate
bun run api test

# MCP 패키지
bun run mcp dev
bun run mcp test:e2e
```

## CLI 출력 모드

CLI는 전역 `--format` 플래그를 통해 stdout과 stderr 간 출력 라우팅을
제어합니다:

- `--format human` (기본): 사람이 읽을 수 있는 메시지와 데이터를 stdout에 출력.
- `--format json`: pretty-printed JSON 데이터를 stdout에, 사람 메시지를 stderr에.
- `--format ndjson`: 단일 라인 JSON을 stdout에, 사람 메시지를 stderr에.
- `--format quiet`: 데이터를 stdout에, 모든 사람 메시지 억제.

```bash
listmonk-cli campaigns list --format json | jq .
listmonk-cli subscribers list --format ndjson
listmonk-cli ops guard --campaign-id 1 --format quiet --confirm
```

기계 처리용 출력 모드에서는 CLI 배너를 출력하지 않습니다. 전체 작업 카탈로그처럼
큰 JSON 결과도 정상 종료 전에 stdout으로 끝까지 출력합니다. 리소스 `list`
명령은 결과가 없어도 `[]` 배열을 출력하며, NDJSON은 결과 하나를 JSON 한 줄로
출력합니다. 실패 시 0이 아닌 종료 코드와 함께 stderr에 길이를 제한한
`{ "error": { "code": "cli_error", "message": "..." } }` 진단을 출력하며
런타임 스택이나 소스 코드를 덧붙이지 않습니다. JSON 모드는 부가 진단을 모아
명령 완료 시 같은 stderr 문서의 `diagnostics`에 포함합니다(최대 20개, 각
1,024자). NDJSON은 각 진단을 `{"diagnostic":{"level":"info","message":"..."}}`
형태로 stderr에 즉시 출력하므로 줄 단위로 파싱하세요. 성공·정보·경고·오류의
의미를 각각 유지하며 임의 객체의 상세 값은 제외합니다. quiet 모드는 부가 진단을
생략합니다. 명령 실행 중 도메인 코드나 의존성이 console로 출력하는 내용은
stdout 대신 info 진단으로 수집합니다. 장기 실행 sequence/webhook 워커는
NDJSON·human·quiet 모드를 지원하고
진단을 버퍼링하는 JSON 모드는 거부합니다. 결과를 파싱할 때 stderr를 stdout에
합치지 마세요. 명시적인 도움말·버전·셸 자동완성 요청은 텍스트 형식을 유지합니다.
대화형 입력과 `ops digest --markdown-only`는 `--format human`이 필요합니다.

### 캠페인 발송 검토 패키지 (무발송)

스냅샷 경로는 Listmonk에서 무엇이든 읽기 전에 먼저 확인합니다. 경로에 아무것도(심볼릭 링크 포함) 없어야 하고 상위 디렉터리가 존재하며 쓰기 가능해야 하므로, 사용할 수 없는 경로는 검토를 마친 뒤가 아니라 즉시 실패합니다. 검토 결과는 스냅샷을 저장하기 전에 출력하므로, 저장할 때에만 드러나는 실패(예: 검토 중 그 경로에 파일이 생긴 경우)가 나도 검토 결과는 출력된 뒤 0이 아닌 코드로 종료합니다. 스냅샷은 대상과 같은 파일시스템의 비공개 임시 위치에 완성해 디스크에 기록(fsync)한 뒤 원자적으로 게시하며 기존 파일/심볼릭 링크를 덮어쓰지 않습니다. 쓰기 실패 시 대상 파일을 남기지 않으며 하드 링크 미지원 파일시스템에서는 실패로 처리합니다. 스냅샷은 덮어쓰지 않으므로 비교 후 갱신한 스냅샷은 새 경로에 저장하세요.

```bash
listmonk-cli ops campaign-review --campaign-id 42 --snapshot-output review-42.json
listmonk-cli ops campaign-review --campaign-id 42 --compare review-42.json
listmonk-cli ops campaign-review --campaign-id 42 --compare review-42.json --snapshot-output review-42-next.json
```

MCP 도구는 `listmonk_ops_campaign_review`입니다. `campaign_id`, 선택적인
`max_audience`(기본 200000), 이전 결과의 `snapshot` 객체인 `previous_snapshot`을
받습니다. CLI와 MCP는 버전이 있는 스냅샷, 렌더링 미리보기, 기존 preflight 검사,
대상 인원 추정치와 `comparison.changed_fields` / `comparison.messages` 변경 설명을
동일하게 반환합니다. CLI는 소유자만 읽고 쓸 수 있는 **새** 스냅샷 JSON 파일을
만들며 기존 파일은 덮어쓰지 않습니다. `--compare`는 전체 결과가 아닌 스냅샷
JSON만 받으며 최대 256 KiB입니다. MCP는 로컬 경로를 읽거나 저장하지 않으므로
스냅샷 객체를 직접 보관하여 다시 전달하세요.

검토 자료일 뿐 **발송 승인이나 원자적 발송 보장**이 아닙니다. 실제/테스트 발송,
링크 접속, 예약/상태 변경, 레지스트리 쓰기, 구독자 내보내기는 하지 않습니다.
다만 Listmonk 내부에서 쓰기가 한 가지 일어납니다. Listmonk는 링크 추적 코드로
미리보기를 렌더링하므로 아직 캐시하지 않은 추적 링크를 `links` 테이블에
upsert(`INSERT … ON CONFLICT (url) DO UPDATE`)합니다. `privacy.disable_tracking`이
켜져 있으면 등록하지 않습니다. 이 쓰기는 멱등이며 `ops preflight`와
`campaigns preview`도 같은 방식으로 렌더링하므로 검토는 계속 읽기 전용으로
표시됩니다.

최대 100개 대상 리스트와 미리보기 1개(최대 2,000,000자), 참조 템플릿만 읽습니다.
마지막에 캠페인 리비전을 다시 읽어 변경이 감지되면 거부합니다. 미리보기 실패는
실패 검사와 null 미리보기로 반환합니다. `updated_at` 누락, 캠페인/리스트 읽기
실패, 상한 초과는 작업 실패입니다. Listmonk에서 삭제된 대상 리스트는 캠페인에
ID가 null인 채 이름만 남습니다. 검토는 `ops preflight`처럼 이 항목을 건너뛰고,
리스트 이름을 담은 `review_deleted_list` 경고와 `review_audience_incomplete`
경고를 추가합니다. 인원 추정치는 아직 존재하는 리스트만 포함하기 때문입니다.
명령 성공 자체가 preflight 통과라는 뜻은 아니므로 `preflight.summary`를
확인하세요.

스냅샷에는 발신자·제목·예약·캠페인 리비전·리스트 인원과 본문/미리보기/템플릿의
SHA-256 지문이 포함됩니다. 누락/상한 초과 메타데이터는 알 수 없다는 뜻의 null이며,
예약 null도 예약이 없었다는 증거는 아닙니다. 비교는 캠페인 ID와 **존재하는 UUID**가
모두 일치해야 합니다. 인원은 리스트별 인원의 합계로 중복 제거나 실제 발송 가능
필터를 적용하지 않습니다. 템플릿 리비전/본문은 API가 반환하는 경우에만 포함하고
로컬 레지스트리를 사용하지 않습니다. 각 조회는 트랜잭션이 아니며 리스트 구성원이나
템플릿 변경이 캠페인 `updated_at`에 반영되지 않을 수 있습니다.

미리보기는 **JSON 안의 신뢰할 수 없는 HTML 문자열**입니다. 개인화된 내용과
추적/제어 URL을 포함할 수 있으므로 결과와 스냅샷은 비공개로 보관하세요. 격리 없이
활성 HTML 페이지에 삽입하거나 리소스를 불러오지 마세요. HTML 보고서나 자동 브라우저
미리보기를 생성하지 않습니다. 미리보기 구독자 기준이며 모든 수신자를 대표하지
않습니다. 별도 승인된 발송 전 재검토하고 `snapshot.fields.updated_at`을 기존
`expected_updated_at`(CLI `--expected-updated-at`) 가드로 전달하세요. 이 가드는
경합 창을 줄일 뿐 콘텐츠·템플릿·대상을 원자적으로 고정하지 않습니다.

### 시퀀스 무발송 시뮬레이터

목록 항목의 ID/상태가 없거나 지원하지 않는 상태이면 동의/취소로 추정하지 않고 `unknown`으로 남깁니다. 명확한 전역 차단은 취소로 판단합니다.

```bash
# 오프라인: 인증·네트워크·저장소·DB 초기화 없이 실행
listmonk-cli sequences simulate --at 2026-01-01T00:00:00Z \
  --steps '[{"id":"wait","type":"wait","duration_seconds":60},{"id":"send","type":"send","template_id":3}]' \
  --subscriber '{"status":"enabled","lists":[]}'
# 저장된 정의(파일 또는 Postgres)를 새로운 가상 등록 기준으로 설명
listmonk-cli sequences simulate --id <sequence-uuid> --at 2026-01-01T00:00:00Z \
  --context '{"plan":"pro"}' --subscriber '{"status":"enabled","lists":[]}'
# 실제 등록의 고정 리비전과 저장된 context 사용 (덮어쓰기 불가)
listmonk-cli sequences simulate --id <sequence-uuid> --enrollment-id <enrollment-uuid> \
  --at 2026-01-01T00:00:00Z
```

MCP `listmonk_sequences_simulate`도 같은 입력/결과를 사용합니다. `id`와 `steps` 중
하나, 시간대가 포함된 필수 `at`, 선택적인 `enrollment_id`, `context`, `subscriber`,
`list_policies`, `max_steps`(기본 100, 최대 500)를 받습니다. 단계는 `sequences create`
문법입니다. `enrollment_id`에는 `id`가 필요하고 context 재정의를 허용하지 않습니다.
등록은 생성하지 않습니다. 정의/등록 참조는 두 백엔드 모두 지원합니다.
`LISTMONK_OPS_SEQUENCE_DATABASE_URL`을 쓰면 런타임 저장소(스키마 초기화와 advisory
lock 수행)를 **절대** 열지 않고, 연결 하나로 `REPEATABLE READ, READ ONLY` 트랜잭션
하나를 엽니다(statement 5초 / lock 1초 타임아웃, 전체 기한 30초). `listmonk_ops` 테이블과 저장된
스키마 버전을 확인한 뒤 기본 키로 `definition`(`enrollment_id`가 있으면 `enrollment`)
jsonb 문서만 조회하며, 4 MiB를 넘는 문서는 SQL 단계에서 거부합니다. 문서를 런타임
저장소와 똑같이 해석하므로 같은 데이터라면 파일 백엔드와 결과가 같습니다. DDL,
마이그레이션, advisory·행 잠금, 행 쓰기를 실행하지 않습니다(일반 `SELECT`의
`ACCESS SHARE` 테이블 잠금은 발생). 스키마 누락(`schema_missing`), 구버전
(`schema_outdated`), 신버전(`schema_unsupported`)과 연결·인증·타임아웃·권한 실패
(`postgres_unreachable`, `postgres_auth_failed`, `postgres_timeout`,
`postgres_permission_denied` 등)는 정제된 코드만 담아 거부하며 연결 문자열이나 서버
오류 문구는 포함하지 않습니다. `ops health`용 권장 읽기 전용 역할(`listmonk_ops`
USAGE, 테이블 SELECT)로 충분하며, 컬럼 단위 health 전용 권한을 쓰는 경우에는
`listmonk_ops.sequence_definitions`의 `SELECT (definition)`도 필요합니다. 명시적인 `steps` 스냅샷은 어느 백엔드에도
접근하지 않습니다. 기존 `sequences get`은 본문이
아닌 지문을 반환하므로 실행 단계로 사용할 수 없습니다. 원본 단계 정의를 보관하세요.

엔진이 실제 지원하는 `condition`(`equals`, `not_equals`, `exists`), `wait`,
`wait_until`, `send`, `stop`을 설명합니다. 조건은 구독자 속성이나 send의 data가 아닌
**등록 context만** 평가합니다. 상대 대기는 단계 실행 시점부터, 절대 대기는 현재 가상
시점과 지정 시각 중 늦은 값부터 계산합니다. 타임라인은 고정 스냅샷을 전제로 한
**가상 최초 실행 가능 경로**이며 실제 worker 일정이나 배송 예측이 아닙니다.
**첫 발송 경계에서 중단**하고 이후 성공·재시도·렌더링·공급자 수락·receipt를
추측하지 않습니다. `snapshot_cancelled`는 새 발송의 스냅샷 정책상 취소될 것이라는
설명일 뿐 실제 등록을 취소했다는 뜻이 아닙니다. 기존 등록의 send에서는 accepted/
pending/unknown receipt가 새 동의 검사보다 우선할 수 있어 `unknown`으로 중단합니다.
정의 일시정지·종료/불명확 등록·유효 lease·아직 도래하지 않은 실행도 claim 없이
설명합니다. 저장된 참조는 백엔드와 관계없이 `revision`과 `current_revision`을 보고하고
등록을 지정하면 `revision_changed`도 보고합니다. 오프라인 `steps` 스냅샷의 리비전 정보는 null입니다.

구독자 입력은 `status`와 `lists`(`id`, `subscription_status`)만 필요하며 이메일이나
개인 속성은 넣지 마세요. 상태 값은 대소문자를 구분하지 않으며, 같은 리스트 `id`가
두 번 나오는 스냅샷은 거부합니다. 누락 상태는 알 수 없음으로 처리합니다. 동의 범위의 모든
리스트가 허용해야 하며 unconfirmed에는 `list_policies`의
`{ "id": 7, "optin": "single" }` 또는 `"double"`이 필요합니다. 정책 누락은 unknown이고,
동의 범위가 없는 기존 send는 엔진의 기존 정책을 따릅니다. 스냅샷은 제공된 자료이지
실시간 구독자 상태를 검증한 결과가 아닙니다. context 값·구독자 식별자·메일 내용은
반환하지 않습니다. Listmonk 조회·발송·claim·receipt/시퀀스 저장·구독자 내보내기는
하지 않지만 공통 어댑터 감사 로그는 기록될 수 있습니다. 입력과 선택한 스냅샷은 각각
256 KiB·깊이 32·JSON 노드 10,000개·정의/경로 단계 500개로 제한하고 미지원 단계나
잘못된 분기 구조는 거부합니다.

### 공용 연결 프로필

CLI와 MCP는 같은 버전 관리 형식의 설정 파일을 읽으며 기본 경로는
`~/.listmonk-ops/config.json`입니다. 비밀값 대신 환경변수나 파일 참조를 저장하세요.

```json
{
  "schemaVersion": 1,
  "defaultProfile": "local",
  "profiles": {
    "local": {
      "baseUrl": "http://localhost:9000/api",
      "username": "api-admin",
      "tokenEnv": "LOCAL_LISTMONK_TOKEN"
    },
    "production": {
      "baseUrl": "https://newsletter.example.com/api",
      "username": "ops",
      "tokenFile": "tokens/production"
    }
  }
}
```

```bash
listmonk-cli --profile production config show --format json
listmonk-cli --profile production status --check --format json
listmonk-mcp --stdio --profile production
```

다른 파일은 `--config /absolute/path/profiles.json` 또는 `LISTMONK_OPS_CONFIG`로
지정합니다. 프로필 선택 우선순위는 `--profile`, `LISTMONK_OPS_PROFILE`, 파일의
`defaultProfile` 순서입니다. 선택된 프로필은 자체 URL·사용자명·자격 증명 참조를
사용하며 기존 `LISTMONK_API_URL`, `LISTMONK_USERNAME`, `LISTMONK_API_TOKEN`,
`LISTMONK_PASSWORD` 값을 섞어 사용하지 않습니다. 명시적인 `--listmonk-url`,
`--listmonk-username`, `--token-file` 인수는 프로필보다 우선합니다.
MCP의 기존 인라인 토큰·비밀번호 인수도 유지됩니다. 프로필을 선택하지 않으면
기존 환경변수와 기본값을 사용하며, `LISTMONK_API_TOKEN_FILE`이 인라인 토큰보다
우선합니다.

독립 실행형 CLI 바이너리를 포함한 두 실행 파일 모두 Bun을 통해 현재 작업
디렉터리의 `.env` 파일을 읽으며, 프로세스 환경에 이미 설정된 변수가 우선합니다.
이 `.env`는 신뢰하는 설정으로만 취급하세요. `.env`는 다른 설정 파일이나
프로필(`LISTMONK_OPS_CONFIG`, `LISTMONK_OPS_PROFILE`), API URL, 자격 증명 출처,
상태 저장 위치를 바꿀 수 있으므로, 방금 복제한 저장소처럼 신뢰할 수 없는
디렉터리에서 실행하면 토큰이 의도하지 않은 서버로 전송될 수 있습니다. CLI와 MCP
서버는 신뢰하는 디렉터리에서만 실행하세요. 독립 실행형 바이너리는 `bunfig.toml`을
읽지 않습니다. npm 패키지는 사용자의 `bun` 런타임으로 실행되므로 작업 디렉터리의
`bunfig.toml`도 적용되며, 여기에는 코드를 실행하는 `preload` 스크립트가
포함됩니다.

`config show`와 MCP `listmonk_config`는 선택한 프로필, 사용 가능한 프로필 이름,
필드별 설정 출처, 토큰 참조 위치, 기본 상태 저장 경로를 반환합니다. 토큰 값은
읽거나 반환하지 않습니다. 프로필의 상대 `tokenFile`·`dataDirectory`는 설정 파일
디렉터리를 기준으로, `--token-file`은 실행 디렉터리를 기준으로 해석합니다.
상대 `LISTMONK_API_TOKEN_FILE`은 홈 디렉터리를 기준으로 하며 `~/`도 지원합니다.
프로필에는 `tokenEnv`와 `tokenFile` 중 하나만 지정하세요. 토큰 파일은 16 KiB
이하의 일반 UTF-8 파일이어야 하며 비어 있지 않은 토큰 하나를 담습니다.
마지막 줄바꿈은 허용합니다. 파일 권한은 `0600`처럼 비공개로 설정하세요.

토큰 파일을 원자적으로 교체하면 다음 CLI 명령 또는 MCP 도구 호출부터 새 값을
읽습니다. 실행 중인 명령·도구 호출은 시작할 때 읽은 자격 증명을 유지하므로,
장기 실행 워커의 토큰을 바꾸려면 워커를 재시작하세요. 교체한 파일이 없거나
유효하지 않으면 기존 토큰을 재사용하지 않고 다음 호출이 실패하며, `status`와
`listmonk_status`는 이를 `listmonk.credential_error`로 보고합니다.
프로필 설정 파일의 변경은 새 CLI 실행 또는 MCP 프로세스 재시작 시 적용됩니다.

프로필별 기본 상태 저장 경로는 `~/.listmonk-ops/profiles/<name>-<identity>/`로
분리됩니다. 식별자는 설정 파일 경로·프로필·대상 URL·사용자명을 반영하며 토큰은
포함하지 않습니다. 기존 상태는 자동 복사하지 않습니다. 프로필의
`dataDirectory`로 경로를 직접 지정할 수 있습니다. 프로필 없이 실행할 때는
`LISTMONK_OPS_DATA_DIR`을 기본 상태 루트로 사용하며, 미지정 시 기존
`~/.listmonk-ops`를 유지합니다. 개별 저장소 경로 환경변수와 Postgres 런타임 DB
설정은 이 기본값보다 우선하므로 환경 전환 시 해당 설정도 확인하세요.

## CLI 바이너리 설치 (GitHub Release + curl)

사전 빌드 릴리즈는 Linux x64/arm64와 Apple silicon macOS(arm64)를 지원합니다.
Intel Mac은 지원하지 않습니다.

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash
```

버전 고정 설치:

```bash
curl -fsSL https://raw.githubusercontent.com/imjlk/listmonk-ops/main/scripts/install-listmonk-cli.sh | bash -s -- --version <version>
```

`<version>`을 실제 게시된 CLI 버전(예: `0.21.0`)으로 바꾸세요. `--version`을 생략하면 최신 릴리즈가 설치됩니다.


설치 전에 스크립트가 릴리즈의 `checksums.txt`를 내려받아 `sha256sum` 또는
`shasum -a 256`으로 아카이브의 SHA-256 다이제스트를 비교합니다.
`checksums.txt`가 없거나, 아카이브 항목이 없거나, 값이 일치하지 않거나, 두 도구가
모두 없으면 아무것도 설치하지 않습니다. 모든 CLI 릴리즈가 `checksums.txt`를
게시하므로 검증을 건너뛰는 옵션은 없습니다.

## MCP 런타임 Endpoint 오버라이드

`listmonk-mcp`는 런타임 플래그를 지원하므로 로컬 Docker Listmonk 없이도 실행할 수 있습니다.
npm 패키지로 설치해도 실행 시점에는 `bun`이 필요합니다.

```bash
MCP_HTTP_AUTH_TOKEN=<별도의-무작위-bearer-token> \
MCP_HTTP_ALLOWED_HOSTS=mcp.example.com \
MCP_HTTP_ALLOWED_ORIGINS=https://mcp.example.com \
listmonk-mcp \
  --listmonk-url https://listmonk.example.com/api \
  --listmonk-username api-admin \
  --listmonk-api-token <token> \
  --host 0.0.0.0 \
  --port 3000
```

명령 기반 MCP 클라이언트에서는 `listmonk-mcp --stdio`를 사용합니다. stdio
모드의 stdout에는 JSON-RPC 메시지만 출력하며, 의존성 로그와 A/B 통계 진단을
포함한 console 출력은 stderr로 보냅니다. 기본
HTTP 런타임은 기존 REST 엔드포인트를 유지하면서 `/mcp`에서 표준
Streamable HTTP MCP를 제공합니다. 로컬 HTTP는 추가 설정 없이 계속 동작합니다.
loopback 외부에 바인딩하려면 별도의 MCP Bearer token, 허용 Host, 브라우저
Origin을 모두 명시해야 합니다. 외부에 HTTP를 노출할 때는 TLS reverse proxy를
사용하세요.

`listmonk-mcp`는 처음 실행할 때나 설정된 토큰 파일이 없을 때처럼 사용할 수
있는 Listmonk API 자격 증명이 없어도 시작하며, stderr에 경고를 출력합니다.
이때 `listmonk_status`는 설정 안내 `next_actions`를 반환하고, 설정된 토큰
파일을 읽을 수 없으면 `listmonk.credential_error`도 함께 반환합니다.
Listmonk를 호출하지 않는 도구는 계속 동작합니다. `listmonk_config` 같은
discovery 도구, operation 카탈로그, `listmonk_ops_health`, outbound webhook
도구, `listmonk_sequences_simulate`, 로컬 transactional 기록 도구가 여기에
해당합니다. 그 밖의 도구는 Listmonk에 요청을 보내기 전에 실패하며, 오류
메시지에서 설정할 항목을 안내합니다. 토큰 파일은 호출할 때마다 다시 읽으므로
파일을 만들거나 고치면 재시작할 필요가 없지만, 환경 변수를 바꾸면 서버를
재시작해야 합니다. 잘못된 Listmonk URL, 사용자 이름, 프로필은 여전히 시작을
중단시킵니다.

`/mcp`와 legacy `/tools/list`, `/tools/call` 엔드포인트는 요청 본문을 최대 약
16 MiB까지 읽습니다. 가장 큰 미디어 업로드(디코딩 기준 10 MiB, base64로
전송)를 처리할 수 있는 크기입니다. JSON-RPC 배치는 최대 100개 메시지까지
허용합니다. 더 큰 본문은 버퍼링하기 전에 `413 Payload Too Large`로(legacy
엔드포인트는 짧은 JSON `error`와 함께), 더 큰 배치는 `400`으로 거부합니다.

`MCP_HTTP_AUTH_TOKEN`을 설정하면 인증은 기본 거부(default-deny)로 동작합니다.
`/mcp`, `/tools/list`, `/tools/call`, 알 수 없는 경로를 포함한 모든 요청은
`Authorization: Bearer <MCP_HTTP_AUTH_TOKEN>`을 보내야 합니다. `/`와
`/health`에 대한 `GET` 및 `HEAD` 요청과 CORS preflight `OPTIONS` 요청만
예외이며, 이 요청들은 Listmonk 데이터를 노출하지 않습니다. 경로는 라우터와
똑같이 percent-decoding한 뒤 검사하므로 `/%6Dcp` 같은 인코딩된 변형에도 token이
필요합니다.

`--port`와 `MCP_SERVER_PORT`는 1부터 65535 사이의 10진수 정수여야 합니다. 잘못된
값이면 포트 3000으로 대체하지 않고 시작을 중단하며, stdio는 `MCP_SERVER_PORT`를
무시합니다. 알 수 없는 옵션이나 잘못된 값은 런타임 스택 없이 `--help`를
안내하는 짧은 오류와 함께 종료 코드 1로 종료합니다. JSON이 잘못되었거나
`/tools/call` params가 유효하지 않은 legacy REST 요청은 짧은 JSON `error`
메시지와 함께 `400`을 반환합니다.

## Sampo 체인지셋 + npm OIDC 배포

이 레포는 Sampo로 릴리즈 계획/체인지로그를 관리하고, `main` 머지 후 npm 자동 배포를 수행합니다.

```bash
# 1) 기능 PR에서 체인지셋 추가
bun run release:add

# 2) 릴리즈 영향도 검증 (dry-run)
bun run release:plan

# 3) (옵션: 로컬) 버전/체인지로그 반영
bun run release:apply

# 4) (옵션: 로컬) npm 퍼블리시
bun run release:publish
```

PR이 `main`에 머지되고 해당 CI가 성공하면
`.github/workflows/sampo-release-publish.yml`이 실행됩니다.

1. 대기 중인 changeset이 있으면 패키지 버전·체인지로그·Bun 잠금 파일을 갱신한
   릴리스 PR을 만들거나 업데이트합니다. 같은 워크플로가 이어서 그 릴리스
   커밋에서 전체 CI 작업을 실행하고 체크를 PR에 게시합니다. 기본
   `GITHUB_TOKEN`으로 만든 PR은 `pull_request` CI를 신뢰성 있게 시작하지
   않기 때문입니다. 릴리스 PR의 직접 `CI` 체크는 `action_required` 또는
   `UNSTABLE`로 보일 수 있으며, 이는 예상된 동작이고 통과 기준이
   아닙니다. 통과해야 하는 체크는 릴리스 커밋의 `build-and-test`와
   `local-stack-smoke`이며, `verify-release-pr` /
   `report-release-pr-ci`가 그 커밋에 게시합니다. 일반 `pull_request` CI가
   돌도록 PAT나 GitHub App 토큰을 쓰는 것은 저장소 소유자의 선택이며,
   이 저장소에는 설정되어 있지 않습니다.
2. 릴리스 PR이 머지되면 워크스페이스 빌드·검사·테스트를 거쳐
   npm trusted publishing(OIDC)으로 패키지를 배포합니다.
3. 배포 성공 후 태그를 만들고 별도의 네이티브 CLI 릴리스 워크플로를 실행합니다.
   일반 PR에서도 네이티브 CLI 계약 테스트를 실행합니다.

릴리스 액션은 잠금 파일 갱신이 실패하면 릴리스를 중단합니다.
CI·배포·네이티브 CLI 빌드는 모두 Bun 1.4.2를 사용합니다.

CI 가드:
- 릴리즈 대상 패키지(`apps/cli`, `packages/openapi`, `packages/operations`, `packages/automation`, `packages/common`, `packages/abtest`, `packages/mcp`) 변경 PR에는 `.sampo/changesets/*.md`가 반드시 포함되어야 함
- 워크플로우: `.github/workflows/sampo-changeset-check.yml`
- 릴리즈 대상 패키지를 건드리는 Renovate PR에는 `.github/workflows/renovate-changeset.yml`가 bot-generated changeset을 추가함

npm Trusted Publishing 사전 설정(1회 필요):
- Provider: GitHub Actions
- Repository: `imjlk/listmonk-ops`
- Workflow file: `.github/workflows/sampo-release-publish.yml`

릴리스 워크플로의 수동 실행(`workflow_dispatch`)은 `main`에서만 동작하며,
다른 브랜치나 태그에서 실행하면 모든 작업을 건너뜁니다. 워크플로가 Sampo의
릴리스 브랜치를 `main`으로 고정하므로, 수동 실행이 다른 브랜치를 배포하지
못하게 막는 것은 이 ref 조건입니다.

권장 소유자 조치(이 저장소에는 설정되어 있지 않음): `main`만 배포할 수 있는
보호된 GitHub environment를 만들고, 배포 작업의 `environment:`로 지정한 뒤,
npm trusted publisher 설정에 같은 environment 이름을 입력하세요. 워크플로와
npm 설정은 함께 바꿔야 합니다. npm에 environment를 지정하면 그 environment가
없는 실행의 OIDC 토큰은 거부됩니다.

## 디펜던시 자동화

이 저장소는 npm/Bun/GitHub Actions 업데이트에 Renovate를 사용합니다.

- 설정 파일: `renovate.json`
- 스케줄: `Asia/Seoul` 기준 매월 첫째/셋째 월요일 오전 (격주 근사)
- 자동 머지: required checks 통과 후 npm/Bun의 patch/pin/digest 업데이트와 lockfile maintenance만 허용
- GitHub Actions 업데이트는 자동 머지하지 않습니다. 메인테이너가 하나씩 검토하며, Renovate는 새 액션 릴리스가 최소 7일 지난 뒤에 제안합니다(`minimumReleaseAge`). 뒤의 `packageRules`가 앞의 규칙을 덮어쓰므로 `renovate.json`에서 이 `github-actions` 규칙은 자동 머지 규칙들보다 뒤에 두어야 합니다.
- `gunshi`와 `@gunshi/plugin-completion` 업데이트는 dependency dashboard approval이 필요하며 CLI 계약·바이너리·패키지 크기 검증을 통과해야 함
- 주간 비차단 `Dependency audit` 워크플로가 일정(및 `workflow_dispatch`)으로 `bun audit --audit-level=high`를 실행합니다. pull request나 required check가 아닙니다.

`.github/workflows`의 GitHub Actions는 커밋 SHA로 고정되어 있습니다. `renovate.json`은 이미 `github-actions` 매니저에 `pinDigests: true`를 두고 있어 이 핀을 갱신할 수 있습니다.

## 운영 베이스라인

지속 운영을 위해 아래 검증 루프를 기본으로 유지하세요.

```bash
# TypeScript 7 + ttsc 린트/타입 검사
bun run check

# 전체 워크스페이스 빌드
bun run build

# 패키지 테스트
bun run test

# 통합/E2E 테스트 (로컬 스택 필요)
bun run test:e2e

# 로컬 스택 퀵 스모크 (읽기 위주)
bun run ops:smoke

# 풀 스모크 (생성/분석 흐름 포함)
bun run ops:smoke:full
```

[Template 릴리스 가이드](docs/template-release_ko.md)는 manifest에서 typed sender까지
전체 흐름(`templates check`, 이 로컬 테스트, `reconcile`, `resolve`,
`defineTransactionalTemplate`)을 보여 줍니다.

배포 전에 transactional template 하나를 샘플 데이터로 확인합니다(로컬 스택 전용):

```bash
bun run test:tx-template --manifest-file templates.json --name Welcome \
  --fixture sample.json
```

```json
{"data":{"name":"Sam"},"expect":{"subject":"Welcome","html_contains":"Hello Sam"}}
```

이 명령은 manifest에서 `tx` 항목 하나(inline `body` / `body_source`, 또는
`templates reconcile`처럼 manifest 기준 상대 경로의 `body_file` / `body_source_file`)를
골라 고유한 이름의 임시 복사본을
만들고, 반환된 template ID로 생성된 `@example.test` 주소에 external mode로 보낸 뒤
Mailpit이 받은 메시지의 제목과 선택적 `html_contains` / `text_contains` 문자열(문자열
또는 목록)을 확인합니다. 쓰기 전에 `LISTMONK_API_URL`과 `MAILPIT_API_URL`이 loopback인지,
활성화된 모든 Listmonk SMTP 서버가 로컬 Mailpit 경로(`./setup-smtp.sh`가 설정하는
`mailpit:1025`)인지 확인합니다. 원격 override는 받지 않으며 수신자 옵션도 없습니다.
종료 코드: 0 통과, 1 설정·요청 오류, 3 `--timeout-ms`(기본 15000) 안에 메일 없음,
4 한 번의 발송에 메시지가 둘 이상, 5 내용 불일치, 6 정리 실패, 130 / 143 SIGINT /
SIGTERM으로 중단. 실패 메시지는 어떤
검사가 실패했는지만 알려 주며 메시지나 fixture 값은 출력하지 않습니다. 임시
template과 받은 메일은 끝나면 삭제하며, Ctrl-C나 SIGTERM으로 중단해도 삭제합니다(두 번째
시그널은 정리 없이 바로 종료). 통과한 메시지를 눈으로 확인하려면
`--keep-mail`을 주면 메일을 남기고 Mailpit 링크를 출력합니다.

스모크 스크립트 정보:
- 파일: `scripts/ops-smoke.sh`
- `LISTMONK_OPS_SMOKE_MODE=quick|full` 모드 지원
- 모든 CLI 단계를 새로 생성한 빈 프로필 설정, 비운 `LISTMONK_OPS_PROFILE`과
  `LISTMONK_API_TOKEN_FILE`, 임시 상태 디렉터리로 실행하므로 셸의
  `defaultProfile`, `LISTMONK_OPS_CONFIG`, 저장소별 경로, 런타임 데이터베이스 URL이
  대상을 바꾸지 못함
- 첫 요청 전에 `listmonk-cli config show`로 실제 대상을 확인하고 `localhost`,
  `127.0.0.1`, `[::1]`이 아니면 거부. 명시적으로 승인된 대상에만
  `LISTMONK_OPS_SMOKE_ALLOW_REMOTE=1`을 설정 (원격 실행에는 `LISTMONK_API_TOKEN` 필요)
- 로컬 대상이면 항상 `bun run stack:bootstrap-auth`를 실행해 `LISTMONK_API_TOKEN`
  또는 캐시된 토큰 파일을 검증하고, 둘 다 만료되었으면(예: `docker compose down -v`
  이후) 관리용 테스트 사용자를 다시 프로비저닝
- 풀 모드는 실행이 중단되어도 직접 만든 구독자, 템플릿, A/B 테스트를 삭제. 픽스처
  이름은 실행마다 고유하므로 동시 실행끼리 픽스처를 공유하거나 서로 삭제하지 않지만,
  각 실행에 별도의 `LISTMONK_OPS_SMOKE_LOG_DIR`를 지정하지 않으면 단계 로그와
  리포트는 공유됨
- JSON 리포트 경로: `${LISTMONK_OPS_SMOKE_REPORT:-/tmp/listmonk-ops-smoke/report.json}`,
  작업 감사 로그: `${LISTMONK_OPS_SMOKE_LOG_DIR:-/tmp/listmonk-ops-smoke}`의
  `operation-audit.json`

MCP E2E(`bun run test:e2e`)도 CLI/MCP 하위 프로세스에 같은 격리를 적용합니다.
하네스는 로드 시점에 실제 대상을 확인하고, 대상이 loopback이 아니면 첫 요청 전에
모든 테스트 파일을 실패시킵니다. 명시적으로 승인된 대상에만
`LISTMONK_E2E_ALLOW_REMOTE=1`을 설정하세요.

CI에서 자동 검증:
- OpenAPI 생성 결과 drift 검증
- 워크스페이스 build/test
- Docker 기반 로컬 스택 smoke

## CLI 빌드 파이프라인 (JS + 싱글 바이너리)

`apps/cli`는 Gunshi 기반이며 Bun 런타임 번들과 native standalone 바이너리를 함께 지원합니다.

```bash
# 전체 빌드
bun run --cwd apps/cli build

# 산출물
# - dist/js/index.js          (런타임 번들)
# - dist/bin/listmonk-cli     (현재 플랫폼용 싱글 바이너리)
```

추가 스크립트:

```bash
# JS 번들만 빌드
bun run --cwd apps/cli build:js

# 현재 플랫폼용 바이너리 빌드
bun run --cwd apps/cli build:bin

# 지원 전체 타겟 바이너리 빌드
bun run --cwd apps/cli build:bin:all
# - dist/bin/listmonk-cli-linux-x64
# - dist/bin/listmonk-cli-linux-arm64
# - dist/bin/listmonk-cli-darwin-arm64
```

## CLI Shell Completion

```bash
# completion 스크립트 생성
listmonk-cli complete zsh
listmonk-cli complete bash
listmonk-cli complete fish
listmonk-cli complete powershell

# 예시 (zsh)
source <(listmonk-cli complete zsh)
```

마이그레이션 호환성을 위해 기존 `completions` 표기도 deprecated alias로 유지합니다.

## 구독자 리스트

CLI는 MCP 서버와 동일한 타입드 구독자 리스트 Operation을 제공합니다.
부분 수정은 바꾸지 않은 값을 유지합니다. `lists update`는 저장된 이름과 태그를
그대로 전달하고(Listmonk 6.2는 이름을 요구하며 태그를 항상 덮어씁니다),
`campaigns update`/`campaigns schedule`은 Listmonk 캠페인 `PUT`이 미리 채우지
않는 대상 리스트, 미디어 첨부, 속성을 저장된 값으로 다시 보냅니다(리스트가
없으면 거부되고 보내지 않은 미디어는 분리됩니다). `campaigns update --media ""`로
첨부를 모두 지울 수 있으며, `campaigns:get` 권한이 없는 호출자는 `--lists`와
`--attribs`도 명시해 사전 조회 없이 전체 수정 값을 전달할 수 있습니다.
`campaigns archive`는 저장된
archive slug, 템플릿, 메타데이터를 다시 보내 보관 페이지를 토글해도 공개 링크가
유지됩니다. `campaigns:get` 권한이 없고 `campaigns:manage`만 있다면 세 값을 직접
전달해 사전 조회를 생략할 수 있습니다. `campaigns clone`은 slug가 고유하므로 보관된 원본을 복제할 때
Listmonk 자체 복제 기능과 같은 방식으로 새 archive slug를 만듭니다. 상태 전이는
Listmonk 6.2가 돌려주는 갱신된 캠페인 객체를 확인 응답으로 인정합니다.

```bash
listmonk-cli lists list --page 1 --per-page 20
listmonk-cli lists get --id 10
listmonk-cli lists create --name "Product updates" --type private --optin single
# --idempotency-key를 전달하면 애매한 재시도가 같은 캠페인을 재생합니다.
listmonk-cli lists create --name "Product updates" --idempotency-key "launch-2026-08-product-updates"
listmonk-cli lists update --id 10 --name "Product updates" --confirm
listmonk-cli lists delete --id 10 --confirm
```

campaign, subscriber, template CRUD도 CLI와 MCP에서 동일한 타입드 Operation을
사용합니다. 업로드된 media의 조회/삭제도 같은 계약을 사용합니다. Listmonk가
제공하는 범위에서 CLI에는 전체 CRUD 명령이 제공됩니다.

캠페인 필터는 `--tags news,updates`(MCP: `tags: ["news", "updates"]`)를 지원합니다. 클라이언트는 Listmonk 6.2에 맞게 반복된 `tag` 쿼리 파라미터를 전송하며, 지정한 태그를 모두 포함하는 캠페인만 반환합니다.

`--id`, `--campaign-id` 같은 ID 인수와 `--lists 10,11`, `--media` 같은 쉼표 구분
ID 목록은 양의 10진 정수만 받습니다. `12,O4`, `0x10`, `1e1`처럼 잘못된 항목은
버리거나 다른 값으로 해석하지 않고 Listmonk를 호출하기 전에 명령을 실패시키므로,
update 명령이 잘린 목록으로 기존 소속 목록을 대체하지 않습니다.

```bash
listmonk-cli campaigns list --page 1 --per-page 20
# --no-body는 본문을 생략합니다. campaigns list와 templates list에서도 사용할 수 있습니다.
listmonk-cli campaigns get --id 42 --no-body
```

캠페인과 구독자 목록은 `--order asc|desc`(MCP: `order`)로 정렬합니다.
Listmonk 6.2는 소문자 방향만 인식하고 그 밖의 값은 조용히 내림차순으로
처리하므로, 기존 대문자 `ASC`/`DESC` 표기도 계속 받되 소문자로 변환해
전송합니다.

```bash
listmonk-cli campaigns list --page 1 --per-page 20
listmonk-cli campaigns list --order-by created_at --order asc
```
```bash
listmonk-cli campaigns create --name "Weekly update" --subject "News" \
  --from-email ops@example.com --body "<p>Hello</p>" \
  --template-id 1 --lists 10
# --idempotency-key를 전달하면 애매한 재시도가 같은 캠페인을 재생합니다.
listmonk-cli campaigns create --name "Weekly update" --subject "News" \
  --from-email ops@example.com --body "<p>Hello</p>" \
  --template-id 1 --lists 10 --idempotency-key "newsletter-2026-08-weekly"
listmonk-cli campaigns update --id 42 --subject "Updated news"
listmonk-cli campaigns delete --id 42 --confirm
listmonk-cli campaigns schedule --id 42 --send-at 2026-08-01T09:00:00Z \
  --expected-updated-at <preflight의-campaignUpdatedAt> --confirm
listmonk-cli campaigns unschedule --id 42
listmonk-cli campaigns start --id 42 --expected-updated-at <updated_at> --confirm
listmonk-cli campaigns pause --id 42 --expected-updated-at <updated_at>
listmonk-cli campaigns cancel --id 42 --expected-updated-at <updated_at> --confirm
listmonk-cli campaigns clone --id 42 --name "Copy of Weekly update"
listmonk-cli campaigns stats --id 42
listmonk-cli campaigns preview --id 42
# 수신자는 기존 구독자여야 하며, 실행할 때마다 실제 메시지를 보냅니다.
listmonk-cli campaigns test --id 42 --subscribers reviewer@example.com
# --from과 --to는 데이터베이스 시간대 기준으로 양 끝 날짜를 포함하므로
# --from 2026-08-31 --to 2026-08-31은 그날 하루 전체를 읽습니다.
listmonk-cli campaigns analytics --type views --from 2026-08-01 \
  --to 2026-08-31 --campaign-ids 42,43
listmonk-cli campaigns archive --id 42 --archive=true
# campaigns:manage 권한만 있다면 읽기를 생략하도록 아카이브 값을 모두 전달합니다.
listmonk-cli campaigns archive --id 42 --archive=true --archive-slug spring-sale \
  --archive-template-id 4 --archive-meta '{"title":"Spring sale"}'

listmonk-cli dashboard counts
listmonk-cli dashboard charts
listmonk-cli system about
listmonk-cli system logs --lines 50
# 인증 username을 포함한 자격 증명은 재귀적으로 [redacted]로 치환됩니다.
# URL 값은 scheme, host, path를 유지하지만 userinfo와 비밀 query·fragment 값
# (token, api_key, signature, access_token 등)도 [redacted]로 치환됩니다.
# 일반 문자열의 token=..., api_key=... 형태도 치환되며 다른 텍스트는 유지됩니다.
listmonk-cli settings get
# 실행할 때마다 수신자에게 실제 메시지를 보냅니다. 실제 username과 password를
# 전달하세요. Listmonk의 SMTP 테스트는 저장된 자격 증명을 대신 쓰지 않으며,
# `settings get` 결과를 복사한 서버 설정은 요청 전에 거부되고 [redacted]가
# 남아 있는 필드 이름이 표시됩니다.
listmonk-cli settings test-smtp --email reader@example.com \
  --host mailpit --port 1025
# Listmonk를 재시작합니다. 실행 중인 캠페인이 중단되고 대기 중인
# transactional 메시지가 유실되므로 먼저 실행 중인 캠페인을 확인하세요.
listmonk-cli system reload --confirm
# 일괄 파괴적 정리: 서버 측 미리보기가 없습니다.
listmonk-cli maintenance gc-subscribers --type orphan --confirm
listmonk-cli maintenance gc-unconfirmed \
  --before-date 2026-01-01T00:00:00Z --confirm
listmonk-cli maintenance gc-analytics --type views \
  --before-date 2026-01-01T00:00:00Z --confirm

listmonk-cli subscribers create --email reader@example.com --name Reader
listmonk-cli subscribers update --id 7 --status enabled
listmonk-cli subscribers delete --id 7 --confirm
listmonk-cli subscribers add-to-lists --subscriber-ids 1,2,3 --list-ids 10,20
listmonk-cli subscribers remove-from-lists --subscriber-ids 1,2 --list-ids 10 --confirm
# 멤버십을 삭제하지 않고 수신거부 기록으로 남깁니다.
listmonk-cli subscribers unsubscribe-from-lists --subscriber-ids 1,2 --list-ids 10 --confirm
listmonk-cli subscribers blocklist --subscriber-ids 1,2,3 --confirm
listmonk-cli subscribers unblocklist --subscriber-ids 1,2

# CSV를 비동기로 임포트하고 진행 상황을 확인하며 필요하면 취소합니다.
# --subscription-status는 unconfirmed, confirmed, unsubscribed 중 하나이며
# (생략하면 subscribe 모드에서 Listmonk가 unconfirmed를 사용), 기존 `pending`
# 값은 unconfirmed로 전송되는 deprecated 별칭입니다.
listmonk-cli subscribers import --mode subscribe --lists 1 \
  --subscription-status confirmed --file ./subscribers.csv --confirm
listmonk-cli subscribers export --id 7
# 실행할 때마다 실제 옵트인 메시지를 보냅니다.
listmonk-cli subscribers send-optin --id 7
listmonk-cli subscribers import-status
listmonk-cli subscribers import-logs
listmonk-cli subscribers import-stop

listmonk-cli templates create --name "Campaign HTML" --body "<p>Hello</p>"
listmonk-cli templates update --id 3 --body "<p>Updated</p>"
listmonk-cli templates delete --id 3 --confirm
listmonk-cli templates set-default --id 3
listmonk-cli templates preview --id 3
listmonk-cli templates reconcile --manifest-file ./templates.json --confirm
listmonk-cli templates reconcile --manifest-file ./templates.json \
  --no-dry-run --confirm
listmonk-cli templates check --manifest-file ./templates.json --format json
listmonk-cli templates resolve --map-file ./locales.json --format json

listmonk-cli user-roles reconcile --manifest-file ./roles.json --confirm
listmonk-cli user-roles reconcile --manifest-file ./roles.json \
  --no-dry-run --confirm

listmonk-cli media list --page 1 --per-page 20
listmonk-cli media list --page 2 --query banner
listmonk-cli media get --id 9
listmonk-cli media delete --id 9 --confirm
listmonk-cli media upload --file ./banner.png

listmonk-cli bounces list --page 1 --per-page 20
listmonk-cli bounces list --campaign-id 42 --source api \
  --order-by created_at --order desc
listmonk-cli bounces get --id 7
listmonk-cli bounces delete --id 7 --confirm
listmonk-cli bounces list-subscriber --subscriber-id 7
listmonk-cli bounces delete-subscriber --subscriber-id 7 --confirm

# 하나의 제한된 배치를 미리보기한 뒤, 정확히 그 id들만 삭제합니다.
listmonk-cli bounces prune --per-page 100 --confirm
listmonk-cli bounces prune --no-dry-run --bounce-ids 5,6,7 --confirm
```

캠페인 상태 전이는 Listmonk 6.2의 상태 규칙에 따라 클라이언트에서 검증합니다
(`draft → scheduled/running`, `running → paused/cancelled`,
`paused → running/scheduled/cancelled`, `finished`/`cancelled`는 종단 상태).
Listmonk는 `scheduled` 캠페인을 `send_at`에 직접 시작하므로 일찍 보내려면
`campaigns unschedule`로 `draft`로 되돌린 뒤 시작해야 하며, deliverability guard가 일시정지한 캠페인은 바로
취소할 수 있습니다. 구독자 일괄 작업은 ID를 청크
단위(기본 500개)로 나누며 `--dry-run`, `--max-items`,
`--continue-on-error`를 지원합니다. 미디어 업로드는 MIME 허용 목록과
10 MiB 크기 제한을 적용합니다. Listmonk 7은 이보다 낮을 수 있는 자체
`upload.max_file_size`도 적용합니다
([Listmonk 7로 업그레이드](docs/listmonk-7_ko.md#설정) 참고). 미디어 목록은
Listmonk가 서버 측에서
페이지를 나눕니다(최신순, 기본 페이지당 20개). `--page`/`--per-page`(MCP:
`page`/`per_page`, 양의 정수만 허용)로 페이지를 고르고, `--query`(MCP:
`query`)는 대소문자를 구분하지 않는 파일명 부분 일치로 거르며, MCP 결과에는
서버의 `total`, `page`, `per_page`가 담깁니다.

`subscribers update`는 부분 수정(Listmonk `PATCH`)입니다. 생략한 필드는 저장된
값을 유지하고, `--lists`/`--list-uuids`는 지정했을 때만 리스트 멤버십을 교체하며,
`--attribs`의 키는 저장된 속성에 병합됩니다. Listmonk 6.2의 구독자 API는
`list_uuids`를 받기만 하고 적용하지 않으므로, 생성·수정 전에 리스트 UUID를 리스트
ID로 변환합니다. Listmonk 6.2에는 일괄 차단 해제 엔드포인트가 없고 블록리스트
엔드포인트는 `action`을 무시한 채 항상 차단하므로, `subscribers unblocklist`는
차단된 구독자를 한 명씩 `enabled`로 되돌리고 다른 상태는 그대로 둡니다. 차단 시
모든 리스트 구독이 이미 `unsubscribed`로 바뀌었으며 차단 해제는 이를 복원하지
않으므로, 리스트 재가입은 새로운 동의를 받은 경우에만 수행하세요.

캠페인 테스트 발송(`campaigns.test`)은 저장된 캠페인에서 plain-text 대체
본문, 사용자 지정 헤더, 첨부 파일을 포함한 form을 구성한 뒤 명시적 override를
적용합니다. `--template-id`(`template_id`) override는 Listmonk 6.2가 읽는
query parameter로 전송되므로 테스트 메시지가 선택한 template으로 렌더링됩니다.

바운스 읽기는 Listmonk `/api/bounces`의 필터(`--campaign-id`,
`--source`, `--order-by`, `--order`)를 그대로 전달합니다. 해당 엔드포인트에는
구독자 필터가 없어서, 과거 API로 전달되지 않던 `subscriber_id` 인자는
공용 계약에서 제거했습니다.

`subscribers unsubscribe-from-lists`(MCP:
`listmonk_unsubscribe_subscribers_from_lists`)는 구독자가 직접 수신거부할 때와
같은 방식으로 리스트 멤버십을 끝냅니다. Listmonk는 멤버십을 삭제하지 않고
`unsubscribed` 상태로 남기므로 수신거부 기록이 유지되고, 리스트 캠페인은 해당
구독자를 건너뛰며, 이후 상태를 지정하지 않은 추가나 덮어쓰지 않는 import가 다시
구독시키지 않습니다. 누군가 특정 리스트 수신을 거부했다면 `remove-from-lists`
대신 이 명령을 사용하고, 모든 리스트의 발송을 막아야 할 때만 `blocklist`를
사용하세요. `--confirm`이 필요하며 `--dry-run`, `--max-items`,
`--continue-on-error`를 지원합니다.

대응하는 MCP 리소스 도구에는
`listmonk_get_campaigns`, `listmonk_get_campaign`,
`listmonk_create_campaign`, `listmonk_update_campaign`,
`listmonk_delete_campaign`, 프리뷰/테스트 발송 도구
`listmonk_preview_campaign`과 `listmonk_test_campaign`이며, subscriber와
template에도 같은 이름 규칙이 적용됩니다. 또한 `listmonk_get_media`, `listmonk_get_media_file`,
`listmonk_delete_media`를 제공합니다. 결과는 structured content를 제공하면서
destructive mutation의 기존 성공 텍스트도 호환성을 위해 유지합니다.
바운스 읽기 도구 `listmonk_get_bounces`와 `listmonk_get_bounce`, 단일
삭제 도구 `listmonk_delete_bounce`는 기존 이름을 유지하면서 동일한 공용
operation을 structured content로 노출합니다. `bounces.delete`는 명시적인
확인이 필요하며, Listmonk는 이미 삭제된 ID도 동일하게 성공으로 확인하기
때문에 재시도는 `bounces.list`로 검증하는 문서화된 no-op입니다.

`bounces.prune`은 확인 게이트가 없던 기존 대량
`listmonk_delete_bounces` 도구(명시적 ids 또는 `all=true`)를
미리보기-echo 계약으로 대체합니다. dry run은 제한된 선택 창(최대
100개)의 정확한 바운스 id를 보고하고, 파괴적 실행은 그 집합을
`bounce_ids`로 echo합니다. Listmonk는 없는 ID가 하나라도 포함된 대량
삭제를 거부하므로 파괴적 실행은 per-id 삭제로 발행되며, 없는 ID도
동일하게 성공으로 확인하기 때문에 echo된 반복은 아무것도 새로 삭제하지
않습니다. hygiene 미리보기와 마찬가지로 prune은 dry run에도 명시적인
확인이 필요합니다.

## 공용 Operation 탐색

인증 없이 사용하는 catalog 명령으로 CLI와 MCP가 함께 제공하는 타입드
Operation을 확인할 수 있습니다. 각 항목에는 MCP 이름, input/output schema,
safety hint와 실행 정책(`confirmationRequired`, `auditRequired`,
`dryRunSupported`)이 포함됩니다.

```bash
listmonk-cli operations
listmonk-cli operations --family campaigns
listmonk-cli specs search --query "schedule a reviewed campaign"
listmonk-cli specs describe --operation campaigns.schedule
listmonk-cli playbooks get --id campaign.safe-start
listmonk-cli playbooks get --id campaign.safe-schedule
listmonk-cli playbooks get --id template.safe-promote
listmonk-cli playbooks get --id abtest.safe-run
listmonk-cli capabilities
listmonk-cli prime --goal "schedule a reviewed campaign"
listmonk-cli status
```

MCP 클라이언트에서는 같은 선택적 `family` 필터와 함께 read-only
`listmonk_list_operations` 도구를 호출하면 됩니다. 이 카탈로그는 공용 타입드
Operation만 다루며, 기존 transport 전용 도구는 별도로 계속 제공됩니다.
`campaigns` 대신 `campaign`처럼 존재하지 않는 family를 지정하면 빈 카탈로그를
반환하지 않고 사용 가능한 family 목록과 함께 오류를 반환합니다. `specs search`와
`listmonk_schema_search`의 `family` 필터도 같은 방식으로 검증합니다.
에이전트는 `listmonk_schema_search`, `listmonk_schema_describe`,
`listmonk_list_playbooks`, `listmonk_playbook_get`,
`listmonk_capabilities`, `listmonk_prime`, `listmonk_status` 도구도 사용할
수 있습니다. 검색과 prime 결과에는 typed spec 적용 여부, effect에서 파생한
안전 정책, 실행 요건, `useWhen`/`avoidWhen` 지침이 포함됩니다. status는
자격 증명이나 원격 오류 본문을 노출하지 않으면서 공개 연결·health, 인증,
선택한 컬렉션의 읽기 접근 결과를 각각 제공합니다.

```bash
listmonk-cli status --check --permissions lists,subscribers,campaigns --format json
```

`--check`는 health·인증·로컬 카탈로그/spec 검사와 요청한 모든 컬렉션 읽기가
성공해야 종료 코드 0을 반환하며, 하나라도 실패하면 1을 반환합니다. 이 옵션을
생략하면 진단 실패도 JSON 결과로 출력하고 명령은 정상 종료합니다.
MCP `listmonk_status`에도 `{"permissions":["lists","subscribers","campaigns"]}`를
전달하면 같은 준비 상태 필드를 받습니다. `permissions`를 생략하면 health와
인증만 검사합니다. 각 검사는 최대 5초, 응답 본문 64 KiB로 제한한 읽기 전용
GET이며 자동 재시도하지 않습니다. `not_checked`는 자격 증명이 없거나 선행 인증
검사를 통과하지 못해 검사하지 않았다는 뜻입니다. `unavailable`이나
`invalid_response`는 판정 불가이며 접근 허용으로 간주하지 않습니다.
컬렉션 검사 성공은 현재 보이는 컬렉션을 읽을 수 있다는 뜻으로, 전체 구독자·목록
접근이나 수정·발송 권한을 보장하지 않습니다. 공개 health 성공만으로는 더 이상
`readiness.listmonk`가 true가 되지 않습니다. 대상 URL의 인라인 자격 증명,
쿼리 문자열, 프래그먼트는 결과에서 제거합니다.

141개 공용 shared Operation 모두 `spec` descriptor를 포함합니다. Spec은
Listmonk endpoint 형태와 독립적으로 제품 리소스·상태, effect와 파생 안전
정책, 재시도·reconcile, 에이전트 맥락과 타입드 플레이북을 정의합니다.
유지보수 경계는 다음과 같습니다.

```text
Listmonk OpenAPI -> handwritten adapter -> 정규화 shared executor -> spec
```

141개 계약은 독립적인 TypeScript/Typia 제품 계약입니다. 기존 137개는
`stable`이며 `abtest.conversion.record`, `ops.health`, `ops.campaign.review`, `sequences.simulate`는 experimental입니다. 안정 계약에는
바운스 패밀리(`bounces.list`, `bounces.get`,
`bounces.delete`, `bounces.prune`, `subscribers.bounces.get`,
`subscribers.bounces.delete`), 캠페인 프리뷰/테스트 발송/애널리틱스
오퍼레이션(`campaigns.preview`, `campaigns.test`, `campaigns.analytics`),
대시보드 집계 읽기(`dashboard.counts`, `dashboard.charts`), 구독자 임포트
라이프사이클(`subscribers.import.start`, `subscribers.import.status`,
`subscribers.import.stop`, `subscribers.import.logs`), 템플릿 프리뷰
읽기(`templates.preview`), 구독자 데이터 이동성 내보내기
(`subscribers.export`), 시스템 식별/진단 읽기(`system.about`,
`system.logs`), 캠페인 아카이브 토글(`campaigns.archive`), 옵트인 재발송
(`subscribers.send-optin`), 자격 증명 무권화 설정 읽기(`settings.get`), SMTP 설정 테스트
(`settings.test-smtp`), 일괄 유지보수 정리(`maintenance.gc-subscribers`,
`maintenance.gc-unconfirmed`, `maintenance.gc-analytics`),
확인이 필요한 설정 적용 재시작(`system.reload`)은
관찰된 Listmonk 6.2 응답 형태를 로컬 스택으로 검증한 뒤 stable 호환성
baseline에 승인되었습니다. runtime-operation bridge는 비어 있습니다.
모든 Operation은 독립적인 제품 도메인 계약을 사용합니다. 따라서 upstream API
변경은 먼저 generated transport와 handwritten adapter에서 흡수하며, 정규화
Operation 계약이나 이메일 운영 의미가 바뀔 때만 제품 Spec을 변경합니다. 정적
governance는 `src/specs`가 OpenAPI/generated SDK를 import하면 거부합니다.

검토를 마친 핵심 104개 Operation 전부가 `stable`입니다. 기존
`campaigns.get`, `campaigns.schedule`, `campaigns.start`,
`campaigns.cancel`, `subscribers.blocklist`, `transactional.send`,
`ops.campaign.preflight`에 1차 read-only 승격 배치인 `lists.list`,
`lists.get`, `subscribers.list`, `subscribers.get`, `campaigns.list`,
`campaigns.stats`, `templates.list`, `templates.get`, `media.list`,
`media.get`, 그리고 정적 agent-discovery 배치인 `specs.search`,
`specs.describe`, `playbooks.list`, `playbooks.get`,
`control.capabilities`, `control.prime`, 그리고 provider/deliverability
점검 배치인 `providers.list`, `providers.status`, `providers.test`,
`providers.quota`, `providers.webhook-status`,
`deliverability.dns-check`, `deliverability.doctor`가 추가됐습니다. 이들의
계약과 정책 의미는 승인된 compatibility baseline과 비교합니다.
provider/deliverability Operation은 stable open-world read입니다. 정규화된
출력 형태, redaction 경계와 재시도 의미는 안정적으로 유지하지만 provider
가용성, quota 값, DNS 응답과 진단 결과 자체를 보장하지는 않습니다. 모든
진단 결과는 shared executor를 벗어나기 전에 credential reference, AWS
access key와 금지된 secret 필드가 없는지 fail-closed로 검사합니다. 여기에
기존 stable closed-world control-plane 조회에는 순수 검증인
`sequences.validate`와 aggregate-only 조회인 `sequences.status`,
`webhooks.runtime.status`가 포함됩니다. 이번 릴리즈에서는 redaction을 적용한
`webhooks.list`, `webhooks.delivery.list`, `webhooks.dlq.list` 세 개만 새로
승격해 stable baseline을 33개에서 36개로 늘렸습니다. Webhook endpoint
projection은 HTTPS origin, 결정적 구성 fingerprint와 secret-reference 설정
여부만 반환하고, delivery projection은 subject와 저장된 오류의 값 대신 존재
여부만 반환합니다. 이번 릴리즈에서는 redaction을 적용한
`sequences.list`, `sequences.get`, `sequences.enrollments.list`,
`sequences.enrollments.get`도 새로 승격해 stable baseline을 36개에서 40개로
늘렸습니다. Sequence revision은 임의 step payload 대신 step 수, step type과
결정적 content fingerprint를 반환하고, enrollment 조회는 subscriber reference와
저장된 오류의 값 대신 존재 여부만 반환합니다.
`control.status`와 `control.config`의 공용 타입 계약은 stable입니다. stable mutation에는
`sequences.pause`, `sequences.resume`, `webhooks.circuit.reset`,
`templates.update`, `templates.set-default`, `templates.reconcile`도 포함됩니다.
후속 batch에서 read-only A/B test 조회 5종과 `webhooks.update`,
`webhooks.inbound.ingest`, `ops.digest.daily`,
`ops.templates.registry-history`를 승격했고, 이어서 safe-retry mutation
`lists.update`, `subscribers.update`, `campaigns.update`, `campaigns.pause`,
`subscribers.add-to-lists`, `subscribers.unblocklist`,
`ops.templates.registry-sync`를 추가로 승격했습니다.
네 번째 batch에서는 retry 시 이미 삭제된 리소스에 대한 재시도가 문서화된
no-op인 네 가지 idempotent delete(`lists.delete`, `subscribers.delete`,
`campaigns.delete`, `media.delete`)를 승격했습니다. 다섯 번째 batch에서는
plan-then-apply 방식의 manifest 수렴이 idempotent로 선언되고 dry-run으로
미리보기 가능한 `user-roles.reconcile`을 승격했습니다. 여섯 번째 batch에서는
`webhooks.prune`의 파괴적 실행이 dry-run이 보고한 정확한 delivery 집합과
`before` cutoff를 그대로 전달하도록 만들어 retry가 아무것도 추가로 삭제하지
않게 한 뒤 함께 승격했습니다. 일곱 번째 batch에서는 이미 삭제된 리소스에 대한
재시도가 `deleted: false` no-op가 되도록 실행기를 고친 뒤 나머지 delete
(`webhooks.delete`, `sequences.delete`, `abtest.delete`,
`templates.delete`)를 승격했습니다. 여덟 번째 batch에서는 반복 시 delivery를
다시 예약하거나 원격 정리를 반복하지 않고 저장된 lifecycle 상태를 반환하도록
`abtest.launch`와 `abtest.stop`을 승격했습니다. 아홉 번째 batch에서는 순수 로컬
저장소 create를 승격했습니다. `webhooks.create`와 `sequences.create`는 동일하게
구성된 기존 이름을 `created: false`로 재생하고(충돌하는 구성은 여전히 실패)
합니다. 열 번째 batch에서는 `abtest.create`가 원격 provisioning 전에 replay
intent(key, 요청 fingerprint, payload)를 커밋해 애매한 재시도가 같은 테스트를
이어 완성하도록 만들었습니다. 후속 작업으로 각 provisioning 단계를
checkpointing하고 재개 시 결정적인 `abtest:` 태그로 campaign을 조정하며,
assignment seed와 auto-launch 창을 원격 효과 전에 기록하고, 저장된 seed 아래
크래시된 시도의 태그된 대상 리스트를 채택하며, 확인된 삭제만 롤백해 모든
크래시 창을 닫고 승격했습니다. 열한 번째 batch에서는 `subscribers.create`를
승격했습니다. 구독자 이메일은 Listmonk에서 고유하므로(로컬 스택으로 검증),
애매한 재시도가 동일하게 구성된 구독자를 `created: false`로 재생합니다. 열두
번째 batch에서는 조건부 retry 시맨틱의 `ops.segments.drift`(완전히 동일한 키 요청은
해당 기간의 저장된 측정을 재생, 키 없는 append는 unsafe)를 승격했습니다.
`webhooks.delivery.retry`는 pending no-op(`retried: false`)를 얻었지만
experimental로 유지됩니다. dispatcher가 pending delivery를 먼저 완료할 수
있어 반복이 또 다른 delivery 주기를 시작할 수 있기 때문입니다. 열세 번째
batch에서는 조건부 retry 시맨틱의 `sequences.update`(최신 revision이 이미
요청된 steps를 담고 있으면 반복이 동등한 revision 없이 `updated: false`
보고, 대체된 반복은 append되어 unsafe)를 승격했습니다.
`sequences.enroll`는 충돌 재생 장치(애매한 재시도가 검증 가능하게 미진행인
일치 등록을 `created: false`로 재생)를 얻었고, 등록이 terminal에 도달하면
같은 요청이 새 lifecycle을 시작한다는 이유로 당시에는 experimental로
유지되다가 서른한 번째 batch가 세대 가드로 승격했습니다.
열네 번째 batch에서는 `ops.templates.registry-rollback`에 선택적
`to_version_id` 핀을 추가했습니다(이동한 registry에서 핀된 반복은 충돌,
이미 적용된 핀은 `rolled_back: false`). 그러나 ABA 전이와 registry 밖의
원격 drift가 원본 버전 핀 없이는 구별 불가능해 experimental로 유지됩니다.
열다섯 번째 batch에서는 `webhooks.test`에 키 지정 probe 중복 제거를
추가했습니다. `correlation_id`가 결정적 event id를 파생해 outbox가 동일한
재시도를 이미 큐된 delivery로 합치고 이어 dispatch하거나 재생합니다
(`replayed: true`). 당시에는 첫 시도가 endpoint에 도달한 후의 재시도나
만료된 lease가 ping을 재전송하는 at-least-once 모호성(dispatch 계열과
같은 이유) 때문에 experimental로 유지되다가, 서른 번째 batch가 정직한
reconcile 시맨틱으로 승격했습니다. 열여섯 번째 batch에서는 prune echo 패턴을
`webhooks.dlq.replay`에 적용했습니다. 파괴적 실행은 dry-run이 보고한 정확한
dead-letter id 집합을 전달(판별 유니온 계약으로 모델링)하고 이미 재큐된
레코드는 양쪽 저장소에서 건너뜁니다. 그러나 worker가 재생된 레코드를
재시도 전에 다시 exhausted로 만들 수 있어 experimental로 유지됩니다.
열일곱 번째 batch에서는 `ops.subscribers.hygiene`에 후보 집합 echo를
추가했습니다(CLI `--subscriber-ids`, 파괴적 실행 필수, 내보낸 워크플로에서도
강제). 당시에는 자격에 재진입한 구독자가 동일한 echo 요청에 다시 선택되는
재진입 위험 때문에 experimental로 유지되다가, 서른두 번째 batch가
updated_at 세대 가드로 승격했습니다.
열아홉 번째 batch에서는 `lists.create`에 지속성 있는
`idempotency_key`(CLI `--idempotency-key`)를 추가해 승격했습니다. 키는
생성 요청 전에 파일 기반 resource-create 저장소
(`LISTMONK_OPS_RESOURCE_CREATE_STORE`로 설정)에서 원자적으로 claim된 뒤
생성된 리스트 id에 묶이며, Listmonk 대상별로 이름공간이 분리됩니다. 동일한
재시도는 해당 리스트를 `created: false`로 재생하고, 같은 키의 동시 생성은
두 번째 POST 대신 진행 중인 생성을 기다리며, 같은 키의 다른 payload/대상은
명시적으로 거부합니다. 살아있는 same-host claim(PID 재사용까지 검증)은
나이만으로 빼앗기지 않고, 애매하게 끝난 시도는 자신의 claim을 unknown으로
표시해 이후 같은 키의 생성은 조정 안내와 함께 즉시 실패합니다 — 이름
기반 검사로는 동명 리스트 중 어느 것이 생성물인지 증명할 수 없으므로(불변
uuid 상관만 유일하게 허용) 키는 의도적으로 재사용하지 않습니다. 4xx 응답이나
HTTP 응답 없이 보고되는 연결 거부처럼 전송 전에 실패한 것이 증명된 경우에는
아무것도 생성되지 않았으므로 claim을 해제해 같은 키로 다시 시도할 수 있습니다. 키 기반
생성에는 이 저장소가 필수이므로 저장소가 없는 surface는 보장을
조용히 버리는 대신 키를 거부합니다. 키 없는 생성은 Listmonk 리스트
이름이 유일하지 않아 여전히 unsafe로 유지됩니다.
스물 번째 batch에서는 공용 keyed-create 실행기로 `campaigns.create`를 같은
계약으로 승격했습니다(CLI `--idempotency-key`, `{campaign, created}`
envelope, id 없는 응답의 uuid 상관). 스물한 번째 batch에서는
`templates.create`를 같은 방식으로 승격했습니다(템플릿 레코드에는 uuid가
없어 생성 응답의 id가 바인딩에 필요). 스물두 번째 batch에서는
`media.upload`(CLI `--idempotency-key`)를 승격했습니다 — payload hash는
파일명, 유효 MIME 타입, 디코딩 후 재인코딩한 표준형 base64 내용에 대해
계산해 동등한 인코딩(pad-bit 변형 포함)을 재생합니다. 스물세 번째
batch에서는 `campaigns.clone`을 승격했습니다(키는 원본 캠페인과 클론
이름에 묶이며, keyed 클론에는 이름 스냅샷 폴백을 쓰지 않습니다).
스물여섯 번째 batch에서는 `abtest.tick`을 같은 상태 바인딩 복구 계약으로
승격했습니다(echo가 원래 due였던 각 테스트의 틱 전 상태를 담고 재시도는
정확히 그 집합만 재시도하며, 실패한 틱은 클레임 집합을 구조화 에러
세부사항으로 노출합니다 — winner 배포는 외부에 보이므로 해당 복구
경우는 여전히 reconcile로 분류합니다).
스물네·스물다섯 번째 batch에서는 `sequences.tick`과 `webhooks.tick`을
같은 echoed-claim-set 복구 계약으로 승격했습니다 — 출력이 정확한 클레임
레코드와 원래 클레임된 위치(시퀀스는 단계, 웹훅은 시도 횟수)를 echo하고,
그 집합을 `recovery_set`(CLI `--recovery-set`)으로 실은 재시도는 새
작업을 클레임하는 대신 정확히 해당 레코드만 대상으로 위치 바인딩 수렴형
복구 패스를 실행합니다(이미 진행된 항목, 살아있는 lease, 백오프 중,
서킷 오픈은 건너뛰며 살아있는 것은 pending으로 보고). 실패한 시퀀스
틱은 이 복구를 위해 에러에 클레임 집합을 노출합니다. 웹훅 전달은 모든
모드에서 여전히 정직하게 at-least-once입니다 — echoed 집합은 재시도를
원래 클레임된 전달로 한정하지만 POST 자체는 수락됐지만 관측되지 않은
시도를 중복할 수 있어(event-id 헤더로 수신 측 중복 제거 가능) 두 재시도
경우 모두 reconcile로 분류합니다. 스물일곱 번째 batch에서는 세 reconcile 연산(`sequences.reconcile`,
`webhooks.reconcile`, `abtest.reconcile`)을 echoed-scanned-set 복구로
승격했습니다 — 각 스캔이 고려한 정확한 id를 echo(`scanned_ids`)하고,
재시도가 그 echo를 `recovery_set`으로 싣으면 정확히 해당 배치만
재검사합니다(이미 복구된 lease는 더 만료되지 않고 이미 수리된 drift는
더 매칭되지 않아 다음 백로그 배치 대신 수렴). 시퀀스의 ambiguous-send
해결 모드는 독립적으로 수렴합니다(여전히 ambiguous 상태여야 함). 스물여덟 번째 batch에서는 `webhooks.delivery.retry`와
`webhooks.dlq.replay`를 세대 바인딩 재시도로 승격했습니다 — 재시도
결과에 요청 이전 값을 담은 전용 `retry_generation` 필드가 있고, 재시도는
그 필드를 `expected_manual_retry_count`로 echo해서 반복합니다(반환된
`delivery`의 `manual_retry_count`는 이미 증가한 값이라 worker 사이클 후
echo하면 가드를 통과해 두 번째 전달 사이클이 시작됩니다). 그 세대에 묶인
반복은 전달이 여전히 그 세대에 있을 때만 발동하며, 그 사이 worker 사이클이
세대를 옮기면 반복은 다른 사이클을 시작하는 대신 현재 상태를 보고합니다; dead-letter replay는 각 후보의 세대를 echo하고 여전히 그
세대에서 exhausted인 레코드만 재생해 재소진 재진입 위험을 닫습니다.
스물아홉 번째 batch에서는 `abtest.run`(두 revision 가드 —
expected_status와 expected_updated_at — 가 동일한 재시도를 수렴시키며,
store 트랜잭션 안에서 검증), `abtest.deploy-winner`(재시도는 해당
테스트에 winner:deployed 태그가 붙은 유일한 캠페인을 채택합니다 —
variant 태그를 새로 분석된 winner와 대조해 검증하고, 모호하거나
중복인 태깅 캠페인은 거부하며, 중단된 자동 발송을 완료한 뒤에
테스트를 완료 — 두 번째 holdout 캠페인을 만들지 않음),
`webhooks.dispatch`(tick의 시도 횟수 바인딩 recovery_set 계약을
독립 dispatch에 적용, dispatch limit과 같은 100개 상한), 그리고
`ops.templates.registry-promote`/`-rollback`(승격은
`expected_remote_hash` 핀에 조건부 — 다른 운영자의 승격을 포함한
사이 간격 원격 변경이 조용히 덮어쓰이는 대신 충돌하며, 이미 현재
버전과 같은 대상은 쓰기나 head 증가 없이 `promoted: false`
no-op이고, 핀 없거나 force 재시도는 정직하게 unsafe로 유지; rollback은 from_version_id
소스 핀, 단조 registry-head 카운터에 대한 expected_head_revision
핀 — registry 관리 쓰기마다 증가(drift된 원격 내용을 복원하는 같은
버전 재승격 포함)하므로 버전 id와 원격 hash를 모두 복원하는
A → X → A 사이클도 여전히 충돌 — 및
expected_remote_hash registry 밖 drift 핀을 받고, 세 검증 모두 store
lock 안에서 실행. 이미 적용된 rollback은 원격이 실제로 대상 내용을
담고 있을 때만 no-op입니다 — 활성 상태로 남은 채 drift된 대상은
재승격으로 복구됩니다. Listmonk엔 조건부 갱신이 없어 hash 핀은
best-effort이며, 승격/롤백이 성공하면 원격 hash와 head가 바뀌므로
원래 요청의 핀을 echo한 재시도는 자기 자신의 성공 직후에도
충돌합니다 — 이 충돌이 재점검을 이끄는 문서화된 조정 신호여서
두 핀된 경우 모두 safe가 아니라 reconcile로 분류)을
승격했습니다. 서른 번째 batch에서는 `webhooks.test`를 승격했습니다 —
키 지정 probe의 event id 파생이 webhook 저장소에 지속되는 서버 생성
고엔트로피 probe id 키(file 저장소 또는 Postgres runtime meta 테이블)에
대한 HMAC으로 바뀌어 모든 엔드포인트 서명 자격증명으로부터 키를
분리합니다. probe 정체성이 서명 시크릿과 분리되고, 저엔트로피 서명
시크릿은 알려진 probe message/id 쌍으로 무차별 대입할 수 없습니다.
파생은 여전히 구성 리비전에 묶여 URL이나 시크릿 변경 후 반복이 새
구성을 테스트하며, 서명 시크릿이 없거나 비어 있으면 키 지정 probe가
즉시 실패합니다. 키 지정 재시도는 여전히 큐된 delivery로
합쳐지지만 전달 자체는 정직하게 at-least-once(reconcile 분류,
webhooks.delivery.list와 event-id 헤더 수신 측 중복 제거로 검증)이고,
키 없는 probe는 매 시도마다 새 핑을 보내 unsafe로 유지됩니다. 서른한 번째 batch에서는 `sequences.enroll`를 세대 가드로 승격했습니다 —
호출자가 sequences 등록 목록으로 관찰한, 해당 시퀀스·구독자에 이미
존재하던 등록 수(상태 무관)를 `expected_prior_enrollments`로 echo하면
생성이 store 트랜잭션 안에서 그 수를 검증해 동시 가드 재시도가 이중
생성할 수 없습니다. 가드된 애매한 재시도는 전체 lifecycle에 걸쳐
수렴합니다 — 수가 여전히 일치할 때만 생성하고, 착지한 단일 등록을
terminal 이후에도 `created: false`로 재생하며(이 operation을
experimental로 유지해온 정확한 위험 — 가드 없는 반복은 terminal
lifecycle을 재시작), 두 개 이상 착지했거나 문맥이 다르면 충돌합니다.
의도적인 재등록은 명시적으로 유지됩니다 — 가드 없는 요청은 terminal
등록 이후에도 새 lifecycle을 시작합니다. 서른두 번째 batch에서는 마지막
experimental descriptor인 `ops.subscribers.hygiene`를 승격했습니다 —
dry-run이 선택된 각 구독자의 원본 `updated_at` 관측값을
`subscriberIds`와 병렬인 `subscriberUpdatedAt` 배열로 보고하면 파괴적
실행이 그 값을 순서대로 짝지어 `subscriber_guards`(CLI
`--subscriber-guards`)로 실습니다. Listmonk는 이 워크플로가
blocklist할 때 updated_at을 앞당기므로(리스트 추가는 updated_at을 바꾸지
않으며, 이미 존재하는 대상 멤버십은 대신 구조적으로 건너뜁니다), 이
가드가 spec의 졸업 기준이 요구한 구독자별 지속적 완료 신호입니다 —
가드된 파괴적 재시도는 첫 시도가 blocklist한 모든 구독자와 외부에서
프로필이 변경된 구독자를 건너뛰고 echo된 집합 중 미진행 항목만
실행합니다. Listmonk에 조건부 변경이 없어 가드는 check-then-act
읽기이므로 해당 경우는 subscribers.list 검증을 동반하는 reconcile로
분류하고, 부분 적용된 구독자(리스트 추가는 성공, blocklist는 실패)는
`failedSubscribers`에 집계되며 가드된 재시도나 새 dry-run으로 복구되고
이미 존재하는 멤버십은 구조적으로 건너뛰며, updated_at이 없으면 토큰을
조작하는 대신 실행이 실패합니다. dry-run은 자명하게 safe이고, 가드 없는
파괴적 실행은 정직하게 unsafe로 유지됩니다. 현재 stable baseline은 104개이며, experimental
descriptor는 없습니다.

Spec은 `campaign.safe-start`, `campaign.safe-schedule`,
`template.safe-promote`, `abtest.safe-run`, `campaign.deliverability-guard`,
`provider.health-check`, `webhook.retention`,
`template.release` 여덟 가지 타입드 플레이북을
배포합니다. 모든 공용 shared Operation이 descriptor를 연결하므로 migration
exemption manifest는 비어 있습니다. coverage gate는 누락·dangling·중복·
불일치 선언을 거부합니다.

생성된 Operations Spec 산출물은 `packages/operations/generated/specs`에
저장됩니다. 계약이나 descriptor를 바꾼 뒤에는
`bun run operations:specs:generate`를 실행하세요. `bun run check`는 생성물
drift를 거부하고 각 descriptor가 compiler graph에서 named invoker와
executor에 계속 연결되어 있는지 검증합니다. `bun run build`는 공용
Operation 128개 전체, API 경계 규칙, 0개 governed runtime bridge,
stable compatibility baseline(128개)과 spec-to-runtime 직접 graph edge
389개를 검증합니다.

128개 shared Operation은 모두 독립적인 TypeScript 계약을 사용합니다. 다시
생성해야 할 governed runtime-bridge 입력이나 snapshot은 없습니다.

Spec API는 별도 npm 패키지가 아니라 기존 operations 패키지의
`@listmonk-ops/operations/specs` 서브패스로 배포됩니다.

destructive 공용 MCP Operation에는 MCP 전용 입력인 `"confirm": true`를
반드시 포함해야 합니다. 어댑터는 타입드 도메인 Operation을 호출하기 전에 이
제어 값을 제거합니다. `dry_run: true`는 카탈로그에서 실제 dry run을 명시한
Operation에서만 허용되며, 지원하지 않는 요청을 가짜로 성공시키지 않고
거부합니다. 변경을 수행하는 공용 MCP Operation은 기본적으로
`<resolved-data-directory>/operation-audit.json`에 `started`, `blocked`,
`succeeded`, `failed` 메타데이터 이벤트를 남깁니다. 변경을 수행하는 모든 MCP
도구는 이 확인·감사 게이트를 거치는 공용 Operation입니다. 남아 있는
transport 전용 도구(`listmonk_list_operations`, `listmonk_health_check`,
`listmonk_get_server_config`, `listmonk_get_campaign_running_stats`)는
read-only이며, 모든 MCP 도구는 `readOnlyHint`, `destructiveHint`,
`idempotentHint`, `openWorldHint` annotation을 제공합니다. 서버 수준 감사
저장소와 확인 게이트를 우회하던 기존 도구는 제거되었습니다.

- `listmonk_update_campaign_status`: 공용 lifecycle Operation인
  `listmonk_schedule_campaign` (`send_at` 포함), `listmonk_start_campaign`,
  `listmonk_unschedule_campaign`, `listmonk_pause_campaign`,
  `listmonk_cancel_campaign`을 사용하세요.
- 임의의 SQL 표현식을 확인 없이 한 번에 적용하던
  `listmonk_delete_subscribers_by_query`,
  `listmonk_blocklist_subscribers_by_query`: `listmonk_get_subscribers`
  (`query`)로 구독자 ID를 확인한 뒤 `listmonk_delete_subscriber` 또는
  `listmonk_blocklist_subscribers`(`subscriber_ids`, 선택적 `dry_run`)를
  `confirm: true`와 함께 호출하세요.
- 임의의 객체를 `PUT /api/settings`로 전달하고 Listmonk를 다시 로드하던
  `listmonk_update_settings`: MCP 대체 도구는 없습니다. 자격 증명이 가려진
  `listmonk_get_settings`로 설정을 읽고, 변경은 Listmonk 관리자 UI에서
  하세요. Listmonk의 SMTP 테스트는 저장된 자격 증명을 대신 쓰지 않으므로
  `listmonk_test_smtp`는 이 읽기 결과를 복사한 서버 설정을 거부하고
  `[redacted]`가 남아 있는 필드 이름을 알려 줍니다.
  `@listmonk-ops/openapi`의 `client.settings.update()`로 설정을
  저장하는 코드도 가려진 읽기 결과를 그대로 다시 쓸 수 없습니다. 값 전체,
  URL userinfo, 자격 증명 파라미터 중 어디든 `[redacted]`가 남아 있으면
  클라이언트가 요청 전에 거부하고 해당 키 이름을 알려 줍니다. 각 값을 실제
  값으로 바꾸세요. Listmonk는 설정 문서 전체를 저장하면서 빠진 키를
  초기화하므로 키를 생략해도 저장된 값이 유지되지 않습니다. Listmonk가 직접
  가리는 비밀 값(`uuid`를 유지한 SMTP, messenger, bounce mailbox 항목의
  password와 S3, SendGrid, Azure, Postmark, ForwardEmail, Lettermint,
  hCaptcha, OIDC 비밀 값)만 빈 문자열로 보내면 저장된 값이 유지됩니다.
- `listmonk_send_subscriber_optin`: 같은 `id`를 받는 감사 대상
  `listmonk_send_optin`을 사용하세요.

CLI도 공용 Operation에 같은 정책을 적용합니다. catalog에서
`confirmationRequired`가 true인 명령은 전역 `--confirm` 플래그를 반드시
전달해야 합니다. 이 값은 CLI 경계에서만 소비되고 도메인 입력에는 전달되지
않습니다. 변경 작업은 동일한 기본 저장소에 메타데이터 전용 감사 이벤트를
남기며, 다른 로컬 경로가 필요하면 `LISTMONK_OPS_AUDIT_STORE`를 설정하면
됩니다. 예를 들어 hygiene 프리뷰도 변경 가능 Operation이므로 명시적 확인이
필요합니다.

```bash
listmonk-cli ops hygiene --mode winback --dry-run true --confirm
```

## 트랜잭셔널 이메일

CLI와 MCP 서버는 하나의 타입드 트랜잭셔널 발송 Operation을 공유합니다. 두
인터페이스에서 수신자, 템플릿 데이터, 콘텐츠 형식, messenger, 제목 재정의,
plain-text 대체 본문, 사용자 헤더를 동일하게 전달할 수 있습니다.

```bash
listmonk-cli tx send \
  --template-id 42 \
  --subscriber-email recipient@example.com \
  --from-email "Ops <ops@example.com>" \
  --content-type html \
  --messenger email \
  --subject "환영합니다, {{ .Subscriber.Name }}" \
  --altbody "서비스에 오신 것을 환영합니다." \
  --data '{"name":"Ada"}' \
  --headers '[{"X-Trace-ID":"example-trace"}]'
```

이메일 또는 ID 선택자는 Listmonk에 이미 등록된 subscriber를 대상으로 합니다.
발신자 재정의는 올바른 단일 bare 또는 display-name mailbox여야 하며, 저장되는
sequence 발송 단계에도 발송 전에 동일한 검증을 적용합니다.
기존 version 1 sequence 저장소는 계속 읽을 수 있으며, 유효하지 않은 저장
발신자는 Listmonk 호출 전에 실패 enrollment로 격리됩니다.
사용자 헤더는 애플리케이션 메타데이터에만 사용할 수 있습니다. 메시지 식별,
인증 결과와 서명, 라우팅 및 배달 추적 메타데이터, 모든 `ARC-*` 및 `Resent-*`
헤더는 Listmonk와 SMTP transport가 관리하며 발송 전에 거부됩니다.

대응하는 MCP 도구는 `listmonk_send_transactional`입니다. 기존 클라이언트를
위한 boolean 텍스트 결과는 유지하면서 `{"sent": true, "status": "accepted"}`
형태의 structured content도 반환합니다.

Listmonk가 메시지를 거부하면 결과는 `{"sent": false, "status": "failed"}`입니다.
`tx send`는 이 JSON 결과를 그대로 stdout에 출력하고 거부 사실을 경고로 알린 뒤
0이 아닌 종료 코드로 끝나며, 거부 결과를 재생(replay)한 경우도 같습니다.

### 멱등성(idempotent) 트랜잭셔널 발송

Listmonk의 `/api/tx` 엔드포인트는 발송 결과를 boolean으로만 알려주기 때문에
클라이언트가 타임아웃 후 재시도할 때 메일이 이미 발송되었는지 알 수 없습니다.
`idempotency_key`를 주면 재시도가 안전해집니다.

```bash
listmonk-cli tx send \
  --template-id 42 \
  --subscriber-email recipient@example.com \
  --idempotency-key "$(uuidgen)"
```

래퍼 동작:

- 발송 전에 `idempotency_key`로 `pending` 레코드를 저장합니다.
- 동일한 재시도는 저장된 결과를 그대로 반환(`status: "replayed"`,
  `duplicate: true`)하며 Listmonk를 다시 호출하지 않습니다.
- 같은 키로 다른 payload가 들어오면 충돌로 거부합니다.
- `sequence:` 키 접두사는 sequence worker 전용이므로 직접 발송에서는 다른
  멱등성 키를 사용해야 합니다.
- 타임아웃이나 연결 리셋 같은 모호한 전송 실패는 `unknown`으로 기록하고 자동
  재시도를 차단합니다. Listmonk와 멱등성 레코드를 확인한 뒤 수동으로
  reconcile하세요. `pending`과 `unknown` 레코드는 TTL이 지나도 유지되므로
  시간 경과만으로 중복 발송이 허용되지 않습니다.

선택한 Listmonk 대상의 기록은 `listmonk-cli tx records --status unknown
--format json` 또는 MCP `listmonk_transactional_records`로 조회합니다. 응답에는
불투명한 `revision` 등 메타데이터만 있고 수신자, 본문, 원본 전송 오류는 없습니다.
반환된 `next_cursor`를 `tx records --cursor CURSOR` 또는 MCP `cursor` 입력에
전달하면 다음 페이지를 조회합니다. API 토큰 파일을 읽을 수 없어도 이 로컬 명령은
사용할 수 있습니다. 앞서 `--interactive`로 발송했다면 동일한 대상도 선택할 수
있습니다.
Listmonk, 발송 제공업체 로그 또는 로컬 Mailpit에서 배달 여부를 별도로 확인한
뒤, 배달이 확인되면 다음처럼 판단을 기록합니다.

```bash
listmonk-cli tx reconcile --key ORDER_KEY --expected-revision REVISION \
  --decision accepted --reason "제공업체 로그에서 배달 확인" --confirm
```

배달되지 않았음을 확실히 확인했다면 `--decision retry`를 사용합니다. 이 명령은
차단 기록만 제거하며 메일을 보내지 않습니다. 이후 같은 키로 명시적으로 다시
발송할 수 있습니다. 재시도 결정에는 TTL 경과와 기존 발송자 중지 확인이
필요하며 `--quiesced`도 전달해야 합니다. 배달 확인에 따른 `accepted` 판단은
메일을 발송하지 않으므로 TTL을 기다리지 않습니다. MCP에서는 `listmonk_reconcile_transactional`에
`confirm: true`를 전달합니다. 두 경로 모두 조회한 revision과 10~500자 사유가
필수이며, 저장소는 대상과 revision을 원자적으로 확인합니다. Sequence claim의
마지막 판단은 늦은 enrollment 복구에도 사용할 수 있도록 보존하고 일반 발송 판단
이력은 개수를 제한합니다.
기존 발송이 진행 중일 가능성이 있다면 재시도를 허용하지 마세요.
`LISTMONK_OPS_SEQUENCE_DATABASE_URL`을 설정하면 직접 transactional 발송,
조회, 재조정도 sequence PostgreSQL claim 저장소를 사용합니다. Version 3 스키마
마이그레이션은 기존 claim을 유지합니다. 조회는 이 저장소를 읽기만 합니다.
스키마를 만들거나 마이그레이션하지 않으므로 `ops health`에 안내한 테이블 전체
`SELECT` 권한을 가진 역할로도 실행할 수 있습니다. 아직 저장된 것이 없으면
레코드가 없다고 보고합니다. 이전 버전 스키마에서는 키 기반 발송이나 sequence
worker 같은 다음 쓰기가 마이그레이션할 때까지 두 버전을 알려 주며 실패하고,
더 새로운 버전이거나 일부가 빠진 스키마에서는 문제를 알려 주며 실패합니다.
sequence 읽기 명령과 마찬가지로 각 프로세스는 처음 성공한 스키마 확인이나
설정 결과를 계속 사용하므로, MCP 서버처럼 오래 실행되는 프로세스는 다른
릴리스가 나중에 바꾼 스키마를 재시작한 뒤에야 알아챕니다.

Sequence 데이터베이스를 사용하지 않을 때 저장소 경로 기본값은
`<resolved-data-directory>/transactional.json`이며
`LISTMONK_OPS_TRANSACTIONAL_STORE`로 재정의할 수 있습니다. 첫 조회에서
저장소를 생성하거나 마이그레이션할 수 있습니다. Version 1 파일은
다음 저장소 접근에서 version 2로 이전됩니다. 이전 바이너리는 version 2를
거부하므로 미확정 claim이나 판단 이력을 조용히 삭제하지 않습니다. 이런 파일
저장소 동작 때문에, PostgreSQL claim 저장소에서는 조회가 읽기만 하더라도 MCP
도구 `listmonk_transactional_records`는 계속 변경 도구이자 감사 대상으로
표시됩니다.

두 저장소 모두 기본적으로 최대 10,000개의 레코드를 보존합니다. 직접 발송의
accepted와 failed 레코드는 24시간 TTL 동안, accepted sequence 단계 영수증은
enrollment가 다음 단계로 진행될 때까지, pending과 unknown claim은 재조정할
때까지 남습니다. 상한에 도달하면 레코드를 제거하는 대신 새 키 기반 발송이
상태별 보존 개수를 알려 주는 오류와 함께 실패하며, 이미 보존된 키의 재생은 계속
동작합니다.
미확정 claim을 재조정하거나, TTL 기간 동안 더 많은 키 기반 발송이 필요하면
`LISTMONK_OPS_TRANSACTIONAL_STORE_MAX_RECORDS`를 더 큰 양의 정수로 설정하세요.
파일 저장소는 claim마다 전체 파일을 다시 쓰므로, 지속적인 대량 발송에는
sequence PostgreSQL 저장소를 권장합니다.

## A/B 테스트 운영 명령

`abtest` 그룹은 생성부터 중지/삭제까지 전체 라이프사이클을 지원합니다.

```bash
listmonk-cli abtest list
listmonk-cli abtest get --test-id <id>
listmonk-cli abtest create ... --confirm
listmonk-cli abtest launch --test-id <id> --confirm
listmonk-cli abtest stop --test-id <id> --confirm
listmonk-cli abtest analyze --test-id <id>
listmonk-cli abtest record-conversion \
  --event-id order-123 --test-id <id> --variant-id <variant-id> \
  --subscriber-uuid <uuid> --event purchase --value 25 --currency USD \
  --occurred-at 2026-09-23T12:00:00Z --confirm
listmonk-cli abtest recommend-sample-size \
  --lists 123,456 --test-group-percentage 10 --variant-count 2
listmonk-cli abtest deploy-winner --test-id <id> --confirm
listmonk-cli abtest delete --test-id <id> --confirm
listmonk-cli abtest run --test-id <id> \
  --expected-status <get의-status> \
  --expected-updated-at <get의-updatedAt> --confirm
listmonk-cli abtest tick --dry-run true --confirm
listmonk-cli abtest tick --confirm
listmonk-cli abtest sync-optouts --dry-run --confirm
listmonk-cli abtest sync-optouts --test-id <id> --confirm
listmonk-cli abtest reconcile --test-id <id>
listmonk-cli abtest reconcile --all --repair --confirm
```

`--auto-launch true`로 생성하면 backing campaign이 즉시 시작됩니다. 자동화에서
사용하기 전에 발송 작업으로 검토하세요.

`abtest tick`은 모든 비종료 테스트를 한 단계씩 진행한 뒤(cron/systemd
timer용), 동기화 시점이 된 테스트의 임시 list에 기록된 수신 거부를 원본 list로
옮깁니다(아래 "정리 시 수신 거부 보존" 참고). `--dry-run true`로 두 작업 모두
상태 변경 없이 미리보기할 수 있습니다. `abtest sync-optouts`는 테스트 하나 또는
추적 중인 모든 테스트의 수신 거부를 즉시 옮기며, 옮기지 못한 list가 있으면
종료 코드 1로 끝납니다.
`abtest run`은 단일 테스트를 진행합니다. 직전 `abtest get` 결과의 `status`와
`updatedAt`을 revision 옵션에 복사하면 중간에 실행된 tick이 승인 상태를
조용히 무효화하지 못합니다. `abtest reconcile`은 로컬 드리프트를 보고하고
`--repair --confirm`으로 수정할 수 있습니다.

`record-conversion`은 발송 시작 이후, 테스트 종료 시각에 사전 등록된 귀속 기간을
더한 시각까지의 이벤트만 기록합니다. 귀속 기간이 없으면 테스트 종료 시각,
그것도 없으면 발송 시작 후 72시간을
적용합니다. 기록 시점에도 이 기한이 지나지 않아야 합니다. 구독자가 해당 변형의 프로비저닝 목록에 있는지도 확인합니다.
로컬 저장소 전체에서 이벤트 ID는 고유하며, 동일한 재시도는 `duplicate`를
반환하고 같은 ID의 다른 내용은 거부합니다. CLI와 MCP는 트랜잭션으로 기록하는
`abtest-conversions.sqlite`을 공유합니다. 경로는
`LISTMONK_OPS_ABTEST_CONVERSION_STORE`로 바꿀 수 있습니다. 저장 내용은 UUID,
이벤트명, 시각, 선택적 금액·통화이며 이메일·이름은 저장하지 않습니다.
구독자 UUID는 Listmonk 공개 구독 페이지에서 토큰으로 쓰일 수 있으므로
데이터베이스와 SQLite 보조 파일 경로에 심볼릭 링크가 있으면 저장소를 열지
않습니다. POSIX에서는 없는 디렉터리를 `0700`, 데이터베이스와 저널 파일을
`0600`으로 만들고, 이전 버전이 만든 파일도 다음 사용 시 권한을 좁힙니다.
운영체제가 기존 파일 권한 변경을 거부하면 경로와 오류 코드를 경고로 남기고
기존 권한을 유지합니다. 이미 있는 상위 디렉터리의 권한은 바꾸지 않습니다.
분석은 변형별 고유 전환 구독자 수와 이벤트 금액 합계를 사용합니다. 새 이벤트의
배정을 검증할 수 있도록 귀속 기간 동안 변형 목록을 유지해야 합니다. 기록은
추가만 가능하므로 CLI는 `--confirm`, MCP는 매 이벤트에 `confirm: true`가
필요합니다. 자동 `abtest run`·`abtest tick`은 귀속 기간이 끝난 뒤 분석과
승자 배포를 진행합니다.

`abtest deploy-winner`(MCP `listmonk_abtest_deploy_winner`)는 `analyzing`
테스트, 또는 유의한 승자를 아직 배포하지 않은 `completed` 테스트에서만
배포합니다. `cancelled`, `inconclusive`, `failed` 테스트나 아직 분석 단계에
이르지 않은 테스트는 분석이나 Listmonk 호출 전에 `AbTestInvalidStatusError`로
거부되므로, CLI나 MCP 호출 한 번으로 운영자의 중지나 확정된 무결론 결과를
뒤집을 수 없습니다. 오류 메시지에는 상태와 사유가 표시되며, MCP 오류
결과에는 `test_id`, `status`, `allowed_statuses` 세부 정보도 포함됩니다.
승자 campaign이 이미 기록된 테스트에서 다시 실행하면 아무 작업도 하지 않으며
holdout에 두 번 발송하지 않습니다.

MCP에서도 A/B 테스트 라이프사이클 도구를 제공합니다.

```text
listmonk_abtest_list
listmonk_abtest_get
listmonk_abtest_create
listmonk_abtest_analyze
listmonk_abtest_conversion_record
listmonk_abtest_launch
listmonk_abtest_stop
listmonk_abtest_delete
listmonk_abtest_recommend_sample_size
listmonk_abtest_deploy_winner
listmonk_abtest_run
listmonk_abtest_tick
listmonk_abtest_reconcile
listmonk_abtest_sync_optouts
```

### A/B 테스트 정확성 하드닝

A/B 테스트 도메인은 발송 결과를 왜곡할 수 있는 여러 정확성 문제를 수정했습니다.
현재 동작 요약:

- **정확 분할**: test/holdout과 variant별 크기를 최대 잔여법(largest-remainder)
  으로 계산하여 항상 audience 총합과 일치합니다. 이전 `Math.floor` 동등 분할은
  variant 백분율을 무시하고 남은 구독자를 유실했습니다.
- **페이지네이션된 audience 조회**: `list_id` 서버 필터로 페이지 단위 조회 후
  UUID로 dedupe합니다. `subscriber_count` 합산(중복 계산)과 `per_page: "all"` 후
  클라이언트 필터를 대체합니다.
- **소스 리스트 수신 동의**: 구독자의 최상위 `status`가 `enabled`이고 소스 리스트
  멤버십이 Listmonk 캠페인 발송 규칙상 여전히 발송을 허용할 때만 audience에
  포함합니다. `unsubscribed` 멤버십은 제외하고, 더블 옵트인 리스트는 `confirmed`만,
  단일 옵트인 리스트는 `unconfirmed`/`confirmed`를 허용합니다. 여러 소스 리스트에
  속한 구독자는 그중 하나라도 허용하면 포함됩니다. 옵트인 방식은
  `GET /lists/{id}`로 확인하므로 API 사용자에게 모든 소스 리스트 읽기 권한이
  필요하며, 리스트를 읽을 수 없거나 옵트인 방식을 알 수 없거나 멤버십을 확인할 수
  없는 구독자가 있으면 추측하지 않고 리스트 생성 전에 조회를 실패시킵니다. 생성 시
  검증, 표본 크기 추천, holdout/full-split 프로비저닝이 모두 같은 규칙을 사용합니다.
  새 audience 스냅샷은 `eligibilityPolicyVersion: 2`를 기록하며, 버전 1 스냅샷으로
  저장된 기존 테스트도 그대로 불러옵니다.
- **Fail-closed metrics**: Listmonk 조회 실패 시 `Math.random()` mock으로
  떨어지지 않고 `AbTestMetricsUnavailableError`를 던집니다. clicks를 conversions으로
  복사하지 않습니다.
- **상태 인식 정리**: stop/cleanup은 각 campaign의 실제 상태를 보고 분기합니다.
  Listmonk v6.2.0은 `running` campaign만 cancel을 허용하므로, `draft`/`scheduled`
  campaign은 delete로 처리합니다. campaign 이름을 덮어쓰지 않습니다.
  임시 list는 해당 list를 참조하는 campaign이 하나라도 살아있으면(관측 불가,
  종료 상태로 보존 중, 삭제 실패) 삭제되지 않습니다. 이미 사라진 campaign이나
  list(HTTP 404, 또는 Listmonk 6.2의 HTTP 400 "Campaign not found" /
  "List not found" 응답)는 정리된 것으로 보므로, 재시도가 부분 정리를 마무리할
  수 있습니다.
- **확인 조회 범위 제한**: 각 청크의 확인 조회는 검증된 수신자 ID 최대 500개로
  제한하고, 목록 정리 전 마지막 전체 조회로 새 수신 거부를 감지합니다.
  누락·중복·범위 밖·불완전 응답은 성공으로 처리하지 않으며 앞서 확인한 진행은
  보존합니다. 조회 요청 수는 선형으로 증가하지만 트랜잭션 시간이나 원격 동시
  변경까지 보장하지는 않습니다.

- **정리 시 수신 거부 보존**: variant와 winner campaign은 임시 list에만 발송되고,
  Listmonk 수신 거부 링크는 해당 campaign의 list만 `unsubscribed`로 바꿉니다.
  그래서 임시 list를 삭제하면 수신 거부 기록이 사라지고 수신자는 원본 list에
  구독된 채로 남았습니다. 이제 stop, delete, 프로비저닝 rollback, 레거시
  cleanup helper는 임시 variant·holdout list를 삭제하기 전에 수신 거부한
  구성원을 테스트의 원본 list에서도 `unsubscribed`로 표시하고(`manageLists`의
  `unsubscribe` action, 멤버십을 새로 추가하지 않음) 결과를 확인합니다. 수신
  조회 결과가 비어 있어도 list 자체를 읽을 수 있거나 이미 삭제된 list임을
  확인한 경우에만 안전하게 처리합니다. 권한 부족이나 조회 오류는 빈 결과로
  간주하지 않습니다. 수신 거부를 옮기지 못한 list는(원본 list가 기록되지 않은
  테스트 포함) 삭제하지 않고 남깁니다. stop과 delete는 이미 옮긴 수신 거부를
  기록한 뒤 해당 list와 이유를 담아 실패하므로, 재시도는 기록된 수신 거부를
  건너뛰고 나머지만 옮깁니다. rollback은 list 매핑을 유지합니다. 삭제되지 않는
  list(완료된 테스트의 variant list와 winner가 발송된 holdout list, stop이
  cancelled·finished campaign 때문에 보존한 list)에도 해당 campaign의 수신 거부가
  계속 기록되므로 함께 동기화합니다. `abtest tick`은 테스트가 진행 중일 때와
  종료 후 30일 동안은 최대 1시간에 한 번, 그 뒤에는 list가 남아 있는 한 최대
  하루에 한 번 옮깁니다. `abtest sync-optouts`(MCP
  `listmonk_abtest_sync_optouts`)는 즉시 옮기며 `--dry-run`으로 미리볼 수
  있습니다. stop은 보존하는 list의 수신 거부도 옮기고, 종료된 테스트를 삭제하면
  먼저 수신 거부를 옮긴 뒤 숨겨진 기록을 남겨 Listmonk에서 list가 삭제될 때까지
  계속 동기화합니다. 옮긴 수신 거부는 기록해 두고 다시 옮기지 않으므로, 나중에
  원본 list를 다시 구독한 사람은 구독 상태로 남고, 수신 거부 이후에 생긴 원본
  list 멤버십도 건드리지 않습니다. 다만 최초 반영이 확인되기 전 기존 멤버십의
  재구독은 시각 근거를 남기지 않을 수 있어, 이전 수신 거부와 구별하지 못하고
  최초 반영에서 다시 구독 취소될 수 있습니다.
  원본 list를 공유하는 테스트는 구독자/list별 비공개 체크포인트로 이전
  수신 거부의 중복 적용을 막습니다. 체크포인트는 로컬 시계가 아니라 실제로
  확인한 Listmonk 멤버십/수신 거부 시각을 사용하며, 무변경 동기화로 갱신하지
  않으므로 더 최신 수신 거부는 계속 반영합니다. 기존 원본 체크포인트가 있는데
  수신 거부 시각이 없거나 구버전 기록에 원본별 근거가 없으면 해당 수신자는
  변경하거나 완료 처리하지 않고 운영자 확인을 요구합니다. 다른 확실한 수신
  거부는 계속 반영하지만 list는 실패/보존 상태이고 성공 동기화 시각도 갱신하지
  않습니다. 체크포인트 자체가 없으면 시각 누락으로 더 늦은 멤버십 생성을
  입증할 수 없으므로 이전 수신 거부가 반영될 수 있습니다. stop/delete도 같은
  동기화를 사용합니다.
  다른 기존 테스트의 임시 list가 해당 원본을 참조하는 동안 체크포인트를
  보존할 수 있으며 CLI/MCP 테스트 응답에는 포함하지 않습니다. 원자적인
  동의 잠금은 아니므로 동시 원격 변경은 다시 확인해야 합니다.
  업그레이드 후 첫 tick은 로컬 테스트 기록이 남아 있는 경우에만 보존된
  list의 수신 거부를 옮깁니다. 구버전에서 이미 기록을 삭제한 테스트의 원격
  list는 자동으로 재발견할 수 없으므로 운영자가 수동 조정해야 합니다.
  campaign이나 list가 삭제된 뒤의 수신 거부 링크는 아무것도 기록하지 않습니다.
- **신뢰도 임계값 반영**: 저장된 `confidenceThreshold`로 alpha를 계산하여
  유의성 판정과 결과에 반영합니다.
- **통계 고도화**: A/B/C(3개 이상 변형) 테스트를 위한 Holm-Bonferroni
  보정, fixed-horizon 자격 게이트(endsAt, 최소 지속 시간, 변형당 최소
  샘플), chi-square goodness-of-fit 기반 SRM(샘플 비율 불일치) 감지.
  보고되는 `srmPValue`는 정확한 chi-square 꼬리 확률이며, 이 값이 0.001
  미만일 때에만 SRM으로 판정합니다. 기대값과 관측값은 변형 ID로 짝짓고,
  결과는 선언된 변형 순서로 보고되며, 재개된 생성이 campaign을 다른 순서로
  조정한 경우에도 첫 번째로 선언된 변형이 항상 대조군입니다. Holm 보정은
  유한하지 않거나 범위를 벗어난 p-value를 유의한 것으로 세지 않고
  거부합니다. 게이트 실패 또는 SRM 감지 시 `isSignificant`가 억제되고
  winner가 선언되지 않습니다. `analyze` 출력에 `correctedPValue`,
  `holmCorrected`, `srmPassed`, `srmPValue`, `fixedHorizonReasonCodes`
  필드가 포함됩니다.
- **클릭 수 가드**: 전환이 없는 테스트는 클릭률로 판정합니다. 어떤 변형의
  campaign 클릭 합계가 발송 수를 넘으면 그 합계는 클릭한 수신자 수일 수
  없으므로, 분석은 검정을 수행하지 않고 winner 없이
  `fixedHorizonReasonCodes`에 `clicks_exceed_sends:<변형>:<클릭>/<발송>`을
  보고합니다(run/tick은 이 테스트를 `inconclusive`로 종료합니다). 이런
  테스트는 전환을 기록해 판정하세요.
- **읽을 수 있는 Listmonk 오류**: 실패 메시지에 `[object Object]` 대신 HTTP
  상태와 Listmonk 메시지(예: `HTTP 404: Campaign not found.`)가 표시됩니다.

자세한 Listmonk API 동작과 spike 근거는
[`packages/abtest/README.md`](packages/abtest/README.md)를 참고하세요.

### 가설 사전 등록 및 수신자 도메인 층화

`abtest create`는 고급 실험 입력 두 가지를 받습니다:

- `--hypothesis '{...}'` — 사전 등록 가설(목표, 주요 지표, 기대 효과,
  담당자, 실험 범위). 서비스가 수신자 할당 전에 잠금(SHA-256 체크섬)
  처리하므로 수신자가 정해진 뒤에는 가설을 변경할 수 없습니다.
- `--enable-stratification` — 구독자를 이메일 도메인 제공자별로 분류하고
  제약된 할당량 행렬을 실제 수신자 슬라이스에 적용하여 각 제공자
  층(stratum)이 모든 변형/홀드아웃 그룹의 비례 배분을 받도록 합니다. 각
  층 안에서 구성원은 동일한 결정론적 digest 순서로 정렬되고 각 그룹은 해당
  할당량 칸을 채우므로, 테스트/홀드아웃과 변형별 총량은 여전히
  largest-remainder 매니페스트에서 오고 할당은 저장된 시드 아래 재현
  가능합니다. 이메일이 없는 구독자가 하나라도 있거나 할당량 계산이 실패하면
  프로비저닝은 층화 정의 없이 매니페스트 할당으로 되돌아갑니다.

```bash
listmonk-cli abtest create \
  --name "Subject Line Test" \
  --campaign-id 1 \
  --variants '[...]' --lists 1,2 \
  --enable-stratification \
  --hypothesis '{"objective":"CTR 향상","hypothesis":"짧은 제목이 CTR을 높인다","primary_metric":{"type":"click_rate","direction":"maximize"},"expected_lift":{"kind":"relative","value":0.1},"owner":{"id":"user-1"},"experiment_scope":{"channel":"email","experiment_family_key":"onboarding.welcome","attribution_window_hours":72,"exclusion_window_hours":168}}'
```

전체 검증 규칙, 층화 할당량 솔버, 한영(EN/KO) 가이드는
[`packages/abtest/README.md`](packages/abtest/README.md)를 참고하세요.

### 가설 기반 분석

사전 등록된 가설이 있는 테스트는 `abtest analyze`가 선언된 주요 지표
(`click_rate`, `conversion_rate`)와 방향(`maximize`/`minimize`)을 사용하여
winner를 선택합니다. 보고서에는 가설 목표, 기대 효과, 사전 등록 상태
(`verified`/`not_available`/`checksum_mismatch`)가 포함됩니다. checksum이
일치하지 않는 가설은 분석 전에 거부됩니다.

`revenue_per_recipient`는 주요 지표로 받지 않습니다. 유의성 검정은 비율
지표만 분석하므로 revenue로 사전 등록한 테스트는 결론에 도달할 수 없습니다.
`abtest create`는 저장소나 Listmonk에 접근하기 전에 명확한 오류로 이를
거부하며, 이전 버전에서 만든 테스트와의 호환을 위해 공개 입력 스키마에는 이
값이 남아 있습니다. 대신 `conversion_rate`로 사전 등록하고 revenue는 전환
이벤트로 기록하세요.

revenue 데이터가 있으면 보고서에 `Revenue`와 `Rev/Recipient` 컬럼이
포함되며, 통화 접미사(예: `Revenue (USD)`)가 표시될 수 있습니다. 이전
버전에서 `revenue_per_recipient` 주요 지표로 만든 테스트는 metrics 수집
전에도 항상 이 컬럼들을 표시합니다.

### 프리뷰 및 seed 발송 게이트

프리뷰 게이트는 launch 전에 콘텐츠 프리뷰 검사와 선택적 seed 발송을
요구합니다. 콘텐츠 변경 시 기존 승인이 무효화됩니다. 전체 API는
[`packages/abtest/README.md`](packages/abtest/README.md)를 참고하세요.

### 실험 충돌 가드

충돌 가드는 같은 family의 겹치는 실험이 같은 구독자를 노출시키지 않도록
방지합니다. 설치 단위 HMAC 키(`LISTMONK_OPS_COLLISION_KEY`)로 안정적인
cross-test subject key를 파생하고 atomic check-and-reserve participation
store를 사용합니다.

**다중 노드 주의:** `InMemoryExperimentParticipationStore`는 단일 노드 배포와
테스트에 적합합니다. 다중 노드 배포(여러 CLI 또는 MCP 프로세스)에서는 각
프로세스마다 별도의 in-memory store를 가지므로 충돌 검사가 노드 간에 공유되지
않습니다. 다중 노드 프로덕션에서는 공유 `ExperimentParticipationStore` 구현
(예: `(subject_key, family_key, active_window)` exclusion constraint가 있는
Postgres)을 사용해야 합니다.

전체 API, 정책, 한영 가이드는
[`packages/abtest/README.md`](packages/abtest/README.md)를 참고하세요.

## 운영 자동화 명령

```bash
# 1) 발송 전 게이트
listmonk-cli ops preflight --campaign-id 123 --check-links true --fail-on-warn false

# 2) 전달성 가드
listmonk-cli ops guard --campaign-id 123 --pause-on-breach true --confirm
# 참여도 위반(open/click rate)은 최소 100건 발송 후 평가됩니다.
# --minimum-sent로 변경 가능.

# 3) 구독자 위생 관리 (프리뷰)
listmonk-cli ops hygiene --mode winback --dry-run true --inactivity-days 90 --confirm
# 파괴적 실행에는 dry-run이 보고한 --subscriber-ids를 echo합니다.
# "비활성"은 프로필 updated_at이 오래되었다는 뜻이지 열람/클릭이 멈췄다는
# 뜻이 아니며, sunset blocklist는 리스트 구독 측면에서 되돌릴 수 없습니다
# (아래 참고).

# 4) 세그먼트 드리프트 스냅샷
# 두 임계치가 모두 0이어도 변화가 없으면 경보하지 않습니다.
listmonk-cli ops segment-drift --threshold 0.2 --min-absolute-change 50
# --baseline-mode lookback-mean으로 lookback 평균 기준 비교 가능.
# 안정적인 --sample-key(예: UTC 날짜)를 전달하면 완전히 동일한 재시도가
# 해당 기간의 저장된 측정을 재생하므로 중복 표본이 이중 가중되지 않습니다.

# 5) 템플릿 레지스트리/버전 관리
listmonk-cli ops templates-sync
listmonk-cli ops templates-history --template-id 10
listmonk-cli ops templates-promote --template-id 10 --version-id v_... --confirm
listmonk-cli ops templates-rollback --template-id 10 --confirm
# --to-version-id로 대상을 핀하면 애매한 재시도가 재생되거나 명시적으로
# 실패하고, 다른 버전으로 rollback되지 않습니다.

# 6) 데일리 다이제스트
listmonk-cli ops digest --hours 24 --output /tmp/listmonk-ops-digest.md
```

`ops hygiene`은 프로필 `updated_at`이 `--inactivity-days`보다 오래된 enabled
구독자를 선택합니다. Listmonk는 프로필 수정과 API blocklist에서만
`updated_at`을 앞당기며 발송, 열람, 클릭, opt-in 확인, 구독 취소, 리스트
추가는 이 값을 바꾸지 않습니다. 따라서 이 기준은 독자가 참여를 멈춘 기간이
아니라 아무도 프로필을 수정하지 않은 기간을 측정하며, 프로필이 한 번도
수정되지 않은 활발한 독자도 선택됩니다. 후보는 또한 Listmonk가 실제로
발송할 멤버십(어느 리스트에서든 confirmed이거나, single opt-in 리스트에서
unconfirmed이며, `--source-list-ids`를 지정하면 해당 리스트 중 하나)을
여전히 보유해야 하므로, 모든 리스트에서 구독 취소한 구독자는 winback
리스트에 추가되지 않습니다. Opt-in 방식은 list 엔드포인트에서 읽으며,
토큰이 읽을 수 없는 리스트의 unconfirmed 멤버십은 fail-closed로 제외되고
실행 결과가 그로 인해 제외된 구독자 수를 경고합니다. Winback은 후보를
`--target-list-id`(`--no-dry-run`에 필수)에 unconfirmed 멤버로 추가하며,
single opt-in 리스트는 이 멤버에게도 발송합니다. 대상 리스트의 기존 구독 취소
멤버십은 동의를 보존하기 위해 그대로 두며, 재시도에서도 추가 요청을 보내지
않습니다. **Sunset blocklist는 리스트 구독 측면에서
되돌릴 수 없습니다:** Listmonk는 모든 멤버십을 구독 취소로 바꾸며 blocklist를
해제해도 복원되지 않습니다. 파괴적 실행 결과는 `processedSubscribers`(모든
변경이 Listmonk에서 확인됨), `failedSubscribers`(오류 응답 또는 확인 누락,
리스트 추가 후 blocklist가 실패한 구독자 포함), `skippedAlreadyApplied`(활성
대상 멤버십이 이미 있거나 구독 취소 상태를 유지하기 위해 변경을 생략했고,
다른 변경도 요청되지 않은 경우)를 보고합니다.

템플릿 registry의 활성 버전은 내용이 Listmonk에서 live 상태인 저장 버전입니다.
`templates-sync`는 live 내용을 기록합니다. 활성 버전이 이미 그 내용을 담고
있으면(예: 승격한 이전 버전) 그대로 두고, 가장 최근에 관찰한 버전과 일치하면 그 버전을
활성화하며, 그 외에는 새 버전을 기록해 활성화합니다. promote와 rollback은 자신이
쓴 버전을 활성화합니다. Listmonk는 업데이트마다 transactional이 아닌 template의
subject를 template 이름으로 저장하며, registry는 이를 여전히 쓴 버전으로
취급합니다. Listmonk는 업데이트가 `body_source`를 생략하거나 비워도 기존 값을
유지하므로, promote와 rollback은 `body_source`가 있는 live 템플릿 위에 그것이 없는
버전을 쓰지 않고 거부합니다(두 버전이 섞인 상태를 남기지 않음).
새 capture는 `previousVersionId`를 저장합니다. 같은 registry-write revision 안에서는
관찰 순서상 직전 capture를 predecessor로 쓰고, 해당 revision의 첫 capture는
읽기 전에 조회한 활성 버전을 사용합니다. 겹친 sync의 registry merge가 capture 순서와
다르게 끝나도 링크를 capture 순서로 다시 맞춥니다. 각 capture는 읽기 직전의 관찰 순서
watermark도 저장하므로, 지연된 merge가 그 사이의 변경 없는 관찰을 predecessor에서
건너뛰지 않습니다. registry는 가장 최근의 현재 관찰이나 관리 쓰기와 일치한 버전도
저장합니다. 이 포인터가 없는 기존 schema-v1 저장소는 다음 관찰 전까지 history 마지막
버전을 사용하는 기존 동작을 유지합니다. CLI/MCP history 출력에 predecessor 링크를
포함하며, 링크가 없는 기존 저장 버전은 capture 순서를 사용합니다. 핀 없는 rollback은
registry lock 안에서 live 템플릿을 다시 읽어 predecessor를 복원합니다. 이 방식은 새
편집 전에 더 오래된 버전을 promote했어도 실제 활성 상태였던 버전으로 돌아갑니다.
`--to-version-id` 핀은 확인된 predecessor와 일치해야 하며, registry 밖에서 바뀐
live 내용을 덮어쓰도록 명시적으로 허용합니다. live 내용이 활성 버전과도
가장 최근에 관찰한 버전과도 일치하지 않으면(마지막 sync 이후 registry 밖에서 변경됨)
rollback은 대상을 추측하지 않고 실패합니다. 먼저 `templates-sync`로 live 내용을
기록하거나, `--to-version-id`로 rollback 대상을 명시하세요.

프리플라이트 링크 검사는 private/internal 호스트(loopback,
`localhost`/`*.localhost` 이름, private CIDR, link-local, 클라우드 metadata IP)를
차단하며 redirect를 수동으로 팔로우하며 각 hop마다 재검증합니다. 각 hop은 DNS를
한 번만 조회하고 HTTP(S) 연결을 검증된 주소에 고정하므로, DNS rebinding으로
검사 요청을 내부 주소로 돌릴 수 없습니다. DNS 조회에 실패한 호스트는 검증
불가(unverifiable)로 보고하며 요청을 보내지 않습니다. 깨진 링크 상세에는 정책
사유, 상태 코드, 로컬 오류 코드만 담고 원격 오류 문구는 포함하지 않습니다.
템플릿 promote는 `--expected-remote-hash`로
optimistic concurrency를 지원합니다. MCP/CLI operation 출력은 더 이상
절대 파일시스템 경로를 노출하지 않습니다.

### 통합 운영 조치 필요 상태 (읽기 전용)

```bash
listmonk-cli ops health --format json
listmonk-cli ops health --scope sequences --at 2026-11-07T00:00:00Z --worker-stale-ms 90000 --scan-limit 1000 --check --format json
# MCP: listmonk_ops_health({ scope: "all", at: "2026-11-07T00:00:00Z", scan_limit: 1000 })
```

공유 `ops.health`는 **기존 로컬 시퀀스/웹훅 파일 또는 전용 읽기 전용 리더를 통한 Postgres 저장소**를 조사합니다. Listmonk 클라이언트 인증/네트워크 호출, 파일·advisory 잠금, 파일 생성·복구, 스키마 초기화·마이그레이션, 작업 claim, 재시도·재생, 회로 초기화, 워커 시작 또는 실제 전송을 하지 않습니다. CLI/MCP가 동일한 수집기를 사용하며 MCP의 명시적 저장소/백엔드 설정도 반영합니다. MCP 시작 시 기존 설정 검증은 유지됩니다. `--scope all|sequences|webhooks`의 기본값은 둘 다이며, 사용하지 않거나 없는 범위 내 저장소를 빈 정상 저장소로 간주하지 않고 **unknown**으로 표시합니다.

심볼릭 링크가 아닌 일반 파일만 **4 MiB**까지 읽고, 각 컬렉션을 저장 순서 앞부분부터 `scan_limit`개(기본 1000, 최대 10000) 조사합니다. `coverage`에 전체/조사/잘림을 따로 표시하며 잘린 개수는 하한값입니다. `complete`는 조사 완전성이지 전송 가능성 보장이 아닙니다. 필수 메타데이터 오류·버전 불일치·누락·과대·읽기 오류·읽는 중 변경은 unavailable입니다. 전체 페이로드/리비전 토폴로지를 검증하지 않습니다.

`LISTMONK_OPS_SEQUENCE_DATABASE_URL` / `LISTMONK_OPS_WEBHOOK_DATABASE_URL`로 Postgres를 선택하면 health는 런타임 저장소(쓰기 전에 advisory lock 아래에서 스키마를 준비)를 **절대** 열지 않습니다. 대신 저장소마다 연결 하나로 `REPEATABLE READ, READ ONLY` 트랜잭션 하나를 열고(statement 5초 / lock 1초 타임아웃, 전체 기한 30초: 기한이 지나도 끝나지 않은 읽기는 중단하고 연결을 강제로 닫아 `postgres_timeout`으로 보고), 먼저 `listmonk_ops` 테이블과 저장된 스키마 버전을 확인한 뒤 분류에 필요한 컬럼만 제한된 `SELECT`로 읽습니다(`LIMIT scan_limit`, `coverage`용 정확한 `count(*)` 합계 포함): 정의 `id`/`status`, 등록 `sequence_id`·`status`·`next_run_at`·`lease_expires_at`와 `enrollment` jsonb의 `retryCount` 키, 엔드포인트 `id`·`enabled`·`circuit_state`·`circuit_open_until`, 전송 `endpoint_id`·`status`·`next_attempt_at`·`last_attempt_at`·`lease_expires_at`, 워커 `status`/`heartbeat_at`. ID는 레코드 연결에만 쓰이고 보고서에 나오지 않습니다. 정의/등록/엔드포인트는 생성 순서, 전송은 다음 시도 시각 순서, 워커는 최신 heartbeat 순서로 조사합니다. DDL, 마이그레이션, advisory·행 잠금, 행 쓰기를 실행하지 않습니다. 단, 일반 `SELECT`도 `ACCESS SHARE` 테이블 잠금을 잡으므로 동시에 DDL이 실행되면 lock 타임아웃까지 기다릴 수 있으며(`postgres_timeout`으로 보고). 리더는 `SELECT`가 아닌 문장을 전송 전에 거부합니다. 트랜잭션 안에서는 단일 `SELECT`/`WITH` 쿼리만 extended protocol로 보내므로 한 문자열에 두 번째 명령을 실을 수 없으며, `SELECT … INTO`, 행 잠금, 그리고 READ ONLY로 막히지 않는 부작용이 있는 함수(advisory lock, `pg_notify`, 다른 백엔드에 보내는 신호, `dblink`, large object 등)도 거부합니다. 스키마 누락(`schema_missing`), 구버전(`schema_outdated`), 신버전/인식 불가(`schema_unsupported`)와 연결·인증·타임아웃·권한 실패(`postgres_unreachable`, `postgres_auth_failed`, `postgres_timeout`, `postgres_permission_denied` 등)는 정제된 코드만 담아 **unknown**으로 표시하며, 연결 문자열과 서버 오류 문구는 보고서에 포함하지 않습니다. 형식이 잘못되었거나, 드라이버가 거부하는 옵션 또는 읽을 수 없는 인증서 파일이 담긴 연결 문자열은 `configuration_invalid`입니다. 사용자 이름, 비밀번호, 호스트의 예약 문자는 퍼센트 인코딩하세요(`%` 문자 자체는 `%25`). 다른 백엔드로 우회하지 않습니다. 전용 읽기 전용 역할 사용을 권장합니다(필수 아님):

```sql
CREATE ROLE listmonk_ops_health LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA listmonk_ops TO listmonk_ops_health;
GRANT SELECT ON ALL TABLES IN SCHEMA listmonk_ops TO listmonk_ops_health;
```

`GRANT … ON ALL TABLES`는 실행 시점에 존재하는 테이블에만 적용됩니다. 런타임 저장소가 스키마를 만든 뒤에 실행하세요. 스키마는 시퀀스나 웹훅의 워커 또는 그 저장소에 쓰는 명령이 해당 데이터베이스를 처음 열 때 만들어집니다. 읽기 명령은 스키마를 만들지 않습니다. `ops health`, `sequences simulate`, 아래의 런타임 status·목록·조회 명령, 그리고 sequence claim 저장소에 대한 `tx records`가 그렇습니다. 이 런타임 읽기 명령과 `tx records`도 이 역할로 실행할 수 있습니다. 테이블을 추가하는 업그레이드 뒤에도 다시 실행하세요. 예를 들어 웹훅 스키마 v2에서 `webhook_workers`가 추가되었습니다. 그 전까지 해당 저장소의 health는 `postgres_permission_denied`로 실패할 수 있습니다. 앞으로 만들어질 테이블까지 포함하려면 런타임 테이블을 만드는 역할(런타임 연결 문자열의 역할)이나 superuser가 다음을 실행합니다. `listmonk_ops_runtime`은 그 역할 이름으로 바꾸세요.

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE listmonk_ops_runtime IN SCHEMA listmonk_ops
  GRANT SELECT ON TABLES TO listmonk_ops_health;
```

데이터베이스의 `CONNECT` 권한을 `PUBLIC`에서 회수했다면 이 역할에 `CONNECT ON DATABASE`도 부여하세요.

`ops health`에서만 쓰는 역할이라면 테이블 전체 `SELECT` 대신 컬럼 단위 권한을 줄 수 있습니다. 이 역할은 health가 쓰는 컬럼만 읽지만, health가 `retryCount` 키를 읽으므로 `enrollment` 문서 전체는 여전히 읽을 수 있습니다. 기본 권한(default privileges)은 컬럼에 적용되지 않으므로 업그레이드로 health가 읽는 컬럼이 추가되면 권한도 추가하세요. `sequences simulate`에는 `listmonk_ops.sequence_definitions`의 `SELECT (definition)`도 필요합니다. 이 권한에는 transactional claim 테이블이 빠져 있으므로 이런 역할로는 `tx records`를 실행할 수 없습니다.

```sql
GRANT SELECT (key, value) ON listmonk_ops.sequence_runtime_meta, listmonk_ops.webhook_runtime_meta TO listmonk_ops_health;
GRANT SELECT (id, status, created_at) ON listmonk_ops.sequence_definitions TO listmonk_ops_health;
GRANT SELECT (id, sequence_id, status, next_run_at, lease_expires_at, enrollment, created_at) ON listmonk_ops.sequence_enrollments TO listmonk_ops_health;
GRANT SELECT (id, status, heartbeat_at) ON listmonk_ops.sequence_workers, listmonk_ops.webhook_workers TO listmonk_ops_health;
GRANT SELECT (id, enabled, circuit_state, circuit_open_until, created_at) ON listmonk_ops.webhook_endpoints TO listmonk_ops_health;
GRANT SELECT (id, endpoint_id, status, next_attempt_at, last_attempt_at, lease_expires_at) ON listmonk_ops.webhook_deliveries TO listmonk_ops_health;
```

심각도 우선순위는 `critical > unknown > warning > healthy`입니다. 모호한 시퀀스 결과, 엔진 재시도 한도에 도달한 실패, 웹훅 exhausted/DLQ, 신선한 워커 없이 관찰된 활성/사용 가능 대상의 기한 도래 후보를 표시합니다. 만료·누락된 실행 리스, 보존된 실패, 열린 회로와 비활성·누락 대상은 이유 및 **읽기 전용** 후속 명령과 함께 표시합니다. 기한 도래는 예약 후보 수일 뿐, 실행 가능한 단계·고정 리비전 유효성·동의·미래 전송 예측이 아닙니다. 일시정지된 정의는 활성 후보로 세지 않습니다. 웹훅 리스 만료만으로 원격 수신 성공 여부를 알 수 없습니다.

파일 저장소는 `checked_at`을 기준으로 비교합니다. `--at`이 없으면 Postgres 저장소마다 스냅샷 직후에 읽은 시각(`checked_at`보다 이르지 않음)을 기준으로 비교하므로, 연결을 여는 동안 기록된 heartbeat가 미래 heartbeat로 보이지 않습니다. `--at`은 모든 비교를 그 시각으로 고정하지만 과거 저장소 상태를 재현하지는 않습니다. heartbeat 나이가 임계값과 같으면 신선하고 초과하면 오래된 상태입니다. 워커는 자기 시계로 heartbeat를 기록하므로 비교 시각보다 최대 5초 앞선 heartbeat도 신선한 것으로 봅니다. 그보다 더 앞선 heartbeat(`future_heartbeat`)는 생존을 증명하지 못합니다. 실행 중(running) 워커 기록에 그런 heartbeat가 있으면 그 기록이 살아 있는 워커일 수 있으므로, 신선한 워커 없이 실행할 차례가 된 작업은 `critical`이 아니라 `unknown`으로 보고합니다. 비어 있는 큐만으로도 워커 생존을 증명하지 않습니다. 신선한 워커가 있으면 보존된 stale/failed 워커 기록만으로 생존 실패 경보를 내지 않습니다. 구독자 식별자/컨텍스트, URL/비밀값, 이벤트/메시지 본문, 워커 ID, 원시 오류는 출력하지 않습니다. 저장소별 독립 관찰이므로 **원자적·교차 저장소 상태/승인/전송 보장이 없습니다**. 안전한 후속 명령은 제한된 health 재조회 또는 오프라인 작업 카탈로그 조회뿐입니다. 런타임 status 명령은 제안하지 않습니다. MCP에서는 CLI 명령이 점검을 실행한 서버와 다른 백엔드를 가리킬 수 있기 때문입니다. 사용할 수 없는 소스는 오프라인 카탈로그만 제안합니다.

일반 조회는 결과 심각도와 무관하게 0으로 종료합니다. `--check`는 JSON 보고서를 유지하면서 범위 내 모든 구성요소가 완전하고 healthy인 경우만 0, 나머지는 **1**로 종료합니다. 잘못된 인수는 기존 CLI 검증 오류를 사용합니다. 읽기 전용 어댑터는 감사 기록이나 라이프사이클 이벤트를 쓰지 않습니다. SMTP/공급자/Listmonk 연결 검사 기능이 아닙니다.

## 서명형 Outbound Event Webhook

CLI와 MCP는 버전이 지정된 event envelope, endpoint registry, durable
outbox를 공유합니다. Endpoint에는 `secret_ref`만 저장하며 HMAC secret은 발송
시점에 해당 환경 변수에서 읽습니다. Secret 값 자체는 저장소에 기록하지
않습니다.

```bash
export LISTMONK_OPS_WEBHOOK_SECRET="<무작위-secret>"

listmonk-cli webhooks create \
  --name operations \
  --url https://events.example.com/listmonk \
  --secret-ref LISTMONK_OPS_WEBHOOK_SECRET \
  --event-filters 'operation.*,campaign.*,abtest.*' \
  --circuit-failure-threshold 5 \
  --circuit-cooldown-ms 300000

listmonk-cli webhooks test --id <endpoint-uuid> --confirm
listmonk-cli webhooks tick --dispatch-limit 25 --confirm
listmonk-cli webhooks reconcile
listmonk-cli webhooks reconcile --no-dry-run
listmonk-cli webhooks prune --older-than-days 30 --dry-run
listmonk-cli webhooks prune --before <cutoff> --ids <ids-from-dry-run> --no-dry-run --confirm
listmonk-cli webhooks deliveries list --status exhausted
listmonk-cli webhooks deliveries retry --id <delivery-uuid> --confirm
listmonk-cli webhooks runtime status
listmonk-cli webhooks runtime worker --interval-ms 5000 --confirm
listmonk-cli webhooks dlq list
listmonk-cli webhooks dlq replay --dry-run
listmonk-cli webhooks dlq replay --delivery-ids <ids-from-dry-run> --no-dry-run --confirm
listmonk-cli webhooks circuit reset --id <endpoint-uuid> --confirm
listmonk-cli webhooks inbound ingest \
  --provider ses \
  --provider-event-id <안정적인-provider-event-id> \
  --kind bounced \
  --message-id <provider-message-id>
```

필터는 정확한 event type, `campaign.*` 같은 family wildcard 또는 `*`를
받습니다. 초기 계약은 operation, campaign, subscriber, delivery, A/B test,
sequence, test event를 포함합니다. 자격 증명, 개인정보, 수신자 주소 이름을 가진
payload 필드는 저장 전에 재귀적으로 마스킹합니다. `apiKeys`, `refresh_tokens`,
`subscriberEmails` 같은 복수형·camelCase·snake_case·kebab-case 표기와 SES 형식의
`destination`, `source`, `to`, `from` 필드도 포함됩니다. 이메일 주소(URL
인코딩된 `%40` 형태 포함)가 들어 있는 문자열 값과 주소 자체인 객체 key도
마스킹하며, 주변 객체·배열 구조는 그대로 유지합니다.
감사 대상 CLI/MCP operation은 같은 execution ID로 `operation.started`,
`operation.blocked`, `operation.succeeded`, `operation.failed`를 자동 enqueue합니다.
Event 투영은 durable audit 저장 이후 best-effort로 처리하므로 webhook 저장소
장애가 operation 결과를 대체하거나 위험한 재시도를 유발하지 않습니다. 대상이
지정된 `webhooks test` 진단은 endpoint의 일반 event filter를 변경하지 않고
우회하여 전송합니다.
성공한 campaign schedule/start/pause/cancel, subscriber
create/update/blocklist, A/B lifecycle operation, sequence definition/enrollment
control도 같은 CLI/MCP 실행 경계에서 typed domain event로 투영됩니다.
Subscriber payload에는 resource ID 또는 batch
checksum과 개수만 포함하고 이메일 주소는 포함하지 않습니다.

요청에는 `X-Listmonk-Ops-Event-Id`, `X-Listmonk-Ops-Event-Type`,
`X-Listmonk-Ops-Timestamp`,
`X-Listmonk-Ops-Signature: v1=<hex>`가 포함됩니다. 수신 측에서는
`<timestamp>.<정확한-body>`를 HMAC 검증하고 replay 허용 시간(제공되는 verifier
기본값은 5분)을 벗어난 요청을 거부해야 합니다. 전달은 stable event ID를
사용하는 at-least-once 방식이며 exponential backoff, delivery history,
최종 `exhausted` 상태와 확인이 필요한 수동 재시도를 제공합니다.
다른 worker가 만료된 lease를 다시 가져가면 기존 dispatch는 형제 작업 결과를
유지하면서 해당 시도를 `skipped`로 보고합니다. 최종 상태는 공유 delivery
log에서 확인할 수 있습니다.

`exhausted` record는 DLQ로 다룹니다. Replay는 기본 dry-run이며, circuit
breaker는 연속 실패 후 cooldown이 끝나거나 운영자가 reset할 때까지 endpoint
claim을 멈춥니다. `webhooks runtime status`는 schema, backlog, circuit, DLQ,
running, stale, stopped, failed worker 상태를 보고합니다. 인증을 마친 provider adapter는 delivered,
bounced, complained, unsubscribed, delayed, rejected event를 같은 envelope로
수집할 수 있습니다. 안정적인 provider event ID로 중복 수집을 막고, provider
metadata도 같은 마스킹을 거친 뒤에 저장되거나 endpoint로 전달됩니다. 구독 해지
event에는 subscriber UUID가 필수이며 provider metadata는 16 KiB로 제한합니다.

JSON 저장소는 설정이 필요 없는 단일 호스트 기본값으로 유지됩니다. 기존 v1
파일은 호환되게 읽고 다음 mutation에서 v2로 저장합니다. 여러
CLI/MCP/worker 프로세스가 함께 처리하려면 대신
`LISTMONK_OPS_WEBHOOK_DATABASE_URL`을 설정하세요. PostgreSQL 구현은 정규화된
endpoint/delivery 테이블, transaction enqueue 중복 제거, `FOR UPDATE SKIP
LOCKED` claim, lease token fencing을 사용합니다. Postgres schema는 advisory
lock으로 보호되는 순차 migration으로 갱신하며, 갱신은 worker나 쓰기 명령이
저장소에 접근하기 전에 실행됩니다. 읽기 명령(`webhooks runtime status`,
`webhooks list`, `webhooks deliveries list`, `webhooks dlq list`와 대응하는 MCP
도구)은 schema를 만들거나 migration하지 않으므로, `ops health`용 읽기 권한만
가진 역할로도 실행할 수 있습니다. 아직 저장된 것이 없으면 빈 저장소로
보고합니다. 구버전 schema에서는 두 버전을 밝히며 실패하고, 다음 쓰기가
migration하면 다시 동작합니다. 신버전이거나 일부가 빠진 schema에서는 문제를
밝히며 실패합니다. `webhooks tick`은 만료 lease를
먼저 복구한 뒤 제한된 batch를 dispatch합니다. `webhooks reconcile`은 기본적으로
복구 내용을 preview하고 `--no-dry-run`으로 적용합니다. Reconciliation은 호출당
limit으로 batch 처리되므로, ambiguous retry가 순수 no-op가 아니라 다음 만료
delivery batch를 처리할 수 있습니다. 재시도 전 dry-run으로 남은 backlog를 확인하세요.
`webhooks prune`은 기본
dry-run이며, 파괴적 실행은 dry-run이 보고한 정확한 delivery 집합(`--ids`)과
timestamp(`--before`)를 그대로 전달합니다. 확인된 삭제가 현재 시계로 흔들리지
않고 retry도 아무것도 추가로 삭제하지 않습니다.

자격 증명, query string, fragment가 없는 public HTTPS endpoint만 허용하며,
`localhost`, `localhost.`, `*.localhost` 이름은 endpoint 생성·수정 시 거부합니다.
Dispatch 시 DNS/IP가 전역 라우팅 가능한 주소인지 다시 확인하고, 검증된 주소를
차례로 시도하면서 각 HTTPS 연결에 고정하며 redirect는 허용하지 않습니다.
`webhooks tick`을 scheduler에서 실행하거나 heartbeat를 기록하는
`webhooks runtime worker --confirm`을 service manager에서 실행하세요. Endpoint
등록만으로 background daemon이 시작되지는 않습니다. Worker는 일시적인 tick
실패를 제한된 exponential backoff로 재시도한 뒤 process supervisor가 재시작할
수 있도록 실패합니다. 두 worker의 systemd, Docker Compose, 영속성, 복구 예시는
[운영 worker 배포 가이드](docs/worker-deployment_ko.md)를 참고하세요.

## Headless 이메일 시퀀스

시퀀스는 CLI와 MCP가 공유하는 typed·revision 기반 workflow입니다. Enrollment는
생성 시점의 revision에 고정되므로 이후 sequence 수정이 실행 중인 subscriber
journey를 바꾸지 않습니다. MVP step은 `send`, `wait`, 절대 시각
`wait_until`, `condition`, `stop`입니다.

```bash
listmonk-cli sequences validate \
  --steps '[{"id":"welcome","type":"send","template_id":12},{"id":"delay","type":"wait","duration_seconds":86400},{"id":"stop","type":"stop"}]'

listmonk-cli sequences create \
  --name welcome \
  --steps '[{"id":"welcome","type":"send","template_id":12},{"id":"delay","type":"wait","duration_seconds":86400},{"id":"stop","type":"stop"}]'

listmonk-cli sequences enroll \
  --id <sequence-uuid> \
  --subscriber-id 42 \
  --context '{"plan":"pro"}'

listmonk-cli sequences enrollments list --status ambiguous
listmonk-cli sequences enrollments get --id <enrollment-uuid>
listmonk-cli sequences status
listmonk-cli sequences tick --limit 25 --confirm
listmonk-cli sequences reconcile --dry-run --confirm
listmonk-cli sequences reconcile --no-dry-run --confirm
listmonk-cli sequences worker --interval-ms 5000 --confirm
```

Worker는 매 `send` 직전에 subscriber를 다시 조회하고 blocklisted, disabled,
또는 반환된 모든 list에서 unsubscribed 상태이면 발송을 취소합니다.
`send` 단계는 messenger와 발신자를 고정하고 제목·콘텐츠 형식을 재정의하며
multipart plain-text 대체 본문을 제공할 수 있습니다. 모든 발송 옵션은 결정적
idempotency payload에 포함됩니다. Transactional 발송은
enrollment/revision/step으로 결정되는 idempotency key를 사용합니다. 발송 전
단계에서 확실히 실패한 요청은 jitter를 적용한 제한된
exponential backoff로 최대 24회 재시도하며, enrollment list/get 결과의
`retry_count`로 횟수를 확인할 수 있습니다. 응답이 유실된 발송은
`ambiguous`가 되며 자동
재시도하지 않습니다. Listmonk, Mailpit 또는 provider 근거를 확인한 후
`sequences reconcile --enrollment-id ... --resolution sent` 또는 `not_sent`와
`--no-dry-run --confirm`으로 명시적으로 복구합니다. 발송이 진행 중일 수 있는
`pending` claim은 `sequences reconcile`에서 바로 해결할 수 없습니다. 오래
남은 claim은 `tx records`로 조회하고 배달 여부를 별도로 확인한 뒤, 조회한
revision으로 `tx reconcile`을 실행하세요. `accepted` 결정 뒤에는 enrollment를
`sent`로, TTL 경과와 발송자 중지를 확인한 `retry` 결정 뒤에는 `not_sent`로
복구합니다.
`pending` 재생이 반복되면 재시도 한도에서 종료시키지 않고 `ambiguous`로
전환해 운영자 복구 경로를 유지합니다. 확인된 `accepted` sequence claim은
enrollment 복구까지 유지해 worker가 재개돼도 중복 발송을 막습니다.

기본 파일 저장소는 `~/.listmonk-ops/sequences.json`입니다. 여러 worker가
동시에 처리할 때는 `LISTMONK_OPS_SEQUENCE_DATABASE_URL`을 설정하세요.
Postgres 구현은 `FOR UPDATE SKIP LOCKED`, lease-token fencing,
advisory-lock 기반 schema 초기화를 사용하며, 초기화는 worker나 쓰기 명령이
저장소에 접근하기 전에 실행됩니다. webhook 런타임과 마찬가지로 읽기 명령
(`sequences status`, `sequences list`, `sequences get`, `sequences enrollments
list`, `sequences enrollments get`과 대응하는 MCP 도구)은 schema를 만들거나
migration하지 않습니다. Transactional idempotency
claim도 같은 데이터베이스에 저장하므로 모든 worker가 하나의 발송 판단을
공유하며, `tx records`로 이 claim을 조회해도 schema를 만들거나
migration하지 않습니다. webhook 런타임과 마찬가지로 PgBouncer 같은 transaction-mode
pooler를 위해 named prepared statement를 사용하지 않으며, 서버 NOTICE는
출력하지 않고 버립니다. `sequences status`는 due work,
ambiguous 상태, lease, running/stale/stopped/failed worker health를 보고하며
오래된 worker 기록은 retention 기간 뒤 정리합니다. Webhook runtime과 마찬가지로
`running`은 heartbeat가 최신인 worker만 세고, 비정상 종료된 worker 기록은
`stale`로 보고하며, 최신 worker가 due work를 처리하는 동안에는 healthy를
유지합니다(due work를 처리할 최신 worker가 없을 때만 unhealthy). Sequence
create/revise/enroll/pause/resume 및 운영자 reconcile은 typed `sequence.*`
outbound event로도 투영됩니다.

## Provider 및 Deliverability Doctor

Provider profile은 raw 자격 증명을 저장하지 않고 기대하는 발송 구성을
기술합니다. SES 연동은 표준 AWS credential chain 또는 이름이 지정된 로컬 AWS
profile을 사용하며, 계정·identity를 읽기 전용으로 조회하고 메일을 보내지
않습니다.

```json
{
  "schema_version": 1,
  "profiles": [
    {
      "id": "marketing-primary",
      "kind": "ses",
      "messenger": "email",
      "sending_domain": "news.example.com",
      "from_email": "newsletter@news.example.com",
      "smtp_hosts": ["email-smtp.ap-northeast-2.amazonaws.com"],
      "smtp_username_fingerprints": [
        "sha256:<listmonk-smtp-username의-sha256>"
      ],
      "mail_from_domain": "bounce.news.example.com",
      "region": "ap-northeast-2",
      "secret_ref": "aws:default",
      "webhook_source": "ses",
      "webhook_max_age_hours": 168
    }
  ]
}
```

SES의 `secret_ref`는 `aws:default` 또는 `aws:profile:<name>`만 허용합니다.
Profile 목록, 감사 이벤트, CLI 출력, MCP 결과에는 reference와 실제 자격
증명을 모두 노출하지 않습니다.
SES profile에는 활성 Listmonk SMTP pool이 사용하는 서로 다른 SMTP username의
SHA-256 지문도 모두 필요합니다. Username을 provider config에 기록하지 않고
다음처럼 지문을 생성할 수 있습니다.

```bash
printf '%s' "$LISTMONK_SMTP_USERNAME" | shasum -a 256
```

결과를 `smtp_username_fingerprints`에 `sha256:<hex>` 형태로 저장합니다.
Doctor는 원본 username과 설정된 지문을 결과에 노출하지 않습니다.
Listmonk 설정 중 doctor가 결과에 그대로 표시하는 값은 SMTP host와
`app.from_email`뿐이며, 비밀번호·키·URL 값 설정은 읽지 않습니다. Host 필드에
SMTP URL(`smtps://user:pass@host:465`)을 붙여 넣은 경우 userinfo는
`[redacted]`로 치환되어 표시됩니다.

```bash
listmonk-cli providers list
listmonk-cli providers status --provider-id marketing-primary
listmonk-cli providers test --provider-id marketing-primary
listmonk-cli providers quota --provider-id marketing-primary
listmonk-cli providers webhook-status --provider-id marketing-primary
listmonk-cli deliverability dns-check --provider-id marketing-primary
listmonk-cli deliverability doctor --provider-id marketing-primary
```

Doctor는 Listmonk messenger·bounce 설정, SES 계정 quota·identity 상태,
DMARC/DKIM/custom MAIL FROM DNS, From-domain 정렬, Listmonk의 최신 일치
bounce event를 하나의 보고서로 합칩니다. Provider event가 아직 한 번도 없다면
webhook freshness를 실패로 추측하지 않고 `unknown`으로 보고합니다. 설정된
Listmonk messenger와 실제 `app.from_email`을 검증하고(v6는 문자열, v7은
주소 목록이며 둘 다 허용하고 모든 주소를 provider sending domain과
대조합니다), 제한된 DMARC DNS
tree walk로 상속 policy와 strict/relaxed 정렬을 판정하며, CNAME 위임과 직접
TXT DKIM 레코드 중 모호하지 않은 단일 구성을 검증합니다. Campaign은 provider
profile이 아니라 messenger를 선택하므로, SMTP endpoint가 달라도 같은 messenger
이름을 재사용하는 provider profile은 binding 검사에 실패하며,
provider profile은 Listmonk 기본 `email` messenger만 허용합니다. Custom HTTP
messenger는 별도의 발송 backend이므로 SMTP provider binding의 증거가 될 수
없습니다. 하나의 Listmonk SMTP pool은 하나의 profile로 기술하고, pool의 모든
endpoint를 `smtp_hosts`에 나열합니다. 활성 host 전체 집합과 설정된 SMTP
username 지문 집합이 정확히 일치해야 준비 완료로 판정합니다. 각 예상 host는
활성 route에 한 번만 존재해야 하므로 중복, 일부 누락, 예상하지 않은 route는
fail-closed로 처리합니다. Generic SMTP가 직접 SPF 정책을 사용한다면 가능한
발신자 범위를 `expected_spf_ip_ranges`에 모두 지정하고, provider include
정책을 사용한다면 대신 `expected_spf_include`를 지정합니다. Direct range
검증은 SPF term 순서와 CIDR 포함 관계를 따르고 nested include까지 공통
DNS·void lookup budget으로 재귀 평가합니다. 여러 include 경로가 각각 승인한
일부 발신자 범위를 보존하며, `a`/`mx` mechanism은 주소 record 존재 여부만
확인하지 않고 해석한 A/AAAA 범위를 설정된 발신자 범위와 대조합니다. IPv4와
IPv6의 void lookup budget을 독립적으로 평가하고, 한 MX exchange에서 주소
record가 10개를 초과하면 fail-closed로 처리합니다. SPF network로 유효하지
않은 scope가 붙은 IPv6 literal은 거부하며, provider가 반환한 DKIM selector는
DNS 조회 전에 유효성을 검사합니다. SES identity 조회에 성공한 경우 custom
MAIL FROM 결과를 권위 있는 값으로 사용하며, `mail_from_domain`은 identity
조회가 불가능할 때만 fallback 근거로 사용합니다. 여러 profile이 같은 webhook
source를 공유하면 Listmonk event를 특정 profile에 귀속할 수 없으므로
freshness는 `unknown`으로 유지됩니다. 일시적인 DNS 오류는 `unknown`으로
구분하고 SES sandbox 상태는 전체 준비 완료 판정을 차단합니다. Generic SMTP
profile은 Listmonk, DNS, webhook 진단을 지원하고 provider API·quota probe는
`unsupported`로 보고합니다. Native bounce 점검은 Listmonk 6.2와 Listmonk 7의
설정을 모두 읽습니다. Listmonk 7에서 각 source에 필요한 설정은
[Listmonk 7로 업그레이드](docs/listmonk-7_ko.md#native-bounce-webhook)에
있습니다.

## OpenAPI 재생성 (Hey API)

SDK는 `@hey-api/openapi-ts`로 생성합니다.

1. 태그된 upstream 파일 또는 프로젝트 overlay 업데이트 방법 확인:
   - `packages/openapi/spec/README.md`
2. SDK 재생성:

```bash
bun run --cwd packages/openapi generate
```

생성 산출물 경로:
- `packages/openapi/generated/*`

기본 컴파일러 graph는 수기 OpenAPI 모듈과 TypeScript 테스트를 명시적
root로 사용합니다. `bun run graph:coverage`로 공유 operation registry가 MCP
어댑터와 direct-import 테스트에 계속 연결되는지 검증할 수 있습니다. 생성 SDK
내부까지 graph root로 조사할 때는 별도 debug 설정을 사용합니다.

```bash
# 공유 operation registry·MCP 어댑터·직접 테스트 앵커 검사
bun run graph:coverage

# 생성 SDK 내부를 명시적 graph root로 조사
bun run graph:openapi:dump
bun run graph:openapi:view
```

## MCP 서버

개발 서버 실행:

```bash
bun run --cwd packages/mcp dev
```

주요 엔드포인트:
- `GET /health`
- `/mcp` (표준 MCP Streamable HTTP)
- `POST /tools/list`
- `POST /tools/call`

도구 목록 및 E2E 실행 흐름은 [packages/mcp/README.md](./packages/mcp/README.md)를 참고하세요.

## 트러블슈팅

- CLI 인증 오류가 나면 `LISTMONK_API_TOKEN`, `LISTMONK_USERNAME` 값을 확인하세요.
- 로컬 Listmonk 준비가 늦으면 로그를 확인하세요:

```bash
docker compose logs -f listmonk
docker compose logs -f db
```

- 컨테이너를 재생성했다면 SMTP 설정을 다시 적용하세요:

```bash
./setup-smtp.sh
```

### 렌더링 결과 기반 캠페인 사전 검사

사전 검사는 본문의 단어나 중괄호 개수 대신, 공통 템플릿 푸터를 포함한
서버 렌더링 미리보기를 검사합니다. HTML 앵커 또는 일반 텍스트 URL에
Listmonk 기본 구독 관리 경로가 있어야 통과합니다. 미리보기 오류나
비어 있거나 과도하게 큰 결과는 검사 실패로 처리합니다.

링크 상태 검사는 렌더링된 일반 링크와 일반 텍스트 미리보기의 URL을 대상으로
하며 구독 관리·옵트인·
추적 경로, 인식 가능한 인증 경로와 자격 증명 쿼리 링크는 방문하지 않습니다.
동작을 알 수 없는 사용자 정의 액션 링크가 있으면 `check_links`를 끄세요.

이 검사는 샘플 렌더링 기준이며 모든 구독자별 조건부 분기, CSS 가시성,
사용자 정의 해지 서비스까지 보장하지 않습니다. 기본 경로의 존재를 검사할
뿐 외부 해지 엔드포인트의 소유권·접속 가능성을 증명하지 않으며, 영구적인
발송 승인 토큰을 만들거나 이후 발송을 원자적으로 처리하지 않습니다.

### 시퀀스의 리스트별 수신 조건

뉴스레터 발송 단계에 `consent_list_ids`를 추가합니다. CLI의
`sequences create/update` JSON과 MCP에서 같은 단계 스키마를 사용합니다.

```json
{"id":"newsletter","type":"send","template_id":1,"consent_list_ids":[42]}
```

지정한 모든 리스트에서 현재 수신이 허용되어야 합니다. 구독 해지 또는
멤버십 부재 시 발송 전에 등록 건을 취소하며, 다른 리스트의 구독으로
대체하지 않습니다. confirmed 상태는 허용하고, unconfirmed 상태는 최신
리스트 조회 결과가 단일 옵트인일 때만 허용합니다. 설정이나 리스트 조회
권한을 확인할 수 없으면 발송하지 않습니다. 전역 차단은 항상 우선합니다.
등록 이후에도 매 발송 단계 직전에 다시 검사합니다.

**전환 시 주의:** 필드가 없는 기존 단계는 트랜잭셔널 동작을 유지하므로
뉴스레터 목적에는 조건을 명시적으로 추가해야 합니다. 기존 등록 건은
등록 당시 리비전에 고정돼 있어 정의를 수정해도 소급 적용되지 않습니다.
기존 등록 건을 정지·정리하고 재등록 여부를 검토하세요. 구버전은 이 필드를
강제하지 않으므로 모든 워커와 쓰기 클라이언트를 먼저 업그레이드해야 합니다.

### 발송 품질 가드의 관찰 정책

`ops guard --pause-on-breach`는 **running** 캠페인의 반송 기준 초과에만
자동 정지를 적용합니다. 열람·클릭률 기준 초과는 기본적으로 경고이며,
`--minimum-sent`(100건)와 `--minimum-observation-seconds`(3600초)를 모두
충족한 후 평가합니다. `started_at`이 없거나 잘못됐거나 미래이면 참여율을
평가하지 않습니다.

참여율에 따른 자동 정지를 명시적으로 사용하려면
`--pause-on-breach --pause-on-engagement-breach --confirm`을 지정합니다.
MCP에서도 대응되는 `pause_on_breach`, `pause_on_engagement_breach`,
`minimum_observation_seconds` 필드를 사용합니다.
`campaign.deliverability-guard` 플레이북은 불리언
`pause_on_engagement_breach` 입력을 명시적으로 요구합니다. `false`면 반송
기준 초과만 정지하고, `true`면 승인 후 관찰 조건을 충족한 열람·클릭 기준
초과도 정지할 수 있습니다.

가드는 캠페인을 읽기 전에 반송 목록을 먼저 조회하므로, 반송률의 분모인
`sent`가 반송 수보다 오래된 값이 되지 않습니다. 보고하는 지표와 기준 초과
목록, 정지 판단은 모두 이 한 번의 조회에서 나오며, 그 시점에 이미 running이
아닌 캠페인은 정지하지 않고 현재 상태로 보고합니다. 가드의 정지는 캠페인
버전이 아니라 이렇게 관찰한 `running` 상태에 묶입니다. Listmonk는 발송 중인
캠페인의 `updated_at`을 발송 배치마다 갱신하므로, 버전 일치를 요구하면 반송이
빠르게 쌓이는 발송에서 정지가 자주 실패하기 때문입니다. 공통 상태 전이 규칙이
쓰기 직전에 캠페인을 다시 읽어, 여전히 running이면 정지하고 이미 paused이면
아무것도 하지 않으며, 그 순간 finished나 cancelled가 됐으면 상태 변경 요청
없이 실패합니다. scheduled 캠페인은 직접 정지하지 않습니다. 수동
`campaigns pause --expected-updated-at`은 정확한 버전 검사를 그대로 유지하므로,
발송 중인 캠페인은 이 옵션 없이 정지하세요.

## 라이선스

[MIT](LICENSE) © imjlk
