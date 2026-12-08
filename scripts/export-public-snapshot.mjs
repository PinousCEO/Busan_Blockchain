// 공개 저장소만 받은 사람도 실제 사례를 볼 수 있도록, 로컬 원본 DB에서 공개 자료만 뽑는다.
//   node scripts/export-public-snapshot.mjs
// 포함: 공개 사업(모집 중·검증 보류)의 현재 사업계획과 공개 IR, 실제 매물 전체, 매물·사업 주변 점포(상가정보),
//       부산 전체 집계, OSM 조회 결과, 모집 중 사업의 IR 나레이션·PPT·IR 영상
// 제외: 회원·지갑·예치·투표·운영 기록·업로드 사진(이 표들은 읽지 않는다)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { haversine } from '../server/geo.js';
import { overpassCacheFile, zoneQuery } from '../server/data/osm.js';
import { spawnSync } from 'node:child_process';
import { ffmpeg } from '../server/lib/tts.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = path.join(ROOT, 'server', 'examples', 'public-demo');
const VENTURE_RADIUS_M = 800, LISTING_RADIUS_M = 500;

const db = new DatabaseSync(path.join(ROOT, 'data', 'app.db'), { readOnly: true });
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const plain = (row) => row && Object.fromEntries(Object.entries(row));
const kv = (key) => { const r = one('SELECT value FROM kv WHERE key=?', key); return r ? JSON.parse(r.value) : null; };

// 미디어: IR 대본이 가리키는 나레이션, 같은 IR 판의 PPT와 영상만 복사한다
fs.rmSync(OUT, { recursive: true, force: true });
const media = [];
const copyMedia = (url) => {
  const m = /^\/media\/(audio\/[0-9a-f]{20}\.mp3|gen\/v_[a-z0-9]+\/[A-Za-z0-9_.-]+\.(?:pptx|mp4|png))$/.exec(url || '');
  if (!m) return false;
  const src = path.join(ROOT, 'data', m[1]);
  if (!fs.existsSync(src)) return false;
  const dest = path.join(OUT, 'media', m[1]);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  // 목록 썸네일·패널 머리 이미지는 폭 640px 팔레트 PNG로 줄여 저장소를 가볍게 한다(ffmpeg가 없으면 원본 복사)
  if (m[1].endsWith('.png') && ffmpeg) {
    const r = spawnSync(ffmpeg, ['-v', 'error', '-y', '-i', src, '-vf', 'scale=640:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=sierra2_4a', dest]);
    if (r.status !== 0) fs.copyFileSync(src, dest);
  } else fs.copyFileSync(src, dest);
  media.push(m[1]);
  return true;
};

const ventures = [];
for (const row of all(`SELECT id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,created_at,updated_at FROM ventures
    WHERE status IN ('ir_open','shelved') AND plan_version>0 AND COALESCE(json_extract(plan,'$.isTest'),0)=0 ORDER BY created_at`).map(plain)) {
  const plan = JSON.parse(row.plan);
  const listing = plain(one('SELECT * FROM listings WHERE id=?', plan.listingId));
  const planVersion = plain(one('SELECT * FROM plan_versions WHERE venture_id=? AND version=?', row.id, row.plan_version));
  if (!listing || !planVersion) continue;
  let ir = null, deck = null;
  if (row.status === 'ir_open') {
    ir = plain(one('SELECT * FROM ir_versions WHERE venture_id=? AND version=?', row.id, row.ir_version));
    if (!ir || ir.plan_version !== row.plan_version) throw new Error(row.id + ': 현재 사업계획과 맞는 공개 IR이 없습니다.');
    const script = JSON.parse(ir.script);
    for (const scene of script.scenes || []) for (const beat of scene.beats || []) if (beat.audio?.url && !copyMedia(beat.audio.url)) delete beat.audio.url;
    // IR 영상(수 MB)은 검증을 통과한 사업만 넣는다. 다른 사업은 앱 안의 나레이션 IR로 본다.
    if (script.media?.video && !(plan.review?.overall === 'pass' && copyMedia(script.media.video.url))) delete script.media.video;
    ir.script = JSON.stringify(script);
    const d = [kv(`deck.${row.id}.v${ir.version}`), kv(`deck.${row.id}`)].find((x) => x?.irVersion === ir.version && copyMedia(x.url));
    deck = d ? { url: d.url, slides: d.slides, images: d.images, irVersion: d.irVersion, at: d.at } : null;
  }
  // 목록 썸네일과 패널 머리 이미지(후보지 장면, 추천 가안 3D)
  const alt = plan.alternatives?.find((a) => a.id === plan.recommendedId) || plan.alternatives?.[0];
  const conceptId = (plan.active?.conceptId) || alt?.recommendedConceptId || alt?.concepts?.[0]?.id;
  copyMedia(`/media/gen/${row.id}/cue-site.png`);
  if (conceptId) copyMedia(`/media/gen/${row.id}/space-concept-${conceptId}-iso.png`);
  ventures.push({ venture: row, planVersion, ir, listing, deck });
}

