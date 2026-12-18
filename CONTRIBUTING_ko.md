# 기여 가이드

[English](./CONTRIBUTING.md) | 한국어

이 저장소는 PR 중심 흐름으로 운영합니다.

보안 신고는 [SECURITY.md](./SECURITY.md)를 따르세요. 의심되는 취약점을 공개 이슈로 올리지 마세요.

## 기본 흐름

1. 최신 `main`에서 시작합니다.
2. 기능 브랜치를 만듭니다.
3. 변경 작업을 진행합니다.
4. 릴리즈 대상 패키지를 건드렸다면 Sampo changeset을 추가합니다.
5. `main` 대상으로 PR을 엽니다.
6. CI 통과 후 PR을 머지합니다.
7. 버전 반영, npm 배포, 태그 생성은 GitHub Actions에 맡깁니다.

기능 작업은 `main`에 직접 push하지 않는 것을 기본 원칙으로 둡니다.

## 릴리즈 대상 패키지

아래 경로를 변경하는 PR에는 changeset이 필요합니다.

- `apps/cli`
- `packages/openapi`
- `packages/operations`
- `packages/common`
- `packages/abtest`
- `packages/automation`
- `packages/mcp`

추가 명령:

```bash
bun run release:add
```

필요하면 로컬에서 릴리즈 계획도 확인합니다.

```bash
bun run release:plan
```

두 명령 모두 `bun install`이 설치하지 않는 Sampo CLI를 호출합니다. CI는
`cargo install sampo --version 0.21.0 --locked`로 설치합니다. CLI가 없으면
`.sampo/changesets/<name>.md`를 직접 작성해도 됩니다. 예:

```md
---
npm/@listmonk-ops/cli: patch (Fixed)
---

사용자에게 보이는 변경을 설명합니다.
```

Renovate PR은 예외입니다.

- Renovate가 디펜던시 PR을 자동으로 생성합니다.
- 해당 PR이 릴리즈 대상 패키지를 변경하면 `.github/workflows/renovate-changeset.yml`가 generic changeset을 PR 브랜치에 커밋합니다.
- 사람이 작성한 PR은 계속 직접 changeset을 추가하는 흐름을 유지합니다.

## CI와 릴리즈

PR 검증:

- `CI`
- `Sampo Changeset Check`

`CI`의 `local-stack-smoke` 작업은 다음 Listmonk 릴리즈를 대상으로
`local-stack-smoke (Listmonk v7 beta)`로도 실행됩니다. 이 작업이 실패해도
`CI`는 실패하지 않습니다. 실패는 작업의 실행 요약에 보고되며, 아래 릴리즈
체크에도 복사되지 않습니다.

`main` 머지 후:

1. `main`에서 `CI`가 실행됩니다. `.github/workflows/sampo-release-publish.yml`는
   이 저장소(fork가 아닌)의 CI 실행이 성공했을 때만 `workflow_run`으로 시작하며,
   CI가 검증한 커밋을 그대로 체크아웃합니다.
2. 대기 중인 changeset이 있으면 Sampo가 버전 변경과 changelog를 담은
   `sampo/release` PR("chore(release): publish packages")을 만들거나 갱신합니다.
   이 단계에서는 아무것도 배포하지 않습니다.
3. 같은 워크플로가 이어서 그 릴리즈 브랜치 커밋에 `CI` 워크플로를 호출하고,
   `build-and-test`와 `local-stack-smoke` 체크를 해당 커밋에 게시합니다.
   기본 `GITHUB_TOKEN`으로 열거나 갱신한 PR은 `pull_request` 워크플로를
   신뢰성 있게 시작하지 않기 때문에, 이 단계는 `pull_request` 이벤트에
   의존하지 않습니다. 따라서 릴리즈 PR의 직접 `CI` 체크는
   `action_required` 또는 `UNSTABLE`로 보일 수 있습니다. 이는 예상된
   동작이며 통과 기준이 아닙니다. 통과해야 하는 체크는 릴리즈 커밋의
   `build-and-test`와 `local-stack-smoke`이며, `verify-release-pr` /
   `report-release-pr-ci`가 그 커밋에 게시합니다. 게시된 체크의 Details 링크는
   실행을 열지 않으므로 체크 요약에 있는 실행·작업 링크를 사용하세요. 일반
   `pull_request` CI가 돌도록 PAT나 GitHub App 토큰을 쓰는 것은 저장소
   소유자의 선택이며, 이 저장소에는 설정되어 있지 않습니다.
4. 그 체크가 통과하고 모인 변경을 배포할 준비가 되면 릴리즈 PR을 머지합니다.
5. 그 머지의 CI가 성공하면 워크플로가 워크스페이스를 빌드하고
   `bun run check`와 `bun run test`를 실행한 뒤, OIDC trusted publishing과
   provenance로 npm 패키지를 배포하고 패키지 버전 태그를 push합니다.

