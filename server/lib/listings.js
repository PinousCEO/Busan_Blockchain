// 매물·후보 공간(MCP1의 구현부)
// 공급원(provider)마다 "확보한 것"과 "확인하지 못한 것"을 분리해 기록한다.
import { q, now, J, P, uid } from '../db.js';
import { config } from '../config.js';
import { haversine, bboxAround, ringAreaM2, pointInRing } from '../geo.js';
import { busanUnused, buildingsAround, OSM_SOURCE } from '../data/osm.js';
import { storesAround, registrySource } from './commerce.js';
import { notConfigured } from '../mcp/registry.js';
import { daangnEnabled, fetchDistrict as daangnDistrict } from './sources/daangn.js';

export const NEEDS_FIELD = '현장 확인 필요';

// 공급원 목록과 연결 상태
export function providers() {
  return [
    { id: 'osm_unused', name: 'OpenStreetMap 미사용 점포 태그', ready: true, kind: '공개 자료',
      gives: '현장 조사자가 disused/vacant로 기록한 점포 위치·이전 업종·확인일', lacks: '현재 공실 여부, 임대 조건, 면적, 사진' },
    { id: 'registry_gap', name: '상가정보 1층 미등록 건물 추정', ready: true, kind: '공개 자료 기반 추정',
      gives: '상층부에는 등록 업소가 있으나 1층 등록 업소가 없는 상가 건물', lacks: '실제 공실 여부(추정일 뿐), 임대 조건, 면적, 사진' },
    { id: 'field', name: '현장 담당·중개사 등록 자료', ready: true, kind: '직접 수집',
      gives: '사진, 도면(2D), 임대료·보증금·면적, 계약 가능 여부', lacks: '등록 전에는 없음' },
    { id: 'daangn_realty', name: '당근 부동산 공개 매물(상가 월세)', ready: daangnEnabled(), kind: '공개 웹 페이지(시연용)', requires: ['DAANGN_REALTY=on'],
      gives: '임대 매물로 게시된 상가의 동, 대략의 위치, 전용면적, 층, 보증금, 월세, 사진 장수와 원문 링크. 구·군당 최신 20건', lacks: '정확한 지번(대부분 동까지만 공개), 사진 파일(원문 링크만), 계약 가능 여부 확인. 이용약관상 자동 수집 허용 여부를 확인하지 못해 상용 서비스 전 제휴 필요' },
    { id: 'partner_feed', name: '제휴 매물 피드(JSON)', ready: !!config.listingsEndpoint, kind: '외부 연동',
      requires: ['LISTINGS_ENDPOINT', 'LISTINGS_TOKEN(선택)'], gives: '중개 플랫폼·중개사 제휴 매물(임대 조건·사진·도면)', lacks: '연결 전' },
    { id: 'onbid', name: '캠코 온비드 공매·임대 물건', ready: false, kind: '공공 API',
      requires: ['DATA_GO_KR_SERVICE_KEY'], gives: '공공 보유 상가의 임대(대부)·매각 물건, 감정가, 사진', lacks: '키 발급 후 엔드포인트 연결·검증 필요' },
    { id: 'molit_trade', name: '국토교통부 상업업무용 실거래가', ready: false, kind: '공공 API',
      requires: ['DATA_GO_KR_SERVICE_KEY'], gives: '인근 상가 실거래 가격(시세 근거)', lacks: '키 발급 후 연결·검증 필요' },
    { id: 'license_closure', name: '지방행정 인허가(폐업일자)', ready: false, kind: '공공 API',
      requires: ['DATA_GO_KR_SERVICE_KEY'], gives: '같은 주소의 폐업일·영업장 면적 → 장기 미사용 기간 확인', lacks: '키 발급 후 연결·검증 필요' },
  ];
}

