# Agent Desk

HSK Chain Horizon Hackathon · Seoul — 트랙 2 (Agent Payments & A2A Settlement)

브리핑 비서가 "요금표 2개 대조" 작업을 근거 검증 에이전트에게 발주하면, Payment Agent 가 견적을 예산(건당 최대 **0.10 USDC**)과 대조하고, 승인된 견적만 서명·정산한 뒤, 정산이 확인되면 결과물(근거표)을 공개한다.

## 현재 상태

> **코드는 작성했지만 아직 한 번도 설치·타입체크·실행하지 않았다.** 아래의 동작 설명은 설계와 구현 의도이며 검증 결과가 아니다. 자세한 내용은 [docs/dev-report-1.md](docs/dev-report-1.md).

| 범위 | 상태 |
| --- | --- |
| 저장소 스캐폴딩, 서버·웹·스크립트·테스트 코드 | 작성됨, 미검증 |
| 의존성 설치, 타입체크, 테스트, 빌드, 서버 기동 | 미실행 |
| EIP-712 서명·복구 | 미실행 |
| 로컬 시뮬레이터 E2E | 미실행 |
| HSP MCP 연결·도구 스키마 | SDK 시도 미실행, 스키마 미확보 ([기록](docs/hsp-tool-schemas.md)) |
| HSP 실결제 | **미구현**. `app_key`/`app_secret` 발급 대기, 도구 스키마 필요 |

## 아키텍처

```
브리핑 비서 ──REST──▶ routes.ts
                        │
        ┌───────────────┴────────────────┐
        ▼                                ▼
  service-agent.ts                 payment-agent.ts
  (견적, 근거표 보관·공개)          │ 1. budget.ts            예산 검증 (qa·sim 공용)
        │                          │ 2. ledger.ts            결제 선점
        │                          │ 3. HspGateway           주문·준비
        │                          │ 4. authorization-guard  서명 대상 = 견적 확인
        │                          │ 5. wallet.ts            EIP-712 서명
        │                          │ 6. HspGateway           최종화·제출·조회
        ▼                          ▼
      ledger.ts (SQLite: jobs, quotes, payments, deliverables)

HspGateway 구현: hsp/simulator.ts (sim) | hsp/client.ts (qa)
web/ (React + Vite) ──/api 프록시──▶ server
```

결제 상태: `CREATED → PREPARED → SIGNED → SUBMITTED → SETTLED`. 예산 거절은 `REJECTED`, 서명 전 오류는 `FAILED`.

설계상 보장:

- 예산 거절은 게이트웨이와 서명 모듈을 호출하기 전에 끝난다. DB CHECK 제약이 `REJECTED` 행의 서명·제출 횟수를 0 으로 강제한다.
- 작업당 진행 중·정산 완료 결제는 1건이다 (부분 고유 인덱스).
- 게이트웨이가 준 서명 대상이 승인한 견적과 다르면 서명하지 않는다.
- 서명 이후 결과가 불확실하면 재결제를 막고 상태 조회로만 확정한다.
- 결과물은 같은 작업의 `SETTLED` 결제가 있을 때만 공개한다.

## 실행법

Node 24 이상.

```sh
npm install
cp .env.example .env      # 선택. 비워 두면 sim 모드

npm run verify            # 타입체크 → 테스트 → EIP-712 → sim 데모 → 빌드

npm run dev:server        # http://127.0.0.1:8787
npm run dev:web           # http://localhost:5173
```

개별 명령: `npm run typecheck`, `npm test`, `npm run verify:eip712`, `npm run demo:sim`, `npm run probe:hsp`, `npm run build`.

대시보드는 조회 전용이다. `npm run demo:sim` 을 실행하면 성공·거절 작업 카드가 만들어진다.

### REST API

| 메서드·경로 | 본문 | 설명 |
| --- | --- | --- |
| `GET /api/health` | | 모드, DB 드라이버, 서명 주소 |
| `POST /api/jobs` | `{title, requester?}` | 작업 생성 |
| `POST /api/jobs/:id/quotes` | `{tier: "standard" \| "premium"}` | 견적 (0.05 / 0.15 USDC) |
| `POST /api/jobs/:id/payments` | `{quoteId}` | 결제 실행. 예산 거절도 200, `status: "REJECTED"` |
| `POST /api/payments/:id/refresh` | | 미확정 결제 상태 재조회 |
| `GET /api/jobs`, `GET /api/jobs/:id` | | 목록·상세 |

API 에는 인증이 없다. 루프백에서만 사용하고 외부에 노출하지 않는다.

## 모드

| | `sim` (기본) | `qa` |
| --- | --- | --- |
| 게이트웨이 | 로컬 메모리 | HSP MCP QA 서버 |
| 서명 키 | 실행마다 임시 생성 (`WALLET_PRIVATE_KEY` 무시) | `WALLET_PRIVATE_KEY` |
| 거래 해시 | `sim:0x…` (가짜, 온체인에 없음) | 해당 없음 (결제 미구현) |
| 현재 동작 | 전체 흐름 | 연결 시도 후 `FAILED`. 서명·제출 안 함 |

DB 파일은 모드별로 분리된다 (`data/agent-desk-<mode>.sqlite`). 시뮬레이터 상태는 메모리에만 있다.

## 플레이스홀더 값

**EIP-712 도메인은 실제 HSP 값이 아니다.** 자격증명과 도구 스키마를 확보한 뒤 교체해야 한다.

| 항목 | 현재 값 |
| --- | --- |
| 토큰 name / version | `AgentDesk Demo USDC` / `1` |
| chainId | `133` (HSK Chain 테스트넷) |
| verifyingContract | `0x1111111111111111111111111111111111111111` |
| 수취 지갑 | `0x2222222222222222222222222222222222222222` |
| decimals | 6 (가정) |
| 서명 타입 | EIP-3009 `TransferWithAuthorization` (HSP 가 요구하는 타입인지 미확인) |
| 요금표 | 가상의 데모 데이터 (`server/src/service-agent.ts`) |
