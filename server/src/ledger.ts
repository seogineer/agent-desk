/** SQLite 원장. SQL 은 이 파일과 db.ts 의 스키마에만 둔다. */
import { randomUUID } from 'node:crypto';
import type { BudgetDecision } from './budget.js';
import type { Db, Row } from './db.js';
import { DomainError } from './errors.js';
import type { OrderRef } from './hsp/types.js';
import {
  JobSchema,
  QuoteSchema,
  type HspMode,
  type Job,
  type JobStatus,
  type PaymentStatus,
  type Quote,
} from './schemas.js';
import type { PreparedTypedData } from './wallet.js';

export interface StoredAuthorization {
  typedData: PreparedTypedData;
  signature: string | null;
  digest: string | null;
}

export interface Transition {
  from: PaymentStatus | null;
  to: PaymentStatus;
  at: string;
}

export interface PaymentRecord {
  id: string;
  jobId: string;
  quoteId: string;
  mode: HspMode;
  simulated: boolean;
  status: PaymentStatus;
  budget: BudgetDecision;
  cartMandateId: string | null;
  flowId: string | null;
  txHash: string | null;
  signer: string | null;
  authorization: StoredAuthorization | null;
  signCount: number;
  submitCount: number;
  transitions: Transition[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliverableRecord {
  jobId: string;
  content: unknown;
  contentSha256: string;
  createdAt: string;
  releasedAt: string | null;
  releasePaymentId: string | null;
}

export interface NewPayment {
  jobId: string;
  quoteId: string;
  mode: HspMode;
  budget: BudgetDecision;
}

export interface TransitionPatch {
  txHash?: string;
  signer?: string;
  authorization?: StoredAuthorization;
  signed?: boolean;
  submitted?: boolean;
  error?: string;
}

/**
 * SIGNED → SETTLED 는 finalize 응답을 잃은 뒤 상태 조회로 정산을 확인하는
 * 대사(reconciliation) 경로에서만 쓴다.
 */
const ALLOWED_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  REJECTED: [],
  CREATED: ['PREPARED', 'FAILED'],
  PREPARED: ['SIGNED', 'FAILED'],
  SIGNED: ['SUBMITTED', 'SETTLED', 'FAILED'],
  SUBMITTED: ['SETTLED', 'FAILED'],
  SETTLED: [],
  FAILED: [],
};

const BLOCKING: readonly PaymentStatus[] = [
  'CREATED',
  'PREPARED',
  'SIGNED',
  'SUBMITTED',
  'SETTLED',
];

const text = (row: Row, key: string): string => String(row[key]);
const nullable = (row: Row, key: string): string | null =>
  row[key] === null || row[key] === undefined ? null : String(row[key]);

function toJob(row: Row): Job {
  return JobSchema.parse({
    id: row.id,
    title: row.title,
    requester: row.requester,
    createdAt: row.created_at,
  });
}

function toQuote(row: Row): Quote {
  return QuoteSchema.parse({
    id: row.id,
    jobId: row.job_id,
    provider: row.provider,
    tier: row.tier,
    amount: {
      display: row.amount_display,
      minorUnits: row.amount_minor,
      decimals: Number(row.decimals),
      currency: row.currency,
    },
    asset: row.asset,
    payTo: row.pay_to,
    chainId: Number(row.chain_id),
    network: row.network,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  });
}

function toPayment(row: Row): PaymentRecord {
  const authorization = nullable(row, 'authorization_json');
  return {
    id: text(row, 'id'),
    jobId: text(row, 'job_id'),
    quoteId: text(row, 'quote_id'),
    mode: text(row, 'mode') as HspMode,
    simulated: Number(row.simulated) === 1,
    status: text(row, 'status') as PaymentStatus,
    budget: JSON.parse(text(row, 'budget_json')) as BudgetDecision,
    cartMandateId: nullable(row, 'cart_mandate_id'),
    flowId: nullable(row, 'flow_id'),
    txHash: nullable(row, 'tx_hash'),
    signer: nullable(row, 'signer'),
    authorization: authorization ? (JSON.parse(authorization) as StoredAuthorization) : null,
    signCount: Number(row.sign_count),
    submitCount: Number(row.submit_count),
    transitions: JSON.parse(text(row, 'transitions_json')) as Transition[],
    error: nullable(row, 'error'),
    createdAt: text(row, 'created_at'),
    updatedAt: text(row, 'updated_at'),
  };
}

export class Ledger {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  #timestamp(): string {
    return this.#now().toISOString();
  }

