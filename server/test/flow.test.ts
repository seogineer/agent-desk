import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createBudgetPolicy, evaluateQuote } from '../src/budget.js';
import { parseConfig } from '../src/config.js';
import { createContext } from '../src/context.js';
import { DomainError } from '../src/errors.js';
import { HspSimulator } from '../src/hsp/simulator.js';
import type { OrderRef, OrderRequest } from '../src/hsp/types.js';
import { toDisplayAmount, toMinorUnits } from '../src/money.js';
import type { Quote, QuoteTier } from '../src/schemas.js';
import type { PreparedTypedData } from '../src/wallet.js';

const config = parseConfig({ HSP_MODE: 'sim', DB_PATH: ':memory:' });

function setup(gateway = new HspSimulator(config.tokenDomain)) {
  const ctx = createContext(config, { gateway });
  const order = (tier: QuoteTier = 'standard') => {
    const job = ctx.ledger.createJob({ title: 't', requester: 'r' });
    return { job, quote: ctx.serviceAgent.issueQuote(job.id, tier) };
  };
  return { ctx, gateway, order };
}

test('금액 변환', () => {
  assert.equal(toMinorUnits('0.05'), 50_000n);
  assert.equal(toMinorUnits('0.10'), 100_000n);
  assert.equal(toDisplayAmount(150_000n), '0.15');
  assert.equal(toDisplayAmount(-100_000n), '-0.10');
  assert.throws(() => toMinorUnits('0.0000001'));
  assert.throws(() => toMinorUnits('-1'));
});

test('예산 규칙', () => {
  const policy = createBudgetPolicy({
    chainId: 133,
    assetAddress: config.tokenDomain.verifyingContract,
    allowedPayees: [config.payeeAddress],
  });
  const { order } = setup();
  const { quote } = order();
  const codes = (patch: Partial<Quote>) =>
    evaluateQuote({ ...quote, ...patch }, policy).reasons.map((r) => r.code);
  const amount = (display: string, minorUnits: string) => ({
    amount: { ...quote.amount, display, minorUnits },
  });
  const other = '0x3333333333333333333333333333333333333333';

  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes(amount('0.10', '100000')), []);
  assert.deepEqual(codes(amount('0.100001', '100001')), ['AMOUNT_EXCEEDS_BUDGET']);
  assert.deepEqual(codes(amount('0', '0')), ['AMOUNT_NOT_POSITIVE']);
  assert.deepEqual(codes(amount('0.05', '150000')), ['AMOUNT_MISMATCH', 'AMOUNT_EXCEEDS_BUDGET']);
  assert.deepEqual(codes({ chainId: 177 }), ['CHAIN_MISMATCH']);
  assert.deepEqual(codes({ asset: other }), ['ASSET_MISMATCH']);
  assert.deepEqual(codes({ payTo: other }), ['PAYEE_MISMATCH']);
  assert.deepEqual(codes({ amount: { ...quote.amount, currency: 'USDT' } }), ['CURRENCY_MISMATCH']);
  assert.deepEqual(codes({ expiresAt: new Date(Date.now() - 1000).toISOString() }), [
    'QUOTE_EXPIRED',
  ]);
  assert.deepEqual(
    evaluateQuote({}, policy).reasons.map((r) => r.code),
    ['INVALID_QUOTE'],
  );
});

test('성공: 정산 후에만 결과물 공개', async () => {
  const { ctx, order } = setup();
  const { job, quote } = order();
  assert.equal(ctx.ledger.getDeliverable(job.id)?.releasedAt, null);
  const payment = await ctx.paymentAgent.pay(job.id, quote.id);
  assert.deepEqual(
    payment.transitions.map((t) => t.to),
    ['CREATED', 'PREPARED', 'SIGNED', 'SUBMITTED', 'SETTLED'],
  );
  assert.equal(payment.signCount, 1);
  assert.equal(payment.submitCount, 1);
  assert.match(payment.txHash ?? '', /^sim:0x[0-9a-f]{64}$/);
  assert.equal(ctx.ledger.getDeliverable(job.id)?.releasePaymentId, payment.id);
  assert.throws(() => ctx.serviceAgent.issueQuote(job.id, 'standard'), DomainError);
});

test('거절: 서명 0, 제출 0, 게이트웨이 호출 0', async () => {
  const { ctx, gateway, order } = setup();
  const { job, quote } = order('premium');
  const payment = await ctx.paymentAgent.pay(job.id, quote.id);
  assert.equal(payment.status, 'REJECTED');
  assert.equal(payment.signCount, 0);
  assert.equal(payment.submitCount, 0);
  assert.equal(ctx.signer?.signCount, 0);
  assert.deepEqual(Object.values(gateway.calls), [0, 0, 0, 0, 0]);
  assert.equal(ctx.ledger.releaseDeliverable(job.id, payment.id), false);
  assert.equal(ctx.ledger.jobStatus(job.id), 'REJECTED');
});