메인테이너는 `main`에서 `workflow_dispatch`로 워크플로를 수동 실행할 수도
있습니다. 이때는 CI 성공 조건을 건너뛰지만, 배포 전 빌드·검사·테스트 단계는
그대로 실행됩니다. 다른 브랜치나 태그에서 실행하면 모든 작업을 건너뜁니다.

CLI 바이너리 릴리즈:

- `.github/workflows/cli-github-release.yml`는 태그 push 또는 명시적 dispatch로
  scoped `@listmonk-ops/cli-v*` 태그를 빌드하고, 플랫폼별 아카이브와 SHA-256
  `checksums.txt`를 첨부합니다. `@listmonk-ops/cli-v<semver>` 형식이 아닌 태그는
  빌드 전에 거부하며, dispatch는 같은 이름의 브랜치가 아니라
  `refs/tags/<tag>`를 빌드합니다.
- 릴리즈 워크플로는 Sampo가 새 CLI 태그를 배포한 뒤 이 워크플로를 dispatch합니다.
  `GITHUB_TOKEN`으로 만든 태그만으로는 다른 워크플로가 시작되지 않습니다.

## 로컬 개발

기본 명령:

```bash
bun install
bun run check
bun run build
bun run test
```

### TypeScript 7과 ttsc

이 저장소는 TypeScript 7을 고정해 사용하며, 컴파일러 기반 타입 검사·린트·
포맷을 모두 `ttsc`로 수행합니다. Biome, ESLint, Prettier는 개발 도구 체인에
포함하지 않습니다.

```bash
# 직접 관리하는 TypeScript·JavaScript 파일 포맷
bun run format

# 의미론적 타입 진단 없이 린트 규칙 검사
bun run lint

# 안전한 린트 수정과 포맷 적용 후 린트 재검사
bun run lint:fix

# 모든 워크스페이스를 TypeScript 7로 타입 검사
bun run typecheck

# 로컬 품질 게이트: lint, typecheck, operations spec, 그래프 검사
# (CI에서는 포맷을 별도로 검사)
bun run check
```

린트·포맷 규칙은 `lint.config.ts`에서 관리합니다. `tsconfig.quality.json`은
린트와 포맷 대상인 직접 관리 TypeScript·JavaScript 코드를 정의하며, 생성
코드와 빌드 산출물은 제외합니다. 포맷은 파일을 수정하는 작업이므로 CI는
`bun run format` 실행 결과에 diff가 생기면 실패시키고, 이어서
`bun run check`를 실행합니다.

`tsconfig.typecheck.json`은 내부 워크스페이스 패키지를 소스 엔트리포인트에
연결하고 모노리포를 하나의 프로그램으로 검사합니다. 따라서 깨끗한
체크아웃에서도 `dist/*.d.ts`를 미리 빌드하지 않고 `bun run typecheck`를
실행할 수 있습니다.
이 프로그램은 워크스페이스 소스, CLI와 패키지 테스트, 타입 테스트, 저장소
스크립트를 포함합니다. `bun test`는 타입을 검사하지 않고 제거만 하므로
테스트의 타입 오류는 `bun run typecheck`(그리고 `bun run check`)가 보고하며,
테스트 파일이 이 프로그램에서 빠지면 `bun run graph:check`가 실패합니다.

워크스페이스 컴파일과 선언 파일 빌드는 `ttsc`를 사용합니다. Bun으로
번들링하는 CLI의 최상위 빌드는 번들링 전에 `ttsc --noEmit`을 실행하며,
네이티브 릴리스 워크플로도 산출물 생성 전에 같은 검사를 반복합니다.

`packages/openapi` 워크스페이스에만 TypeScript 5.9 호환 런타임을 중첩해
둡니다. `@hey-api/openapi-ts`가 코드 생성 중 구형 JavaScript 컴파일러 API를
직접 import하기 때문입니다. Bun의 isolated workspace linker가 이 런타임과
peer 해석을 OpenAPI 패키지 안에 격리합니다. 이 패키지의 `build`, `lint`,
`typecheck` 명령은 계속 `ttsc`를 호출하므로 실제 컴파일은 TypeScript 7로
수행합니다. ttsc는 가장 가까운 패키지의 컴파일러를 사용하므로, 이 패키지는
네이티브 TypeScript 7을 `@typescript/native` npm alias(`npm:typescript@7.x`)로
함께 선언하며 ttsc는 구형 `typescript` 항목보다 이 alias를 우선합니다.
업그레이드할 때는 이 alias를 루트 `typescript`와 같은 버전으로 유지하세요.

VS Code에서는 추천 확장인 `samchon.ttsc`를 설치하세요. 저장소의 워크스페이스
설정은 TypeScript 저장 시 포맷에 이 확장을 사용합니다.

