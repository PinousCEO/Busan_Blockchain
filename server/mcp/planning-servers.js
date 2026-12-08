// MCP1~5: 매물 · 상권 · 사업 탐색 · 예산 · 인테리어
import * as z from 'zod/v4';
import { defineServer } from './registry.js';
import { uid } from '../db.js';
import { haversine } from '../geo.js';
import * as L from '../lib/listings.js';
import * as C from '../lib/commerce.js';
import * as PL from '../lib/planning.js';
import * as V from '../lib/ventures.js';
import { hoursStats } from '../lib/commerce.js';
import { GROUPS } from '../../shared/catalog.js';
import './review-server.js';

const lat = z.number().min(34.8).max(35.5).describe('위도(WGS84)');
const lng = z.number().min(128.7).max(129.4).describe('경도(WGS84)');
const radius = z.number().int().min(50).max(1000).default(300).describe('반경(m)');

const briefListing = (l) => ({
  listing_id: l.id, title: l.title, provider: l.provider, sigungu: l.sigungu, adong: l.adong, address: l.address, lat: l.lat, lng: l.lng,
  previous_use: l.previousUse?.kindKo || null, floor: l.floor?.value ?? l.floor?.label, area_m2: l.areaM2?.value ?? l.areaM2?.label,
  monthly_rent: l.monthlyRent?.value ?? l.monthlyRent?.label, deposit: l.deposit?.value ?? l.deposit?.label,
  status: Object.fromEntries(Object.entries(l.status || {}).map(([k, v]) => [k, v.label])),
  location_approx: !!l.locationApprox, source_url: l.provider === 'daangn_realty' ? l.sourceRef : undefined,
  has_photos: (l.photos || []).length, external_photos: l.externalPhotos?.count || 0, has_floorplan: !!l.floorplan, evidence: (l.evidence || []).map((e) => e.text), fetched_at: l.fetchedAt,
});

