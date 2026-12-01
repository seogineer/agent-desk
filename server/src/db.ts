/**
 * SQLite 연결. better-sqlite3 를 우선 시도하고, 로드할 수 없으면
 * Node 내장 node:sqlite 로 대체한다. 실제 사용한 드라이버는 /api/health 에 표시한다.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';

export type SqlValue = string | number | null;
export type Row = Record<string, unknown>;
export type DbDriver = 'better-sqlite3' | 'node:sqlite';

interface RawStatement {
  run(...params: SqlValue[]): { changes: number | bigint };
  get(...params: SqlValue[]): unknown;
  all(...params: SqlValue[]): unknown[];
}

interface RawDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): RawStatement;
  close(): unknown;
}

export interface Db {
  driver: DbDriver;
  /** better-sqlite3 를 쓰지 못한 이유 */
  fallbackReason: string | null;
  run(sql: string, ...params: SqlValue[]): number;
  get(sql: string, ...params: SqlValue[]): Row | undefined;
  all(sql: string, ...params: SqlValue[]): Row[];
  transaction<T>(work: () => T): T;
  close(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  requester   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quotes (
  id             TEXT PRIMARY KEY,
  job_id         TEXT NOT NULL REFERENCES jobs(id),
  provider       TEXT NOT NULL,
  tier           TEXT NOT NULL,
  amount_display TEXT NOT NULL,
  amount_minor   TEXT NOT NULL,
  decimals       INTEGER NOT NULL,
  currency       TEXT NOT NULL,
  asset          TEXT NOT NULL,
  pay_to         TEXT NOT NULL,
  chain_id       INTEGER NOT NULL,
  network        TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  UNIQUE (id, job_id)
);

CREATE TABLE IF NOT EXISTS payments (
  id                 TEXT PRIMARY KEY,
  job_id             TEXT NOT NULL REFERENCES jobs(id),
  quote_id           TEXT NOT NULL,
  mode               TEXT NOT NULL CHECK (mode IN ('qa', 'sim')),
  simulated          INTEGER NOT NULL CHECK (simulated IN (0, 1)),
  status             TEXT NOT NULL CHECK (status IN
    ('REJECTED','CREATED','PREPARED','SIGNED','SUBMITTED','SETTLED','FAILED')),
  budget_json        TEXT NOT NULL,
  cart_mandate_id    TEXT,
  flow_id            TEXT,
  tx_hash            TEXT,
  signer             TEXT,
  authorization_json TEXT,
  sign_count         INTEGER NOT NULL DEFAULT 0,
  submit_count       INTEGER NOT NULL DEFAULT 0,
  transitions_json   TEXT NOT NULL,
  error              TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  FOREIGN KEY (quote_id, job_id) REFERENCES quotes(id, job_id),
  CHECK (status <> 'REJECTED' OR (sign_count = 0 AND submit_count = 0)),
  CHECK ((mode = 'sim') = (simulated = 1)),
  CHECK (tx_hash IS NULL OR (simulated = 1) = (substr(tx_hash, 1, 4) = 'sim:'))
);

-- 한 작업에는 진행 중이거나 정산 완료된 결제가 최대 1건만 존재할 수 있다.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_one_active_per_job
  ON payments(job_id)
  WHERE status IN ('CREATED','PREPARED','SIGNED','SUBMITTED','SETTLED');
CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_cart_mandate
  ON payments(cart_mandate_id) WHERE cart_mandate_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_flow
  ON payments(flow_id) WHERE flow_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_payments_tx_hash
  ON payments(tx_hash) WHERE tx_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS deliverables (
  job_id             TEXT PRIMARY KEY REFERENCES jobs(id),
  content_json       TEXT NOT NULL,
  content_sha256     TEXT NOT NULL,
  created_at         TEXT NOT NULL,
  released_at        TEXT,
  release_payment_id TEXT REFERENCES payments(id)
);
`;

function openRaw(path: string): {
  raw: RawDatabase;
  driver: DbDriver;
  fallbackReason: string | null;
} {
  const require = createRequire(import.meta.url);
  try {
    const BetterSqlite = require('better-sqlite3') as new (file: string) => RawDatabase;
    return { raw: new BetterSqlite(path), driver: 'better-sqlite3', fallbackReason: null };
  } catch (error) {
    const reason = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (file: string) => RawDatabase;
    };
    return { raw: new DatabaseSync(path), driver: 'node:sqlite', fallbackReason: reason };
  }
}

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const { raw, driver, fallbackReason } = openRaw(path);

  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec('PRAGMA busy_timeout = 5000');
  if (path !== ':memory:') raw.exec('PRAGMA journal_mode = WAL');
  raw.exec(SCHEMA);

  // node:sqlite 는 프로토타입이 없는 객체를 돌려주므로 일반 객체로 복사한다.
  const plain = (row: unknown): Row => ({ ...(row as Row) });

  return {
    driver,
    fallbackReason,
    run: (sql, ...params) => Number(raw.prepare(sql).run(...params).changes),
    get: (sql, ...params) => {
      const row = raw.prepare(sql).get(...params);
      return row === undefined || row === null ? undefined : plain(row);
    },
    all: (sql, ...params) => raw.prepare(sql).all(...params).map(plain),
    transaction: <T>(work: () => T): T => {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => {
      raw.close();
    },
  };
}
