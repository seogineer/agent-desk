/**
 * 로컬 시뮬레이터. 네트워크와 온체인 호출이 전혀 없다.
 * 서명은 실제 EIP-712 서명을 검증하지만 정산과 거래 해시는 가짜이며,
 * 모든 식별자에 "sim" 표시를 붙인다.
 */
import { randomUUID } from 'node:crypto';
import { hexlify, keccak256, randomBytes } from 'ethers';
import { recoverTransferSigner, type PreparedTypedData, type TokenDomain } from '../wallet.js';
import type { GatewayStatus, HspGateway, OrderRef, OrderRequest } from './types.js';

const AUTHORIZATION_TTL_SECONDS = 600;

interface SimOrder {
  typed: PreparedTypedData | null;
  signature: string | null;
  txHash: string | null;
}

export class HspSimulator implements HspGateway {
  readonly mode = 'sim' as const;
  /** 게이트웨이 호출 횟수. 거절 시 호출이 없었음을 확인하는 데 쓴다. */
  readonly calls = {
    createOrder: 0,
    preparePayment: 0,
    finalizePayment: 0,
    submitPayment: 0,
    queryPayment: 0,
  };
  readonly #domain: TokenDomain;
  readonly #now: () => Date;
  readonly #orders = new Map<string, SimOrder>();
  readonly #usedNonces = new Set<string>();

  constructor(domain: TokenDomain, now: () => Date = () => new Date()) {
    this.#domain = domain;
    this.#now = now;
  }

  #find(ref: OrderRef): SimOrder | undefined {
    return ref.cartMandateId ? this.#orders.get(ref.cartMandateId) : undefined;
  }

  #require(ref: OrderRef): SimOrder {
    const order = this.#find(ref);
    if (!order) throw new Error('시뮬레이터: 알 수 없는 주문');
    return order;
  }

  async createOrder(_request: OrderRequest): Promise<OrderRef> {
    this.calls.createOrder += 1;
    const ref: OrderRef = {
      cartMandateId: `sim-cm-${randomUUID()}`,
      flowId: `sim-flow-${randomUUID()}`,
    };
    this.#orders.set(ref.cartMandateId as string, {
      typed: null,
      signature: null,
      txHash: null,
    });
    return ref;
  }

  async preparePayment(ref: OrderRef, request: OrderRequest): Promise<PreparedTypedData> {
    this.calls.preparePayment += 1;
    const order = this.#require(ref);
    if (!request.payer) throw new Error('시뮬레이터: payer 주소 필요');
    const nowSeconds = Math.floor(this.#now().getTime() / 1000);
    const quoteExpiry = Math.floor(Date.parse(request.quote.expiresAt) / 1000);
    const typed: PreparedTypedData = {
      domain: { ...this.#domain },
      primaryType: 'TransferWithAuthorization',
      message: {
        from: request.payer,
        to: request.quote.payTo,
        value: request.quote.amount.minorUnits,
        validAfter: String(nowSeconds - 60),
        validBefore: String(Math.min(quoteExpiry, nowSeconds + AUTHORIZATION_TTL_SECONDS)),
        nonce: hexlify(randomBytes(32)),
      },
    };
    order.typed = typed;
    return structuredClone(typed);
  }

  async finalizePayment(ref: OrderRef, typed: PreparedTypedData, signature: string): Promise<void> {
    this.calls.finalizePayment += 1;
    const order = this.#require(ref);
    if (!order.typed || JSON.stringify(order.typed) !== JSON.stringify(typed)) {
      throw new Error('시뮬레이터: 준비한 서명 대상과 다름');
    }
    const recovered = recoverTransferSigner(order.typed, signature);
    if (recovered.toLowerCase() !== order.typed.message.from.toLowerCase()) {
      throw new Error('시뮬레이터: 서명자 불일치');
    }
    order.signature = signature;
  }

  async submitPayment(ref: OrderRef): Promise<void> {
    this.calls.submitPayment += 1;
    const order = this.#require(ref);
    if (!order.typed || !order.signature) throw new Error('시뮬레이터: finalize 전에는 제출 불가');
    const { nonce } = order.typed.message;
    if (this.#usedNonces.has(nonce)) throw new Error('시뮬레이터: nonce 재사용');
    this.#usedNonces.add(nonce);
    order.txHash = `sim:${keccak256(order.signature)}`;
  }

  async queryPayment(ref: OrderRef): Promise<GatewayStatus> {
    this.calls.queryPayment += 1;
    const order = this.#find(ref);
    if (!order) {
      return { state: 'PENDING', txHash: null, detail: '시뮬레이터에 없는 주문 (재시작 가능성)' };
    }
    return order.txHash
      ? { state: 'SETTLED', txHash: order.txHash, detail: '시뮬레이션 정산' }
      : { state: 'PENDING', txHash: null, detail: null };
  }
}