const rowToListing = (r) => r && ({ id: r.id, provider: r.provider, sourceRef: r.source_ref, title: r.title, sigungu: r.sigungu, adong: r.adong,
  address: r.address, lat: r.lat, lng: r.lng, fetchedAt: r.fetched_at, updatedAt: r.updated_at, ...P(r.data, {}) });

export function getListing(id) { return rowToListing(q.get('SELECT * FROM listings WHERE id=?', id)); }

export function saveListing(l) {
  const { id, provider, sourceRef, title, sigungu, adong, address, lat, lng, fetchedAt, updatedAt, ...data } = l;
  q.run(`INSERT INTO listings(id,provider,source_ref,title,sigungu,adong,address,lat,lng,data,fetched_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, sigungu=excluded.sigungu, adong=excluded.adong, address=excluded.address, lat=excluded.lat, lng=excluded.lng,
      data=excluded.data, updated_at=excluded.updated_at`,
    id, provider, sourceRef || null, title, sigungu || null, adong || null, address || null, lat, lng, J(data), fetchedAt || now(), now());
  return getListing(id);
}

export function searchListings({ sigungu, lat, lng, radiusM, provider, limit = 30 } = {}) {
  let rows = q.all('SELECT * FROM listings').map(rowToListing);
  if (sigungu) rows = rows.filter((l) => l.sigungu === sigungu);
  if (provider) rows = rows.filter((l) => l.provider === provider);
  if (lat && lng && radiusM) rows = rows.filter((l) => haversine(lat, lng, l.lat, l.lng) <= radiusM);
  return rows.slice(0, limit);
}

// 좌표의 실제 주소: 가장 가까운 상가정보 등록 주소(±35m)
function nearestAddress(lat, lng) {
  const near = storesAround(lat, lng, 35);
  if (!near.length) return null;
  const s = near[0];
  const row = q.get('SELECT sigungu, adong, road_addr, jibun_addr, bldg_no, bldg_name FROM stores WHERE id=?', s.id);
  return { ...row, distM: s.d };
}

function baseStatus() {
  return {
    vacancy: { state: 'unverified', label: '미확인', basis: '' },         // 공실 여부
    leasable: { state: 'needs_field', label: NEEDS_FIELD, basis: '임대 가능 여부를 확인한 자료 없음' }, // 현재 임대 가능 여부
    terms: { state: 'not_obtained', label: NEEDS_FIELD, basis: '임대료·보증금·면적 자료 미확보' },       // 임대 조건
    condition: { state: 'needs_field', label: NEEDS_FIELD, basis: '시설 상태 자료 없음' },             // 현장 상태
    longUnused: { state: 'unknown', label: '확인 자료 없음', basis: '' },                             // 장기 미사용 여부
  };
}

function attachBuilding(l, b) {
  let hit = b.buildings.find((x) => pointInRing(l.lng, l.lat, x.ring));
  if (!hit && b.buildings.length) {
    const near = b.buildings.map((x) => ({ x, d: Math.min(...x.ring.map(([lng, lat]) => haversine(l.lat, l.lng, lat, lng))) })).sort((a, c) => a.d - c.d)[0];
    hit = near.d < 15 ? near.x : null;
  }
  if (hit) l.building = { osmId: hit.id, footprintM2: Math.round(ringAreaM2(hit.ring)), levels: hit.levels, ring: hit.ring, source: OSM_SOURCE.title, fetchedAt: b.fetchedAt,
    note: '건물 전체 바닥면적(OSM 윤곽 계산값). 점포 전용면적이 아님.' };
  return l;
}
// 건물 윤곽은 한 번의 조회로 모아서 붙인다(실패해도 매물 수집은 계속)
async function enrichBuildings(list) {
  if (!list.length) return list;
  try { const b = await buildingsAround(list.map((l) => ({ lat: l.lat, lng: l.lng })), 30); for (const l of list) attachBuilding(l, b); } catch { /* 윤곽 없이 진행 */ }
  return list;
}

