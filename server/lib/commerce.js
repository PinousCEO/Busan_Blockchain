// 상권 분석(MCP2의 구현부) — 상가정보(소상공인시장진흥공단) + OSM
import { q, kvGet } from '../db.js';
import { haversine, bboxAround } from '../geo.js';
import { zoneOsm, isOpenAt, OSM_SOURCE } from '../data/osm.js';
import { storeGroup, menuTrait, GROUPS, GRILL_SUBS, FRY_SUBS } from '../../shared/catalog.js';

export function registrySource() {
  const d = q.get(`SELECT * FROM datasets WHERE key='sbiz_stores'`);
  return d ? { key: 'sbiz_stores', title: d.title, provider: d.provider, url: d.url, baseDate: d.base_date, fetchedAt: d.fetched_at, rows: d.rows, license: d.license, note: d.note } : null;
}

export function storesAround(lat, lng, r) {
  const b = bboxAround(lat, lng, r);
  const rows = q.all('SELECT * FROM stores WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?', b.minLat, b.maxLat, b.minLng, b.maxLng);
  const out = [];
  for (const s of rows) {
    const d = haversine(lat, lng, s.lat, s.lng);
    if (d > r) continue;
    out.push({ id: s.id, name: s.name + (s.branch ? ' ' + s.branch : ''), l: s.cat_l_name, m: (s.cat_m_name || '').trim(), sub: s.cat_s_name,
      floor: s.floor || '', addr: s.road_addr || s.jibun_addr, parcel: s.jibun_addr, bldg: s.bldg_no, lat: s.lat, lng: s.lng, d: Math.round(d),
      group: storeGroup(s), trait: s.cat_l_name === '음식' ? menuTrait(s.cat_s_name) : null });
  }
  return out.sort((a, b2) => a.d - b2.d);
}

const countBy = (arr, f) => { const m = {}; for (const x of arr) { const k = f(x); m[k] = (m[k] || 0) + 1; } return m; };
const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));

// 공개 자료 묶음으로 일부 점포만 넣은 환경: 부산 전체 집계는 묶음에 함께 넣은 값을 쓴다(scripts/seed-solana-demo.mjs)
function citySnapshot() {
  const snap = kvGet('city.snapshot');
  return snap && q.get('SELECT count(*) c FROM stores').c < snap.total ? snap : null;
}

let cityShare = null;
function busanShares() {
  if (cityShare) return cityShare;
  const snap = citySnapshot();
  if (snap) return cityShare = { total: snap.total, subs: snap.subs };
  const total = q.get('SELECT count(*) c FROM stores').c;
  cityShare = { total, subs: {} };
  for (const r of q.all('SELECT cat_s_name n, count(*) c FROM stores GROUP BY 1')) cityShare.subs[r.n] = r.c;
  return cityShare;
}

// 입지계수(LQ): (구역 내 업종 비중) / (부산 전체 업종 비중). 1보다 작으면 부산 평균보다 적게 분포.
export function locationQuotients(stores, minCity = 150) {
  const city = busanShares();
  const local = countBy(stores, (s) => s.sub);
  const out = [];
  for (const [sub, cityCount] of Object.entries(city.subs)) {
    if (cityCount < minCity) continue;
    const lc = local[sub] || 0;
    const lq = (lc / Math.max(1, stores.length)) / (cityCount / city.total);
    out.push({ sub, local: lc, busan: cityCount, lq: Math.round(lq * 100) / 100 });
  }
  return out.sort((a, b) => a.lq - b.lq);
}

// OSM 자료는 항상 반경 500m로 한 번만 받아 캐시하고, 더 작은 반경은 거리로 걸러 쓴다(공개 서버 조회를 줄인다)
const OSM_R = 500;
export async function osmFor(lat, lng, r = OSM_R) {
  let z;
  try { z = await zoneOsm(lat, lng, OSM_R); } catch (e) { return { error: e.message, pois: [], facilities: [], unused: [], fetchedAt: null }; }
  const withD = (x) => ({ ...x, d: Math.round(haversine(lat, lng, x.lat, x.lng)) });
  return { ...z, pois: z.pois.map(withD).filter((x) => x.d <= r), unused: z.unused.map(withD).filter((x) => x.d <= r), facilities: z.facilities.map(withD) };
}

export function hoursStats(pois, day, hour) {
  let open = 0, closed = 0, unknown = 0;
  const openList = [];
  for (const p of pois) {
    if (!p.hours) continue;
    const o = isOpenAt(p.hours, day, hour);
    if (o === true) { open++; openList.push(p); } else if (o === false) closed++; else unknown++;
  }
  return { day, hour, withHours: open + closed + unknown, open, closed, unparsed: unknown, openList };
}

