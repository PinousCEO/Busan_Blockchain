import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { config } from '../server/config.js';
import { db, q, tx, kvGet, kvSet, J, now } from '../server/db.js';
import { overpassCacheFile, zoneQuery } from '../server/data/osm.js';
import { openFunding } from '../server/lib/funding.js';
import { seedExampleBids } from '../server/lib/bids.js';
import { getVentureRaw } from '../server/lib/ventures.js';
import { saveListing } from '../server/lib/listings.js';

// 원본 DB는 읽기 전용으로 연다. 회원, 거래, 지갑, 운영 기록은 복사하지 않는다.
// publicSnapshot: 원본 DB가 없으면 저장소에 포함한 공개 사업 자료를 쓴다(검증 스크립트는 가상 매장을 쓴다)
export function seedSolanaDemo(source, { publicSnapshot = false } = {}) {
  if (kvGet('demo.solanaSeeded')) return syncPublished(source);
  const hasSource = source && fs.existsSync(source);
  if (hasSource) db.prepare('ATTACH DATABASE ? AS published').run(pathToFileURL(source).href + '?mode=ro');
  try {
    tx(() => {
      const published = hasSource && db.prepare("SELECT 1 FROM published.sqlite_schema WHERE type='table' AND name='ventures'").get();
      if (published) {
        db.exec(`
          INSERT OR IGNORE INTO stores SELECT * FROM published.stores;
          INSERT OR IGNORE INTO datasets SELECT * FROM published.datasets;
          INSERT OR IGNORE INTO ventures(id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at)
            SELECT id,name,'ir_open',lat,lng,sigungu,plan,plan_version,ir_version,'{}',created_at,updated_at
            FROM published.ventures WHERE status='ir_open' AND ir_version>0 AND COALESCE(json_extract(plan,'$.isTest'),0)=0;
          INSERT OR IGNORE INTO listings SELECT l.* FROM published.listings l JOIN ventures v ON json_extract(v.plan,'$.listingId')=l.id;
          INSERT OR IGNORE INTO plan_versions SELECT p.* FROM published.plan_versions p JOIN ventures v ON p.venture_id=v.id AND p.version=v.plan_version;
          INSERT OR IGNORE INTO ir_versions SELECT i.* FROM published.ir_versions i JOIN ventures v ON i.venture_id=v.id AND i.version=v.ir_version;
          INSERT OR IGNORE INTO kv SELECT k.* FROM published.kv k WHERE k.key IN ('common.governance','common.refund','common.process')
            OR EXISTS(SELECT 1 FROM ventures v WHERE k.key IN ('clips.'||v.id,'irvideo.'||v.id,'deck.'||v.id));
        `);
      }
      if (!q.get('SELECT 1 FROM ventures LIMIT 1') && !(publicSnapshot && addPublicSnapshot())) addSampleVenture();
      if (published || publicSnapshot) for (const { id } of q.all("SELECT id FROM ventures WHERE status='shelved'")) seedExampleBids(id);
      for (const { id } of q.all("SELECT id FROM ventures WHERE status='ir_open'")) {
        if (getVentureRaw(id)?.plan?.review?.overall !== 'revise') // 조건부 공개 사업은 모집을 열지 않는다
          openFunding(id, { minContribution: 10000, deadline: new Date(Date.now() + 30 * 86400000).toISOString() });
        // 시연 환경(원본 DB 또는 공개 자료)에서만 예시 견적을 넣는다. 검증 스크립트의 가상 매장은 빈 입찰로 둔다.
        if (published || publicSnapshot) seedExampleBids(id);
      }
      kvSet('demo.solanaSeeded', true);
    });
  } finally { if (hasSource) db.exec('DETACH DATABASE published'); }
  return syncPublished(source);
}

