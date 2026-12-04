// 사업 탐색(MCP3) · 예산(MCP4) · 인테리어(MCP5)의 구현부
import { q } from '../db.js';
import { haversine } from '../geo.js';
import { ARCHETYPES, archetype, RENT_ASSUMPTION, GRILL_SUBS, FRY_SUBS, DEMAND_NOTES } from '../../shared/catalog.js';
import { compute, withOverrides, RESERVE_RATE } from '../../shared/model.js';
import { storesAround, osmFor, locationQuotients, registrySource, competitors } from './commerce.js';
import { getListing } from './listings.js';
import { dongPopulation } from './population.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** 입지 특성(반경 300m) — 사업 유형 선별의 공통 입력 */
export async function siteFeatures(lat, lng) {
  const stores = storesAround(lat, lng, 300);
  const osm = await osmFor(lat, lng, 300);
  const c = (f) => stores.filter(f).length;
  const fac = (k) => osm.facilities.filter((f) => f.kind === k);
  const facIn = (k, m) => fac(k).filter((f) => f.d <= m);
  const nearest = (k, named = true) => {
    const list = fac(k).filter((f) => !named || f.name).map((f) => ({ name: f.name, d: Math.round(haversine(lat, lng, f.lat, f.lng)) })).sort((a, b) => a.d - b.d);
    return list[0] || null;
  };
  const uni = nearest('university');
  const station = nearest('station');
  // 상권 성격: 등록 업소 구성으로 "누가 이 거리에 오는가"를 가늠한다(유동인구 자료가 아니라 업소 구성 기준)
  const share = (n) => (stores.length ? n / stores.length : 0);
  const nLodging = c((s) => s.l === '숙박'), nSeafood = c((s) => ['횟집', '해산물 구이/찜'].includes(s.sub)), nBars = c((s) => s.group === 'bar');
  const nDaily = c((s) => ['미용실', '세탁소', '슈퍼마켓', '편의점', '반찬 가게', '부동산 중개/대리업', '약국'].includes(s.sub)), nAcademy = c((s) => s.l === '교육');
  const nRes = facIn('residential', 300).length;
  const profile = [];
  if ((nLodging >= 8 && share(nLodging) >= 0.05) || share(nLodging) >= 0.08) profile.push({ tag: '관광·숙박 상권', basis: `숙박 ${nLodging}곳(등록 업소의 ${Math.round(share(nLodging) * 100)}%)${nSeafood ? `, 횟집·해산물 ${nSeafood}곳` : ''}`, implies: '손님 다수가 외지 방문객일 가능성. 주말·성수기 편중을 의심해야 하고, 생활 밀착 업종(세탁·반찬·학습)의 근거로 쓰기 어렵다' });
  if ((nBars >= 15 && share(nBars) >= 0.06) || share(nBars) >= 0.1) profile.push({ tag: '유흥·야간 상권', basis: `주점 ${nBars}곳(${Math.round(share(nBars) * 100)}%)`, implies: '저녁·심야 유입. 낮 시간 업종의 근거로 쓰기 어렵다' });
  if (uni && uni.d < 700) profile.push({ tag: '대학가', basis: `${uni.name} ${uni.d}m`, implies: '학기·방학에 따라 수요가 크게 달라진다' });
  if (nAcademy >= 20) profile.push({ tag: '학원가', basis: `교육 업소 ${nAcademy}곳`, implies: '평일 오후~저녁 학생 유입' });
  if (share(nDaily) >= 0.12 || nRes >= 25) profile.push({ tag: '생활 밀착 주거 상권', basis: `생활 서비스 업소 ${nDaily}곳(${Math.round(share(nDaily) * 100)}%), OSM 주거 건물 ${nRes}곳`, implies: '인근 거주자의 반복 이용이 가능한 구성' });
  if (stores.length < 150) profile.push({ tag: '업소가 적은 구역', basis: `반경 300m 등록 업소 ${stores.length}곳`, implies: '상권 자체가 작다. 일부러 찾아올 이유가 없는 업종은 방문객을 가정하기 어렵다' });
  return {
    areaProfile: profile,
    radiusM: 300, source: registrySource(), osmFetchedAt: osm.fetchedAt, osmError: osm.error || null,
    counts: {
      stores: stores.length,
      restaurants: c((s) => s.group === 'restaurant'), grillFry: c((s) => s.trait === 'grill' || s.trait === 'fry'),
      bars: c((s) => s.group === 'bar'), cafes: c((s) => s.group === 'cafe'), dessert: c((s) => s.group === 'dessert'),
      academies: c((s) => s.l === '교육'), offices: c((s) => ['과학·기술', '시설관리·임대', '부동산'].includes(s.l)),
      lodging: c((s) => s.l === '숙박'), fitness: c((s) => ['헬스장', '요가/필라테스 학원'].includes(s.sub)),
      residentialBuildings: nRes, seafood: nSeafood, dailyServices: nDaily,
    },
    nearestUniversity: uni, nearestStation: station,
    notes: ['주거 건물 수는 OSM 건물 태그 기준이라 실제보다 적게 잡힐 수 있고, 세대 수·가구 구성(1인 가구 여부)은 알 수 없음', '유동인구·매출 자료는 포함되지 않음', '상권 성격(areaProfile)은 등록 업소 구성으로 가늠한 것이며 방문객 조사가 아님'],
    _stores: stores,
  };
}