const FAC_LABEL = { station: '철도·도시철도역', bus_stop: '버스 정류장', university: '대학', school: '학교', hospital: '병원', public: '공공시설', market: '시장',
  culture: '영화관·공연장', lodging: '숙박', tourism: '관광지', beach: '해변', park: '공원', office: '업무시설', residential: '주거(아파트·기숙사)' };

export function facilitySummary(facilities, lat, lng) {
  const by = {};
  for (const f of facilities) {
    const d = Math.round(haversine(lat, lng, f.lat, f.lng));
    (by[f.kind] ||= []).push({ name: f.name, d, lat: f.lat, lng: f.lng, id: f.id });
  }
  const out = {};
  for (const [k, list] of Object.entries(by)) {
    list.sort((a, b) => a.d - b.d);
    // 역은 출구·승강장 등 같은 이름이 여러 번 잡힌다 → 이름 기준으로 가장 가까운 것만
    const named = [];
    const seen = new Set();
    for (const x of list) { const key = x.name || x.id; if (seen.has(key)) continue; seen.add(key); named.push(x); }
    out[k] = { label: FAC_LABEL[k] || k, count: k === 'station' || k === 'university' ? named.filter((x) => x.name).length : list.length, nearest: named.filter((x) => x.name).slice(0, 4) };
  }
  return out;
}

/** 상권 요약: 한 지점 반경 r 내 */
export async function tradeArea(lat, lng, r = 300, { withOsm = true } = {}) {
  const stores = storesAround(lat, lng, r);
  const food = stores.filter((s) => s.l === '음식');
  const byGroup = countBy(stores, (s) => s.group);
  const grill = food.filter((s) => s.trait === 'grill');
  const fry = food.filter((s) => s.trait === 'fry');
  const menuUnknown = food.filter((s) => s.trait === 'unknown');
  const res = {
    center: { lat, lng }, radiusM: r,
    source: registrySource(),
    totals: { stores: stores.length, food: food.length },
    groups: Object.fromEntries(Object.keys(GROUPS).map((g) => [g, byGroup[g] || 0])),
    foodBySub: top(countBy(food, (s) => s.sub), 14),
    nonFoodBySub: top(countBy(stores.filter((s) => s.l !== '음식'), (s) => s.sub), 14),
    menu: {
      basis: '상가정보 업종 소분류 기준(개별 메뉴판은 확보하지 못함)',
      classified: food.length - menuUnknown.length, unknown: menuUnknown.length,
      grill: grill.length, fry: fry.length, grillSubs: GRILL_SUBS, frySubs: FRY_SUBS,
    },
    floors: { first: stores.filter((s) => s.floor === '1').length, upper: stores.filter((s) => /^\d+$/.test(s.floor) && +s.floor >= 2).length, basement: stores.filter((s) => /^(B|지)/.test(s.floor)).length, unknown: stores.filter((s) => !s.floor).length },
  };
  if (withOsm) {
    const osm = await osmFor(lat, lng, r);
    const foodPois = osm.pois.filter((p) => ['restaurant', 'cafe', 'fast_food', 'bar', 'pub', 'bakery', 'ice_cream', 'convenience'].includes(p.kind));
    res.osm = { source: OSM_SOURCE, fetchedAt: osm.fetchedAt, osmBase: osm.osmBase, error: osm.error || null };
    res.hours = {
      basis: 'OpenStreetMap opening_hours 태그가 있는 점포만 집계(유동인구 자료가 아님)',
      poisWithHours: osm.pois.filter((p) => p.hours).length, foodPoisWithHours: foodPois.filter((p) => p.hours).length,
      registeredFood: food.length,
      samples: [[4, 21], [4, 23], [5, 22], [1, 21]].map(([d, h]) => { const s = hoursStats(foodPois, d, h); return { day: d, hour: h, open: s.open, closed: s.closed, unparsed: s.unparsed }; }),
    };
    res.facilities = facilitySummary(osm.facilities, lat, lng);
    res.unusedTags = osm.unused.map((u) => ({ id: u.id, name: u.name, was: u.was, tag: u.tagKey, checkDate: u.checkDate, d: Math.round(haversine(lat, lng, u.lat, u.lng)) }));
  }
  return res;
}

