/**
 * Payment Agent 가 보는 게이트웨이 인터페이스.
 * 이것은 Agent Desk 내부의 추상화이며 HSP MCP 도구의 입력 스키마가 아니다.
 * 실제 스키마를 확보하면 hsp/client.ts 어댑터에서 매핑한다.
 */
import type { HspMode, Quote } from '../schemas.js';
import type { PreparedTypedData } from '../wallet.js';

export interface OrderRequest {
  paymentId: string;
  quote: Quote;
  /** 지갑이 설정되지 않았으면 null */
  payer: string | null;
}

export interface OrderRef {
  cartMandateId: string | null;
  flowId: string | null;
}

export interface GatewayStatus {
  state: 'PENDING' | 'SETTLED' | 'FAILED';
  txHash: string | null;
  detail: string | null;
}

export interface HspGateway {
  readonly mode: HspMode;
  createOrder(request: OrderRequest): Promise<OrderRef>;
  preparePayment(order: OrderRef, request: OrderRequest): Promise<PreparedTypedData>;
  finalizePayment(order: OrderRef, typed: PreparedTypedData, signature: string): Promise<void>;
  submitPayment(order: OrderRef): Promise<void>;
  queryPayment(order: OrderRef): Promise<GatewayStatus>;
}