### npm 배포 패키지 형태

npm 사용자는 Bun으로 번들링한 CLI와 CLI가 의존하는 `@listmonk-ops/*` 패키지를
함께 설치합니다. 모든 배포 번들은 이 워크스페이스 의존성을 external로 유지해
각 패키지를 한 번만 로드하고 패키지 간 `instanceof` 검사가 동작하도록 합니다.
네이티브 바이너리 빌드만 이 패키지들을 함께 포함합니다. 런타임 패키지는
`typescript`를 dependency나 peer dependency로 선언하지 않으며,
`packages/openapi`의 TypeScript 5.9 런타임도 코드 생성용 개발 의존성입니다.
`bun test scripts`가 이 규칙을 검사합니다.

`bun run build` 이후 다음 명령으로 설치 결과를 검증합니다.

```bash
bun run check:cli-npm-install
```

이 명령은 릴리즈 워크플로와 같은 방식으로 `bun pm pack`을 사용해 CLI와
워크스페이스 의존성을 패킹하고, 임시 npm 프로젝트에 tarball을 설치한 뒤 설치된
`listmonk-cli`를 오프라인으로 실행합니다. 서드파티 의존성은 설정된 npm
레지스트리나 캐시에서 가져오며, npm이 설치되어 있지 않으면 검사를 건너뜁니다.
설치는 캐시된 레지스트리 메타데이터를 우선 사용합니다. 의존성이 버전을 배포하기
전에 캐시된 메타데이터 때문에 npm이 `ETARGET`(범위에 맞는 버전 없음)을 보고하면,
검사는 재시도를 로그로 남기고 `--prefer-online`으로 한 번 더 설치합니다. CI는
워크스페이스 빌드 후 이 검사를 실행합니다.

### 배포 선언 파일

라이브러리 소스는 `bundler` 해석으로 컴파일되므로 같은 패키지의 모듈을 확장자
없이 import하고, `ttsc`는 이 specifier를 생성하는 선언 파일에 그대로 복사합니다.
각 라이브러리 빌드는 선언 파일을 생성한 뒤
`scripts/rewrite-declaration-specifiers.ts`를 실행해 `dist/**/*.d.ts`의 모든
상대 import를 실제로 해석되는 파일의 런타임 이름(`./client.js` 또는
`./client/index.js`)으로 바꿉니다. 따라서 소스의 import에 확장자를 추가하지
않아도 배포 타입이 `bundler`, `node16`, `nodenext`에서 모두 해석됩니다. 선언
파일이 생성되지 않은 파일을 import하면 빌드가 실패하며, 런타임 JavaScript는
수정하지 않습니다.

`bun run build` 이후 다음 명령으로 패킹된 선언 파일을 사용자와 같은 방식으로
타입 검사합니다.

```bash
bun run check:package-types
```

이 명령은 선언 파일을 배포하는 모든 패키지를 `bun pm pack`으로 패킹해
TypeScript 5.0, 5.4, 5.9와 저장소의 TypeScript 7 릴리스를 사용하는 임시 npm
프로젝트에 설치하고, 모든 공개 엔트리포인트와 서브패스 export를 import하는
모듈을 `bundler`, `node16`, `nodenext` 해석과 `skipLibCheck: false`로
컴파일합니다. `operations`, `automation`, `abtest`의 zod 4 타입은
TypeScript 5.4가 필요하므로 TypeScript 5.0에서는 이 패키지들을 건너뜁니다.
CLI 설치 검사와 마찬가지로 npm 레지스트리나 캐시를 사용하고 `ETARGET`이면
`--prefer-online`으로 한 번 재시도하며, npm이 설치되어 있지 않으면 검사를
건너뛰고, CI는 워크스페이스 빌드 후 이 검사를 실행합니다.

### TypeScript 코드 그래프

`@ttsc/graph`는 로컬 아키텍처 탐색에 사용할 수 있고, 코딩 에이전트에는
선택적으로 등록해 쓰는 MCP 서버로 제공됩니다. `tsconfig.graph.json`은
워크스페이스 패키지를 빌드 산출물이 아닌 소스 엔트리포인트에 연결합니다.

```bash
# 컴파일러가 해석한 그래프를 JSON으로 출력
bun run graph:dump

# 로컬 인터랙티브 그래프 뷰어 실행
bun run graph:view

# 공유 operation registry·MCP 어댑터·직접 테스트 앵커 검사
bun run graph:coverage

# 생성 OpenAPI SDK 파일을 명시적 debug root로 포함
bun run graph:openapi:dump

# graph·typecheck root와 CLI/MCP -> operation -> OpenAPI 호출 계약 검증
bun run graph:check
```

