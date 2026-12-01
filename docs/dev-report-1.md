# 개발 보고 1 — Agent Desk 착수

작성일: 2026-11-30

## 요약

**코드와 문서는 작성했으나, 브리프의 실행·검증 항목은 하나도 완료하지 못했다.** 이 비대화형 세션에서 명령 실행에 승인이 필요해 거부되었고, 우회하지 않았다. 따라서 아래 코드는 설치, 타입체크, 테스트, 실행을 한 번도 거치지 않았다. 컴파일 오류나 동작 오류가 있을 수 있다.

| 명령 | 결과 |
| --- | --- |
| `node --version` | 성공: `v24.22.1` |
| `ls` (프로젝트 폴더) | 성공 |
| `ls ... && ... && npm --version && git --version` (복합 명령) | 거부: `This command requires approval` (`ls ..`, `ls /home/hatch`, `npm --version`, `git --version`) |
| `npm --version` | 거부: `This command requires approval` |
| `npm view fastify version` | 거부: 〃 |
| `npm install --help` | 거부: 〃 |
| `npm install` | 거부: 〃 |
| `git init` | 거부: 〃 |
| `node -e "console.log('node-exec-ok')"` | 거부: 〃 |
| `ls /home/hatch/.claude ...` | 차단: 허용 작업 디렉터리 밖 |

| 브리프 목표 | 상태 |
| --- | --- |
| 1. 스캐폴딩 | 파일 작성 완료. `git init` **미완료**, 의존성 설치 **미완료** |
| 2. MCP 스키마 조회 | 스크립트 작성. **미실행**, 스키마 미확보 |
| 3. EIP-712 서명 | 모듈·스크립트 작성. **통과 확인 못 함** |
| 4. 시뮬레이터 | 시뮬레이터·데모 작성. **통과 확인 못 함** |
| 5. 데이터 모델·예산 규칙 | 작성. 테스트 **미실행** |

### 이어서 검증하는 방법

`npm install`, `npm run *`, `git init` 실행을 허용한 세션이나 일반 터미널에서:

```sh
cd ~/workspace/hsk-agent-desk
git init
npm install
npm run verify        # 타입체크 → 테스트 → EIP-712 → sim 데모 → 빌드
npm run probe:hsp     # docs/hsp-tool-schemas.md 갱신
npm run dev:server    # 다른 터미널: curl http://127.0.0.1:8787/api/health
npm run dev:web
```

## 1. 저장소 구조

```
hsk-agent-desk/
├── package.json              npm workspaces, 검증 명령
├── tsconfig.base.json
├── tsconfig.check.json       server/src, server/test, scripts 타입체크
├── .gitignore
├── .env.example
├── README.md
├── server/
│   ├── package.json, tsconfig.json
│   ├── src/
│   │   ├── config.ts               환경변수
│   │   ├── schemas.ts              Zod 데이터 모델
│   │   ├── money.ts                표시액 ↔ 최소 단위
│   │   ├── errors.ts
│   │   ├── db.ts                   SQLite 스키마·드라이버 선택
│   │   ├── ledger.ts               원장, 상태 전이
│   │   ├── budget.ts               예산 검증 (qa·sim 공용)
│   │   ├── wallet.ts               EIP-712 서명
│   │   ├── authorization-guard.ts  서명 대상 = 승인 견적 검사
│   │   ├── service-agent.ts        견적, 근거표
│   │   ├── payment-agent.ts        결제 오케스트레이션
│   │   ├── context.ts              구성 요소 조립
│   │   ├── views.ts                응답 가공 (미공개 결과물·서명 가림)
│   │   ├── routes.ts, app.ts, index.ts
│   │   └── hsp/
│   │       ├── types.ts            게이트웨이 내부 인터페이스
│   │       ├── client.ts           MCP 클라이언트, qa 게이트웨이
│   │       └── simulator.ts        로컬 시뮬레이터
│   └── test/flow.test.ts           테스트 9건
├── scripts/
│   ├── probe-hsp.ts
│   ├── verify-eip712.ts
│   └── sim-demo.ts
├── web/                       React + Vite (작업 카드, 모드 배지)
└── docs/
    ├── dev-brief-1.txt, dev-log-1.txt   (기존 파일, 수정하지 않음)
    ├── hsp-tool-schemas.md
    └── dev-report-1.md
```

**SQLite 드라이버:** 어느 것이 쓰일지 **아직 모른다.** `better-sqlite3` 를 `optionalDependencies` 에 두고, 로드에 실패하면 `node:sqlite` 로 대체하도록 구현했다. 설치 후 `/api/health` 의 `db.driver`, `db.fallbackReason` 또는 데모 첫 줄에서 확인한다.

**의존성 버전:** 레지스트리를 조회하지 못해 `package.json` 의 버전 범위는 확인하지 않은 값이다. `package-lock.json` 은 없다.

## 2. MCP 스키마 조회 결과