// ── MCP1 ────────────────────────────────────────────────────────────────────
defineServer({
  name: 'busan-listings', order: 1, title: 'MCP1 매물 탐색',
  description: '부산의 활용 가능한 상가·유휴 공간 후보를 찾는다. 공급원별로 확보한 항목과 확인하지 못한 항목을 구분해 돌려준다. 공실·임대 가능·임대 조건·현장 상태는 서로 다른 항목이며, 값이 없으면 "현장 확인 필요"다.',
  requires: () => L.providers().filter((p) => !p.ready).map((p) => ({ provider: p.name, env: p.requires, gives: p.gives })),
  tools: [
    { name: 'list_providers', title: '공급원 상태', description: '매물 공급원 목록과 연결 상태, 각 공급원이 주는 자료와 주지 못하는 자료를 돌려준다.', input: {},
      handler: async () => ({ providers: L.providers(), _summary: `공급원 ${L.providers().length}개 중 ${L.providers().filter((p) => p.ready).length}개 연결` }) },
    { name: 'refresh_listings', title: '매물 수집', description: '공급원에서 부산 매물·후보 공간을 새로 수집해 저장한다. provider: daangn_realty(임대 매물로 게시된 상가 — 면적·층·보증금·월세가 있다. sigungu 필수, 구·군당 최신 20건) | osm_unused(공개 미사용 점포 태그 — 임대 조건 없음) | partner_feed(제휴 매물 피드). 연결되지 않은 공급원은 오류와 필요한 설정을 돌려준다.',
      input: { provider: z.enum(['daangn_realty', 'osm_unused', 'partner_feed', 'onbid', 'molit_trade', 'license_closure']), sigungu: z.string().optional().describe('daangn_realty 에 필요. 예: 수영구') },
      handler: async ({ provider, sigungu }) => {
        if (provider === 'daangn_realty') { const r = await L.refreshDaangn(sigungu); return { collected: r.listings.length, district_total_on_site: r.total, fetched_at: r.fetchedAt, from_cache: r.cached, source: r.url, note: '게시 조건은 중개사가 올린 값이다. 대부분 동까지만 공개돼 지도 위치는 대략이다(location_approx). 계약 가능 여부와 정확한 건물은 현장 확인 대상.', listings: r.listings.map(briefListing), _summary: `당근 부동산 ${sigungu} 상가 월세 ${r.listings.length}건` }; }
        if (provider === 'osm_unused') { const r = await L.refreshOsmUnused(); return { collected: r.length, by_district: countBy(r, (x) => x.sigungu), _summary: `OSM 미사용 태그 ${r.length}건 수집` }; }
        if (provider === 'partner_feed') { const r = await L.refreshPartnerFeed(); return { collected: r.length, _summary: `제휴 피드 ${r.length}건 수집` }; }
        const p = L.providers().find((x) => x.id === provider);
        const { notConfigured } = await import('./registry.js');
        throw notConfigured(`${p.name} 미연결`, `${(p.requires || []).join(', ')} 설정 후 연결·검증이 필요합니다`);
      } },
    { name: 'search_listings', title: '매물 검색', description: '저장된 매물·후보 공간을 구·군 또는 좌표 반경으로 찾는다. 각 항목에 반경 300m 등록 업소 수를 붙여 준다.',
      input: { sigungu: z.string().optional().describe('예: 남구, 수영구'), near_lat: lat.optional(), near_lng: lng.optional(), radius_m: z.number().int().max(5000).optional(), limit: z.number().int().max(40).default(30) },
      handler: async (a) => {
        const list = L.searchListings({ sigungu: a.sigungu, lat: a.near_lat, lng: a.near_lng, radiusM: a.radius_m, limit: 400 }).filter((l) => l.provider !== 'test').slice(0, a.limit);
        const used = new Set(V.listVentures({ includeTest: true }).map((v) => V.getVentureRaw(v.id).plan?.listingId));
        const out = list.map((l) => { const s = C.storesAround(l.lat, l.lng, 300); return { ...briefListing(l), stores_300m: s.length, food_300m: s.filter((x) => x.l === '음식').length, already_planned: used.has(l.id) }; });
        return { count: out.length, listings: out, _summary: `매물 후보 ${out.length}건` };
      } },
    { name: 'infer_vacant_candidates', title: '공실 추정 후보', description: '상가정보에서 2층 이상에는 등록 업소가 있으나 1층 등록 업소가 없는 건물을 찾아 후보로 저장한다. 등록 누락일 수 있어 공실은 추정이며 현장 확인이 필요하다.',
      input: { lat, lng, radius_m: radius },
      handler: async (a) => { const r = L.inferRegistryGaps(a.lat, a.lng, a.radius_m); return { count: r.length, listings: r.map(briefListing), _summary: `1층 미등록 건물 ${r.length}곳` }; } },
    { name: 'get_listing', title: '매물 상세', description: '매물 한 건의 전체 자료(근거, 상태 5항목, 건물 윤곽 면적, 사진·도면 보유 여부, 로드뷰 링크)를 돌려준다.',
      input: { listing_id: z.string() },
      handler: async ({ listing_id }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음'); const { building, ...rest } = l;
        return { ...rest, building: building ? { footprint_m2: building.footprintM2, levels: building.levels, note: building.note, source: building.source } : null, roadview: L.roadviewLinks(l.lat, l.lng), _summary: l.title }; } },
    { name: 'get_area_photos', title: '주변 사진', description: '위키미디어 공용에서 매물 주변의 실제 사진(자유 라이선스)을 찾아 매물에 붙인다. 매물 내부 사진이 아니라 주변 거리 사진이다.',
      input: { listing_id: z.string(), radius_m: z.number().int().max(2000).default(500) },
      handler: async ({ listing_id, radius_m }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음');
        const photos = await L.areaPhotos(l.lat, l.lng, radius_m); l.areaPhotos = photos; L.saveListing(l);
        return { count: photos.length, photos: photos.map((p) => ({ title: p.title, license: p.license, dist_m: p.distM, taken_at: p.takenAt })), _summary: `주변 사진 ${photos.length}장` }; } },
  ],
});

const countBy = (arr, f) => { const m = {}; for (const x of arr) { const k = f(x); m[k] = (m[k] || 0) + 1; } return m; };