// 시작할 때마다: 원본 DB에 새로 생긴 실제 매물과 공개 사업(모집 중·검증 보류)을 시연 장부에 더한다.
// 이미 있는 행은 건드리지 않는다(시연 중 쌓인 예치·투표 기록 보존). 회원·지갑·거래는 가져오지 않는다.
export function syncPublished(source) {
  if (!source || !fs.existsSync(source)) return null;
  db.prepare('ATTACH DATABASE ? AS published').run(pathToFileURL(source).href + '?mode=ro');
  try {
    if (!db.prepare("SELECT 1 FROM published.sqlite_schema WHERE type='table' AND name='ventures'").get()) return null;
    return tx(() => {
      const count = (t) => q.get(`SELECT count(*) c FROM ${t}`).c;
      const before = { ventures: count('ventures'), listings: count('listings') };
      db.exec(`
        INSERT OR IGNORE INTO listings SELECT * FROM published.listings WHERE provider<>'test';
        INSERT OR IGNORE INTO ventures(id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at)
          SELECT id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,'{}',created_at,updated_at
          FROM published.ventures WHERE status IN ('ir_open','shelved') AND plan_version>0 AND COALESCE(json_extract(plan,'$.isTest'),0)=0;
        -- 원본에서 새 계획·IR이 나왔거나 보류가 풀린 사업: 시연 장부에 모집·예치 기록이 없을 때만 새 내용으로 바꾼다
        UPDATE ventures SET name=p.name, status=p.status, plan=p.plan, plan_version=p.plan_version, ir_version=p.ir_version, updated_at=p.updated_at
          FROM published.ventures p
          WHERE ventures.id=p.id AND p.status IN ('ir_open','shelved')
            AND (ventures.plan_version<>p.plan_version OR ventures.ir_version<>p.ir_version OR (ventures.status='shelved') <> (p.status='shelved'))
            AND (ventures.status='shelved' OR NOT EXISTS (SELECT 1 FROM rounds r WHERE r.venture_id=ventures.id))
            AND NOT EXISTS (SELECT 1 FROM deposits d WHERE d.venture_id=ventures.id);
        INSERT OR IGNORE INTO plan_versions SELECT p.* FROM published.plan_versions p JOIN ventures v ON p.venture_id=v.id;
        INSERT OR IGNORE INTO ir_versions SELECT i.* FROM published.ir_versions i JOIN ventures v ON i.venture_id=v.id;
        INSERT OR IGNORE INTO kv SELECT k.* FROM published.kv k
          WHERE EXISTS(SELECT 1 FROM ventures v WHERE k.key IN ('clips.'||v.id,'irvideo.'||v.id,'deck.'||v.id));
      `);
      // 조건부 공개 사업은 IR과 투자 의향만 받는다(시범 판매로 결제 규모를 확인한 뒤 모집). 예치가 없으면 이미 연 모집도 닫는다.
      for (const { id } of q.all(`SELECT id FROM ventures WHERE status='funding' AND json_extract(plan,'$.review.overall')='revise'
          AND NOT EXISTS (SELECT 1 FROM deposits d WHERE d.venture_id=ventures.id)`)) {
        q.run('DELETE FROM rounds WHERE venture_id=?', id);
        q.run("UPDATE ventures SET status='ir_open', funding='{}' WHERE id=?", id);
      }
      for (const { id } of q.all(`SELECT id FROM ventures WHERE status='ir_open' AND id NOT IN (SELECT venture_id FROM rounds)
          AND COALESCE(json_extract(plan,'$.review.overall'),'pass')<>'revise'`))
        openFunding(id, { minContribution: 10000, deadline: new Date(Date.now() + 30 * 86400000).toISOString() });
      for (const { id } of q.all("SELECT id FROM ventures WHERE status IN ('ir_open','funding','shelved') AND COALESCE(json_extract(plan,'$.isTest'),0)=0")) seedExampleBids(id);
      // 실제 사업이 들어오면 가상 시연 매장은 공개 목록에서 뺀다(확정된 예치가 없을 때만)
      q.run(`UPDATE ventures SET plan=json_set(plan,'$.isTest',1) WHERE id='v_solana_demo'
        AND EXISTS(SELECT 1 FROM ventures WHERE id<>'v_solana_demo' AND COALESCE(json_extract(plan,'$.isTest'),0)=0)
        AND NOT EXISTS(SELECT 1 FROM deposits WHERE venture_id='v_solana_demo' AND status='confirmed')`);
      return { ventures: count('ventures') - before.ventures, listings: count('listings') - before.listings };
    });
  } finally { db.exec('DETACH DATABASE published'); }
}