const listings = all("SELECT * FROM listings WHERE provider<>'test'").map(plain);
const points = [...ventures.map((v) => ({ lat: v.venture.lat, lng: v.venture.lng, r: VENTURE_RADIUS_M })), ...listings.map((l) => ({ lat: l.lat, lng: l.lng, r: LISTING_RADIUS_M }))];
const stores = new Map();
for (const p of points) {
  const pad = p.r / 111000;
  for (const s of all('SELECT * FROM stores WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?', p.lat - pad, p.lat + pad, p.lng - pad * 1.3, p.lng + pad * 1.3))
    if (!stores.has(s.id) && haversine(p.lat, p.lng, s.lat, s.lng) <= p.r) stores.set(s.id, plain(s));
}

// 부산 전체 비교값(입지계수·구별 통계·도시 격자)은 전체 상가정보로 미리 계산해 둔다. 계산식은 server/lib/commerce.js 와 같다.
const cell = 0.0025;
const city = {
  total: one('SELECT count(*) c FROM stores').c,
  subs: Object.fromEntries(all('SELECT cat_s_name n, count(*) c FROM stores GROUP BY 1').map((r) => [r.n, r.c])),
  stats: all(`SELECT sigungu name, count(*) stores, sum(CASE WHEN cat_l_name='음식' THEN 1 ELSE 0 END) food,
    sum(CASE WHEN cat_s_name='카페' THEN 1 ELSE 0 END) cafes FROM stores GROUP BY 1 ORDER BY stores DESC`).map(plain),
  grid: all(`SELECT CAST(lat/${cell} AS INT) gy, CAST(lng/${cell * 1.2} AS INT) gx, count(*) n,
    sum(CASE WHEN cat_l_name='음식' THEN 1 ELSE 0 END) food, sigungu FROM stores GROUP BY gy, gx HAVING n >= 8`)
    .map((r) => ({ lat: (r.gy + 0.5) * cell, lng: (r.gx + 0.5) * cell * 1.2, n: r.n, food: r.food, sgg: r.sigungu })),
};

const osm = [];
for (const p of points) {
  const file = overpassCacheFile(zoneQuery(p.lat, p.lng, 500));
  if (fs.existsSync(file) && !osm.some((o) => o.lat === p.lat && o.lng === p.lng)) osm.push({ lat: p.lat, lng: p.lng, r: 500, cache: JSON.parse(fs.readFileSync(file, 'utf8')) });
}

const snapshot = {
  note: '부산 트윈 공개 열람용 자료. 회원·지갑·거래·운영 기록은 포함하지 않는다.',
  exportedAt: new Date().toISOString(),
  datasets: all('SELECT * FROM datasets').map(plain),
  city, stores: [...stores.values()], listings, ventures, osm,
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'snapshot.json.gz'), zlib.gzipSync(JSON.stringify(snapshot), { level: 9 }));
db.close();
console.log(JSON.stringify({ ventures: ventures.map((v) => v.venture.id + ':' + v.venture.status), listings: listings.length, stores: stores.size,
  osm: osm.length, gridCells: city.grid.length, media: media.length, bytes: fs.statSync(path.join(OUT, 'snapshot.json.gz')).size }));
