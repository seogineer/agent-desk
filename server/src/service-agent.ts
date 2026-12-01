/**
 * 근거 검증 에이전트 역할. 버전이 고정된 요금표 2개를 대조해
 * 견적을 제시하고, 결과물(근거표)을 보관했다가 정산 확인 후 공개한다.
 *
 * 요금표는 데모용 가상 데이터이며 실제 업체의 가격이 아니다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from './errors.js';
import type { Ledger } from './ledger.js';
import { toDisplayAmount, toMinorUnits, USDC_DECIMALS } from './money.js';
import type { Quote, QuoteTier } from './schemas.js';

export interface PriceRow {
  item: string;
  label: string;
  unit: string;
  priceUsd: string;
}

export interface PriceTable {
  id: string;
  title: string;
  version: string;
  rows: readonly PriceRow[];
}

export const PRICE_TABLES: readonly [PriceTable, PriceTable] = [
  {
    id: 'demo-vendor-a',
    title: '데모 공급사 A API 요금표',
    version: '2026-11-01',
    rows: [
      { item: 'llm.input', label: '입력 토큰', unit: '1M tokens', priceUsd: '0.50' },
      { item: 'llm.output', label: '출력 토큰', unit: '1M tokens', priceUsd: '1.50' },
      { item: 'search.query', label: '검색 요청', unit: '1K requests', priceUsd: '2.00' },
      { item: 'storage.gb', label: '저장 공간', unit: 'GB-month', priceUsd: '0.023' },
    ],
  },
  {
    id: 'demo-vendor-b',
    title: '데모 공급사 B API 요금표',
    version: '2026-11-15',
    rows: [
      { item: 'llm.input', label: '입력 토큰', unit: '1M tokens', priceUsd: '0.40' },
      { item: 'llm.output', label: '출력 토큰', unit: '1M tokens', priceUsd: '1.60' },
      { item: 'search.query', label: '검색 요청', unit: '1K requests', priceUsd: '2.00' },
      { item: 'egress.gb', label: '외부 전송', unit: 'GB', priceUsd: '0.09' },
    ],
  },
];

const PRICE_BY_TIER: Record<QuoteTier, string> = { standard: '0.05', premium: '0.15' };

const sha256 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export interface EvidenceCell {
  priceUsd: string;
  /** 출처: 요금표 id@버전#항목 */
  ref: string;
}

export interface EvidenceRow {
  item: string;
  label: string;
  unit: string;
  a: EvidenceCell | null;
  b: EvidenceCell | null;
  /** B - A. 한쪽에만 있거나 단위가 다르면 null */
  deltaUsd: string | null;
  verdict: 'A_CHEAPER' | 'B_CHEAPER' | 'SAME' | 'NOT_COMPARABLE';
}

export interface EvidenceTable {
  notice: string;
  sources: { id: string; title: string; version: string; sha256: string }[];
  rows: EvidenceRow[];
}

export function buildEvidenceTable(
  tables: readonly [PriceTable, PriceTable] = PRICE_TABLES,
): EvidenceTable {
  const [tableA, tableB] = tables;
  const items = [...new Set([...tableA.rows, ...tableB.rows].map((row) => row.item))];
  const cell = (table: PriceTable, row: PriceRow | undefined): EvidenceCell | null =>
    row ? { priceUsd: row.priceUsd, ref: `${table.id}@${table.version}#${row.item}` } : null;

  const rows = items.map((item): EvidenceRow => {
    const a = tableA.rows.find((row) => row.item === item);
    const b = tableB.rows.find((row) => row.item === item);
    const base = (a ?? b) as PriceRow;
    let deltaUsd: string | null = null;
    let verdict: EvidenceRow['verdict'] = 'NOT_COMPARABLE';
    if (a && b && a.unit === b.unit) {
      const delta =
        toMinorUnits(b.priceUsd, USDC_DECIMALS) - toMinorUnits(a.priceUsd, USDC_DECIMALS);
      deltaUsd = toDisplayAmount(delta, USDC_DECIMALS);
      verdict = delta === 0n ? 'SAME' : delta > 0n ? 'A_CHEAPER' : 'B_CHEAPER';
    }
    return {
      item,
      label: base.label,
      unit: base.unit,
      a: cell(tableA, a),
      b: cell(tableB, b),
      deltaUsd,
      verdict,
    };
  });

  return {
    notice: '데모용 가상 요금표 대조 결과',
    sources: tables.map((table) => ({
      id: table.id,
      title: table.title,
      version: table.version,
      sha256: sha256(table),
    })),
    rows,
  };
}

export class VerificationServiceAgent {
  readonly #ledger: Ledger;
  readonly #payTo: string;
  readonly #asset: string;
  readonly #chainId: number;
  readonly #ttlSeconds: number;
  readonly #now: () => Date;

  constructor(options: {
    ledger: Ledger;
    payTo: string;
    asset: string;
    chainId: number;
    quoteTtlSeconds?: number;
    now?: () => Date;
  }) {
    this.#ledger = options.ledger;
    this.#payTo = options.payTo;
    this.#asset = options.asset;
    this.#chainId = options.chainId;
    this.#ttlSeconds = options.quoteTtlSeconds ?? 300;
    this.#now = options.now ?? (() => new Date());
  }

  issueQuote(jobId: string, tier: QuoteTier): Quote {
    this.#ledger.requireJob(jobId);
    if (this.#ledger.hasBlockingPayment(jobId)) {
      throw new DomainError(
        409,
        'PAYMENT_ALREADY_ACTIVE',
        '결제가 진행 중이거나 완료된 작업에는 새 견적을 낼 수 없습니다.',
      );
    }
    const now = this.#now();
    const display = PRICE_BY_TIER[tier];
    const quote = this.#ledger.insertQuote({
      id: `quote_${randomUUID()}`,
      jobId,
      provider: 'evidence-verifier-agent',
      tier,
      amount: {
        display,
        minorUnits: toMinorUnits(display, USDC_DECIMALS).toString(),
        decimals: USDC_DECIMALS,
        currency: 'USDC',
      },
      asset: this.#asset,
      payTo: this.#payTo,
      chainId: this.#chainId,
      network: 'HSK Chain Testnet',
      expiresAt: new Date(now.getTime() + this.#ttlSeconds * 1000).toISOString(),
      createdAt: now.toISOString(),
    });
    const content = buildEvidenceTable();
    this.#ledger.saveDeliverable(jobId, content, sha256(content));
    return quote;
  }

  releaseDeliverable(jobId: string, paymentId: string): boolean {
    return this.#ledger.releaseDeliverable(jobId, paymentId);
  }
}