function driverScores(f) {
  const n = f.counts;
  return {
    grillFry: clamp01(n.grillFry / 40), restaurants: clamp01(n.restaurants / 200), bars: clamp01(n.bars / 60), cafes: clamp01(n.cafes / 60),
    residential: clamp01(n.residentialBuildings / 25),
    students: clamp01((f.nearestUniversity ? (f.nearestUniversity.d < 500 ? 0.8 : f.nearestUniversity.d < 900 ? 0.5 : 0.2) : 0) + clamp01(n.academies / 60) * 0.3),
    offices: clamp01(n.offices / 80),
    transit: f.nearestStation ? (f.nearestStation.d < 300 ? 1 : f.nearestStation.d < 600 ? 0.6 : 0.25) : 0.1,
    lodging: clamp01(n.lodging / 15), fitness: clamp01(n.fitness / 6),
  };
}

/** 후보 공간에서 사업 유형별 여건을 같은 기준으로 비교 */
export async function screenBusinessTypes(listing) {
  const f = await siteFeatures(listing.lat, listing.lng);
  const ds = driverScores(f);
  const stores500 = storesAround(listing.lat, listing.lng, 500);
  const lqs = locationQuotients(f._stores);
  const floor = listing.floor?.value;
  const tourism = f.areaProfile.some((p) => p.tag === '관광·숙박 상권');
  const living = f.areaProfile.some((p) => p.tag === '생활 밀착 주거 상권');
  const rows = ARCHETYPES.map((a) => {
    const comp = stores500.filter((s) => a.competitorSubs.includes(s.sub));
    const soft = stores500.filter((s) => a.softCompetitorSubs.includes(s.sub));
    const within = (list, m) => list.filter((s) => s.d <= m).length;
    const wSum = Object.values(a.drivers).reduce((x, y) => x + y, 0);
    const demand = Object.entries(a.drivers).reduce((s, [k, w]) => s + w * (ds[k] ?? 0), 0) / wSum;
    const saturation = clamp01(within(comp, 150) * 0.22 + (within(comp, 300) - within(comp, 150)) * 0.07);
    const floorFit = a.needsGroundFloor && floor && floor !== 1 ? 0.5 : 1;
    const lq = a.competitorSubs.map((sub) => lqs.find((x) => x.sub === sub)).filter(Boolean);
    return {
      typeId: a.id, name: a.name, unmanned: !!a.unmanned, needsGroundFloor: a.needsGroundFloor,
      demandIndex: Math.round(demand * 100), saturationIndex: Math.round(saturation * 100),
      fitIndex: Math.round(clamp01(demand * (1 - saturation * 0.7) * floorFit) * 100),
      competitors: { subs: a.competitorSubs, within150: within(comp, 150), within300: within(comp, 300), within500: comp.length,
        nearest: comp.slice(0, 3).map((s) => ({ name: s.name, sub: s.sub, d: s.d })) },
      softCompetitors: { subs: a.softCompetitorSubs, within300: within(soft, 300) },
      locationQuotient: lq.map((x) => ({ sub: x.sub, local300: x.local, lq: x.lq })),
      topDrivers: Object.entries(a.drivers).sort((x, y) => y[1] * (ds[y[0]] ?? 0) - x[1] * (ds[x[0]] ?? 0)).slice(0, 3).map(([k]) => ({ driver: k, level: Math.round((ds[k] ?? 0) * 100) })),
      floorNote: a.needsGroundFloor ? (floor ? (floor === 1 ? '1층 조건 충족' : `${floor}층 — 1층 권장 업종`) : '층 미확인 — 1층 여부 현장 확인 필요') : '층 제약 낮음',
      defaultAreaM2: a.defaults.areaM2,
      typicalCustomers: DEMAND_NOTES[a.id]?.who || [], notCustomers: DEMAND_NOTES[a.id]?.notWho || [],
      baseVisits: { perDay: a.defaults.dailyVisitors, unit: DEMAND_NOTES[a.id]?.visitBasis || '하루 방문', note: '업종 기준 가정이며 이 자리에서 확인된 값이 아님' },
      cautions: [
        ...(tourism && (a.drivers.residential || 0) >= 0.8 && !living ? ['관광·숙박 상권이다. 이 업종은 인근 거주자의 반복 이용이 있어야 하는데 거주 수요를 뒷받침하는 자료가 약하다'] : []),
        ...((a.drivers.residential || 0) >= 0.8 ? ['주거 지수는 OSM 건물 수 기준이다. 세대 수와 가구 구성은 확인하지 못했다'] : []),
      ],
    };
  }).map((r) => ({ ...r, fitLabel: r.fitIndex >= 55 ? '양호' : r.fitIndex >= 38 ? '보통' : '약함' })).sort((x, y) => y.fitIndex - x.fitIndex);
  const { _stores, ...features } = f;
  return {
    listingId: listing.id, features,
    population: dongPopulation(listing) || { available: false, note: '행정동 인구·세대 자료 없음' },
    method: '수요 지수 = 업종별 유입 요인(반경 300m 등록 업소·시설 수)의 가중 평균, 포화 지수 = 150m·300m 내 동일 업종 수, 적합 지수 = 수요×(1−포화×0.7)×층 적합. 지수는 후보 간 상대 비교용이며 매출 예측이 아님.',
    types: rows,
    guidance: rows[0].fitIndex < 38
      ? `가장 높은 적합 지수가 ${rows[0].fitIndex}로 '약함'이다. 이 자리는 준비된 사업 유형 가운데 여건이 맞는 것이 없다는 뜻이다. 지수가 1등이라는 이유로 추천하지 말고, 다른 후보 공간을 고르거나 '이 자리에는 추천할 사업이 없다'고 결론 내려라.`
      : '지수는 후보 간 상대 비교다. 추천하려면 고객군마다 "그 사람이 왜 여기서 돈을 쓰는가"가 성립해야 한다(typicalCustomers·notCustomers 참고).',
    underSupplied: lqs.filter((x) => x.lq < 0.6 && x.busan >= 300).slice(0, 12),
    overSupplied: lqs.slice().sort((a, b) => b.lq - a.lq).slice(0, 8),
  };
}

