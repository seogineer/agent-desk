/** 구성 요소 조립. 서버, 스크립트, 테스트가 같은 배선을 쓴다. */
import { createBudgetPolicy, type BudgetPolicy } from './budget.js';
import type { AppConfig } from './config.js';
import { openDatabase, type Db } from './db.js';
import { HspMcpGateway } from './hsp/client.js';
import { HspSimulator } from './hsp/simulator.js';
import type { HspGateway } from './hsp/types.js';
import { Ledger } from './ledger.js';
import { PaymentAgent } from './payment-agent.js';
import { VerificationServiceAgent } from './service-agent.js';
import { LocalSigner } from './wallet.js';

export interface AppContext {
  config: AppConfig;
  db: Db;
  ledger: Ledger;
  signer: LocalSigner | null;
  gateway: HspGateway;
  policy: BudgetPolicy;
  serviceAgent: VerificationServiceAgent;
  paymentAgent: PaymentAgent;
}

function createSigner(config: AppConfig): LocalSigner | null {
  // sim 모드는 설정된 지갑 키를 절대 사용하지 않는다.
  if (config.mode === 'sim') return LocalSigner.ephemeral();
  return config.walletPrivateKey ? LocalSigner.fromPrivateKey(config.walletPrivateKey) : null;
}

function createGateway(config: AppConfig): HspGateway {
  if (config.mode === 'sim') return new HspSimulator(config.tokenDomain);
  return new HspMcpGateway({
    url: config.hspMcpUrl,
    hasCredentials: Boolean(config.appKey && config.appSecret),
  });
}

export function createContext(
  config: AppConfig,
  overrides: { gateway?: HspGateway } = {},
): AppContext {
  const gateway = overrides.gateway ?? createGateway(config);
  if (gateway.mode !== config.mode) throw new Error('게이트웨이 모드와 설정 모드가 다릅니다.');

  const db = openDatabase(config.dbPath);
  const ledger = new Ledger(db);
  const signer = createSigner(config);
  const policy = createBudgetPolicy({
    chainId: config.tokenDomain.chainId,
    assetAddress: config.tokenDomain.verifyingContract,
    allowedPayees: [config.payeeAddress],
  });
  const serviceAgent = new VerificationServiceAgent({
    ledger,
    payTo: config.payeeAddress,
    asset: config.tokenDomain.verifyingContract,
    chainId: config.tokenDomain.chainId,
  });
  const paymentAgent = new PaymentAgent({
    ledger,
    serviceAgent,
    gateway,
    signer,
    policy,
    tokenDomain: config.tokenDomain,
  });
  return { config, db, ledger, signer, gateway, policy, serviceAgent, paymentAgent };
}
