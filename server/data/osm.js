// OpenStreetMap(Overpass API) 조회 — ODbL, © OpenStreetMap contributors
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const dir = path.join(config.cacheDir, 'osm');
fs.mkdirSync(dir, { recursive: true });

export const OSM_SOURCE = { title: 'OpenStreetMap (Overpass API)', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL 1.0 © OpenStreetMap contributors' };

const inflight = new Map();
const failedAt = new Map();
// 질의 원문으로 캐시 파일을 정한다(공개 자료 묶음도 같은 파일 이름을 쓴다)
export const overpassCacheFile = (query) => path.join(dir, crypto.createHash('sha1').update(query).digest('hex').slice(0, 16) + '.json');
// 같은 질의의 동시 요청은 하나로 합치고, 실패한 질의는 5분간 다시 보내지 않는다(공개 서버 보호)
export function overpass(query, opts = {}) {
  const key = path.basename(overpassCacheFile(query), '.json');
  if (inflight.has(key)) return inflight.get(key);
  const f = failedAt.get(key);
  if (f && Date.now() - f.at < 5 * 60e3 && !opts.force) return Promise.reject(new Error(f.message + ' (최근 실패, 잠시 후 재시도)'));
  const p = overpassRaw(query, key, opts).catch((e) => { failedAt.set(key, { at: Date.now(), message: e.message }); throw e; }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function overpassRaw(query, key, { maxAgeH = 24 * 14, force = false } = {}) {
  const file = path.join(dir, key + '.json');
  if (!force && fs.existsSync(file)) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Date.now() - Date.parse(c.fetchedAt) < maxAgeH * 3600e3) return { ...c, cached: true };
  }
  let lastErr;
  for (const url of ENDPOINTS) {
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': config.userAgent },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) throw new Error(`Overpass ${r.status}`);
      const j = await r.json();
      const out = { fetchedAt: new Date().toISOString(), endpoint: url, osmBase: j.osm3s?.timestamp_osm_base || null, elements: j.elements || [] };
      fs.writeFileSync(file, JSON.stringify(out));
      return out;
    } catch (e) { lastErr = e; }
  }
  if (fs.existsSync(file)) return { ...JSON.parse(fs.readFileSync(file, 'utf8')), cached: true, stale: true };
  throw new Error('OSM 조회 실패: ' + (lastErr?.message || 'unknown'));
}

const pt = (e) => ({ lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon });

// 구역 단위 상세 자료: 영업시간·메뉴(cuisine)·주변 시설·건물 윤곽·미사용 점포 태그
export async function zoneOsm(lat, lng, r) {
  const res = await overpass(zoneQuery(lat, lng, r));
  return parseZone(res);
}

export function zoneQuery(lat, lng, r) {
  return `[out:json][timeout:90];
(
  nwr["opening_hours"]["name"](around:${r},${lat},${lng});
  nwr["cuisine"]["name"](around:${r},${lat},${lng});
  nwr[~"^(disused|abandoned|was):(shop|amenity|craft)$"~"."](around:${r},${lat},${lng});
  nwr["shop"="vacant"](around:${r},${lat},${lng});
  nwr["vacant"="yes"](around:${r},${lat},${lng});
);
out tags center;
(
  nwr["railway"="station"](around:${r + 600},${lat},${lng});
  nwr["station"="subway"](around:${r + 600},${lat},${lng});
  nwr["highway"="bus_stop"](around:${r},${lat},${lng});
  nwr["amenity"~"^(university|college|school|hospital|townhall|library|marketplace|cinema|theatre)$"](around:${r + 600},${lat},${lng});
  nwr["tourism"~"^(attraction|hotel|museum|viewpoint|guest_house|hostel)$"](around:${r + 300},${lat},${lng});
  nwr["office"](around:${r},${lat},${lng});
  nwr["building"~"^(apartments|residential|dormitory|office|commercial|retail)$"](around:${r},${lat},${lng});
  nwr["leisure"~"^(park|beach_resort)$"]["name"](around:${r + 300},${lat},${lng});
  nwr["natural"="beach"](around:${r + 600},${lat},${lng});
);
out tags center;`;
}