/** 예산 가정 조립: 매물 자료 → 없으면 기획 가정(표시) */
export function assumptionsFor(listing, typeId, overrides = {}, custom = null) {
  const a0 = custom || archetype(typeId)?.defaults;
  if (!a0) throw new Error('알 수 없는 사업 유형: ' + typeId);
  const flags = {};
  const floor = listing?.floor?.value ?? 1;
  const area = listing?.areaM2?.value ?? a0.areaM2;
  flags.areaM2 = listing?.areaM2?.value ? 'listing' : 'assumed';
  const perM2 = floor === 1 ? RENT_ASSUMPTION.firstFloorPerM2 : RENT_ASSUMPTION.upperFloorPerM2;
  const rent = listing?.monthlyRent?.value ?? Math.round((area * perM2) / 10000) * 10000;
  flags.monthlyRent = listing?.monthlyRent?.value != null ? 'listing' : 'assumed';
  const deposit = listing?.deposit?.value ?? rent * RENT_ASSUMPTION.depositMonths;
  flags.deposit = listing?.deposit?.value != null ? 'listing' : 'assumed';
  let a = { ...a0, staff: a0.staff.map((s) => ({ ...s })), areaM2: area, monthlyRent: rent, deposit,
    prepMonths: RENT_ASSUMPTION.prepMonths, runwayMonths: RENT_ASSUMPTION.runwayMonths, restockShare: 1, interiorMultiplier: 1 };
  for (const k of Object.keys(overrides || {})) if (overrides[k] != null) flags[k] = 'ai';
  if (overrides?.staff) { a.staff = overrides.staff; }
  a = withOverrides(a, overrides);
  // 면적이 바뀌면 임대료 가정도 면적 기준으로 다시 잡는다(매물 조건이 없을 때만)
  if (flags.monthlyRent === 'assumed' && overrides?.areaM2 && overrides?.monthlyRent == null) {
    a.monthlyRent = Math.round((a.areaM2 * perM2) / 10000) * 10000;
    if (flags.deposit === 'assumed' && overrides?.deposit == null) a.deposit = a.monthlyRent * RENT_ASSUMPTION.depositMonths;
  }
  return { a, flags, rentNote: flags.monthlyRent === 'assumed' ? RENT_ASSUMPTION.note : '매물 자료의 임대 조건' };
}

