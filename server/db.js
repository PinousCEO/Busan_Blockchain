import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from './config.js';
import { DEVNET_GENESIS } from './chain/network.js';

export const db = new DatabaseSync(config.dbFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');

db.exec(`
-- 원자료: 소상공인시장진흥공단 상가(상권)정보
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY, name TEXT, branch TEXT,
  cat_l TEXT, cat_l_name TEXT, cat_m TEXT, cat_m_name TEXT, cat_s TEXT, cat_s_name TEXT,
  ksic_name TEXT, sigungu TEXT, adong TEXT, ldong TEXT,
  jibun_addr TEXT, road_addr TEXT, bldg_no TEXT, bldg_name TEXT, floor TEXT, ho TEXT,
  lng REAL, lat REAL
);
CREATE INDEX IF NOT EXISTS stores_lat ON stores(lat);
CREATE INDEX IF NOT EXISTS stores_lng ON stores(lng);
CREATE INDEX IF NOT EXISTS stores_bldg ON stores(bldg_no);
CREATE INDEX IF NOT EXISTS stores_sgg ON stores(sigungu);

-- 매물/후보 공간 (MCP1)
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY, provider TEXT, source_ref TEXT, title TEXT, sigungu TEXT, adong TEXT,
  address TEXT, lat REAL, lng REAL, data TEXT, fetched_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS listings_geo ON listings(lat, lng);

CREATE TABLE IF NOT EXISTS datasets (
  key TEXT PRIMARY KEY, title TEXT, provider TEXT, url TEXT, license TEXT,
  base_date TEXT, fetched_at TEXT, rows INTEGER, note TEXT
);

CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);

-- AI가 조사한 구역
CREATE TABLE IF NOT EXISTS zones (
  id TEXT PRIMARY KEY, name TEXT, sigungu TEXT, lat REAL, lng REAL, radius_m INTEGER,
  status TEXT, data TEXT, created_at TEXT, updated_at TEXT
);

-- 사업(벤처): AI가 기획한 사업 단위
CREATE TABLE IF NOT EXISTS ventures (
  id TEXT PRIMARY KEY, zone_id TEXT, name TEXT, status TEXT,
  lat REAL, lng REAL, sigungu TEXT,
  plan TEXT,            -- 현재 사업계획(JSON)
  plan_version INTEGER DEFAULT 1,
  ir_version INTEGER DEFAULT 0,
  funding TEXT,         -- 모집 조건(JSON)
  chain TEXT,           -- 온체인 주소(JSON)
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS plan_versions (
  venture_id TEXT, version INTEGER, plan TEXT, reason TEXT, created_at TEXT,
  PRIMARY KEY (venture_id, version)
);
CREATE TABLE IF NOT EXISTS ir_versions (
  venture_id TEXT, version INTEGER, plan_version INTEGER, script TEXT, model TEXT, created_at TEXT,
  PRIMARY KEY (venture_id, version)
);
CREATE TABLE IF NOT EXISTS pilot_days (
  venture_id TEXT NOT NULL REFERENCES ventures(id), plan_version INTEGER NOT NULL, alternative_id TEXT NOT NULL,
  day TEXT NOT NULL, revision INTEGER NOT NULL, paid INTEGER NOT NULL CHECK(paid >= 0),
  reserved INTEGER NOT NULL CHECK(reserved >= 0), source TEXT NOT NULL, author TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY (venture_id, plan_version, alternative_id, day, revision)
);

-- 개업 전 시범 판매 일정, 일별 POS 마감과 공개 결과
CREATE TABLE IF NOT EXISTS pilot_periods (
  venture_id TEXT NOT NULL REFERENCES ventures(id), plan_version INTEGER NOT NULL, alternative_id TEXT NOT NULL,
  start_day TEXT NOT NULL, closed_days TEXT NOT NULL, baseline TEXT NOT NULL, revision INTEGER NOT NULL,
  author TEXT NOT NULL, recorded_at TEXT NOT NULL, PRIMARY KEY(venture_id,plan_version,alternative_id)
);
CREATE TABLE IF NOT EXISTS pilot_pos_closings (
  venture_id TEXT NOT NULL REFERENCES ventures(id), plan_version INTEGER NOT NULL, alternative_id TEXT NOT NULL,
  day TEXT NOT NULL, revision INTEGER NOT NULL, digest TEXT NOT NULL, gross_orders INTEGER NOT NULL,
  cancelled_orders INTEGER NOT NULL, partial_orders INTEGER NOT NULL, gross_amount INTEGER NOT NULL,
  cancelled_amount INTEGER NOT NULL, customers TEXT NOT NULL, anonymous_orders INTEGER NOT NULL,
  source TEXT NOT NULL, author TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY(venture_id,plan_version,alternative_id,day,revision)
);
CREATE TABLE IF NOT EXISTS pilot_results (
  venture_id TEXT NOT NULL REFERENCES ventures(id), plan_version INTEGER NOT NULL, alternative_id TEXT NOT NULL,
  revision INTEGER NOT NULL, fingerprint TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL,
  snapshot TEXT NOT NULL, author TEXT NOT NULL, published_at TEXT NOT NULL,
  PRIMARY KEY(venture_id,plan_version,alternative_id,revision)
);

-- 공개 Q&A
CREATE TABLE IF NOT EXISTS qa (
  id TEXT PRIMARY KEY, venture_id TEXT, question TEXT, answer TEXT,
  evidence TEXT, scene TEXT, calc TEXT, missing TEXT,
  plan_version INTEGER, ir_version INTEGER, scene_index INTEGER,
  model TEXT, status TEXT, asker TEXT, created_at TEXT, answered_at TEXT
);
CREATE INDEX IF NOT EXISTS qa_venture ON qa(venture_id, created_at);

-- AI 업무 로그
CREATE TABLE IF NOT EXISTS ai_tasks (
  id TEXT PRIMARY KEY, venture_id TEXT, zone_id TEXT, kind TEXT, title TEXT, purpose TEXT,
  inputs TEXT, status TEXT, result TEXT, next_action TEXT, error TEXT, parent_id TEXT,
  started_at TEXT, finished_at TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS ai_tasks_created ON ai_tasks(created_at);

-- 회원 / 지갑
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY, nickname TEXT, token TEXT UNIQUE, role TEXT DEFAULT 'member', created_at TEXT
);
CREATE TABLE IF NOT EXISTS staff (venture_id TEXT, member_id TEXT, role TEXT, title TEXT, assigned_by TEXT, created_at TEXT, PRIMARY KEY (venture_id, member_id, role));
CREATE TABLE IF NOT EXISTS wallets (
  address TEXT PRIMARY KEY, member_id TEXT, kind TEXT, linked_at TEXT
);
CREATE TABLE IF NOT EXISTS wallet_auth_requests (
  id TEXT PRIMARY KEY, purpose TEXT NOT NULL, origin TEXT NOT NULL, address TEXT NOT NULL,
  kind TEXT NOT NULL, member_id TEXT, message TEXT, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wallet_auth_expiry ON wallet_auth_requests(expires_at);

CREATE TABLE IF NOT EXISTS investment_interest (
  venture_id TEXT NOT NULL, plan_terms TEXT NOT NULL, member_id TEXT NOT NULL,
  choice TEXT NOT NULL, reason TEXT, updated_at TEXT NOT NULL,
  PRIMARY KEY (venture_id, plan_terms, member_id)
);

-- 예치
CREATE TABLE IF NOT EXISTS deposits (
  id TEXT PRIMARY KEY, venture_id TEXT, member_id TEXT, wallet TEXT, amount INTEGER,
  status TEXT,          -- requested | confirmed | failed | withdrawn | refunded
  signature TEXT, error TEXT, plan_version INTEGER, round_id TEXT,
  created_at TEXT, confirmed_at TEXT
);
CREATE INDEX IF NOT EXISTS deposits_venture ON deposits(venture_id);

-- 커뮤니티 / 의결
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY, venture_id TEXT, kind TEXT, title TEXT, body TEXT,
  options TEXT, rule TEXT, status TEXT, result TEXT, execution TEXT,
  author TEXT, closes_at TEXT, created_at TEXT, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS votes (
  proposal_id TEXT, member_id TEXT, option_id TEXT, wallet TEXT, created_at TEXT,
  PRIMARY KEY (proposal_id, member_id)
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, venture_id TEXT, proposal_id TEXT, member_id TEXT, author_name TEXT,
  kind TEXT, body TEXT, meta TEXT, created_at TEXT
);

-- 업무(현장 확인·공사·채용·광고·운영 등 사람에게 배정되는 일)
CREATE TABLE IF NOT EXISTS work_items (
  id TEXT PRIMARY KEY, venture_id TEXT, kind TEXT, title TEXT, detail TEXT,
  assignee_role TEXT, assignee TEXT, status TEXT, due_at TEXT,
  checklist TEXT, result TEXT, proposal_id TEXT, phase TEXT, sort INTEGER DEFAULT 0,
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, venture_id TEXT, work_item_id TEXT, kind TEXT, author TEXT, author_role TEXT,
  body TEXT, data TEXT, photos TEXT, taken_at TEXT, created_at TEXT
);

-- 지출 / 집행
CREATE TABLE IF NOT EXISTS bid_files (
  id TEXT PRIMARY KEY, venture_id TEXT NOT NULL, bid_id TEXT NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS bid_files_by_bid ON bid_files(venture_id,bid_id);
CREATE TABLE IF NOT EXISTS contract_records (
  venture_id TEXT PRIMARY KEY, bid_id TEXT NOT NULL, digest TEXT NOT NULL, terms TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_proofs (
  spend_id TEXT PRIMARY KEY, contract_hash TEXT NOT NULL, inspection_hash TEXT NOT NULL, inspection TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS spends (
  id TEXT PRIMARY KEY, venture_id TEXT, title TEXT, budget_code TEXT, payee_name TEXT, payee_wallet TEXT,
  amount INTEGER, status TEXT,   -- draft | conditions_pending | approved | requested | confirmed | failed | rejected
  conditions TEXT, proposal_id TEXT, evidence TEXT, signature TEXT, error TEXT, chain_seq INTEGER,
  created_at TEXT, executed_at TEXT
);

CREATE TABLE IF NOT EXISTS market_observations (
 id TEXT PRIMARY KEY, venture_id TEXT NOT NULL, plan_version INTEGER NOT NULL, alternative_id TEXT NOT NULL,
 details TEXT NOT NULL, recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS observation_plan ON market_observations(venture_id,plan_version,alternative_id);

-- 온체인 기록(영수증)
CREATE TABLE IF NOT EXISTS chain_txs (
  signature TEXT PRIMARY KEY, venture_id TEXT, kind TEXT, ref_id TEXT, amount INTEGER,
  status TEXT, slot INTEGER, detail TEXT, created_at TEXT
);

-- Persist signed withdrawals before broadcast. Retrying one obligation reuses the same signature.
CREATE TABLE IF NOT EXISTS outgoing_transfers (
  venture_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id TEXT NOT NULL, wallet TEXT NOT NULL,
  amount INTEGER NOT NULL, genesis TEXT NOT NULL, signature TEXT NOT NULL, wire TEXT NOT NULL,
  last_valid_height INTEGER NOT NULL, PRIMARY KEY(venture_id,kind,ref_id)
);

-- 환급/정산 분배
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY, venture_id TEXT, kind TEXT,   -- refund | surplus_return | distribution | withdrawal | liquidation
  member_id TEXT, wallet TEXT, amount INTEGER, basis TEXT, status TEXT, signature TEXT, error TEXT,
  batch_id TEXT, created_at TEXT, paid_at TEXT
);

-- 회계 원장(운영)
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY, venture_id TEXT, date TEXT, kind TEXT,  -- revenue | cogs | rent | wage | utility | ad | other | capex
  category TEXT, memo TEXT, amount INTEGER, cash_status TEXT, -- settled | receivable | payable
  ref TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS ledger_venture_date ON ledger(venture_id, date);
CREATE TABLE IF NOT EXISTS inventory (
  id TEXT PRIMARY KEY, venture_id TEXT, sku TEXT, name TEXT, unit_cost INTEGER, price INTEGER,
  qty INTEGER, reorder_point INTEGER, reorder_qty INTEGER, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY, venture_id TEXT, date TEXT, sku TEXT, qty INTEGER, amount INTEGER, source TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS sales_submissions (
  venture_id TEXT NOT NULL, member_id TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(venture_id, member_id, request_id)
);
CREATE TABLE IF NOT EXISTS daily_reports (
  venture_id TEXT, date TEXT, body TEXT, data TEXT, model TEXT, created_at TEXT,
  PRIMARY KEY (venture_id, date)
);

-- 채용
CREATE TABLE IF NOT EXISTS hiring (
  id TEXT PRIMARY KEY, venture_id TEXT, role TEXT, plan TEXT, status TEXT, posting TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS applicants (
  id TEXT PRIMARY KEY, hiring_id TEXT, venture_id TEXT, public_profile TEXT, private_profile TEXT,
  status TEXT, interview TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS opinions (
  id TEXT PRIMARY KEY, venture_id TEXT, subject_kind TEXT, subject_id TEXT, member_id TEXT,
  value REAL, body TEXT, created_at TEXT
);

-- 광고
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, venture_id TEXT, plan TEXT, status TEXT, proposal_id TEXT,
  approved_plan TEXT, spent INTEGER DEFAULT 0, results TEXT, changes TEXT, created_at TEXT, updated_at TEXT
);

-- 모집 라운드(최초/추가)
CREATE TABLE IF NOT EXISTS rounds (
  id TEXT PRIMARY KEY, venture_id TEXT, kind TEXT, target INTEGER, status TEXT, terms TEXT,
  proposal_id TEXT, created_at TEXT, closed_at TEXT
);

-- 재동의/철회
CREATE TABLE IF NOT EXISTS consents (
  id TEXT PRIMARY KEY, venture_id TEXT, change_id TEXT, member_id TEXT, decision TEXT, -- agree | withdraw | pending
  amount INTEGER, created_at TEXT, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS plan_changes (
  id TEXT PRIMARY KEY, venture_id TEXT, reason TEXT, before TEXT, after TEXT, status TEXT,
  proposal_id TEXT, deadline TEXT, created_at TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, venture_id TEXT, audience TEXT, title TEXT, body TEXT, kind TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS pilot_notice_members (
  member_id TEXT NOT NULL REFERENCES members(id), notice_id TEXT NOT NULL REFERENCES notifications(id),
  PRIMARY KEY(member_id,notice_id)
);
`);

// 기존 건수 기록에는 금액을 소급 추정하지 않는다.
const pilotDayColumns = db.prepare('PRAGMA table_info(pilot_days)').all().map((c) => c.name);
for (const column of ['gross_amount', 'cancelled_amount']) {
  if (!pilotDayColumns.includes(column)) db.exec(`ALTER TABLE pilot_days ADD COLUMN ${column} INTEGER`);
}

export const now = () => new Date().toISOString();
export const uid = (p = '') => p + crypto.randomBytes(6).toString('hex');
export const J = (v) => JSON.stringify(v ?? null);
export const P = (s, d = null) => { if (s == null) return d; try { return JSON.parse(s); } catch { return d; } };

export const q = {
  get: (sql, ...a) => db.prepare(sql).get(...a),
  all: (sql, ...a) => db.prepare(sql).all(...a),
  run: (sql, ...a) => db.prepare(sql).run(...a),
};

let savepointNumber = 0;
export function tx(fn) {
  const nested = db.isTransaction;
  const name = 'app_tx_' + (++savepointNumber);
  db.exec(nested ? 'SAVEPOINT ' + name : 'BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec(nested ? 'RELEASE ' + name : 'COMMIT');
    return result;
  } catch (error) {
    db.exec(nested ? 'ROLLBACK TO ' + name + '; RELEASE ' + name : 'ROLLBACK');
    throw error;
  }
}

// Earlier bid uploads allowed one file per kind. Preserve their IDs and original bytes.
if (db.prepare("PRAGMA index_list('bid_files')").all().some(i => i.origin === 'u')) tx(() => {
  if (!db.prepare("PRAGMA index_list('bid_files')").all().some(i => i.origin === 'u')) return;
  db.exec(`CREATE TABLE bid_files_multi (
    id TEXT PRIMARY KEY, venture_id TEXT NOT NULL, bid_id TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL);
    INSERT INTO bid_files_multi SELECT id,venture_id,bid_id,name,kind,mime,bytes FROM bid_files;
    DROP TABLE bid_files;
    ALTER TABLE bid_files_multi RENAME TO bid_files;
    CREATE INDEX bid_files_by_bid ON bid_files(venture_id,bid_id);`);
});

export function kvGet(key, d = null) { const r = q.get('SELECT value FROM kv WHERE key=?', key); return r ? P(r.value, d) : d; }
export function kvSet(key, value) {
  q.run('INSERT INTO kv(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', key, J(value), now());
}

// 기존 로컬 장부에는 cluster 표식이 없다. 출처를 입증할 수 없는 잔액은 Devnet으로 이월하지 않는다.
if (['devnet', 'localnet'].includes(config.solanaCluster)) {
  const cluster = config.solanaCluster;
  const previous = kvGet('chain.cluster');
  const genesis = kvGet('chain.genesis');
  const financialHistory = q.get('SELECT EXISTS(SELECT 1 FROM chain_txs) OR EXISTS(SELECT 1 FROM deposits) OR EXISTS(SELECT 1 FROM payouts) OR EXISTS(SELECT 1 FROM rounds) AS found').found;
  if ((previous && previous !== cluster) ||
      (cluster === 'localnet' && genesis === DEVNET_GENESIS) ||
      (cluster === 'devnet' && ((genesis && genesis !== DEVNET_GENESIS) || (!previous && !genesis && financialHistory)))) {
    throw new Error('다른 네트워크의 거래 장부입니다. Devnet은 npm run devnet으로 별도 장부에서 실행하세요.');
  }
  if (!previous) kvSet('chain.cluster', cluster);
}