- 결과: **미실행.** 성공도 실패도 아니며, 이 세션에서 HSP 서버로 SDK 요청을 보내지 않았다.
- 도구 6종 스키마: **미확보.**
- 막힌 지점: 로컬 명령 실행 권한. HSP 서버나 Cloudflare 의 응답이 아니다.
- 알려진 사실은 브리프의 사전 조사(curl, 전 경로 Cloudflare 403)뿐이며 이 세션에서 재현하지 않았다.
- 기록: [`docs/hsp-tool-schemas.md`](hsp-tool-schemas.md). 도구 6종의 이름과 역할은 "미검증 — 공개 자료 기반"으로 표시했다.
- `scripts/probe-hsp.ts` 는 루트와 `/mcp` 를 시도하고, HTTP 상태, `CF-RAY` 등 헤더, 실패 응답 본문 전문(IP 가림), SDK 오류를 기록하도록 작성했다.

## 3. EIP-712 검증 스크립트 결과

- 결과: **미실행.** 서명자 복구 일치 여부를 확인하지 못했다.
- 작성 내용 (`scripts/verify-eip712.ts`): 메모리에 임시 키 생성 → `TransferWithAuthorization` 서명 → `verifyTypedData` 로 복구해 주소 일치 확인 → `value`, `to`, `chainId` 를 변조하면 불일치하는지 확인.
- 생성되거나 기록된 키는 없다. 소스에 키를 넣지 않았다.

## 4. 시뮬레이터 E2E 결과

- 결과: **미실행.** 아래는 `scripts/sim-demo.ts` 가 검사하도록 작성한 **기대값**이며 관측값이 아니다.

| 항목 | 성공 장면 (0.05 USDC) 기대값 | 실패 장면 (0.15 USDC) 기대값 |
| --- | --- | --- |
| 예산 판정 | 승인 | 거절 `AMOUNT_EXCEEDS_BUDGET` |
| 상태 전이 | `CREATED → PREPARED → SIGNED → SUBMITTED → SETTLED` | `REJECTED` |
| 서명 / 제출 횟수 | 1 / 1 | 0 / 0 |
| 서명 모듈·게이트웨이 호출 | 있음 | 추가 호출 0회 |
| 거래 해시 | `sim:0x…` | 없음 |
| 결과물 | 공개 | 잠김 |

## 5. 검증 명령과 결과

| 검증 | 명령 | 결과 |
| --- | --- | --- |
| 타입체크 | `npm run typecheck` | **미실행** |
| 테스트 | `npm test` | **미실행** |
| EIP-712 | `npm run verify:eip712` | **미실행** |
| sim E2E | `npm run demo:sim` | **미실행** |
| 서버 기동·헬스체크 | `npm run dev:server`, `GET /api/health` | **미실행** |
| 서버·웹 빌드 | `npm run build` | **미실행** |
| HSP 연결 | `npm run probe:hsp` | **미실행** |

수행한 확인은 작성한 코드를 읽으며 검토한 것뿐이다.

## 6. 다음 단계

검증 (자격증명과 무관, 먼저):

1. 위 "이어서 검증하는 방법"을 실행하고 오류를 고친다. 이 보고서의 2~5절을 실제 결과로 갱신한다.
2. `probe:hsp` 가 403 이면 CF-RAY 를 첨부해 HSP 측에 VM IP 허용 또는 접속 방법을 문의하거나, 접근 가능한 네트워크에서 실행한다.

자격증명 회신 후:

3. `app_key`/`app_secret` 의 인증 방식(헤더, 서명 등)을 확인하고 `.env` 에만 저장한다.
4. `tools/list` 로 6종 입력 스키마를 확보하고 `get_chain_config` 로 체인·토큰·decimals 를 확인한다.
5. EIP-712 도메인, 서명 타입(`TransferWithAuthorization` 이 맞는지, Cart Mandate 에 별도 서명이 있는지), 수취 지갑을 실제 값으로 교체한다. `authorization-guard.ts` 도 함께 맞춘다.
6. `hsp/client.ts` 의 `HspMcpGateway` 를 구현한다. `HspGateway` 인터페이스는 실제 스키마에 맞춰 바뀔 수 있다.
7. 정산 상태 폴링과 `query_payment` 상태값 매핑을 추가한다.
8. 테스트넷 전용 지갑으로 0.05 USDC 실결제 1건을 수행하기 전에 승인을 받는다. 거래 해시를 RPC 로 대조하고 익스플로러 URL 을 설정한다.

## 7. 미해결 이슈와 가정한 값

### 미해결 이슈