function parseZone(res) {
  const pois = [], facilities = [], unused = [];
  const seen = new Set();
  for (const e of res.elements) {
    const t = e.tags || {};
    const p = pt(e);
    if (p.lat == null) continue;
    const id = `${e.type[0]}${e.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const unusedKey = Object.keys(t).find((k) => /^(disused|abandoned|was):(shop|amenity|craft)$/.test(k));
    if (unusedKey || t.shop === 'vacant' || t.vacant === 'yes') {
      unused.push({ id, ...p, tagKey: unusedKey || (t.shop === 'vacant' ? 'shop=vacant' : 'vacant=yes'), was: unusedKey ? t[unusedKey] : null, name: t.name || t.old_name || null, checkDate: t.check_date || t['survey:date'] || null, tags: t });
      continue;
    }
    if (t.opening_hours || t.cuisine) {
      if (t.amenity || t.shop || t.tourism || t.leisure || t.craft || t.office) {
        pois.push({ id, ...p, name: t.name, kind: t.amenity || t.shop || t.tourism || t.leisure || t.craft, cuisine: t.cuisine || null, hours: t.opening_hours || null });
        continue;
      }
    }
    let kind = null;
    if (t.railway === 'station' || t.station === 'subway') kind = 'station';
    else if (t.highway === 'bus_stop') kind = 'bus_stop';
    else if (['university', 'college'].includes(t.amenity)) kind = 'university';
    else if (t.amenity === 'school') kind = 'school';
    else if (t.amenity === 'hospital') kind = 'hospital';
    else if (['townhall', 'library'].includes(t.amenity)) kind = 'public';
    else if (t.amenity === 'marketplace') kind = 'market';
    else if (['cinema', 'theatre'].includes(t.amenity)) kind = 'culture';
    else if (t.tourism === 'hotel' || t.tourism === 'guest_house' || t.tourism === 'hostel') kind = 'lodging';
    else if (t.tourism) kind = 'tourism';
    else if (t.natural === 'beach' || t.leisure === 'beach_resort') kind = 'beach';
    else if (t.leisure === 'park') kind = 'park';
    else if (t.office || ['office', 'commercial'].includes(t.building)) kind = 'office';
    else if (['apartments', 'residential', 'dormitory'].includes(t.building)) kind = 'residential';
    if (kind) facilities.push({ id, ...p, kind, name: t.name || null, levels: t['building:levels'] ? Number(t['building:levels']) : null });
  }
  return { fetchedAt: res.fetchedAt, osmBase: res.osmBase, cached: !!res.cached, stale: !!res.stale, pois, facilities, unused };
}

// 부산 전역의 "미사용 점포" 태그(현장 조사자가 OSM에 기록한 것)
export async function busanUnused() {
  const bbox = '35.0,128.78,35.36,129.35';
  const q = `[out:json][timeout:90];
(
  nwr[~"^(disused|abandoned|was):(shop|amenity)$"~"."](${bbox});
  nwr["shop"="vacant"](${bbox});
);
out tags center;`;
  const res = await overpass(q);
  const out = [];
  for (const e of res.elements) {
    const t = e.tags || {};
    const p = pt(e);
    if (p.lat == null) continue;
    const k = Object.keys(t).find((x) => /^(disused|abandoned|was):(shop|amenity)$/.test(x));
    const was = k ? t[k] : null;
    if (was && /^(toilets|telephone|bench|fountain|drinking_water|parking|fuel|post_box|atm|vending_machine|bicycle_rental|shelter|waste_basket|clock|police|fire_station|school|kindergarten|place_of_worship|bus_station|ferry_terminal|public_bath|social_facility|townhall|hospital)$/.test(was)) continue;
    out.push({ id: `${e.type[0]}${e.id}`, ...p, tagKey: k || 'shop=vacant', was, name: t.name || t.old_name || null, checkDate: t.check_date || t['survey:date'] || null });
  }
  return { fetchedAt: res.fetchedAt, osmBase: res.osmBase, items: out };
}

// 후보지 주변 건물 윤곽(면적 추정용) — 여러 지점을 한 번에 조회
export async function buildingsAround(points, r = 30) {
  const list = Array.isArray(points) ? points : [points];
  const q = `[out:json][timeout:90];(${list.map((p) => `way["building"](around:${r},${p.lat},${p.lng});`).join('')});out tags geom;`;
  const res = await overpass(q);
  return {
    fetchedAt: res.fetchedAt,
    buildings: res.elements.filter((e) => e.geometry).map((e) => ({
      id: `w${e.id}`, levels: e.tags?.['building:levels'] ? Number(e.tags['building:levels']) : null,
      name: e.tags?.name || null, kind: e.tags?.building, ring: e.geometry.map((g) => [g.lon, g.lat]),
    })),
  };
}

// ── opening_hours 간이 해석기 ───────────────────────────────────────────────
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
function dayMatches(spec, day) {
  if (!spec) return true;
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map((s) => s.trim());
    const ia = DAYS.indexOf(a);
    if (ia < 0) { if (/^PH|SH/.test(a)) continue; return null; }
    if (!b) { if (ia === day) return true; continue; }
    const ib = DAYS.indexOf(b);
    if (ib < 0) return null;
    if (ia <= ib ? day >= ia && day <= ib : day >= ia || day <= ib) return true;
  }
  return false;
}
// day: 0=월 … 6=일, hour: 0~23.99 → true/false/null(해석 불가)
export function isOpenAt(oh, day, hour) {
  if (!oh) return null;
  const s = oh.trim();
  if (s === '24/7') return true;
  let result = null;
  for (const rule of s.split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = rule.match(/^((?:[A-Z][a-z](?:\s*[-,]\s*[A-Z][a-z])*)(?:\s*,\s*PH)?)?\s*(.*)$/);
    if (!m) return null;
    const dm = dayMatches(m[1] ? m[1].replace(/\s/g, '') : '', day);
    // 전날에서 넘어오는 심야 구간 확인
    const prev = dayMatches(m[1] ? m[1].replace(/\s/g, '') : '', (day + 6) % 7);
    if (dm === null) return null;
    const body = m[2].trim();
    if (!body) { if (dm) result = true; continue; }
    if (/^(off|closed)$/.test(body)) { if (dm) result = false; continue; }
    const spans = body.split(',').map((x) => x.trim());
    let any = false, parsed = true;
    for (const sp of spans) {
      const t = sp.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?$/);
      if (!t) { parsed = false; break; }
      const a = +t[1] + +t[2] / 60;
      let b = +t[3] + +t[4] / 60;
      if (b <= a) {
        if (dm && hour >= a) any = true;
        if (prev && hour < b) any = true;
      } else if (b > 24) {
        if (dm && hour >= a) any = true;
        if (prev && hour < b - 24) any = true;
      } else if (dm && hour >= a && hour < b) any = true;
    }
    if (!parsed) return null;
    if (dm || (prev && any)) result = any;
  }
  return result;
}