// ── MCP2 ────────────────────────────────────────────────────────────────────
defineServer({
  name: 'busan-commerce', order: 2, title: 'MCP2 상권 분석',
  description: '소상공인시장진흥공단 상가(상권)정보와 OpenStreetMap으로 한 지점 주변의 상권을 분석한다. 유동인구·매출 자료는 없다. 영업시간은 OSM에 기록된 점포만 안다. 메뉴는 업종 소분류로만 판단한다.',
  tools: [
    { name: 'trade_area_summary', title: '상권 요약', description: '반경 내 등록 업소 수, 업종 그룹·소분류 분포, 구이·튀김 업종 수(업종 소분류 기준)와 메뉴 미확인 수, 층 분포, 영업시간 확보 범위, 주변 시설(역·대학·주거·숙박·업무), 미사용 태그를 돌려준다.',
      input: { lat, lng, radius_m: radius },
      handler: async (a) => { const r = await C.tradeArea(a.lat, a.lng, a.radius_m); return { ...r, _summary: `반경 ${a.radius_m}m 등록 업소 ${r.totals.stores}곳(음식 ${r.totals.food}곳)` }; } },
    { name: 'find_substitutes', title: '대체 구매처 조사', description: '매물 반경에서 상호와 업종을 함께 조회한다. 같은 필요를 해결하는 다른 업종의 검색어와 확인할 상호 전체 이름도 넣는다. 예: 반찬, 슈퍼마켓, 마트, 공동구매. 같은 상호·지번은 묶는다.',
      input: { listing_id: z.string(), terms: z.array(z.string().trim().min(1)).min(1).max(12), radius_m: radius.default(500) },
      handler: async ({ listing_id, terms, radius_m = 500 }) => {
        const listing = L.getListing(listing_id);
        if (!listing) throw new Error('매물 없음');
        const rows = C.storesAround(listing.lat, listing.lng, radius_m).filter(s =>
          terms.some(term => s.name === term || [s.sub, s.m].some(field => field?.includes(term))));
        const locations = C.registeredLocations(rows);
        return { terms, radius_m, approximate_center: !!listing.locationApprox, records: rows.length, locations_count: locations.length,
          nearest: locations.slice(0, 30), source: C.registrySource(), limits: '등록 위치 기준. 현재 상품·가격·영업 여부와 배달·온라인 대안은 별도 자료가 필요합니다. 검색 결과 0건으로 공급 부족을 판단할 수 없습니다.' };
      } },
    { name: 'find_competitors', title: '비교할 업종의 등록 점포', description: '현재 검토하는 대안의 업종 소분류에 해당하는 등록 업소를 거리순으로 찾는다. 개별 점포의 상품·서비스는 해당 점포의 메뉴나 취급 품목 자료에서 확인한다.',
      input: { lat, lng, subcategories: z.array(z.string()).min(1).describe("상가정보 소분류명. 예: ['아이스크림/빙수'], ['카페'], ['빵/도넛','떡/한과']"), radius_m: z.number().int().max(1500).default(500) },
      handler: async (a) => { const r = C.competitors(a.lat, a.lng, a.subcategories, a.radius_m); return { ...r, _summary: `${a.subcategories.join('·')} ${a.radius_m}m 내 ${r.count}곳` }; } },
    { name: 'opening_hours_at', title: '시간대 영업 점포', description: '특정 요일·시각에 영업 중으로 기록된 점포 수(OSM opening_hours가 있는 점포만). 유동인구가 아니다. day: 0=월…6=일.',
      input: { lat, lng, radius_m: radius, day: z.number().int().min(0).max(6), hour: z.number().min(0).max(23.99) },
      handler: async (a) => { const osm = await C.osmFor(a.lat, a.lng, a.radius_m); const s = hoursStats(osm.pois, a.day, a.hour);
        const food = C.storesAround(a.lat, a.lng, a.radius_m).filter((x) => x.l === '음식').length;
        return { day: a.day, hour: a.hour, pois_with_hours: s.withHours, open: s.open, closed: s.closed, unparsed: s.unparsed, registered_food_stores: food,
          open_examples: s.openList.slice(0, 10).map((p) => ({ name: p.name, kind: p.kind, hours: p.hours })), osm_fetched_at: osm.fetchedAt,
          caveat: '영업시간이 기록된 점포만의 집계이며 실제 유동인구·방문객 수가 아님', _summary: `영업시간 확보 ${s.withHours}곳 중 영업 ${s.open}곳` }; } },
    { name: 'search_stores', title: '점포 검색', description: '반경 내 등록 업소를 그룹(restaurant|cafe|dessert|bar|convenience|retail|service|other)·소분류·상호로 찾는다.',
      input: { lat, lng, radius_m: radius, group: z.enum(Object.keys(GROUPS)).optional(), subcategory: z.string().optional(), name_contains: z.string().optional(), limit: z.number().int().max(60).default(25) },
      handler: async (a) => { let s = C.storesAround(a.lat, a.lng, a.radius_m);
        if (a.group) s = s.filter((x) => x.group === a.group); if (a.subcategory) s = s.filter((x) => x.sub === a.subcategory); if (a.name_contains) s = s.filter((x) => x.name.includes(a.name_contains));
        return { count: s.length, stores: s.slice(0, a.limit).map((x) => ({ name: x.name, sub: x.sub, group: x.group, floor: x.floor, d: x.d, addr: x.addr })), source: C.registrySource(), _summary: `${s.length}곳` }; } },
    { name: 'category_gaps', title: '업종 과소·과밀', description: '반경 내 업종 소분류의 입지계수(LQ = 구역 비중 ÷ 부산 전체 비중). LQ가 1보다 작으면 부산 평균보다 적게 분포한다. 수요가 있다는 뜻은 아니며 가설의 출발점이다.',
      input: { lat, lng, radius_m: radius },
      handler: async (a) => { const s = C.storesAround(a.lat, a.lng, a.radius_m); const lq = C.locationQuotients(s);
        return { stores: s.length, under: lq.filter((x) => x.busan >= 300).slice(0, 15), over: lq.slice().reverse().slice(0, 10), source: C.registrySource(), _summary: `LQ ${lq.length}개 업종` }; } },
    { name: 'dong_population', title: '행정동 인구·세대', description: '매물이 속한 행정동의 주민등록 인구, 세대 수, 1인 세대 수(행정안전부 주민등록 인구통계). 동 전체 값이며 반경 300m 안의 인구가 아니다. 생활 밀착 업종의 고객 규모를 가늠하고 손익분기 이용 횟수가 말이 되는지 따질 때 쓴다.',
      input: { listing_id: z.string() },
      handler: async ({ listing_id }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음'); const { dongPopulation, populationSource } = await import('../lib/population.js'); const p = dongPopulation(l);
        if (!p) return { available: false, source: populationSource(), _summary: '행정동 인구 자료 없음' };
        return { ...p, _summary: `${p.dong} 인구 ${p.population.toLocaleString('ko-KR')}명 · ${p.households.toLocaleString('ko-KR')}세대 · 1인 세대 ${p.onePersonShare}%` }; } },
    { name: 'district_overview', title: '구·군 개요', description: '부산 16개 구·군별 등록 업소 수, 음식점 수, 카페 수.', input: {},
      handler: async () => ({ districts: C.districtStats(), source: C.registrySource(), _summary: '16개 구·군' }) },
  ],
});