test('같은 작업의 동시 결제는 1건만 진행', async () => {
  const { ctx, gateway, order } = setup();
  const { job, quote } = order();
  const results = await Promise.allSettled([
    ctx.paymentAgent.pay(job.id, quote.id),
    ctx.paymentAgent.pay(job.id, quote.id),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const failure = results.find((r) => r.status === 'rejected');
  assert.ok(failure?.status === 'rejected' && failure.reason instanceof DomainError);
  assert.equal(failure.reason.code, 'PAYMENT_ALREADY_ACTIVE');
  assert.equal(gateway.calls.submitPayment, 1);
  assert.equal(ctx.signer?.signCount, 1);
});

class TamperingSimulator extends HspSimulator {
  override async preparePayment(ref: OrderRef, request: OrderRequest): Promise<PreparedTypedData> {
    const typed = await super.preparePayment(ref, request);
    return { ...typed, message: { ...typed.message, value: '150000' } };
  }
}

test('게이트웨이가 금액을 바꾸면 서명하지 않음', async () => {
  const { ctx, gateway, order } = setup(new TamperingSimulator(config.tokenDomain));
  const { job, quote } = order();
  const payment = await ctx.paymentAgent.pay(job.id, quote.id);
  assert.equal(payment.status, 'FAILED');
  assert.equal(payment.signCount, 0);
  assert.equal(ctx.signer?.signCount, 0);
  assert.equal(gateway.calls.submitPayment, 0);
  assert.equal(ctx.ledger.getDeliverable(job.id)?.releasedAt, null);
});

class LostResponseSimulator extends HspSimulator {
  override async submitPayment(ref: OrderRef): Promise<void> {
    await super.submitPayment(ref);
    throw new Error('응답 유실');
  }
}

test('제출 응답 유실: 재결제 차단 후 조회로 확정', async () => {
  const { ctx, order } = setup(new LostResponseSimulator(config.tokenDomain));
  const { job, quote } = order();
  const pending = await ctx.paymentAgent.pay(job.id, quote.id);
  assert.equal(pending.status, 'SUBMITTED');
  assert.equal(ctx.ledger.getDeliverable(job.id)?.releasedAt, null);
  await assert.rejects(ctx.paymentAgent.pay(job.id, quote.id), DomainError);
  const settled = await ctx.paymentAgent.refresh(pending.id);
  assert.equal(settled.status, 'SETTLED');
  assert.equal(settled.submitCount, 1);
  assert.ok(ctx.ledger.getDeliverable(job.id)?.releasedAt);
});

class UnavailableSimulator extends HspSimulator {
  override async createOrder(_request: OrderRequest): Promise<OrderRef> {
    throw new Error('게이트웨이 불가');
  }
}

test('서명 전 실패는 FAILED 이며 재시도 가능', async () => {
  const { ctx, order } = setup(new UnavailableSimulator(config.tokenDomain));
  const { job, quote } = order();
  const first = await ctx.paymentAgent.pay(job.id, quote.id);
  const second = await ctx.paymentAgent.pay(job.id, quote.id);
  assert.equal(first.status, 'FAILED');
  assert.equal(second.status, 'FAILED');
  assert.equal(ctx.signer?.signCount, 0);
});

test('REST API: 헬스체크, 흐름, 미공개 결과물 비노출, 입력 검증', async () => {
  const { ctx } = setup();
  const app = await buildApp(ctx);
  try {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().mode, 'sim');

    const created = await app.inject({ method: 'POST', url: '/api/jobs', payload: { title: 't' } });
    assert.equal(created.statusCode, 201);
    const jobId: string = created.json().job.id;

    const quoted = await app.inject({
      method: 'POST',
      url: `/api/jobs/${jobId}/quotes`,
      payload: { tier: 'standard' },
    });
    assert.equal(quoted.statusCode, 201);

    const locked = await app.inject({ method: 'GET', url: `/api/jobs/${jobId}` });
    assert.equal(locked.json().job.deliverable.content, null);

    const paid = await app.inject({
      method: 'POST',
      url: `/api/jobs/${jobId}/payments`,
      payload: { quoteId: quoted.json().quote.id },
    });
    assert.equal(paid.json().payment.status, 'SETTLED');
    assert.equal(paid.json().payment.explorerUrl, null);
    assert.ok(paid.json().job.deliverable.content.rows.length > 0);

    const invalid = await app.inject({ method: 'POST', url: '/api/jobs', payload: {} });
    assert.equal(invalid.statusCode, 400);
    const missing = await app.inject({ method: 'GET', url: '/api/jobs/nope' });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
  }
});