  // ── jobs ────────────────────────────────────────────────

  createJob(input: { title: string; requester: string }): Job {
    const job = JobSchema.parse({
      id: `job_${randomUUID()}`,
      title: input.title,
      requester: input.requester,
      createdAt: this.#timestamp(),
    });
    this.#db.run(
      'INSERT INTO jobs (id, title, requester, created_at) VALUES (?, ?, ?, ?)',
      job.id,
      job.title,
      job.requester,
      job.createdAt,
    );
    return job;
  }

  requireJob(id: string): Job {
    const row = this.#db.get('SELECT * FROM jobs WHERE id = ?', id);
    if (!row) throw new DomainError(404, 'JOB_NOT_FOUND', '작업을 찾을 수 없습니다.');
    return toJob(row);
  }

  listJobs(): Job[] {
    return this.#db.all('SELECT * FROM jobs ORDER BY rowid DESC').map(toJob);
  }

  jobStatus(jobId: string): JobStatus {
    const payments = this.listPayments(jobId);
    if (this.getDeliverable(jobId)?.releasedAt) return 'DELIVERED';
    if (payments.some((p) => BLOCKING.includes(p.status))) return 'PAYMENT_IN_PROGRESS';
    const latestQuote = this.listQuotes(jobId).at(-1);
    if (!latestQuote) return 'OPEN';
    const latestAttempt = payments.filter((p) => p.quoteId === latestQuote.id).at(-1);
    if (latestAttempt?.status === 'REJECTED') return 'REJECTED';
    if (latestAttempt?.status === 'FAILED') return 'PAYMENT_FAILED';
    return 'QUOTED';
  }

  // ── quotes ──────────────────────────────────────────────

  insertQuote(input: Quote): Quote {
    const q = QuoteSchema.parse(input);
    this.#db.run(
      `INSERT INTO quotes (id, job_id, provider, tier, amount_display, amount_minor, decimals,
         currency, asset, pay_to, chain_id, network, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      q.id,
      q.jobId,
      q.provider,
      q.tier,
      q.amount.display,
      q.amount.minorUnits,
      q.amount.decimals,
      q.amount.currency,
      q.asset,
      q.payTo,
      q.chainId,
      q.network,
      q.expiresAt,
      q.createdAt,
    );
    return q;
  }

  requireQuote(jobId: string, quoteId: string): Quote {
    const row = this.#db.get('SELECT * FROM quotes WHERE id = ? AND job_id = ?', quoteId, jobId);
    if (!row) throw new DomainError(404, 'QUOTE_NOT_FOUND', '이 작업의 견적이 아닙니다.');
    return toQuote(row);
  }

  listQuotes(jobId: string): Quote[] {
    return this.#db.all('SELECT * FROM quotes WHERE job_id = ? ORDER BY rowid', jobId).map(toQuote);
  }

  // ── payments ────────────────────────────────────────────

  hasBlockingPayment(jobId: string): boolean {
    return this.listPayments(jobId).some((p) => BLOCKING.includes(p.status));
  }

  #insertPayment(input: NewPayment, status: 'CREATED' | 'REJECTED'): PaymentRecord {
    const id = `pay_${randomUUID()}`;
    const at = this.#timestamp();
    const transitions: Transition[] = [{ from: null, to: status, at }];
    this.#db.run(
      `INSERT INTO payments (id, job_id, quote_id, mode, simulated, status, budget_json,
         transitions_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.jobId,
      input.quoteId,
      input.mode,
      input.mode === 'sim' ? 1 : 0,
      status,
      JSON.stringify(input.budget),
      JSON.stringify(transitions),
      at,
      at,
    );
    return this.requirePayment(id);
  }

  /** 예산 거절 기록. 서명·제출 횟수는 0 이며 DB CHECK 제약이 이를 강제한다. */
  insertRejectedPayment(input: NewPayment): PaymentRecord {
    return this.#insertPayment(input, 'REJECTED');
  }

  /** 작업의 결제 권한을 선점한다. 이미 선점돼 있으면 고유 제약으로 실패한다. */
  claimPayment(input: NewPayment): PaymentRecord {
    try {
      return this.#insertPayment(input, 'CREATED');
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: payments\.job_id/.test(error.message)) {
        throw new DomainError(
          409,
          'PAYMENT_ALREADY_ACTIVE',
          '이 작업에는 진행 중이거나 완료된 결제가 이미 있습니다.',
        );
      }
      throw error;
    }
  }

  requirePayment(id: string): PaymentRecord {
    const row = this.#db.get('SELECT * FROM payments WHERE id = ?', id);
    if (!row) throw new DomainError(404, 'PAYMENT_NOT_FOUND', '결제를 찾을 수 없습니다.');
    return toPayment(row);
  }

  listPayments(jobId: string): PaymentRecord[] {
    return this.#db
      .all('SELECT * FROM payments WHERE job_id = ? ORDER BY rowid', jobId)
      .map(toPayment);
  }

  setOrderRef(paymentId: string, ref: OrderRef): void {
    this.#db.run(
      'UPDATE payments SET cart_mandate_id = ?, flow_id = ?, updated_at = ? WHERE id = ?',
      ref.cartMandateId,
      ref.flowId,
      this.#timestamp(),
      paymentId,
    );
  }

  transition(
    paymentId: string,
    from: PaymentStatus,
    to: PaymentStatus,
    patch: TransitionPatch = {},
  ): PaymentRecord {
    return this.#db.transaction(() => {
      const current = this.requirePayment(paymentId);
      if (current.status !== from || !ALLOWED_TRANSITIONS[from].includes(to)) {
        throw new DomainError(
          409,
          'INVALID_TRANSITION',
          `허용되지 않는 상태 전이: ${current.status} → ${to} (기대 시작 상태 ${from})`,
        );
      }
      const at = this.#timestamp();
      const transitions = [...current.transitions, { from, to, at }];
      this.#db.run(
        `UPDATE payments SET
           status = ?,
           tx_hash = COALESCE(?, tx_hash),
           signer = COALESCE(?, signer),
           authorization_json = COALESCE(?, authorization_json),
           sign_count = sign_count + ?,
           submit_count = submit_count + ?,
           error = ?,
           transitions_json = ?,
           updated_at = ?
         WHERE id = ? AND status = ?`,
        to,
        patch.txHash ?? null,
        patch.signer ?? null,
        patch.authorization ? JSON.stringify(patch.authorization) : null,
        patch.signed ? 1 : 0,
        patch.submitted ? 1 : 0,
        to === 'SETTLED' ? null : (patch.error ?? current.error),
        JSON.stringify(transitions),
        at,
        paymentId,
        from,
      );
      return this.requirePayment(paymentId);
    });
  }

  recordError(paymentId: string, error: string): void {
    this.#db.run(
      'UPDATE payments SET error = ?, updated_at = ? WHERE id = ?',
      error,
      this.#timestamp(),
      paymentId,
    );
  }

  // ── deliverables ────────────────────────────────────────

  /** 작업당 1건. 이미 있으면 기존 내용을 유지한다. */
  saveDeliverable(jobId: string, content: unknown, contentSha256: string): void {
    this.#db.run(
      `INSERT INTO deliverables (job_id, content_json, content_sha256, created_at)
       VALUES (?, ?, ?, ?) ON CONFLICT(job_id) DO NOTHING`,
      jobId,
      JSON.stringify(content),
      contentSha256,
      this.#timestamp(),
    );
  }

  getDeliverable(jobId: string): DeliverableRecord | null {
    const row = this.#db.get('SELECT * FROM deliverables WHERE job_id = ?', jobId);
    if (!row) return null;
    return {
      jobId: text(row, 'job_id'),
      content: JSON.parse(text(row, 'content_json')),
      contentSha256: text(row, 'content_sha256'),
      createdAt: text(row, 'created_at'),
      releasedAt: nullable(row, 'released_at'),
      releasePaymentId: nullable(row, 'release_payment_id'),
    };
  }

  /** 같은 작업의 SETTLED 결제가 있을 때만 공개한다. 조건은 SQL 안에서 강제한다. */
  releaseDeliverable(jobId: string, paymentId: string): boolean {
    const changes = this.#db.run(
      `UPDATE deliverables SET released_at = ?, release_payment_id = ?
       WHERE job_id = ? AND released_at IS NULL AND EXISTS (
         SELECT 1 FROM payments p
         WHERE p.id = ? AND p.job_id = deliverables.job_id
           AND p.status = 'SETTLED' AND p.tx_hash IS NOT NULL
       )`,
      this.#timestamp(),
      paymentId,
      jobId,
      paymentId,
    );
    return changes === 1;
  }
}