// ── MCP3 ────────────────────────────────────────────────────────────────────
// 예산·손익 수치는 서버가 다시 계산해 보여주므로 사실 목록에 글로 남기지 않는다(가안 선택에 따라 달라짐)
const BUDGET_TEXT = /^(예산|민감도)|설립비|모집액|월 손익|손익분기/;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const altSchema = z.object({
  market_evidence: z.array(z.object({
    source: z.string().trim().min(1), observed: z.string().trim().min(1), implication: z.string().trim().min(1),
    comparison: z.object({ seller: z.string().trim().min(1), offer: z.string().trim().min(1) }).optional(),
  })).default([]).describe('이 대안에서 확인한 구매행동·대체 상품·결제 규모와 관측 범위. 특정 점포에서 같은 용도의 상품을 확인한 경우에만 comparison에 점포명과 실제 상품을 쓰고, observed에 둘을 명시하고 source에 해당 점포의 상품 원문 URL을 넣는다.'),
  type_id: z.string().describe('list_business_types 의 type_id'),
  name: z.string().describe('이 사업안의 이름(상호 가제 가능)'),
  tagline: z.string().describe('한 줄 설명'),
  why_here: z.string().describe('이 장소에서 이 사업을 제안하는 이유(조회한 수치 인용)'),
  observed_facts: z.array(z.string()).describe('도구로 실제 확인한 상권·입지 사실만(수치와 기준 포함). 예산·손익 금액은 넣지 말 것 — 화면이 계산값을 직접 보여준다'),
  hypotheses: z.array(z.object({ claim: z.string(), how_to_verify: z.string() })).describe('AI의 수요 해석·가설. 확인한 사실과 섞지 말 것'),
  target_customers: z.string(), time_bands: z.array(z.string()),
  customer_logic: z.array(z.object({
    segment: z.string().describe('고객군. 예: "반경 300m 원룸·오피스텔 1인 가구"'),
    why_they_come: z.string().describe('그 사람이 다른 방법(숙소·집·배달·편의점·온라인) 대신 여기서 돈을 쓰는 이유'),
    evidence: z.string().describe('도구로 확인한 근거(수치·출처). 없으면 "확인한 자료 없음"'),
    evidence_level: z.enum(['confirmed', 'inferred', 'none']).describe('confirmed=도구 수치로 확인, inferred=시설 수 등에서 추정, none=근거 없음'),
    share_pct: z.number().min(0).max(100).describe('예상 이용 가운데 이 고객군의 비중(%)'),
  })).min(1).max(5).describe('고객군별 논리. "근처에 시설이 있다"만으로는 고객이 되지 않는다. screen_business_types 의 notCustomers 에 해당하는 사람을 넣지 말 것'),
  relation_to_area: z.string().describe('주변 상권과의 관계'),
  competition: z.string().describe('이 대안과 비교할 상품·서비스, 해당 점포에서 확인한 근거와 구매 상황의 차이. 점포별 자료가 없으면 확인 범위를 쓴다.'),
  space_and_equipment: z.string(), operations: z.string().describe('필요 인력과 운영 방식'),
  assumption_overrides: z.record(z.string(), z.number()).default({}).describe('사업 유형 기준 가정에서 바꿀 값. 키: dailyVisitors, ticket, cogsRate, openDays, areaM2, equipment, initialInventory, utilities, adsMonthly, miscMonthly'),
  assumption_reasons: z.array(z.object({ field: z.string(), reason: z.string() })).default([]).describe('바꾼 가정마다 이유'),
  risks: z.array(z.string()), to_verify: z.array(z.string()), pros: z.array(z.string()), cons: z.array(z.string()),
  interior_concepts: z.array(z.object({
    name: z.string(), tier_id: z.enum(['essential', 'standard', 'signature']), mood: z.string().describe('분위기 한 문장'),
    palette: z.object({ wall: hex, floor: hex, accent: hex, counter: hex, sign: hex }),
    materials: z.string(), signage: z.string(), lighting: z.string(), features: z.array(z.string()),
    cost_multiplier: z.number().min(0.5).max(1.8).describe('표준형 대비 인테리어 비용 배율'),
  })).min(2).max(4),
  recommended_concept_index: z.number().int().min(0).default(0),
});