- 전체 코드 미검증 (가장 큰 항목).
- `git init` 미수행. 커밋·푸시·원격 연결도 하지 않았다.
- qa 모드 결제 어댑터 미구현. 연결을 시도한 뒤 서명 전에 `FAILED` 로 끝난다. 이 경로에는 테스트가 없다.
- 프로세스가 `CREATED`·`PREPARED` 중에 죽으면 해당 작업이 잠긴 채 남는다. 복구 절차가 없다.
- `SIGNED`·`SUBMITTED` 에서 게이트웨이가 계속 확답하지 않으면 수동 처리가 필요하다 (중복 결제 방지를 위한 의도적 차단).
- 정산 확인은 게이트웨이 응답에만 의존하며 온체인 대조가 없다.
- REST API 에 인증이 없다. 기본 바인딩은 `127.0.0.1` 이다.
- 대시보드는 조회와 수동 새로고침만 지원한다.

### 가정한 값 (플레이스홀더)

| 항목 | 값 |
| --- | --- |
| 토큰 도메인 name / version | `AgentDesk Demo USDC` / `1` |
| `verifyingContract` | `0x1111111111111111111111111111111111111111` |
| 수취 지갑 | `0x2222222222222222222222222222222222222222` |
| chainId | 133 (브리프 확인값) |
| decimals | 6 (가정) |
| 견적 가격 | standard 0.05, premium 0.15 USDC |
| 견적 유효 시간 | 300초 |
| 서명 유효 시간 (sim) | 최대 600초, 견적 만료 이내 |
| 요금표 | 가상 공급사 2곳 (`2026-11-01`, `2026-11-15`). 실제 업체 가격 아님 |
| 서버 포트 / 웹 출처 | 8787 / `http://localhost:5173` |
| `HSP_API_BASE` | 미설정, 코드에서 미사용 |
| 익스플로러 URL | 미설정 (확인 전까지 링크 없음) |

### 브리프에 더해 정한 사항

- sim 모드는 `WALLET_PRIVATE_KEY` 를 무시하고 실행마다 임시 키를 만든다.
- DB 파일을 모드별로 분리한다.
- 서명 직전에 예산을 재검증하고 서명 대상을 견적과 대조한다.
- `POST /api/payments/:id/refresh` 와 `server/test/` 를 추가했다.
- `.gitignore` 에 `docs/dev-log-*.txt` 를 넣었다.

---

## 부록 — 실행 검증 결과 (Muse가 일반 터미널에서 직접 실행, 2026-12-01)

위 본문의 "미실행" 항목들을 실제로 실행한 결과다. 본문은 작성 시점 기록으로 그대로 둔다.

| 항목 | 명령 | 결과 |
| --- | --- | --- |
| 저장소 초기화 | `git init` | 완료 (커밋·푸시 없음) |
| 의존성 설치 | `npm install` | 완료, 259개 패키지. SQLite 드라이버는 **better-sqlite3** 채택 (헬스체크 `db.driver` 확인) |
| 타입체크 | `npm run typecheck` | 통과 (`verify` 체인 내) |
| 테스트 | `npm test` | **9/9 통과** (금액 변환, 예산 규칙, 정산 후 결과물 공개, 거절 시 서명·제출·게이트웨이 호출 0, 동시 결제 1건 제한, 게이트웨이 금액 변조 시 서명 거부, 제출 응답 유실 시 재결제 차단·조회 확정, 서명 전 실패 재시도 가능, REST API) |
| EIP-712 검증 | `npm run verify:eip712` | **통과** — 서명자 복구 일치, `value`·`to`·`chainId` 변조 시 불일치 확인 |
| sim E2E | `npm run demo:sim` | **통과** — 성공 장면: 전이 `CREATED → PREPARED → SIGNED → SUBMITTED → SETTLED`, 서명 1·제출 1, 거래 해시 `sim:0x…`, 결과물 공개, 작업 `DELIVERED`. 실패 장면: `AMOUNT_EXCEEDS_BUDGET` 거절, 전이 `REJECTED`, 서명 0·제출 0, 결과물 잠김. 거절 후 서명 모듈·게이트웨이 추가 호출 0회 확인 |
| 빌드 | `npm run build` | 통과 (서버 tsc, 웹 tsc + vite 프로덕션 빌드) |
| 서버 기동 | `npm run dev:server` | 기동 확인. `GET /api/health` → `ok:true, mode:sim, db.driver:better-sqlite3, credentialsConfigured:false`. `GET /api/jobs` → 데모 작업 목록 반환 |
| HSP MCP 연결 | `npm run probe:hsp` | **실패 — 스키마 미확보.** SDK(Streamable HTTP)로 `/`와 `/mcp` 모두 시도했으나 응답 없이 타임아웃(`McpError -32001`)되어 애플리케이션 계층에 도달하지 못했다. 앞서 curl로는 Cloudflare 403이 관측됐다. 자세한 기록은 `docs/hsp-tool-schemas.md`. 자격증명 문제가 아니라 이 VM의 네트워크 엣지(Cloudflare) 차단으로 보이며, 접근 가능한 네트워크에서 재시도하거나 HSP 측에 접속 방법을 문의해야 한다 |