/** OSM 미사용 태그 → 매물 후보 */
export async function refreshOsmUnused() {
  const u = await busanUnused();
  const reg = registrySource();
  const out = [];
  for (const it of u.items) {
    const addr = nearestAddress(it.lat, it.lng);
    if (!addr) continue; // 상권 밖(등록 업소 없음)
    const sameBldg = storesAround(it.lat, it.lng, 20);
    const firstFloor = sameBldg.filter((s) => s.floor === '1' || s.floor === '');
    const wasKo = WAS_KO[it.was] || it.was || '점포';
    const l = {
      id: 'L-osm-' + it.id, provider: 'osm_unused', sourceRef: `https://www.openstreetmap.org/${it.id[0] === 'n' ? 'node' : it.id[0] === 'w' ? 'way' : 'relation'}/${it.id.slice(1)}`,
      title: `${addr.adong} ${it.name ? `옛 ${it.name}` : `옛 ${wasKo}`} 자리`, sigungu: addr.sigungu, adong: addr.adong,
      address: addr.road_addr || addr.jibun_addr, addressBasis: `가장 가까운 상가정보 등록 주소(${addr.distM}m)`, lat: it.lat, lng: it.lng, fetchedAt: u.fetchedAt,
      previousUse: { name: it.name, kind: it.was, kindKo: wasKo },
      floor: { value: null, label: NEEDS_FIELD },
      areaM2: { value: null, label: NEEDS_FIELD },
      deposit: { value: null, label: NEEDS_FIELD },
      monthlyRent: { value: null, label: NEEDS_FIELD },
      photos: [], floorplan: null,
      status: baseStatus(),
      evidence: [
        { kind: 'osm_tag', text: `OpenStreetMap에 '${it.tagKey}=${it.was || 'vacant'}'로 기록됨${it.checkDate ? ` (현장 확인일 ${it.checkDate})` : ' (확인일 기록 없음)'}`,
          source: OSM_SOURCE.title, url: null, date: it.checkDate || null, fetchedAt: u.fetchedAt },
        { kind: 'registry_cross', text: firstFloor.length
            ? `상가정보(${reg?.baseDate} 기준) 반경 20m 안에 1층·층 미기재 등록 업소 ${firstFloor.length}곳: ${firstFloor.slice(0, 4).map((s) => `${s.name}(${s.sub})`).join(', ')} — 같은 건물에 다른 점포가 있거나 이미 재입점했을 수 있음`
            : `상가정보(${reg?.baseDate} 기준) 반경 20m 안에 1층 등록 업소 없음`,
          source: reg?.title, date: reg?.baseDate, fetchedAt: reg?.fetchedAt },
      ],
    };
    l.status.vacancy = { state: 'unverified', label: '미확인 · ' + NEEDS_FIELD, basis: `OSM 미사용 태그${it.checkDate ? `(${it.checkDate} 확인)` : ''}는 현재 상태를 보장하지 않음` };
    if (it.checkDate) l.status.longUnused = { state: 'evidence', label: `${it.checkDate} 당시 미사용 기록`, basis: 'OSM check_date', since: it.checkDate };
    out.push(l);
  }
  await enrichBuildings(out);
  for (let i = 0; i < out.length; i++) out[i] = saveListing(out[i]);
  q.run(`INSERT OR REPLACE INTO datasets VALUES (?,?,?,?,?,?,?,?,?)`, 'osm_unused', 'OpenStreetMap 미사용 점포 태그(부산)', 'OpenStreetMap contributors', OSM_SOURCE.url, OSM_SOURCE.license, u.osmBase, u.fetchedAt, out.length,
    '현장 조사자가 남긴 태그. 현재 공실·임대 가능 여부를 보장하지 않음.');
  return out;
}

