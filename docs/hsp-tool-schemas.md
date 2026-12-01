# HSP MCP 도구 스키마

<!-- probe-result: failure -->

`npm run probe:hsp` 가 생성한 문서. 클라이언트: `@modelcontextprotocol/sdk` `StreamableHTTPClientTransport`. 응답 본문의 IP 주소는 가렸다.

## 사전 조사 (개발 브리프 1 기재 내용, 이 스크립트의 결과가 아님)

curl 로 `/`, `/mcp`, `/sse`, `/api/mcp` 에 GET 과 JSON-RPC `initialize` POST 를 보낸 결과 전 경로가 Cloudflare 403 "Attention Required" HTML 이었다.

## 연결 시도

### https://mcp-qa.hashkeymerchant.com/

- 전송 방식: streamable-http
- 시각 (UTC): 2026-11-30T23:46:49.314Z
- 연결 결과: 실패
- 애플리케이션 계층 도달 여부: HTTP 응답을 받지 못했다. 네트워크·DNS·TLS 단계 문제로 도달하지 못함.

SDK 오류 전문:

````
McpError (code=-32001): MCP error -32001: Request timed out
````

**POST https://mcp-qa.hashkeymerchant.com/** → 응답 없음 

````
AbortError (code=20): This operation was aborted
````

**POST https://mcp-qa.hashkeymerchant.com/** → 응답 없음 

````
AbortError (code=20): This operation was aborted
````

### https://mcp-qa.hashkeymerchant.com/mcp

- 전송 방식: streamable-http
- 시각 (UTC): 2026-11-30T23:47:04.330Z
- 연결 결과: 실패
- 애플리케이션 계층 도달 여부: HTTP 응답을 받지 못했다. 네트워크·DNS·TLS 단계 문제로 도달하지 못함.

SDK 오류 전문:

````
McpError (code=-32001): MCP error -32001: Request timed out
````

**POST https://mcp-qa.hashkeymerchant.com/mcp** → 응답 없음 

````
AbortError (code=20): This operation was aborted
````

**POST https://mcp-qa.hashkeymerchant.com/mcp** → 응답 없음 

````
AbortError (code=20): This operation was aborted
````

## 도구 6종 — 미검증 — 공개 자료 기반

서버에서 확인하지 못했다. 이름은 개발 브리프(뭄바이 에디션 공개 구현 등 공개 자료)에서 가져왔고, 역할은 이름과 브리프의 결제 흐름으로 정리한 것이다. **입력 스키마는 확보하지 못했다.**

| 도구 | 추정 역할 | 상태 |
| --- | --- | --- |
| `get_chain_config` | 지원 체인·토큰 설정 조회 | 미검증 |
| `create_order` | 주문(Cart Mandate) 생성 | 미검증 |
| `prepare_payment` | 서명할 결제 데이터 준비 | 미검증 |
| `finalize_payment` | 서명을 반영해 결제 확정 | 미검증 |
| `submit_payment` | 게이트웨이에 결제 제출 | 미검증 |
| `query_payment` | `cart_mandate_id` 또는 `flow_id` 로 상태 조회 | 미검증 |
