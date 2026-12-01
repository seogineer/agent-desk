import { z } from 'zod';

export const HspModeSchema = z.enum(['qa', 'sim']);
export type HspMode = z.infer<typeof HspModeSchema>;

export const AddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'EVM 주소 형식이 아님');

/** 토큰 최소 단위 (정수 문자열) */
export const MinorUnitsSchema = z.string().regex(/^(0|[1-9]\d*)$/).max(78);

/** 화면 표시액 (10진 문자열) */
export const DisplayAmountSchema = z.string().regex(/^(0|[1-9]\d*)(\.\d+)?$/).max(80);

export const AmountSchema = z.object({
  display: DisplayAmountSchema,
  minorUnits: MinorUnitsSchema,
  decimals: z.number().int().min(0).max(36),
  currency: z.string().min(1).max(16),
});
export type Amount = z.infer<typeof AmountSchema>;

export const QuoteTierSchema = z.enum(['standard', 'premium']);
export type QuoteTier = z.infer<typeof QuoteTierSchema>;

export const QuoteSchema = z.object({
  id: z.string().min(1),
  jobId: z.string().min(1),
  provider: z.string().min(1),
  tier: QuoteTierSchema,
  amount: AmountSchema,
  /** 결제 토큰 컨트랙트 주소 */
  asset: AddressSchema,
  /** 수취 지갑 */
  payTo: AddressSchema,
  chainId: z.number().int().positive(),
  network: z.string().min(1),
  expiresAt: z.string().datetime(),
  createdAt: z.string().datetime(),
});
export type Quote = z.infer<typeof QuoteSchema>;

export const JobSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  requester: z.string().min(1).max(100),
  createdAt: z.string().datetime(),
});
export type Job = z.infer<typeof JobSchema>;

/** 원장의 결제 상태에서 파생한다. 별도 컬럼으로 저장하지 않는다. */
export type JobStatus =
  | 'OPEN'
  | 'QUOTED'
  | 'PAYMENT_IN_PROGRESS'
  | 'DELIVERED'
  | 'REJECTED'
  | 'PAYMENT_FAILED';

export const PAYMENT_STATUSES = [
  'REJECTED',
  'CREATED',
  'PREPARED',
  'SIGNED',
  'SUBMITTED',
  'SETTLED',
  'FAILED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

// ── API 경계 스키마 ─────────────────────────────────────────

export const IdParamsSchema = z.object({ id: z.string().min(1).max(100) });

export const CreateJobBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    requester: z.string().trim().min(1).max(100).default('briefing-assistant'),
  })
  .strict();

export const QuoteRequestBodySchema = z
  .object({ tier: QuoteTierSchema.default('standard') })
  .strict();

export const PayBodySchema = z.object({ quoteId: z.string().min(1).max(100) }).strict();