const WAS_KO = { supermarket: '슈퍼마켓', laundry: '세탁소', bakery: '제과점', restaurant: '음식점', bar: '주점', bank: '은행', cafe: '카페', convenience: '편의점',
  arts_centre: '갤러리', community_centre: '커뮤니티 공간', marketplace: '상가', department_store: '대형마트', conference_hall: '회의시설', clothes: '의류점', hairdresser: '미용실' };

/** 상가정보 기반 추정: 상층부 등록 업소는 있으나 1층 등록 업소가 없는 건물 */
export function inferRegistryGaps(lat, lng, r = 300, limit = 6) {
  const reg = registrySource();
  const stores = storesAround(lat, lng, r);
  const byB = new Map();
  for (const s of stores) { if (!s.bldg) continue; (byB.get(s.bldg) || byB.set(s.bldg, []).get(s.bldg)).push(s); }
  const out = [];
  for (const [bldg, list] of byB) {
    const upper = list.filter((s) => /^\d+$/.test(s.floor) && +s.floor >= 2);
    const first = list.filter((s) => s.floor === '1');
    const blank = list.filter((s) => !s.floor);
    if (upper.length >= 2 && first.length === 0 && blank.length === 0) out.push({ bldg, list, upper });
  }
  out.sort((a, b) => a.list[0].d - b.list[0].d);
  return out.slice(0, limit).map(({ bldg, list, upper }) => {
    const s = list[0];
    const row = q.get('SELECT sigungu, adong, road_addr, bldg_name FROM stores WHERE id=?', s.id);
    const l = {
      id: 'L-reg-' + bldg.slice(-12), provider: 'registry_gap', sourceRef: reg?.url, title: `${row.adong} ${row.bldg_name || row.road_addr.split(' ').slice(-2).join(' ')} 1층`,
      sigungu: row.sigungu, adong: row.adong, address: row.road_addr, addressBasis: '상가정보 등록 주소', lat: s.lat, lng: s.lng, fetchedAt: reg?.fetchedAt,
      previousUse: null, floor: { value: 1, label: '1층(추정 대상)' },
      areaM2: { value: null, label: NEEDS_FIELD }, deposit: { value: null, label: NEEDS_FIELD }, monthlyRent: { value: null, label: NEEDS_FIELD },
      photos: [], floorplan: null, status: baseStatus(),
      evidence: [{ kind: 'registry_inference', source: reg?.title, date: reg?.baseDate, fetchedAt: reg?.fetchedAt,
        text: `상가정보(${reg?.baseDate} 기준)에서 이 건물 2층 이상에 ${upper.length}곳(${upper.slice(0, 3).map((x) => `${x.floor}층 ${x.name}`).join(', ')})이 등록돼 있으나 1층 등록 업소가 없음 — 등록 누락일 수 있어 공실은 추정` }],
    };
    l.status.vacancy = { state: 'inferred', label: '추정 · ' + NEEDS_FIELD, basis: '1층 등록 업소 없음(등록 누락 가능)' };
    return saveListing(l);
  });
}

