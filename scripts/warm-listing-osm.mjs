// 실제 매물마다 주변 시설·영업시간(OpenStreetMap) 조회 결과를 미리 받아 둔다(후보지를 처음 열 때 1분씩 기다리지 않게)
//   node scripts/warm-listing-osm.mjs
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { config } from '../server/config.js';
import { zoneOsm, zoneQuery, overpassCacheFile } from '../server/data/osm.js';

const db = new DatabaseSync(path.join(config.dataDir, 'app.db'), { readOnly: true });
const rows = db.prepare("SELECT id, lat, lng FROM listings WHERE provider<>'test' ORDER BY sigungu, id").all();
db.close();
let fetched = 0, cached = 0, failed = 0;
for (const l of rows) {
  if (fs.existsSync(overpassCacheFile(zoneQuery(l.lat, l.lng, 500)))) { cached++; continue; }
  try { await zoneOsm(l.lat, l.lng, 500); fetched++; console.log('fetched', l.id); }
  catch (e) { failed++; console.log('failed', l.id, e.message.slice(0, 80)); }
  await new Promise((r) => setTimeout(r, 1500)); // 공개 Overpass 서버에 연속 요청을 몰지 않는다
}
console.log(JSON.stringify({ listings: rows.length, cached, fetched, failed }));