list operation 파일럿은 의도적으로 named operation invoker를 노출합니다.
기본 graph 계약은 CLI와 MCP 어댑터가 이 invoker, 수기 OpenAPI 경계,
direct-import 테스트까지 실제 call edge로 연결되는지 검증합니다. registry를
확장할 때도 이 named 경계를 유지하세요. callback 등록만으로는 컴파일러
graph가 런타임 dispatch를 따라갈 수 없으므로 같은 계약을 대체하지 못합니다.

저장소는 graph MCP 서버를 어떤 클라이언트에도 등록하지 않습니다. 에이전트
지침의 블라인드 평가에서 서버를 받은 에이전트가 한 번도 호출하지 않았기
때문입니다. 사용하려면 체크아웃에서 잠금된 의존성을 `bun run graph:mcp`로
실행하는 서버를 직접 등록하세요. 예를 들어 저장소 루트에서
`claude mcp add ttsc-graph -- bun run graph:mcp`를 실행하거나,
`~/.codex/config.toml`에 `command = "bun"`, `args = ["run", "graph:mcp"]`,
체크아웃의 절대 경로로 지정한 `cwd`를 담은 `[mcp_servers.ttsc-graph]`
테이블을 추가합니다. 이 테이블은 모든 Codex 세션에 적용되고 항상 그 체크아웃
하나를 읽으므로 `cwd`는 작업 중인 클론이나 워크트리를 가리키게 하세요. 최초
`bun install` 뒤 그래프 도구가 보이지 않으면 클라이언트를 재시작하세요. MCP
프로세스는 시작 시점의 graph 스냅샷을 사용하므로 브랜치를 전환하거나 graph
설정을 바꾼 뒤 결과가 stale해 보이면 클라이언트를 재시작하세요. 재시작
전에는 dump 명령으로 최신 스냅샷을 확인할 수 있습니다.

로컬 Listmonk 스택이 필요하면:

```bash
docker compose up -d
./setup-smtp.sh               # Listmonk가 healthy 상태가 될 때까지 대기
bun run stack:bootstrap-auth  # API 사용자와 토큰(/tmp/listmonk-ops-api-token) 준비
```

다른 고정 Listmonk 릴리즈를 실행하려면 위 명령 전에 `LISTMONK_IMAGE`(예:
`listmonk/listmonk:v7.0.0-beta.3`)를 export하세요. `docker compose`는 그
이미지를 기동하고, `stack:bootstrap-auth`는 태그에 적힌 릴리즈를 기대합니다(태그에
버전이 없으면 `LISTMONK_EXPECTED_VERSION`을 설정). Listmonk는 기동할 때
데이터베이스를 마이그레이션하고 다운그레이드를 지원하지 않으므로, 이전 이미지로
돌아가기 전에 `docker compose down -v`를 실행하세요.

선택 검증:

```bash
bun run test:e2e
bun run ops:smoke
```

두 검증 모두 공유 연결 프로필(`defaultProfile`, `LISTMONK_OPS_CONFIG`,
`LISTMONK_OPS_PROFILE`)을 무시하며, 확인한 대상이 `localhost`, `127.0.0.1`,
`[::1]`이 아니면 첫 요청 전에 중단합니다. 명시적으로 승인된 원격 대상에만
`LISTMONK_OPS_SMOKE_ALLOW_REMOTE=1` 또는 `LISTMONK_E2E_ALLOW_REMOTE=1`을 설정하세요.

## 머지 이후

머지할 때마다 `main`에 커밋이 추가되며, `sampo/release` PR을 머지하면 bot이
작성한 release commit도 추가됩니다. 그 뒤의 배포는 태그만 추가합니다.

그래서 PR이 머지되는 즉시 로컬 `main`은 `origin/main`보다 뒤처집니다.

다음 작업을 시작하기 전에는 아래처럼 최신 상태를 먼저 맞추는 흐름을 권장합니다.

```bash
git checkout main
git pull --ff-only origin main
```

## CI에서 빌드 결과 재사용

`bun run check`와 `bun run build` 이후 `bun run test:built`를 실행하면
워크스페이스 의존성을 다시 빌드하지 않고 같은 단위 테스트 디렉터리를
패키지별 별도 프로세스로 검사합니다. 빌드 결과가 없으면 오류로 중단합니다.
독립적인 로컬 검증에는 기존 `bun run test`를 사용하세요. 네이티브 CLI 검사와
로컬 스택의 PostgreSQL/MCP 통합 검사는 별도로 유지됩니다. 소스를 수정했다면
`test:built` 실행 전에 반드시 다시 빌드하세요.

동일 PR의 이전 CI 실행만 취소하며 main 브랜치 실행은 취소하지 않습니다.
스모크 로그는 실패 시에만 업로드하고 7일 보관합니다. CLI 릴리즈 전달용 중간
아티팩트는 1일 보관하며 최종 GitHub Release 첨부 파일은 변경하지 않습니다.