export function budget(listing, typeId, overrides = {}, interiorMultiplier = 1, custom = null) {
  const { a, flags, rentNote } = assumptionsFor(listing, typeId, overrides, custom);
  a.interiorMultiplier = interiorMultiplier;
  const calc = compute(a);
  return { assumptions: a, flags, rentNote, reserveRate: RESERVE_RATE, calc,
    formula: '목표 모집액 = (예상 설립비 + 초기 운영자금) × 1.30',
    labels: { assumed: '기획 가정(자료 미확보)', listing: '매물 자료', ai: 'AI 조정 가정', default: '사업 유형 기준 가정' } };
}

export function sensitivity(a, field, values) {
  return values.map((v) => { const b = withOverrides(a, { [field]: v }); const c = compute(b);
    return { [field]: v, monthlyProfit: c.profit, bepDailyVisitors: c.bepDailyVisitors, target: c.target, paybackMonths: c.paybackMonths, revenue: c.revenue, fixed: c.fixed }; });
}

// ── 인테리어(MCP5) ─────────────────────────────────────────────────────────
export function demandScenarios(assumptions) {
  const visits = assumptions.dailyVisitors;
  const values = [...new Set([0.7, 0.85, 1, 1.15].map((k) => Math.round(visits * k)))];
  return sensitivity(assumptions, 'dailyVisitors', values);
}

export const INTERIOR_ITEMS = [
  { code: 'demolition', label: '철거·기초 정비', share: 0.08 },
  { code: 'floor', label: '바닥', share: 0.13 },
  { code: 'wall', label: '벽체·도장', share: 0.15 },
  { code: 'ceiling', label: '천장·조명', share: 0.14 },
  { code: 'mep', label: '전기·급배수·공조', share: 0.17 },
  { code: 'facade', label: '파사드·간판', share: 0.13 },
  { code: 'furniture', label: '가구·집기', share: 0.14 },
  { code: 'design', label: '설계·감리', share: 0.06 },
];