// 공개 저장소만 받은 환경: 저장소에 포함한 공개 사업 자료(scripts/export-public-snapshot.mjs 로 생성)를 넣는다
const SNAPSHOT_DIR = fileURLToPath(new URL('../server/examples/public-demo/', import.meta.url));
function addPublicSnapshot() {
  const file = path.join(SNAPSHOT_DIR, 'snapshot.json.gz');
  if (!fs.existsSync(file)) return false;
  const snap = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const insert = (table, row) => {
    const cols = Object.keys(row);
    q.run(`INSERT OR IGNORE INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, ...cols.map((c) => row[c]));
  };
  for (const d of snap.datasets) insert('datasets', d);
  for (const s of snap.stores) insert('stores', s);
  for (const l of snap.listings || []) insert('listings', l);
  kvSet('city.snapshot', snap.city);
  for (const item of snap.ventures) {
    insert('listings', item.listing);
    insert('ventures', { ...item.venture, status: item.venture.status === 'shelved' ? 'shelved' : 'ir_open', funding: '{}' });
    insert('plan_versions', item.planVersion);
    if (item.ir) insert('ir_versions', item.ir);
    if (item.deck) kvSet('deck.' + item.venture.id, item.deck);
  }
  for (const o of [...(snap.osm || []), ...snap.ventures.map((v) => v.osm).filter(Boolean)]) {
    const target = overpassCacheFile(zoneQuery(o.lat, o.lng, o.r));
    if (!fs.existsSync(target)) fs.writeFileSync(target, JSON.stringify(o.cache));
  }
  // 나레이션·PPT·IR 영상: 이미 같은 이름의 파일이 있으면 그대로 둔다
  const media = path.join(SNAPSHOT_DIR, 'media');
  for (const rel of fs.existsSync(media) ? fs.readdirSync(media, { recursive: true }) : []) {
    const src = path.join(media, rel), dest = path.join(config.dataDir, rel);
    if (!fs.statSync(src).isFile() || fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return true;
}

function addSampleVenture() {
  const site = saveListing({ id: 'L-solana-demo', provider: 'test', title: '시연용 가상 매장', sigungu: '남구', adong: '대연동',
    address: '부산 남구 · 가상 시연 위치', lat: 35.13, lng: 129.09, floor: { value: 1 }, areaM2: { value: 40 },
    deposit: { value: 5000000 }, monthlyRent: { value: 400000 }, status: {}, evidence: [], photos: [], roadview: {} });
  const alt = { id: 'a1', typeId: 'banchan', name: '시연용 반찬 매장', observedFacts: [], hypotheses: [], pros: [], cons: [], risks: [], timeBands: [], toVerify: [],
    recommendedConceptId: 'basic', concepts: [{ id: 'basic', name: '기본 매장', tierId: 'standard', costMultiplier: 1,
      palette: { wall: '#efdfcf', floor: '#c1ad93', counter: '#b19b82', accent: '#55645c', sign: '#34473a' }, materials: '', signage: '', lighting: '', features: [] }] };
  const plan = { listingId: site.id, ventureName: 'Solana 금고 시연', tagline: '테스트 KRWT로 지갑 서명과 사업 금고를 체험합니다.',
    recommendedId: alt.id, alternatives: [alt], uncertainties: [], stopConditions: [], savedAt: now() };
  q.run("INSERT INTO ventures(id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at) VALUES(?,?,'ir_open',?,?,?, ?,1,0,'{}',?,?)",
    'v_solana_demo', plan.ventureName, site.lat, site.lng, site.sigungu, J(plan), now(), now());
  q.run('INSERT INTO plan_versions VALUES(?,1,?,?,?)', 'v_solana_demo', J(plan), '테스트 자금 시연', now());
}
