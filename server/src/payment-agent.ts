/**
 * 결제 흐름 오케스트레이션. qa 와 sim 은 게이트웨이 구현만 다르고 이 코드를 공유한다.
 *
 * 견적 → 예산 검증 → 선점(CREATED) → 주문 → 준비(PREPARED) → 서명 대상 검사
 * → 서명(SIGNED) → 최종화 → 제출(SUBMITTED) → 조회 → 정산(SETTLED) → 결과물 공개
 *
 * 실패 처리 원칙
 * - 서명 전 실패: FAILED. 다시 시도할 수 있다.
 * - 서명이 게이트웨이로 나간 뒤의 실패: 결과를 알 수 없으므로 상태를 유지해
 *   재결제를 막고, refresh() 로 조회해 확정한다.
 */
import { findAuthorizationProblems } from './authorization-guard.js';
import { evaluateQuote, type BudgetPolicy } from './budget.js';
import { DomainError, errorMessage } from './errors.js';
import type { HspGateway, OrderRef, OrderRequest } from './hsp/types.js';
import type { Ledger, PaymentRecord } from './ledger.js';
import type { VerificationServiceAgent } from './service-agent.js';
import type { LocalSigner, TokenDomain } from './wallet.js';

export class PaymentAgent {
  readonly #ledger: Ledger;
  readonly #serviceAgent: VerificationServiceAgent;
  readonly #gateway: HspGateway;
  readonly #signer: LocalSigner | null;
  readonly #policy: BudgetPolicy;
  readonly #tokenDomain: TokenDomain;
  readonly #now: () => Date;

  constructor(options: {
    ledger: Ledger;
    serviceAgent: VerificationServiceAgent;
    gateway: HspGateway;
    signer: LocalSigner | null;
    policy: BudgetPolicy;
    tokenDomain: TokenDomain;
    now?: () => Date;
  }) {
    this.#ledger = options.ledger;
    this.#serviceAgent = options.serviceAgent;
    this.#gateway = options.gateway;
    this.#signer = options.signer;
    this.#policy = options.policy;
    this.#tokenDomain = options.tokenDomain;
    this.#now = options.now ?? (() => new Date());
  }

  async pay(jobId: string, quoteId: string): Promise<PaymentRecord> {
    this.#ledger.requireJob(jobId);
    const quote = this.#ledger.requireQuote(jobId, quoteId);
    const budget = evaluateQuote(quote, this.#policy, this.#now());
    const attempt = { jobId, quoteId, mode: this.#gateway.mode, budget };

    // 거절은 게이트웨이와 서명 모듈에 닿기 전에 끝난다.
    if (!budget.approved) return this.#ledger.insertRejectedPayment(attempt);

    const { id } = this.#ledger.claimPayment(attempt);
    try {
      const request: OrderRequest = {
        paymentId: id,
        quote,
        payer: this.#signer?.address ?? null,
      };
      const order = await this.#gateway.createOrder(request);
      this.#ledger.setOrderRef(id, order);

      const signer = this.#signer;
      if (!signer) throw new Error('서명 지갑 미설정 (WALLET_PRIVATE_KEY)');

      const typed = await this.#gateway.preparePayment(order, request);
      this.#ledger.transition(id, 'CREATED', 'PREPARED', {
        authorization: { typedData: typed, signature: null, digest: null },
      });

      // 서명 직전 재검증: 대기 중 만료됐거나 서명 대상이 견적과 다르면 중단한다.
      const recheck = evaluateQuote(quote, this.#policy, this.#now());
      if (!recheck.approved) {
        throw new Error(`서명 직전 예산 재검증 거절: ${recheck.reasons.map((r) => r.code).join(', ')}`);
      }
      const problems = findAuthorizationProblems({
        typed,
        quote,
        expectedDomain: this.#tokenDomain,
        signerAddress: signer.address,
        now: this.#now(),
      });
      if (problems.length > 0) throw new Error(`서명 대상 검사 실패: ${problems.join(', ')}`);

      const signed = await signer.signTransferAuthorization(typed);
      this.#ledger.transition(id, 'PREPARED', 'SIGNED', {
        signer: signed.signer,
        authorization: { typedData: typed, signature: signed.signature, digest: signed.digest },
        signed: true,
      });

      await this.#gateway.finalizePayment(order, typed, signed.signature);
      // 제출 호출 전에 먼저 기록한다. 응답을 잃어도 중복 제출을 막는다.
      this.#ledger.transition(id, 'SIGNED', 'SUBMITTED', { submitted: true });
      await this.#gateway.submitPayment(order);

      await this.#confirm(id, order);
    } catch (error) {
      const current = this.#ledger.requirePayment(id);
      const message = errorMessage(error);
      if (current.status === 'CREATED' || current.status === 'PREPARED') {
        this.#ledger.transition(id, current.status, 'FAILED', { error: message });
      } else {
        this.#ledger.recordError(id, message);
      }
    }
    return this.#ledger.requirePayment(id);
  }

  /** 미확정 결제의 상태를 다시 조회한다. 서명이나 제출은 하지 않는다. */
  async refresh(paymentId: string): Promise<PaymentRecord> {
    const payment = this.#ledger.requirePayment(paymentId);
    if (payment.mode !== this.#gateway.mode) {
      throw new DomainError(409, 'MODE_MISMATCH', '현재 모드에서 만든 결제가 아닙니다.');
    }
    if (payment.status === 'SETTLED') {
      this.#serviceAgent.releaseDeliverable(payment.jobId, payment.id);
    } else if (payment.status === 'SIGNED' || payment.status === 'SUBMITTED') {
      try {
        await this.#confirm(payment.id, {
          cartMandateId: payment.cartMandateId,
          flowId: payment.flowId,
        });
      } catch (error) {
        this.#ledger.recordError(payment.id, errorMessage(error));
      }
    }
    return this.#ledger.requirePayment(paymentId);
  }

  /** 게이트웨이가 정산을 확인한 경우에만 SETTLED 로 바꾸고 결과물을 공개한다. */
  async #confirm(paymentId: string, order: OrderRef): Promise<void> {
    const status = await this.#gateway.queryPayment(order);
    const current = this.#ledger.requirePayment(paymentId);
    if (current.status !== 'SIGNED' && current.status !== 'SUBMITTED') return;

    if (status.state === 'SETTLED') {
      if (!status.txHash) throw new Error('정산 응답에 거래 해시가 없습니다.');
      this.#ledger.transition(paymentId, current.status, 'SETTLED', { txHash: status.txHash });
      this.#serviceAgent.releaseDeliverable(current.jobId, paymentId);
    } else if (status.state === 'FAILED') {
      this.#ledger.transition(paymentId, current.status, 'FAILED', {
        error: status.detail ?? '게이트웨이가 결제 실패를 반환',
      });
    }
  }
}