export const INTERIOR_TIERS = [
  { id: 'essential', name: '실속형', multiplier: 0.7, summary: '기존 마감을 최대한 살리고 필수 설비와 간판만 새로 한다',
    spec: { floor: '기존 바닥 보수 + 에폭시 코팅', wall: '기존 벽 도장', ceiling: '노출 천장 + 레일 조명', facade: '전면 시트·채널 간판 1면', furniture: '기성 집기' },
    tweak: { demolition: 0.6, floor: 0.6, wall: 0.7, ceiling: 0.7, mep: 0.9, facade: 0.7, furniture: 0.65, design: 0.5 } },
  { id: 'standard', name: '표준형', multiplier: 1.0, summary: '업종 표준 마감과 동선으로 새로 시공한다',
    spec: { floor: '데코타일·폴리싱', wall: '석고보드 + 도장·부분 패널', ceiling: '평천장 + 간접 조명', facade: '전면 유리 교체 + 입체 간판', furniture: '맞춤 카운터 + 기성 집기' },
    tweak: { demolition: 1, floor: 1, wall: 1, ceiling: 1, mep: 1, facade: 1, furniture: 1, design: 1 } },
  { id: 'signature', name: '시그니처형', multiplier: 1.45, summary: '외관과 내부를 브랜드 콘셉트로 새로 설계해 목적 방문을 노린다',
    spec: { floor: '테라조·원목', wall: '맞춤 패널·타일 포인트', ceiling: '디자인 천장 + 라인 조명', facade: '파사드 전면 개조 + 조명 간판', furniture: '전체 맞춤 제작' },
    tweak: { demolition: 1.2, floor: 1.5, wall: 1.5, ceiling: 1.5, mep: 1.2, facade: 1.8, furniture: 1.6, design: 1.8 } },
];

/** 인테리어 가안 견적: 사업 유형의 ㎡당 기준 단가 × 면적 × 가안 배율 → 공종별 내역 */
export function interiorQuote(typeId, areaM2, multiplier = 1, tierId = null, customPerM2 = null) {
  const base = customPerM2 ?? archetype(typeId)?.defaults.interiorPerM2;
  if (!base) throw new Error('알 수 없는 사업 유형: ' + typeId);
  const tier = INTERIOR_TIERS.find((t) => t.id === tierId) || INTERIOR_TIERS.slice().sort((a, b) => Math.abs(a.multiplier - multiplier) - Math.abs(b.multiplier - multiplier))[0];
  const total = Math.round(areaM2 * base * multiplier);
  const raw = INTERIOR_ITEMS.map((it) => ({ ...it, w: it.share * (tier.tweak[it.code] ?? 1) }));
  const wSum = raw.reduce((s, x) => s + x.w, 0);
  const items = raw.map((x) => ({ code: x.code, label: x.label, amount: Math.round((total * x.w) / wSum / 10000) * 10000, spec: tier.spec[x.code] || null }));
  items[items.length - 1].amount += total - items.reduce((s, x) => s + x.amount, 0);
  return { typeId, areaM2, basePerM2: base, multiplier, tier: tier.id, tierName: tier.name, total, perM2: Math.round(total / areaM2), items,
    basis: '㎡당 기준 단가는 기획 가정(업체 견적 전). 공종별 금액은 기준 배분 비율로 나눈 값이며 견적을 받으면 교체한다.' };
}

export function listInteriorTiers(typeId, areaM2) {
  return INTERIOR_TIERS.map((t) => ({ ...t, quote: interiorQuote(typeId, areaM2, t.multiplier, t.id) }));
}

export { ARCHETYPES, archetype, getListing, competitors };