/** 당근 부동산 공개 매물 페이지 — 구·군당 상가 월세 최신 20건. DAANGN_REALTY=on 일 때만. */
export async function refreshDaangn(sigungu, { force = false } = {}) {
  if (!daangnEnabled()) throw notConfigured('당근 부동산 매물 읽기가 꺼져 있습니다', '.env 에 DAANGN_REALTY=on 을 넣으면 공개 매물 페이지(상가 월세)를 구·군당 20건씩 읽습니다. 이용약관 확인·제휴 전에는 시연 용도로만 쓰십시오.');
  if (!sigungu) throw new Error('sigungu(구·군 이름)가 필요합니다');
  const res = await daangnDistrict(sigungu, { force });
  const man = (v) => `${Math.round(v / 10000).toLocaleString('ko-KR')}만원`;
  const day = res.fetchedAt.slice(0, 10);
  const out = [];
  for (const it of res.items) {
    const addr = nearestAddress(it.lat, it.lng) || q.get('SELECT sigungu, adong FROM stores WHERE sigungu=? ORDER BY ((lat-?)*(lat-?)+(lng-?)*(lng-?)) LIMIT 1', sigungu, it.lat, it.lat, it.lng, it.lng);
    const src = { source: '당근 부동산 매물 페이지', at: res.fetchedAt };
    const floorLabel = it.floor == null ? null : `${it.floor < 0 ? '지하 ' + -it.floor : it.floor}층${it.topFloor ? ` / 총 ${it.topFloor}층` : ''}`;
    const l = {
      id: 'L-dg-' + it.id, provider: 'daangn_realty', sourceRef: it.url,
      title: `${it.dong} ${it.buildingName ? it.buildingName + ' ' : ''}상가 ${floorLabel ? floorLabel.split(' /')[0] + ' ' : ''}${it.areaM2 ? it.areaM2 + '㎡' : ''}`.trim(),
      sigungu: addr?.sigungu || sigungu, adong: addr?.adong || it.dong, legalDong: it.dong,
      address: `부산광역시 ${addr?.sigungu || sigungu} ${it.dong}${it.buildingName ? ' ' + it.buildingName : ''}`,
      addressBasis: it.hideAddress ? '동까지만 공개된 매물 — 지도 위치는 대략이며 정확한 건물은 현장 확인 필요' : '매물 페이지에 공개된 위치',
      locationApprox: !!it.hideAddress, lat: it.lat, lng: it.lng, fetchedAt: res.fetchedAt, previousUse: null,
      floor: it.floor != null ? { value: it.floor, label: floorLabel, ...src } : { value: null, label: NEEDS_FIELD },
      areaM2: it.areaM2 ? { value: it.areaM2, ...src } : { value: null, label: NEEDS_FIELD },
      deposit: { value: it.deposit, ...src }, monthlyRent: { value: it.monthlyRent, ...src },
      photos: [], externalPhotos: it.photoCount ? { count: it.photoCount, url: it.url, note: '사진은 원문 페이지에서 확인(파일을 가져오지 않음)' } : null,
      floorplan: null, status: baseStatus(),
      evidence: [{ kind: 'listing', source: '당근 부동산', url: it.url, date: day, fetchedAt: res.fetchedAt,
        text: `당근 부동산에 상가 월세 매물로 게시됨 — 보증금 ${man(it.deposit)} / 월 ${man(it.monthlyRent)}${it.areaM2 ? `, 전용 ${it.areaM2}㎡` : ''}${floorLabel ? `, ${floorLabel}` : ''}${it.photoCount ? `, 사진 ${it.photoCount}장` : ''} (${day} 조회)` }],
    };
    const keep = getListing(l.id); // 현장 담당이 확인한 값은 덮어쓰지 않는다
    if (keep?.status?.terms?.state === 'field') { l.deposit = keep.deposit; l.monthlyRent = keep.monthlyRent; l.areaM2 = keep.areaM2; l.floor = keep.floor; l.status = keep.status; l.photos = keep.photos; l.floorplan = keep.floorplan; l.evidence = [...l.evidence, ...(keep.evidence || []).filter((e) => e.kind === 'field')]; }
    else {
      l.status.vacancy = { state: 'listed', label: '임대 매물 게시(현장 재확인 필요)', basis: '매물 게시는 공실을 보장하지 않음' };
      l.status.leasable = { state: 'listed', label: '매물 게시 중', basis: `당근 부동산 ${day} 조회` };
      l.status.terms = { state: 'listed', label: '매물 게시 조건', basis: '중개사가 올린 값 — 계약 전 확인 필요' };
    }
    if (keep?.areaPhotos) l.areaPhotos = keep.areaPhotos;
    out.push(l);
  }
  await enrichBuildings(out.filter((l) => !l.locationApprox)).catch(() => {}); // 위치가 대략인 매물에는 건물을 붙이지 않는다
  return { listings: out.map(saveListing), total: res.total, cached: !!res.cached, fetchedAt: res.fetchedAt, url: res.url, robots: res.robots };
}

