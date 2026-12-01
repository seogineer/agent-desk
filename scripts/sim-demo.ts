/**
 * 로컬 시뮬레이터 E2E: 성공 장면(0.05 USDC) → 실패 장면(0.15 USDC).
 * 실행: npm run demo:sim
 * 결과는 data/agent-desk-sim.sqlite 에 남아 대시보드에서도 볼 수 있다.
 */
import assert from 'node:assert/strict';
import { loadConfig } from '../server/src/config.js';
import { createContext } from '../server/src/context.js';
import { HspSimulator } from '../server/src/hsp/simulator.js';
import type { PaymentRecord } from '../server/src/ledger.js';
import type { QuoteTier } from '../server/src/schemas.js';

// .env 설정과 무관하게 sim 전용 DB 에만 기록한다.
const config = loadConfig({ HSP_MODE: 'sim', DB_PATH: 'data/agent-desk-sim.sqlite' });
const simulator = new HspSimulator(config.tokenDomain);
const ctx = createContext(config, { gateway: simulator });
assert.ok(ctx.signer);
const signer = ctx.signer;

console.log(`모드: 로컬 시뮬레이션 (실거래 아님) / DB: ${ctx.db.driver}`);
console.log(`임시 서명 지갑: ${signer.address}`);

async function runScene(title: string, tier: QuoteTier): Promise<PaymentRecord> {
  console.log(`\n=== ${title} ===`);
  const job = ctx.ledger.createJob({ title: '요금표 2개 대조', requester: 'briefing-assistant' });
  console.log(`1. 발주   ${job.id}`);

  const quote = ctx.serviceAgent.issueQuote(job.id, tier);
  console.log(
    `2. 견적   ${quote.amount.display} ${quote.amount.currency} ` +
      `(${quote.amount.minorUnits} 최소단위), chain ${quote.chainId}, 수취 ${quote.payTo}, ` +
      `만료 ${quote.expiresAt}`,
  );
  assert.equal(ctx.ledger.getDeliverable(job.id)?.releasedAt, null);
  console.log('   결과물 잠김');

  const payment = await ctx.paymentAgent.pay(job.id, quote.id);
  const codes = payment.budget.reasons.map((reason) => reason.code);
  console.log(`3. 예산   ${payment.budget.approved ? '승인' : `거절 [${codes.join(', ')}]`}`);
  for (const reason of payment.budget.reasons) console.log(`          ${reason.message}`);
  console.log(
    `4. 전이   ${payment.transitions.map((step) => step.to).join(' → ')}`,
  );
  console.log(`5. 횟수   서명 ${payment.signCount}, 제출 ${payment.submitCount}`);
  console.log(`6. 해시   ${payment.txHash ?? '(없음)'}`);
  if (payment.error) console.log(`   오류   ${payment.error}`);

  const deliverable = ctx.ledger.getDeliverable(job.id);
  console.log(
    `7. 결과물 ${deliverable?.releasedAt ? `공개 (${deliverable.contentSha256})` : '잠김'}`,
  );
  console.log(`8. 작업   ${ctx.ledger.jobStatus(job.id)}`);
  return payment;
}

const success = await runScene('성공 장면: 0.05 USDC', 'standard');
assert.equal(success.status, 'SETTLED');
assert.deepEqual(
  success.transitions.map((step) => step.to),
  ['CREATED', 'PREPARED', 'SIGNED', 'SUBMITTED', 'SETTLED'],
);
assert.equal(success.signCount, 1);
assert.equal(success.submitCount, 1);
assert.equal(success.simulated, true);
assert.match(success.txHash ?? '', /^sim:0x[0-9a-f]{64}$/);
assert.equal(ctx.ledger.jobStatus(success.jobId), 'DELIVERED');

const signsBefore = signer.signCount;
const callsBefore = { ...simulator.calls };

const rejected = await runScene('실패 장면: 0.15 USDC', 'premium');
assert.equal(rejected.status, 'REJECTED');
assert.deepEqual(
  rejected.budget.reasons.map((reason) => reason.code),
  ['AMOUNT_EXCEEDS_BUDGET'],
);
assert.equal(rejected.signCount, 0);
assert.equal(rejected.submitCount, 0);
assert.equal(rejected.txHash, null);
assert.equal(signer.signCount, signsBefore, '거절 장면에서 서명 모듈이 호출됨');
assert.deepEqual(simulator.calls, callsBefore, '거절 장면에서 게이트웨이가 호출됨');
assert.equal(ctx.ledger.getDeliverable(rejected.jobId)?.releasedAt, null);
console.log('\n서명 모듈 추가 호출 0회, 게이트웨이 추가 호출 0회 확인');
console.log('E2E 통과');
ctx.db.close();
