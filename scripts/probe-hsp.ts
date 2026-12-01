/**
 * HSP MCP 서버에 Streamable HTTP 로 연결해 결과를 docs/hsp-tool-schemas.md 에 기록한다.
 * 실행: npm run probe:hsp              (루트와 /mcp)
 *       npm run probe:hsp -- <URL> ... (지정한 URL)
 * 자격증명은 보내지 않는다.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/src/config.js';
import {
  EXPECTED_HSP_TOOLS,
  probeMcpEndpoint,
  type ProbeResult,
} from '../server/src/hsp/client.js';

const SUCCESS_MARK = '<!-- probe-result: success -->';
const docsPath = (name: string) => fileURLToPath(new URL(`../docs/${name}`, import.meta.url));

const args = process.argv.slice(2);
const root = loadConfig().hspMcpUrl;
const targets = args.length > 0 ? args : [...new Set([root, new URL('/mcp', root).href])];

const results: ProbeResult[] = [];
for (const url of targets) {
  console.log(`연결 시도: ${url}`);
  const result = await probeMcpEndpoint(url);
  results.push(result);
  const statuses = result.exchanges.map((e) => `${e.method} ${e.status ?? 'no-response'}`);
  console.log(`  연결=${result.connected} 도구=${result.tools.length} HTTP=[${statuses.join(', ')}]`);
  if (result.error) console.log(`  ${result.error.split('\n')[0]}`);
}

function judge(result: ProbeResult): string {
  if (result.connected) return '도달함. MCP initialize 와 tools/list 가 성공했다.';
  const blocked = result.exchanges.find(
    (e) =>
      e.status === 403 &&
      (e.headers['cf-ray'] !== undefined || /cloudflare|Attention Required/i.test(e.body ?? '')),
  );
  if (blocked) {
    return (
      '도달하지 못한 것으로 판단. Cloudflare 가 HTTP 403 을 반환했다 ' +
      `(CF-RAY: ${blocked.headers['cf-ray'] ?? '헤더 없음'}).`
    );
  }
  if (result.exchanges.every((e) => e.status === null)) {
    return 'HTTP 응답을 받지 못했다. 네트워크·DNS·TLS 단계 문제로 도달하지 못함.';
  }
  return '판단 보류. 아래 상태 코드와 본문을 직접 확인해야 한다.';
}

const fence = (body: string, language = '') => ['````' + language, body, '````'].join('\n');

const connected = results.filter((r) => r.connected);
const lines: string[] = [
  '# HSP MCP 도구 스키마',
  '',
  connected.length > 0 ? SUCCESS_MARK : '<!-- probe-result: failure -->',
  '',
  '`npm run probe:hsp` 가 생성한 문서. 클라이언트: `@modelcontextprotocol/sdk` ' +
    '`StreamableHTTPClientTransport`. 응답 본문의 IP 주소는 가렸다.',
  '',
  '## 사전 조사 (개발 브리프 1 기재 내용, 이 스크립트의 결과가 아님)',
  '',
  'curl 로 `/`, `/mcp`, `/sse`, `/api/mcp` 에 GET 과 JSON-RPC `initialize` POST 를 보낸 결과 ' +
    '전 경로가 Cloudflare 403 "Attention Required" HTML 이었다.',
  '',
  '## 연결 시도',
];

for (const r of results) {
  lines.push(
    '',
    `### ${r.url}`,
    '',
    `- 전송 방식: ${r.transport}`,
    `- 시각 (UTC): ${r.attemptedAt}`,
    `- 연결 결과: ${r.connected ? '성공' : '실패'}`,
    `- 애플리케이션 계층 도달 여부: ${judge(r)}`,
  );
  if (r.error) lines.push('', 'SDK 오류 전문:', '', fence(r.error));
  for (const e of r.exchanges) {
    lines.push('', `**${e.method} ${e.url}** → ${e.status ?? '응답 없음'} ${e.statusText ?? ''}`);
    if (Object.keys(e.headers).length > 0) {
      lines.push('', fence(JSON.stringify(e.headers, null, 2), 'json'));
    }
    if (e.error) lines.push('', fence(e.error));
    if (e.body !== null) lines.push('', '응답 본문 전문:', '', fence(e.body, 'html'));
  }
}

const first = connected[0];
if (first) {
  const names = first.tools.map((t) => t.name);
  const missing = EXPECTED_HSP_TOOLS.filter((name) => !names.includes(name));
  lines.push(
    '',
    '## 확인된 도구 (tools/list 응답)',
    '',
    `- 출처: ${first.url} (${first.attemptedAt})`,
    `- 서버 정보: \`${JSON.stringify(first.serverInfo)}\``,
    `- 도구 수: ${first.tools.length}`,
    `- 예상 6종 중 누락: ${missing.length > 0 ? missing.join(', ') : '없음'}`,
  );
  for (const tool of first.tools) {
    lines.push(
      '',
      `### ${tool.name}`,
      '',
      tool.description ?? '(설명 없음)',
      '',
      fence(JSON.stringify(tool.inputSchema, null, 2), 'json'),
    );
  }
} else {
  lines.push(
    '',
    '## 도구 6종 — 미검증 — 공개 자료 기반',
    '',
    '서버에서 확인하지 못했다. 이름은 개발 브리프(뭄바이 에디션 공개 구현 등 공개 자료)에서 ' +
      '가져왔고, 역할은 이름과 브리프의 결제 흐름으로 정리한 것이다. **입력 스키마는 확보하지 못했다.**',
    '',
    '| 도구 | 추정 역할 | 상태 |',
    '| --- | --- | --- |',
    '| `get_chain_config` | 지원 체인·토큰 설정 조회 | 미검증 |',
    '| `create_order` | 주문(Cart Mandate) 생성 | 미검증 |',
    '| `prepare_payment` | 서명할 결제 데이터 준비 | 미검증 |',
    '| `finalize_payment` | 서명을 반영해 결제 확정 | 미검증 |',
    '| `submit_payment` | 게이트웨이에 결제 제출 | 미검증 |',
    '| `query_payment` | `cart_mandate_id` 또는 `flow_id` 로 상태 조회 | 미검증 |',
  );
}

// 성공 기록이 이미 있으면 실패 결과로 덮어쓰지 않는다.
let output = docsPath('hsp-tool-schemas.md');
if (
  connected.length === 0 &&
  existsSync(output) &&
  readFileSync(output, 'utf8').includes(SUCCESS_MARK)
) {
  output = docsPath('hsp-tool-schemas.last-failure.md');
}
writeFileSync(output, `${lines.join('\n')}\n`);
console.log(`기록: ${output}`);
process.exit(0);