defineServer({
  name: 'business-explorer', order: 3, title: 'MCP3 사업 탐색',
  description: '후보 공간에서 가능한 사업 유형을 같은 기준으로 선별하고, 여러 사업 대안을 담은 사업계획을 저장한다. 사업을 기획하는 주체는 AI이며 사람이 사업계획서를 등록하는 흐름은 없다.',
  tools: [
    { name: 'list_business_types', title: '사업 유형 목록', description: '검토 가능한 사업 유형과 경쟁 업종, 필요 설비, 운영 시간, 기준 가정(기획 가정)을 돌려준다.', input: {},
      handler: async () => ({ note: '비용·매출 기준값은 견적·현장 확인 전의 기획 가정', types: PL.ARCHETYPES.map((a) => ({ type_id: a.id, name: a.name, needs_ground_floor: a.needsGroundFloor, unmanned: !!a.unmanned,
        competitor_subs: a.competitorSubs, hours: a.hours, peak: a.peak, equipment: a.equipmentList, defaults: a.defaults })), _summary: `${PL.ARCHETYPES.length}개 유형` }) },
    { name: 'screen_business_types', title: '사업 유형 선별', description: '매물 위치에서 각 사업 유형의 수요 지수·포화 지수·적합 지수, 150/300/500m 경쟁점 수와 가장 가까운 경쟁점, 입지계수, 층 조건을 계산한다. 지수는 상대 비교용이며 매출 예측이 아니다.',
      input: { listing_id: z.string() },
      handler: async ({ listing_id }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음'); const r = await PL.screenBusinessTypes(l);
        return { ...r, _summary: `적합 상위: ${r.types.slice(0, 3).map((t) => `${t.name}(${t.fitIndex})`).join(', ')}` }; } },
    { name: 'save_business_plan', title: '사업계획 저장', description: '한 매물에 대한 사업계획(대안 3개 내외, 추천안, 인테리어 가안)을 저장하고 사업을 만든다. 금액은 저장하지 않는다 — 서버가 가정값으로 다시 계산한다. 저장 전에 venture-budget.estimate_budget 으로 각 대안의 수치를 확인하라.',
      input: {
        listing_id: z.string(), venture_name: z.string().describe('사업 이름. 예: "대연동 옛 세탁소 자리 공동창업"'), tagline: z.string(),
        site_rationale: z.string().describe('AI가 이 장소를 고른 이유'), community_benefit: z.string().describe('유휴 공간을 활용하면 지역에 어떤 도움이 되는지'),
        alternatives: z.array(altSchema).min(2).max(4), recommended_index: z.number().int().min(0).nullable().describe("투자 추천 근거가 부족하면 null. 대안은 조사 기록으로만 보존합니다."), recommendation_reason: z.string(),
        uncertainties: z.array(z.string()).describe('주요 불확실성'), stop_conditions: z.array(z.string()).describe('사업을 중단하고 환급해야 하는 조건'),
      },
      handler: async (a, ctx) => {
        const l = L.getListing(a.listing_id); if (!l) throw new Error('매물 없음');
        for (const alt of a.alternatives) if (!PL.archetype(alt.type_id)) throw new Error(`알 수 없는 type_id: ${alt.type_id}`);
        if (a.recommended_index >= a.alternatives.length) throw new Error('recommended_index 범위 오류');
        if (a.recommended_index != null && !a.alternatives[a.recommended_index].market_evidence?.length) throw new Error('추천하려면 해당 대안의 market_evidence에 확인한 원자료를 제출하세요. 근거가 없으면 recommended_index를 null로 저장하세요.');
        const allowed = ['dailyVisitors', 'ticket', 'cogsRate', 'openDays', 'areaM2', 'equipment', 'initialInventory', 'utilities', 'adsMonthly', 'miscMonthly', 'openingMisc'];
        const alts = a.alternatives.map((x, i) => {
          const overrides = Object.fromEntries(Object.entries(x.assumption_overrides || {}).filter(([k]) => allowed.includes(k)));
          const concepts = x.interior_concepts.map((c, j) => ({ id: `c${i + 1}${j + 1}`, name: c.name, tierId: c.tier_id, mood: c.mood, palette: c.palette, materials: c.materials, signage: c.signage, lighting: c.lighting, features: c.features, costMultiplier: c.cost_multiplier }));
          return { id: `alt${i + 1}`, typeId: x.type_id, name: x.name, tagline: x.tagline, whyHere: x.why_here, observedFacts: x.observed_facts.filter((t) => !BUDGET_TEXT.test(t)), hypotheses: x.hypotheses.map((h) => ({ claim: h.claim, howToVerify: h.how_to_verify })),
            marketEvidence: x.market_evidence || [], targetCustomers: x.target_customers, timeBands: x.time_bands, customerLogic: x.customer_logic.map((c) => ({ segment: c.segment, why: c.why_they_come, evidence: c.evidence, level: c.evidence_level, sharePct: c.share_pct })), relationToArea: x.relation_to_area, competition: x.competition, spaceAndEquipment: x.space_and_equipment, operations: x.operations,
            overrides, assumptionReasons: x.assumption_reasons, risks: x.risks, toVerify: x.to_verify, pros: x.pros, cons: x.cons,
            concepts, recommendedConceptId: concepts[Math.min(x.recommended_concept_index, concepts.length - 1)].id };
        });
        let vid = ctx.ventureId || V.listVentures().find((v) => V.getVentureRaw(v.id).plan?.listingId === l.id)?.id;
        if (!vid) vid = V.createVenture({ listing: l, name: a.venture_name });
        const plan = { listingId: l.id, ventureName: a.venture_name, tagline: a.tagline, siteRationale: a.site_rationale, communityBenefit: a.community_benefit,
          alternatives: alts, recommendedId: alts[a.recommended_index]?.id || null, recommendationReason: a.recommendation_reason, uncertainties: a.uncertainties, stopConditions: a.stop_conditions,
          analysisRadiusM: 300, author: 'AI' };
        const prev = V.getVentureRaw(vid)?.plan;
        if (prev?.alternatives && prev.listingId !== l.id) throw new Error('이미 기획한 사업의 매물을 바꿀 수 없습니다. 같은 listing_id 로 저장하십시오.');
        if (prev?.reviewHistory?.length) plan.reviewHistory = prev.reviewHistory; // 검증 이력은 고친 계획에도 이어 붙인다
        const version = V.savePlan(vid, plan, prev?.review && prev.review.overall !== 'pass' ? '검증 AI 지적 반영' : 'AI 사업계획 작성');
        const view = V.ventureView(vid);
        return { venture_id: vid, plan_version: version,
          computed: view.plan.alternatives.map((x) => ({ id: x.id, name: x.name, setup: x.calc.setup, initial_opex: x.calc.opex, reserve_30pct: x.calc.reserve, funding_target: x.calc.target, monthly_profit: x.calc.profit, bep_daily_visitors: x.calc.bepDailyVisitors })),
          _summary: `사업계획 v${version} 저장: ${a.venture_name}` };
      } },
  ],
});

