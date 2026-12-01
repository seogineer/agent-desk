/**
 * 예산 검증. QA 실거래 경로와 로컬 시뮬레이터가 공유하는 단일 구현이다.
 * 호출 지점은 payment-agent.ts 하나뿐이며, 서명 직전에 한 번 더 호출한다.
 */
import { toDisplayAmount, toMinorUnits, USDC_DECIMALS } from './money.js';
import { QuoteSchema } from './schemas.js';

/** 건당 최대 예산 */
export const MAX_PER_JOB_DISPLAY = '0.10';

export interface BudgetPolicy {
  maxPerJobMinor: bigint;
  currency: string;
  decimals: number;
  chainId: number;
  assetAddress: string;
  /** 신뢰하는 수취 지갑 목록. 견적이 스스로 주장하는 값이 아니라 설정에서 온다. */
  allowedPayees: string[];
}

export function createBudgetPolicy(input: {
  chainId: number;
  assetAddress: string;
  allowedPayees: string[];
}): BudgetPolicy {
  return {
    maxPerJobMinor: toMinorUnits(MAX_PER_JOB_DISPLAY, USDC_DECIMALS),
    currency: 'USDC',
    decimals: USDC_DECIMALS,
    chainId: input.chainId,
    assetAddress: input.assetAddress,
    allowedPayees: [...input.allowedPayees],
  };
}

export type BudgetReasonCode =
  | 'INVALID_QUOTE'
  | 'AMOUNT_NOT_POSITIVE'
  | 'AMOUNT_MISMATCH'
  | 'AMOUNT_EXCEEDS_BUDGET'
  | 'CURRENCY_MISMATCH'
  | 'DECIMALS_MISMATCH'
  | 'CHAIN_MISMATCH'
  | 'ASSET_MISMATCH'
  | 'PAYEE_MISMATCH'
  | 'QUOTE_EXPIRED';

export interface BudgetReason {
  code: BudgetReasonCode;
  message: string;
}

export interface BudgetDecision {
  approved: boolean;
  reasons: BudgetReason[];
  checkedAt: string;
  policy: {
    maxPerJob: string;
    maxPerJobMinor: string;
    currency: string;
    decimals: number;
    chainId: number;
    assetAddress: string;
    allowedPayees: string[];
  };
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** 모든 규칙을 평가해 위반 사유를 전부 모은다. 하나라도 있으면 거절한다. */
export function evaluateQuote(
  input: unknown,
  policy: BudgetPolicy,
  now: Date = new Date(),
): BudgetDecision {
  const reasons: BudgetReason[] = [];
  const reject = (code: BudgetReasonCode, message: string) => reasons.push({ code, message });

  const parsed = QuoteSchema.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || '(root)');
    reject('INVALID_QUOTE', `견적 형식 오류: ${fields.join(', ')}`);
  } else {
    const quote = parsed.data;
    const minor = BigInt(quote.amount.minorUnits);

    if (quote.amount.currency !== policy.currency) {
      reject('CURRENCY_MISMATCH', `통화 ${quote.amount.currency} ≠ 정책 ${policy.currency}`);
    }
    if (quote.amount.decimals !== policy.decimals) {
      reject('DECIMALS_MISMATCH', `decimals ${quote.amount.decimals} ≠ 정책 ${policy.decimals}`);
    }

    let displayMinor: bigint | null = null;
    try {
      displayMinor = toMinorUnits(quote.amount.display, policy.decimals);
    } catch {
      displayMinor = null;
    }
    if (displayMinor !== minor) {
      reject(
        'AMOUNT_MISMATCH',
        `표시액 ${quote.amount.display} 과 최소 단위 ${quote.amount.minorUnits} 불일치`,
      );
    }

    if (minor <= 0n) reject('AMOUNT_NOT_POSITIVE', '금액이 0 이하');
    if (minor > policy.maxPerJobMinor) {
      reject(
        'AMOUNT_EXCEEDS_BUDGET',
        `견적 ${toDisplayAmount(minor, policy.decimals)} ${policy.currency} 가 건당 한도 ` +
          `${toDisplayAmount(policy.maxPerJobMinor, policy.decimals)} ${policy.currency} 초과`,
      );
    }
    if (quote.chainId !== policy.chainId) {
      reject('CHAIN_MISMATCH', `체인 ${quote.chainId} ≠ 정책 ${policy.chainId}`);
    }
    if (!sameAddress(quote.asset, policy.assetAddress)) {
      reject('ASSET_MISMATCH', `자산 ${quote.asset} 이 정책 자산과 다름`);
    }
    if (!policy.allowedPayees.some((payee) => sameAddress(payee, quote.payTo))) {
      reject('PAYEE_MISMATCH', `수취인 ${quote.payTo} 이 허용 목록에 없음`);
    }
    if (Date.parse(quote.expiresAt) <= now.getTime()) {
      reject('QUOTE_EXPIRED', `견적 만료: ${quote.expiresAt}`);
    }
  }

  return {
    approved: reasons.length === 0,
    reasons,
    checkedAt: now.toISOString(),
    policy: {
      maxPerJob: toDisplayAmount(policy.maxPerJobMinor, policy.decimals),
      maxPerJobMinor: policy.maxPerJobMinor.toString(),
      currency: policy.currency,
      decimals: policy.decimals,
      chainId: policy.chainId,
      assetAddress: policy.assetAddress,
      allowedPayees: [...policy.allowedPayees],
    },
  };
}
