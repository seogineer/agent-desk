import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AddressSchema, HspModeSchema, type HspMode } from './schemas.js';
import type { TokenDomain } from './wallet.js';

/** 저장소 루트. server/src 와 server/dist 모두 두 단계 위가 루트다. */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** HSK Chain 테스트넷. 메인넷(177)은 이번 단계에서 사용하지 않는다. */
export const HSK_TESTNET_CHAIN_ID = 133;

const EnvSchema = z.object({
  HSP_MODE: HspModeSchema.default('sim'),
  HSP_MCP_URL: z.string().url().default('https://mcp-qa.hashkeymerchant.com/'),
  HSP_API_BASE: z.string().url().optional(),
  APP_KEY: z.string().optional(),
  APP_SECRET: z.string().optional(),
  WALLET_PRIVATE_KEY: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  HOST: z.string().default('127.0.0.1'),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DB_PATH: z.string().optional(),
  // 데모용 플레이스홀더. 실제 HSP 도메인·수취 지갑은 자격증명/스키마 확보 후 교체한다.
  TOKEN_NAME: z.string().default('AgentDesk Demo USDC'),
  TOKEN_VERSION: z.string().default('1'),
  TOKEN_ADDRESS: AddressSchema.default('0x1111111111111111111111111111111111111111'),
  PAYEE_ADDRESS: AddressSchema.default('0x2222222222222222222222222222222222222222'),
  EXPLORER_TX_BASE_URL: z.string().url().optional(),
});

export interface AppConfig {
  mode: HspMode;
  hspMcpUrl: string;
  hspApiBase: string | null;
  appKey: string | null;
  appSecret: string | null;
  walletPrivateKey: string | null;
  port: number;
  host: string;
  webOrigin: string;
  dbPath: string;
  tokenDomain: TokenDomain;
  payeeAddress: string;
  explorerTxBaseUrl: string | null;
}

/** 순수 함수: 주어진 환경변수만으로 설정을 만든다. */
export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  // 빈 문자열은 미설정으로 간주한다.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ''),
  );
  const parsed = EnvSchema.parse(cleaned);

  // 모드별로 DB 파일을 분리해 시뮬레이션과 실거래 기록이 섞이지 않게 한다.
  const rawDbPath = parsed.DB_PATH ?? `data/agent-desk-${parsed.HSP_MODE}.sqlite`;

  return {
    mode: parsed.HSP_MODE,
    hspMcpUrl: parsed.HSP_MCP_URL,
    hspApiBase: parsed.HSP_API_BASE ?? null,
    appKey: parsed.APP_KEY ?? null,
    appSecret: parsed.APP_SECRET ?? null,
    walletPrivateKey: parsed.WALLET_PRIVATE_KEY ?? null,
    port: parsed.PORT,
    host: parsed.HOST,
    webOrigin: parsed.WEB_ORIGIN,
    dbPath: rawDbPath === ':memory:' ? rawDbPath : resolve(REPO_ROOT, rawDbPath),
    tokenDomain: {
      name: parsed.TOKEN_NAME,
      version: parsed.TOKEN_VERSION,
      chainId: HSK_TESTNET_CHAIN_ID,
      verifyingContract: parsed.TOKEN_ADDRESS,
    },
    payeeAddress: parsed.PAYEE_ADDRESS,
    explorerTxBaseUrl: parsed.EXPLORER_TX_BASE_URL ?? null,
  };
}

/** 루트 .env 를 읽은 뒤 설정을 만든다. 이미 설정된 환경변수가 .env 보다 우선한다. */
export function loadConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  const envFile = resolve(REPO_ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  return parseConfig({ ...process.env, ...overrides });
}