/** 제휴 매물 피드(JSON 배열) — LISTINGS_ENDPOINT 설정 시 */
export async function refreshPartnerFeed() {
  if (!config.listingsEndpoint) throw notConfigured('제휴 매물 피드가 연결되지 않았습니다', 'LISTINGS_ENDPOINT(필수)·LISTINGS_TOKEN(선택) 환경변수를 설정하세요. 형식은 docs/INTEGRATIONS.md 의 매물 피드 스키마를 따릅니다.');
  const r = await fetch(config.listingsEndpoint, { headers: config.listingsToken ? { authorization: `Bearer ${config.listingsToken}` } : {}, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`매물 피드 응답 오류 ${r.status}`);
  const items = await r.json();
  const fetchedAt = now();
  const out = [];
  for (const it of Array.isArray(items) ? items : items.listings || []) {
    if (!it.lat || !it.lng) continue;
    const addr = nearestAddress(it.lat, it.lng);
    const l = {
      id: 'L-feed-' + String(it.id), provider: 'partner_feed', sourceRef: it.url || config.listingsEndpoint, title: it.title || it.address,
      sigungu: it.sigungu || addr?.sigungu, adong: it.adong || addr?.adong, address: it.address, addressBasis: '제휴 피드 제공 주소', lat: it.lat, lng: it.lng, fetchedAt,
      previousUse: it.previousUse ? { name: it.previousUse, kindKo: it.previousUse } : null,
      floor: it.floor != null ? { value: it.floor, label: `${it.floor}층`, source: '제휴 피드' } : { value: null, label: NEEDS_FIELD },
      areaM2: it.areaM2 ? { value: it.areaM2, source: '제휴 피드' } : { value: null, label: NEEDS_FIELD },
      deposit: it.deposit != null ? { value: it.deposit, source: '제휴 피드' } : { value: null, label: NEEDS_FIELD },
      monthlyRent: it.monthlyRent != null ? { value: it.monthlyRent, source: '제휴 피드' } : { value: null, label: NEEDS_FIELD },
      photos: (it.photos || []).map((p) => (typeof p === 'string' ? { url: p, kind: 'interior', source: '제휴 피드' } : p)),
      floorplan: it.floorplan || null, status: baseStatus(),
      evidence: [{ kind: 'listing', text: `제휴 매물 피드에 임대 매물로 게시됨${it.listedAt ? ` (게시일 ${it.listedAt})` : ''}`, source: '제휴 매물 피드', url: it.url || null, date: it.listedAt || null, fetchedAt }],
    };
    l.status.vacancy = { state: 'listed', label: '매물 게시(현장 재확인 필요)', basis: '매물 게시는 공실을 보장하지 않음' };
    l.status.leasable = { state: 'listed', label: '매물 게시 중', basis: `피드 수집 ${fetchedAt.slice(0, 10)}` };
    if (it.monthlyRent != null) l.status.terms = { state: 'listed', label: '매물 게시 조건', basis: '계약 전 현장 확인 필요' };
    if (it.vacantSince) l.status.longUnused = { state: 'evidence', label: `${it.vacantSince}부터 공실(피드 기재)`, since: it.vacantSince, basis: '제휴 피드' };
    out.push(l);
  }
  await enrichBuildings(out);
  return out.map(saveListing);
}

/** 현장 담당·중개사가 확인한 자료를 매물에 반영 */
export function applyFieldData(id, patch, by = '현장 담당') {
  const l = getListing(id);
  if (!l) throw new Error('매물을 찾을 수 없습니다');
  const at = now();
  const src = { source: `${by} 등록`, at };
  if (patch.areaM2 != null) l.areaM2 = { value: Number(patch.areaM2), ...src };
  if (patch.floor != null) l.floor = { value: Number(patch.floor), label: `${patch.floor}층`, ...src };
  if (patch.deposit != null) l.deposit = { value: Number(patch.deposit), ...src };
  if (patch.monthlyRent != null) l.monthlyRent = { value: Number(patch.monthlyRent), ...src };
  if (patch.deposit != null || patch.monthlyRent != null) l.status.terms = { state: 'field', label: '현장 확인 조건', basis: `${by} ${at.slice(0, 10)}` };
  if (patch.vacant != null) l.status.vacancy = patch.vacant
    ? { state: 'confirmed_vacant', label: '공실 확인', basis: `${by} ${at.slice(0, 10)}` }
    : { state: 'occupied', label: '사용 중 확인', basis: `${by} ${at.slice(0, 10)}` };
  if (patch.leasable != null) l.status.leasable = patch.leasable
    ? { state: 'confirmed', label: '임대 가능 확인', basis: `${by} ${at.slice(0, 10)}` }
    : { state: 'unavailable', label: '임대 불가 확인', basis: `${by} ${at.slice(0, 10)}` };
  if (patch.condition) l.status.condition = { state: 'field', label: patch.condition, basis: `${by} ${at.slice(0, 10)}` };
  if (patch.photos?.length) l.photos = [...(l.photos || []), ...patch.photos.map((p) => ({ ...p, source: p.source || `${by} 등록`, addedAt: at }))];
  if (patch.floorplan) l.floorplan = { ...patch.floorplan, addedAt: at, source: patch.floorplan.source || `${by} 등록` };
  if (patch.space) l.space = patch.space;
  l.evidence = [...(l.evidence || []), { kind: 'field', text: patch.note || `${by}가 현장 자료를 등록함`, source: `${by} 등록`, date: at.slice(0, 10), fetchedAt: at }];
  return saveListing(l);
}

/** 위키미디어 공용 — 주변 실사진(라이선스 표기). 매물 내부 사진이 아니다. */
export async function areaPhotos(lat, lng, radiusM = 400, limit = 8) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=${Math.min(radiusM, 10000)}&ggsnamespace=6&ggslimit=${limit * 2}&prop=imageinfo|coordinates&iiprop=url|extmetadata|mime&iiurlwidth=960`;
  const r = await fetch(url, { headers: { 'user-agent': config.userAgent }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('위키미디어 공용 응답 오류 ' + r.status);
  const j = await r.json();
  const pages = Object.values(j.query?.pages || {});
  const ok = /^(cc0|cc[ -]by|public domain|pd)/i;
  return pages.map((p) => {
    const ii = p.imageinfo?.[0]; const m = ii?.extmetadata || {};
    const c = p.coordinates?.[0];
    return ii && /^image\/(jpeg|png)/.test(ii.mime) && {
      url: ii.thumburl || ii.url, full: ii.url, page: ii.descriptionurl, title: p.title.replace(/^File:/, ''),
      license: m.LicenseShortName?.value || '', author: (m.Artist?.value || '').replace(/<[^>]+>/g, '').slice(0, 80),
      takenAt: (m.DateTimeOriginal?.value || '').replace(/<[^>]+>/g, '').slice(0, 10) || null,
      lat: c?.lat, lng: c?.lon, distM: c ? Math.round(haversine(lat, lng, c.lat, c.lon)) : null, kind: 'area', source: 'Wikimedia Commons',
    };
  }).filter((x) => x && ok.test(x.license)).sort((a, b) => (a.distM ?? 1e9) - (b.distM ?? 1e9)).slice(0, limit);
}

export const roadviewLinks = (lat, lng) => ({
  kakao: `https://map.kakao.com/link/roadview/${lat},${lng}`,
  kakaoMap: `https://map.kakao.com/link/map/${lat},${lng}`,
  naver: `https://map.naver.com/p?c=${lng},${lat},18,0,0,0,dh`,
  google: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`,
});