// ── MCP4 ────────────────────────────────────────────────────────────────────
const overridesIn = z.record(z.string(), z.number()).default({}).describe('바꿀 가정값. 키: dailyVisitors, ticket, cogsRate, openDays, areaM2, monthlyRent, deposit, equipment, initialInventory, utilities, adsMonthly, miscMonthly, staffCount(상주 인력 수, 0이면 무인)');
defineServer({
  name: 'venture-budget', order: 4, title: 'MCP4 투자 예산',
  description: '사업 대안의 설립비·초기 운영자금·30% 예비비·모집 목표와 월 손익·손익분기를 계산한다. 목표 모집액 = (예상 설립비 + 초기 운영자금) × 1.30. 화면·발표·질의응답이 모두 이 계산을 쓴다.',
  tools: [
    { name: 'estimate_budget', title: '예산 산정', description: '매물과 사업 유형으로 예산과 월 손익을 계산한다. 매물에 임대 조건·면적이 없으면 기획 가정을 쓰고 어느 항목이 가정인지 표시한다.',
      input: { listing_id: z.string(), type_id: z.string(), overrides: overridesIn, interior_multiplier: z.number().min(0.5).max(1.8).default(1) },
      handler: async (a) => { const l = L.getListing(a.listing_id); if (!l) throw new Error('매물 없음'); const b = PL.budget(l, a.type_id, a.overrides, a.interior_multiplier);
        return { type: PL.archetype(a.type_id).name, formula: b.formula, assumptions: b.assumptions, assumption_source: b.flags, source_labels: b.labels, rent_note: b.rentNote,
          setup_items: b.calc.setupItems, setup: b.calc.setup, opex_items: b.calc.opexItems, initial_opex: b.calc.opex, base: b.calc.base, reserve_30pct: b.calc.reserve, funding_target: b.calc.target,
          monthly: { revenue: b.calc.revenue, cogs: b.calc.cogs, card_fee: b.calc.fee, fixed_items: b.calc.fixedItems, fixed: b.calc.fixed, profit: b.calc.profit },
          bep: { monthly_revenue: b.calc.bepRevenue, daily_visitors: b.calc.bepDailyVisitors, safety_margin_pct: b.calc.safety }, payback_months: b.calc.paybackMonths,
          _summary: `${PL.archetype(a.type_id).name}: 목표 ${Math.round(b.calc.target / 10000).toLocaleString()}만원, 월손익 ${Math.round(b.calc.profit / 10000).toLocaleString()}만원` }; } },
    { name: 'sensitivity', title: '민감도', description: '가정값 하나를 여러 값으로 바꿨을 때 월 손익·손익분기 결제 건수·모집 목표가 어떻게 달라지는지 계산한다.',
      input: { listing_id: z.string(), type_id: z.string(), overrides: overridesIn, field: z.enum(['dailyVisitors', 'ticket', 'monthlyRent', 'cogsRate', 'staffCount', 'areaM2']), values: z.array(z.number()).min(2).max(9) },
      handler: async (a) => { const l = L.getListing(a.listing_id); if (!l) throw new Error('매물 없음'); const { a: as } = PL.assumptionsFor(l, a.type_id, a.overrides);
        return { field: a.field, base_value: a.field === 'staffCount' ? as.staff.reduce((s, x) => s + x.count, 0) : as[a.field], rows: PL.sensitivity(as, a.field, a.values), _summary: `${a.field} ${a.values.length}개 값` }; } },
  ],
});

