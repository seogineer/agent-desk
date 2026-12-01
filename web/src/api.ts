/** 서버 응답 중 화면에서 쓰는 필드만 선언한다. */
export interface Health {
  ok: boolean;
  mode: 'qa' | 'sim';
  modeLabel: string;
  hsp: { credentialsConfigured: boolean; livePaymentSupported: boolean };
}

export interface Quote {
  id: string;
  provider: string;
  amount: { display: string; minorUnits: string; currency: string };
  asset: string;
  payTo: string;
  chainId: number;
  network: string;
  expiresAt: string;
}

export interface Payment {
  id: string;
  quoteId: string;
  simulated: boolean;
  status: string;
  budget: { approved: boolean; reasons: { code: string; message: string }[] };
  cartMandateId: string | null;
  flowId: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  signer: string | null;
  authorization: {
    typedData: { domain: Record<string, unknown>; message: Record<string, string> };
    signature: string | null;
  } | null;
  signCount: number;
  submitCount: number;
  transitions: { to: string; at: string }[];
  error: string | null;
}

export interface EvidenceTable {
  notice: string;
  sources: { id: string; title: string; version: string }[];
  rows: {
    item: string;
    label: string;
    unit: string;
    a: { priceUsd: string; ref: string } | null;
    b: { priceUsd: string; ref: string } | null;
    deltaUsd: string | null;
  }[];
}

export interface Job {
  id: string;
  title: string;
  requester: string;
  status: string;
  createdAt: string;
  quotes: Quote[];
  payments: Payment[];
  deliverable: { released: boolean; contentSha256: string; content: EvidenceTable | null } | null;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} → HTTP ${response.status}`);
  return (await response.json()) as T;
}

export const fetchHealth = () => getJson<Health>('/api/health');
export const fetchJobs = () => getJson<{ jobs: Job[] }>('/api/jobs').then((body) => body.jobs);
