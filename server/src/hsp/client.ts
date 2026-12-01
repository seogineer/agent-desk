/**
 * HSP MCP 클라이언트 (Streamable HTTP).
 *
 * 현재 범위: 연결과 tools/list 까지.
 * 도구 입력 스키마를 확보하지 못한 상태이므로 결제 호출의 인자를 추측해서 보내지 않는다.
 * 요청에 자격증명이나 지갑 정보를 싣지 않는다.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { PreparedTypedData } from '../wallet.js';
import type { GatewayStatus, HspGateway, OrderRef, OrderRequest } from './types.js';

/** 브리프에 기재된 도구 6종. 서버에서 확인하기 전까지는 미검증이다. */
export const EXPECTED_HSP_TOOLS = [
  'get_chain_config',
  'create_order',
  'prepare_payment',
  'finalize_payment',
  'submit_payment',
  'query_payment',
] as const;

export interface HttpExchange {
  method: string;
  url: string;
  status: number | null;
  statusText: string | null;
  headers: Record<string, string>;
  /** 실패 응답의 본문 전문 (IP 주소는 가림) */
  body: string | null;
  error: string | null;
}

export interface ToolInfo {
  name: string;
  description: string | null;
  inputSchema: unknown;
}

export interface ProbeResult {
  url: string;
  transport: 'streamable-http';
  attemptedAt: string;
  connected: boolean;
  serverInfo: unknown;
  tools: ToolInfo[];
  exchanges: HttpExchange[];
  error: string | null;
}

const RECORDED_HEADERS = ['server', 'cf-ray', 'cf-mitigated', 'content-type', 'date', 'location'];

function redactIpAddresses(body: string): string {
  return body
    .replace(/(id="cf-footer-ip"[^>]*>)[^<]*(<)/g, '$1[IP 가림]$2')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP 가림]');
}

export function describeError(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as Error & { code?: unknown }).code;
  const head = `${error.name}${code === undefined ? '' : ` (code=${String(code)})`}: ${error.message}`;
  const cause = (error as Error & { cause?: unknown }).cause;
  const full = cause && depth < 4 ? `${head}\ncause: ${describeError(cause, depth + 1)}` : head;
  return redactIpAddresses(full);
}

export async function probeMcpEndpoint(url: string, timeoutMs = 15_000): Promise<ProbeResult> {
  const exchanges: HttpExchange[] = [];
  const result: ProbeResult = {
    url,
    transport: 'streamable-http',
    attemptedAt: new Date().toISOString(),
    connected: false,
    serverInfo: null,
    tools: [],
    exchanges,
    error: null,
  };

  const recordingFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const exchange: HttpExchange = {
      method: init?.method ?? 'GET',
      url: String(input),
      status: null,
      statusText: null,
      headers: {},
      body: null,
      error: null,
    };
    exchanges.push(exchange);
    try {
      const response = await fetch(input, init);
      exchange.status = response.status;
      exchange.statusText = response.statusText;
      for (const name of RECORDED_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) exchange.headers[name] = value;
      }
      // 성공 응답은 SSE 스트림일 수 있어 읽지 않는다.
      if (!response.ok) exchange.body = redactIpAddresses(await response.clone().text());
      return response;
    } catch (error) {
      exchange.error = describeError(error);
      throw error;
    }
  };

  const client = new Client({ name: 'generic-mcp-client', version: '0.1.0' });
  try {
    const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: recordingFetch });
    await client.connect(transport, { timeout: timeoutMs });
    result.serverInfo = client.getServerVersion() ?? null;
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs });
      result.tools.push(
        ...page.tools.map((tool) => ({
          name: tool.name,
          description: tool.description ?? null,
          inputSchema: tool.inputSchema,
        })),
      );
      cursor = page.nextCursor;
    } while (cursor);
    result.connected = true;
  } catch (error) {
    result.error = describeError(error);
  } finally {
    await client.close().catch(() => undefined);
  }
  return result;
}

export class HspNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HspNotReadyError';
  }
}

/**
 * qa 모드 게이트웨이. createOrder 에서 실제 연결을 시도하고 막힌 이유를 남긴 뒤 중단한다.
 * 따라서 현재 qa 모드에서는 서명과 제출이 일어나지 않는다.
 */
export class HspMcpGateway implements HspGateway {
  readonly mode = 'qa' as const;
  readonly #url: string;
  readonly #hasCredentials: boolean;

  constructor(options: { url: string; hasCredentials: boolean }) {
    this.#url = options.url;
    this.#hasCredentials = options.hasCredentials;
  }

  async createOrder(_request: OrderRequest): Promise<OrderRef> {
    const probe = await probeMcpEndpoint(this.#url);
    if (!probe.connected) {
      const statuses = probe.exchanges.map((e) => `${e.method} ${e.status ?? 'no-response'}`);
      throw new HspNotReadyError(
        `HSP MCP 연결 실패 [${statuses.join(', ')}]: ${(probe.error ?? '원인 미상').slice(0, 500)}`,
      );
    }
    if (!this.#hasCredentials) {
      throw new HspNotReadyError('APP_KEY / APP_SECRET 미설정 (발급 대기)');
    }
    throw new HspNotReadyError('HSP 도구 입력 스키마 매핑이 아직 구현되지 않았습니다.');
  }

  async preparePayment(_order: OrderRef, _request: OrderRequest): Promise<PreparedTypedData> {
    throw new HspNotReadyError('prepare_payment 어댑터 미구현');
  }

  async finalizePayment(
    _order: OrderRef,
    _typed: PreparedTypedData,
    _signature: string,
  ): Promise<void> {
    throw new HspNotReadyError('finalize_payment 어댑터 미구현');
  }

  async submitPayment(_order: OrderRef): Promise<void> {
    throw new HspNotReadyError('submit_payment 어댑터 미구현');
  }

  async queryPayment(_order: OrderRef): Promise<GatewayStatus> {
    throw new HspNotReadyError('query_payment 어댑터 미구현');
  }
}
