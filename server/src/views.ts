/** API 응답 형태. 미공개 결과물과 실거래 서명은 여기서 가린다. */
import type { AppContext } from './context.js';
import type { PaymentRecord } from './ledger.js';
import type { Job } from './schemas.js';

export function toPaymentView(ctx: AppContext, payment: PaymentRecord) {
  const authorization =
    payment.authorization && !payment.simulated && payment.authorization.signature
      ? { ...payment.authorization, signature: '[redacted]' }
      : payment.authorization;
  const explorerUrl =
    !payment.simulated && payment.txHash && ctx.config.explorerTxBaseUrl
      ? `${ctx.config.explorerTxBaseUrl}${payment.txHash}`
      : null;
  return { ...payment, authorization, explorerUrl };
}

export function toJobView(ctx: AppContext, job: Job) {
  const deliverable = ctx.ledger.getDeliverable(job.id);
  return {
    ...job,
    status: ctx.ledger.jobStatus(job.id),
    quotes: ctx.ledger.listQuotes(job.id),
    payments: ctx.ledger.listPayments(job.id).map((payment) => toPaymentView(ctx, payment)),
    deliverable: deliverable
      ? {
          released: deliverable.releasedAt !== null,
          releasedAt: deliverable.releasedAt,
          releasePaymentId: deliverable.releasePaymentId,
          contentSha256: deliverable.contentSha256,
          content: deliverable.releasedAt !== null ? deliverable.content : null,
        }
      : null,
  };
}
