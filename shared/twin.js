// 디지털 트윈 선택 규칙 — 서버(발표 대본의 수치)와 화면(강조 표시·점포 수)이 같은 함수를 쓴다.
// 점포 레코드: { id, n(상호), g(그룹), s(소분류), t(메뉴 특성), f(층), d(후보지까지 거리 m), lat, lng }

export const TRAIT_SETS = { grill: ['grill'], fry: ['fry'], grillfry: ['grill', 'fry'], menu_unknown: ['unknown'], menu_known: ['grill', 'fry', 'other'] };

/** sel: { groups?:[], subs?:[], trait?:keyof TRAIT_SETS, ids?:[], radius?:m, foodOnly?:bool } */
export function selectStores(stores, sel = {}) {
  const traits = sel.trait ? TRAIT_SETS[sel.trait] : null;
  return stores.filter((s) =>
    (!sel.radius || s.d <= sel.radius) &&
    (!sel.groups || sel.groups.includes(s.g)) &&
    (!sel.subs || sel.subs.includes(s.s)) &&
    (!traits || traits.includes(s.t)) &&
    (!sel.foodOnly || s.t != null) &&
    (!sel.ids || sel.ids.includes(s.id)));
}

// MapLibre 필터 식(같은 규칙)
export function selFilter(sel = {}) {
  const f = ['all'];
  if (sel.radius) f.push(['<=', ['get', 'd'], sel.radius]);
  if (sel.groups) f.push(['in', ['get', 'g'], ['literal', sel.groups]]);
  if (sel.subs) f.push(['in', ['get', 's'], ['literal', sel.subs]]);
  if (sel.trait) f.push(['in', ['get', 't'], ['literal', TRAIT_SETS[sel.trait]]]);
  if (sel.foodOnly) f.push(['has', 't']);
  if (sel.ids) f.push(['in', ['get', 'id'], ['literal', sel.ids]]);
  return f;
}

export const DAY_KO = ['월', '화', '수', '목', '금', '토', '일'];

// opening_hours 해석(서버 data/osm.js 와 동일 규칙의 브라우저용 사본)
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
export function isOpenAt(oh, day, hour) {
  if (!oh) return null;
  const s = oh.trim();
  if (s === '24/7') return true;
  let result = null;
  for (const rule of s.split(';').map((x) => x.trim()).filter(Boolean)) {
    const m = rule.match(/^((?:[A-Z][a-z](?:\s*[-,]\s*[A-Z][a-z])*)(?:\s*,\s*PH)?)?\s*(.*)$/);
    if (!m) return null;
    const spec = m[1] ? m[1].replace(/\s/g, '') : '';
    const dm = dayMatches(spec, day);
    const prev = dayMatches(spec, (day + 6) % 7);
    if (dm === null) return null;
    const body = m[2].trim();
    if (!body) { if (dm) result = true; continue; }
    if (/^(off|closed)$/.test(body)) { if (dm) result = false; continue; }
    let any = false, parsed = true;
    for (const sp of body.split(',').map((x) => x.trim())) {
      const t = sp.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?$/);
      if (!t) { parsed = false; break; }
      const a = +t[1] + +t[2] / 60;
      const b = +t[3] + +t[4] / 60;
      if (b <= a) { if (dm && hour >= a) any = true; if (prev && hour < b) any = true; }
      else if (b > 24) { if (dm && hour >= a) any = true; if (prev && hour < b - 24) any = true; }
      else if (dm && hour >= a && hour < b) any = true;
    }
    if (!parsed) return null;
    if (dm || (prev && any)) result = any;
  }
  return result;
}

export function hoursSplit(pois, day, hour, radius = null) {
  const open = [], closed = [], unparsed = [];
  for (const p of pois) {
    if (radius && p.d > radius) continue; const o = isOpenAt(p.h, day, hour); (o === true ? open : o === false ? closed : unparsed).push(p); }
  return { open, closed, unparsed };
}
