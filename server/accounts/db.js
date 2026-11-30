// server/accounts/db.js — PostgreSQL for the account service
// i18n-ignore-file: SQL schema comments are not UI text (accounts, e-mail codes, sessions, cloud saves, match records, demos).
//
// The server runs without a database: `createDb` returns null when no connection string is configured, and every
// caller treats null as "accounts are off" (the REST layer answers 503 with a clear message). docs/ACCOUNTS.md.
//
// Schema is applied once at boot (`ensureSchema`), idempotently: CREATE TABLE IF NOT EXISTS + indexes. No migration
// framework — the project has none and a single JSON state document is its only other store (server/persist.js).

import { Pool } from 'pg';

/** @typedef {{ query: (text: string, params?: any[]) => Promise<any>, pool: Pool, close: () => Promise<void> }} Db */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id           bigserial PRIMARY KEY,
  email        text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  -- password login (2026-11-15): scrypt hash; NULL for an older email-code-only account that can set one through password reset
  password_hash text,
  -- doctor callsign and the #xxxx tag that follows the account (tag is globally unique)
  display_name text,
  tag          text
);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS tag text;
-- the 4-digit tag is globally unique; an older account without one is NULL and outside the index
CREATE UNIQUE INDEX IF NOT EXISTS accounts_tag_unique ON accounts (tag) WHERE tag IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_codes (
  id          bigserial PRIMARY KEY,
  email       text NOT NULL,
  code_hash   text NOT NULL,
  purpose     text NOT NULL DEFAULT 'login',
  attempts    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_codes_email_idx ON email_codes (email, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id           bigserial PRIMARY KEY,
  account_id   bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  ip           text,
  ua           text
);
CREATE INDEX IF NOT EXISTS sessions_account_idx ON sessions (account_id);

CREATE TABLE IF NOT EXISTS profiles (
  account_id bigint PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  loadouts   jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings   jsonb NOT NULL DEFAULT '{}'::jsonb,
  stats      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 干员调配全量上云（CLOUD-SAVE-V2）：ownership / 自选编队 / 皮肤放在独立的 extras 信封里，旧客户端的三字段 PUT
-- 不带它时 COALESCE 保留原值。
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS match_records (
  id         bigserial PRIMARY KEY,
  account_id bigint REFERENCES accounts(id) ON DELETE CASCADE,
  player_id  text,
  match_key  text,
  mode       text,
  difficulty text,
  version    text,
  result     text,
  summary    jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz,
  ended_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS match_records_account_idx ON match_records (account_id, ended_at DESC);

CREATE TABLE IF NOT EXISTS demos (
  id         bigserial PRIMARY KEY,
  match_key  text UNIQUE,
  mode       text,
  difficulty text,
  version    text,
  seed       bigint,
  players    jsonb NOT NULL DEFAULT '[]'::jsonb,
  events     jsonb NOT NULL DEFAULT '[]'::jsonb,
  snapshots  jsonb NOT NULL DEFAULT '[]'::jsonb,
  frames     integer NOT NULL DEFAULT 0,
  bytes      integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE demos ADD COLUMN IF NOT EXISTS snapshots jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS account_demos (
  id          bigserial PRIMARY KEY,
  account_id  bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  demo_key    text NOT NULL,
  started_at  timestamptz,
  mode        text,
  difficulty  text,
  players     jsonb NOT NULL DEFAULT '[]'::jsonb,
  events      jsonb NOT NULL DEFAULT '[]'::jsonb,
  snapshots   jsonb NOT NULL DEFAULT '[]'::jsonb,
  marks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  owner       jsonb,
  wire        jsonb NOT NULL DEFAULT '[]'::jsonb,
  bytes       integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, demo_key)
);
ALTER TABLE account_demos ADD COLUMN IF NOT EXISTS wire jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE account_demos ADD COLUMN IF NOT EXISTS marks jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE account_demos ADD COLUMN IF NOT EXISTS owner jsonb;
-- 与战绩绑定：m.public 的 matchId（旧文档没有，回放行仍按 demo_key 对上）
ALTER TABLE account_demos ADD COLUMN IF NOT EXISTS match_id text;
CREATE INDEX IF NOT EXISTS account_demos_match_idx ON account_demos (account_id, match_id);
CREATE INDEX IF NOT EXISTS account_demos_account_idx ON account_demos (account_id, started_at DESC);

-- 四人联机 Demo：每个玩家上传自己的 part，服务端只合并 JSON，不重跑战斗（docs/TEAM_DEMO_MERGE.md）。
CREATE TABLE IF NOT EXISTS team_demo_parts (
  id          bigserial PRIMARY KEY,
  match_id    text NOT NULL,
  player_id   text NOT NULL,
  account_id  bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  doc         bytea NOT NULL,
  bytes       integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (match_id, player_id)
);
CREATE INDEX IF NOT EXISTS team_demo_parts_match_idx ON team_demo_parts (match_id);

CREATE TABLE IF NOT EXISTS team_demos (
  id               bigserial PRIMARY KEY,
  match_id         text UNIQUE NOT NULL,
  canonical        bytea NOT NULL,
  bytes            integer NOT NULL,
  partial          boolean NOT NULL DEFAULT false,
  available_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_demo_links (
  team_demo_id bigint NOT NULL REFERENCES team_demos(id) ON DELETE CASCADE,
  account_id   bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  player_id    text NOT NULL,
  PRIMARY KEY (team_demo_id, account_id, player_id)
);
-- One account may control more than one seat (the same person plays two clients). The old two-column key kept only
-- one playerId/private stream and silently overwrote the other; migrate existing databases without touching rows.
ALTER TABLE team_demo_links DROP CONSTRAINT IF EXISTS team_demo_links_pkey;
ALTER TABLE team_demo_links ADD CONSTRAINT team_demo_links_pkey PRIMARY KEY (team_demo_id, account_id, player_id);

CREATE TABLE IF NOT EXISTS player_links (
  player_id  text PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  linked_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS player_links_account_idx ON player_links (account_id);

-- 重启不掉登录（2026-11-30）：会话/验证码哈希的 pepper 缺省环境变量时落库复用，
-- 不再用进程内随机值（否则重启后 token_hash 对不上、所有会话失效）。
CREATE TABLE IF NOT EXISTS account_secrets (
  key   text PRIMARY KEY,
  value text NOT NULL
);
`;

/**
 * Open the pool and apply the schema.
 * @param {{ url?: string | null, log?: { warn?: Function, info?: Function } }} opts
 * @returns {Promise<Db | null>}
 */
export async function createDb({ url = null, log = {} } = {}) {
  const conn = String(url || '').trim();
  if (!conn) return null;
  const pool = new Pool({ connectionString: conn, max: 8, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  pool.on('error', (e) => log.warn?.('[accounts] postgres pool error', e?.message || e));
  await pool.query(SCHEMA);
  log.info?.('[accounts] postgres connected, schema ready');
  return {
    pool,
    query: (text, params) => pool.query(text, params),
    close: () => pool.end(),
  };
}