// ── MCP5 ────────────────────────────────────────────────────────────────────
defineServer({
  name: 'interior-studio', order: 5, title: 'MCP5 인테리어 가안',
  description: '사업 유형과 면적에 맞는 인테리어 가안(실속형·표준형·시그니처형)의 사양과 공종별 견적을 만든다. 단가는 업체 견적 전의 기획 가정이다. 가안은 디지털 트윈의 매장 3D와 콘셉트 이미지로 표시된다.',
  requires: () => [{ provider: '현장 사진의 인테리어 편집', env: ['IMAGE_PROVIDER=openai + OPENAI_API_KEY'], gives: '원본과 가안의 3D 렌더로 예상 이미지를 생성. 담당자가 제작한 이미지도 등록 가능' }],
  tools: [
    { name: 'list_interior_tiers', title: '가안 등급', description: '세 등급의 사양(바닥·벽·천장·파사드·가구), 비용 배율, 공종별 견적을 돌려준다.',
      input: { type_id: z.string(), area_m2: z.number().min(6).max(600) },
      handler: async (a) => ({ tiers: PL.listInteriorTiers(a.type_id, a.area_m2), _summary: '3개 등급 견적' }) },
    { name: 'quote_interior', title: '가안 견적', description: '비용 배율을 지정해 공종별 인테리어 견적을 계산한다.',
      input: { type_id: z.string(), area_m2: z.number().min(6).max(600), cost_multiplier: z.number().min(0.5).max(1.8), tier_id: z.enum(['essential', 'standard', 'signature']).optional() },
      handler: async (a) => { const r = PL.interiorQuote(a.type_id, a.area_m2, a.cost_multiplier, a.tier_id); return { ...r, _summary: `${r.tierName} ${Math.round(r.total / 10000).toLocaleString()}만원` }; } },
    { name: 'get_space', title: '공간 자료', description: '매물의 공간 자료(도면·실측·사진 보유 여부와 치수)를 돌려준다. 도면이 없으면 면적 가정으로 만든 직사각형 공간을 쓴다.',
      input: { listing_id: z.string() },
      handler: async ({ listing_id }) => { const l = L.getListing(listing_id); if (!l) throw new Error('매물 없음');
        return { has_floorplan: !!l.floorplan, floorplan_source: l.floorplan?.source || null, floorplan_verified: !!l.floorplan?.verified, rooms: l.floorplan?.rooms?.map((r) => ({ name: r.name, area_m2: r.areaM2 })) || null,
          area_m2: l.areaM2?.value ?? null, photos: (l.photos || []).length, building_footprint_m2: l.building?.footprintM2 ?? null,
          note: l.floorplan ? '도면 기반 3D 구조 사용' : '도면 미확보 — 면적 가정의 직사각형 공간으로 표시(현장 실측 필요)', _summary: l.floorplan ? '도면 있음' : '도면 없음' }; } },
  ],
});
