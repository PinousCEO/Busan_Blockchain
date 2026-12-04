import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { db, q, tx, kvGet, kvSet, J, now } from '../server/db.js';
import { openFunding } from '../server/lib/funding.js';
import { saveListing } from '../server/lib/listings.js';

// 원본 DB는 읽기 전용으로 연다. 회원, 거래, 지갑, 운영 기록은 복사하지 않는다.
export function seedSolanaDemo(source) {
  if (kvGet('demo.solanaSeeded')) return;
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
      if (!q.get('SELECT 1 FROM ventures LIMIT 1')) addSampleVenture();
      for (const { id } of q.all("SELECT id FROM ventures WHERE status='ir_open'")) {
        openFunding(id, { minContribution: 10000, deadline: new Date(Date.now() + 30 * 86400000).toISOString() });
      }
      kvSet('demo.solanaSeeded', true);
    });
  } finally { if (hasSource) db.exec('DETACH DATABASE published'); }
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
