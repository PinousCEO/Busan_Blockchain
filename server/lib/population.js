// 행정동 인구·세대 자료(사업 수요 검증용).
// 자료 파일(data/population/busan-dong.json)이 있으면 그 값을 쓰고, 없으면 "확보하지 못함"을 돌려준다. 값을 지어내지 않는다.
// 파일은 scripts/import-population.mjs 가 공개 통계에서 받아 만든다.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const file = path.join(config.dataDir, 'population', 'busan-dong.json');
let cache = null, mtime = 0;
function load() {
  try {
    const st = fs.statSync(file);
    if (!cache || st.mtimeMs !== mtime) { cache = JSON.parse(fs.readFileSync(file, 'utf8')); mtime = st.mtimeMs; }
    return cache;
  } catch { return null; }
}

const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/제(\d)/g, '$1');

export function populationSource() {
  const d = load();
  return d ? { available: true, title: d.title, baseMonth: d.baseMonth, source: d.source, url: d.url, rows: d.rows.length } : { available: false, note: '행정동 인구·세대 자료를 아직 받지 않음(node scripts/import-population.mjs)' };
}

/** 매물이 속한 행정동의 인구·세대. 매물에 행정동(adong)·구(sigungu)가 있어야 한다. */
export async function areaPopulation(listing) { return dongPopulation(listing); }
export function dongPopulation(listing) {
  const d = load();
  if (!d || !listing?.adong) return null;
  const row = d.rows.find((r) => norm(r.sigungu) === norm(listing.sigungu) && norm(r.dong) === norm(listing.adong));
  if (!row) return null;
  return {
    available: true, dong: `${row.sigungu} ${row.dong}`, population: row.population, households: row.households,
    personsPerHousehold: row.households ? Math.round((row.population / row.households) * 100) / 100 : null,
    onePersonHouseholds: row.onePerson ?? null, onePersonShare: row.onePerson != null && row.households ? Math.round((row.onePerson / row.households) * 1000) / 10 : null,
    baseMonth: d.baseMonth, source: d.source,
    note: '행정동 전체 값이다. 후보지 반경 300m 안의 인구가 아니며, 동 면적이 넓으면 실제 도보권 인구는 이보다 훨씬 적다.',
  };
}