export function competitors(lat, lng, subs, r = 500) {
  const list = storesAround(lat, lng, r).filter((s) => subs.includes(s.sub));
  const within = (m) => list.filter((s) => s.d <= m).length;
  return { subs, radiusM: r, count: list.length, within150: within(150), within300: within(300), within500: within(500),
    basis: '입력한 업종 소분류에 해당하는 상가정보 등록 건수와 위치입니다. 개별 점포의 판매 품목·서비스와 고객 중복은 별도로 확인해야 합니다.',
    nearest: list.slice(0, 8).map((s) => ({ id: s.id, name: s.name, sub: s.sub, d: s.d, floor: s.floor, addr: s.addr, lat: s.lat, lng: s.lng })), source: registrySource() };
}

// 화면 표시용: 구역 점포 GeoJSON(지도·분석·발표가 같은 자료를 쓴다)
// 등록 자료는 영업 상태나 취급 품목을 제공하지 않는다. 같은 상호·지번의 행을 지점 수로 해석하지 않는다.
export function nearbyGrocers(stores) {
  return registeredLocations(stores.filter(s => s.sub === '슈퍼마켓'));
}

export function registeredLocations(stores) {
  const locations = new Map();
  for (const store of stores) {
    const key = JSON.stringify([store.name, store.parcel || store.addr || store.id]);
    let location = locations.get(key);
    if (!location) {
      location = { name: store.name, parcel: store.parcel || null, roads: [], distanceM: store.d, records: 0 };
      locations.set(key, location);
    }
    location.records++;
    location.distanceM = Math.min(location.distanceM, store.d);
    if (store.addr && !location.roads.includes(store.addr)) location.roads.push(store.addr);
  }
  return [...locations.values()].sort((a, b) => a.distanceM - b.distanceM);
}

export async function zoneLayer(lat, lng, r = 500) {
  const stores = storesAround(lat, lng, r);
  const osm = await osmFor(lat, lng, r);
  return {
    center: { lat, lng }, radiusM: r, source: registrySource(), osm: { source: OSM_SOURCE, fetchedAt: osm.fetchedAt, error: osm.error || null },
    nearbyGrocers: nearbyGrocers(stores),
    stores: stores.map((s) => ({ id: s.id, n: s.name, g: s.group, s: s.sub, t: s.trait, f: s.floor, a: s.addr, lat: s.lat, lng: s.lng, d: s.d })),
    hoursPois: osm.pois.filter((p) => p.hours).map((p) => ({ id: p.id, n: p.name, k: p.kind, h: p.hours, c: p.cuisine, lat: p.lat, lng: p.lng, d: p.d })),
    facilities: osm.facilities.filter((f) => f.name || ['station', 'university'].includes(f.kind)).map((f) => ({ id: f.id, k: f.kind, n: f.name, lat: f.lat, lng: f.lng, d: f.d })),
    unused: osm.unused,
  };
}

// 부산 전역 격자 밀도(개략 모델용) — 약 250m 격자
let gridCache = null, statsCache = null, datasetStamp;
function checkDataset() {
  const d = q.get("SELECT fetched_at,base_date,rows FROM datasets WHERE key='sbiz_stores'");
  const stamp = JSON.stringify(d);
  if (stamp !== datasetStamp) { gridCache=null; statsCache=null; datasetStamp=stamp; }
}
export function cityGrid() {
  checkDataset();
  if (gridCache) return gridCache;
  const cell = 0.0025, snap = citySnapshot();
  if (snap) return gridCache = { cellLat: cell, cellLng: cell * 1.2, source: registrySource(), cells: snap.grid };
  const rows = q.all(`SELECT CAST(lat/${cell} AS INT) gy, CAST(lng/${cell * 1.2} AS INT) gx, count(*) n,
      sum(CASE WHEN cat_l_name='음식' THEN 1 ELSE 0 END) food, sigungu FROM stores GROUP BY gy, gx HAVING n >= 8`);
  gridCache = { cellLat: cell, cellLng: cell * 1.2, source: registrySource(),
    cells: rows.map((r) => ({ lat: (r.gy + 0.5) * cell, lng: (r.gx + 0.5) * cell * 1.2, n: r.n, food: r.food, sgg: r.sigungu })) };
  return gridCache;
}

export function districtStats() {
  checkDataset();
  return statsCache ||= citySnapshot()?.stats || q.all(`SELECT sigungu name, count(*) stores, sum(CASE WHEN cat_l_name='음식' THEN 1 ELSE 0 END) food,
    sum(CASE WHEN cat_s_name='카페' THEN 1 ELSE 0 END) cafes FROM stores GROUP BY 1 ORDER BY stores DESC`);
}
