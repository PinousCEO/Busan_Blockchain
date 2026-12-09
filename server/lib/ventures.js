// 사업(벤처) 저장소 — 계획은 가정값만 저장하고, 금액은 항상 shared/model.js 로 다시 계산한다.
import { dongPopulation } from './population.js';
import { q, now, J, P, uid, tx } from '../db.js';
import { compute, RESERVE_RATE, won } from '../../shared/model.js';
import { archetype, VENTURE_STATUS } from '../../shared/catalog.js';
import { getListing, saveListing as saveListingRaw } from './listings.js';
import { assumptionsFor, interiorQuote, demandScenarios } from './planning.js';
import { pilotSummary, recordPilotNotice } from './pilot.js';
import { emit } from '../tasks.js';

// 기획 AI가 사업명 끝에 붙인 진행 메모("(추천 보류)", "검토", "(재검토)")는 화면 이름에서 뺀다
export const displayName = (name) => String(name || '')
  .replace(/\s*\((?:추천\s*)?(?:보류|재검토|검토)[^)]*\)/g, '')
  .replace(/\s*[—–-]\s*(?:추천\s*)?보류.*$/, '')
  .replace(/\s*(?:업종\s*|활용\s*)?(?:재검토|검토)(?:\s*기록)?$/, '')
  .replace(/(상가(?:\([^)]*\))?)$/, '$1 공동창업')
  .trim();
const row = (r) => r && ({ id: r.id, zoneId: r.zone_id, name: displayName(r.name), status: r.status, lat: r.lat, lng: r.lng, sigungu: r.sigungu,
  plan: P(r.plan), planVersion: r.plan_version, irVersion: r.ir_version, funding: P(r.funding, {}), chain: P(r.chain, null), createdAt: r.created_at, updatedAt: r.updated_at });

export function getVentureRaw(id) { return row(q.get('SELECT * FROM ventures WHERE id=?', id)); }

export function calcAlternative(alt, listing, conceptId = null) {
  const concept = alt.concepts?.find((c) => c.id === (conceptId || alt.selectedConceptId || alt.recommendedConceptId)) || alt.concepts?.[0] || null;
  const mult = concept?.costMultiplier ?? 1;
  const { a, flags, rentNote } = assumptionsFor(listing, alt.typeId, alt.overrides || {});
  a.interiorMultiplier = mult;
  return { assumptions: a, flags, rentNote, conceptId: concept?.id || null, calc: compute(a) };
}

// 화면 문구: 의향 접수 단계 사업의 한 줄 소개·추천 이유에 기획 AI가 적은 진행 메모("추천은 보류합니다" 등)가 있으면
// 사업안 목록으로 만든 중립 문구로 바꾼다. AI의 판단 근거는 리스크 분석(plan.review)에 그대로 남는다.
const HOLD_WORDS = /보류|미통과|반려(?=했|됐|되|하|\s*판정|[.,)]|$)|추천하지\s*않|추천할\s*사업이\s*없|추천\s*없|검증을\s*통과/; // '반려동물·반려 간식'은 제외
function publicWording(plan, status) {
  const altName = (n) => String(n || '').replace(/\s*\([^)]*(?:보류|검증|검토|조사 기록)[^)]*\)/g, '').replace(/\s*[—–-]\s*[^—–-]*보류\S*\s*$/, '').trim();
  // 한 줄 소개: '…보류합니다' 같은 진행 메모 문장·구절만 빼고 나머지 설명은 남긴다
  const altLine = (t) => {
    const parts = altName(t).split(/(?<=[.!?])\s+/).filter((s) => !/보류/.test(s));
    return parts.join(' ').trim() || altName(t).replace(/[^.]*보류[^.]*\.?/g, '').trim();
  };
  const out = { ...plan, alternatives: plan.alternatives.map((a) => ({ ...a, name: altName(a.name), ...(a.tagline ? { tagline: altLine(a.tagline) } : {}) })) };
  if (out.pitch?.headline?.includes('지금은 자금 모집 전 단계로, ')) {
    out.pitch = { ...out.pitch, headline: out.pitch.headline.replace('지금은 자금 모집 전 단계로, ', '실제 개업 전에는 ') };
  }
  const names = out.alternatives.map((a) => a.name.replace(/\(가제\)/g, '').trim()).filter(Boolean);
  if (HOLD_WORDS.test(plan.tagline || '')) out.tagline = `${names.join(' · ')} — AI가 이 자리에 맞춰 설계한 ${names.length}가지 사업안`;
  if (status === 'shelved' || HOLD_WORDS.test(plan.recommendationReason || ''))
    out.recommendationReason = `AI가 이 자리의 상권·임대 조건에 맞춰 ${names.length}가지 사업안(${names.join(', ')})을 설계했습니다. 사업안별 예산·손익과 리스크는 ‘분석’ 탭에서 비교할 수 있습니다.`;
  return out;
}

// 화면·AI가 쓰는 완전한 사업 뷰
export function ventureView(id, { light = false } = {}) {
  const v = getVentureRaw(id);
  if (!v) return null;
  const listing = v.plan?.listingId ? getListing(v.plan.listingId) : null;
  const st = VENTURE_STATUS[v.status] || { label: v.status, color: '#888' };
  const out = { ...v, statusLabel: v.funding?.simulation && v.status === 'funding' ? '모의 투자 모집 중' : st.label, statusColor: st.color, listing };
  if (v.plan?.alternatives?.length) {
    out.plan = { ...v.plan, alternatives: v.plan.alternatives.map((alt) => {
      const base = calcAlternative(alt, listing);
      const concepts = (alt.concepts || []).map((c) => {
        const cc = calcAlternative(alt, listing, c.id);
        return { ...c, quote: light ? undefined : interiorQuote(alt.typeId, cc.assumptions.areaM2, c.costMultiplier, c.tierId), interior: cc.calc.interior, setup: cc.calc.setup, target: cc.calc.target,
          deltaTarget: cc.calc.target - base.calc.target };
      });
      return { ...alt, typeName: archetype(alt.typeId)?.name, equipmentList: archetype(alt.typeId)?.equipmentList, hours: archetype(alt.typeId)?.hours,
        ...base, concepts };
    }) };
    const rec = out.plan.alternatives.find((a) => a.id === (v.plan.selectedAlternativeId || v.plan.recommendedId)) || out.plan.alternatives[0];
    out.active = { alternativeId: rec.id, conceptId: rec.conceptId, target: rec.calc.target, base: rec.calc.base, reserve: rec.calc.reserve, setup: rec.calc.setup, opex: rec.calc.opex, reserveRate: RESERVE_RATE };
    if (!light) {
      const proposed = out.plan.alternatives.find((a) => a.id === v.plan.recommendedId) || out.plan.alternatives[0];
      out.pilot = pilotSummary(v, v.planVersion, proposed.id);
      out.demand = { alternativeId: proposed.id, target: proposed.calc.target, daily: proposed.assumptions.dailyVisitors, profit: proposed.calc.profit,
        ticket: proposed.assumptions.ticket, openDays: proposed.assumptions.openDays, breakEven: proposed.calc.bepDailyVisitors, scenarios: demandScenarios(proposed.assumptions) };
    }
  }
  if (out.plan?.alternatives?.length) out.plan = publicWording(out.plan, out.status);
  if (!light && listing) out.population = dongPopulation(listing);
  const raised = q.get(`SELECT coalesce(sum(amount),0) s, count(DISTINCT member_id) n FROM deposits WHERE venture_id=? AND status='confirmed'`, id);
  out.raised = { amount: raised.s, members: raised.n };
  out.qaCount = q.get('SELECT count(*) c FROM qa WHERE venture_id=? AND status=?', id, 'answered').c;
  return out;
}

export function listVentures({ includeTest = false } = {}) {
  return q.all('SELECT id FROM ventures ORDER BY created_at').map((r) => ventureView(r.id, { light: true })).filter((v) => includeTest || !v.plan?.isTest).map((v) => ({
    isTest: !!v.plan?.isTest,
    conditional: v.plan?.review?.overall === 'revise' && v.status === 'ir_open', // 조건부 공개(시범 판매로 결제 규모 확인 후 개업)
    idea: (v.plan?.alternatives?.find((a) => a.id === v.plan.recommendedId) || v.plan?.alternatives?.[0])?.typeName || null, // 지도 표시용 대표 업종
    id: v.id, name: v.name, status: v.status, statusLabel: v.statusLabel, statusColor: v.statusColor, lat: v.lat, lng: v.lng, sigungu: v.sigungu,
    adong: v.listing?.adong, address: v.listing?.address, listingId: v.listing?.id || null, planVersion: v.planVersion, irVersion: v.irVersion,
    recommended: v.plan?.alternatives?.find((a) => a.id === v.plan.recommendedId)?.name || null,
    conceptId: v.active?.conceptId || null, // 목록·소개 화면에서 매장 가안 그림을 찾는 데 쓴다
    target: v.active?.target ?? null, raised: v.raised, qaCount: v.qaCount, tagline: v.plan?.tagline || null, createdAt: v.createdAt,
  }));
}

export function createVenture({ listing, name, status = 'researching' }) {
  const id = uid('v_');
  q.run(`INSERT INTO ventures(id,zone_id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, null, name, status, listing.lat, listing.lng, listing.sigungu, J({ listingId: listing.id }), 0, 0,
    J({ minContribution: null, deadline: null, feeRate: null, note: '최소 참여금·수수료·모집 기한은 아직 정해지지 않았습니다.' }), now(), now());
  emit('venture', { ventureId: id });
  return id;
}

export function setStatus(id, status, reason = '') {
  q.run('UPDATE ventures SET status=?, updated_at=? WHERE id=?', status, now(), id);
  emit('venture', { ventureId: id, status, reason });
}

function planTerms(plan, listing) {
  const proposed = plan?.alternatives?.find((a) => a.id === plan.recommendedId);
  const active = plan?.alternatives?.find((a) => a.id === plan.selectedAlternativeId) || proposed;
  if (!active) return null;
  const { calc, assumptions } = calcAlternative(active, listing);
  return { proposed, active, daily: assumptions.dailyVisitors, rent: assumptions.monthlyRent, profit: calc.profit };
}

function describePlanChange(before, after) {
  if (!before || !after) return [];
  const parts = [];
  const differs = (a, b) => a?.id !== b?.id || a?.typeId !== b?.typeId || a?.name !== b?.name;
  const choice = (label, a, b) => parts.push(label + ' ' + (a?.name || '미정') + ' → ' + (b?.name || '미정'));
  if (differs(before.proposed, after.proposed)) choice('추천안', before.proposed, after.proposed);
  if (differs(before.active, after.active) && (before.active !== before.proposed || after.active !== after.proposed)) {
    choice('운영안', before.active, after.active);
  }
  if (before.rent !== after.rent) parts.push('월 임대료 ' + won(before.rent) + ' → ' + won(after.rent));
  if (before.daily !== after.daily) parts.push('하루 결제 가정 ' + before.daily + '건 → ' + after.daily + '건');
  if (before.profit !== after.profit) parts.push('예상 월 손익 ' + won(before.profit) + ' → ' + won(after.profit));
  return parts;
}

export function savePlan(id, plan, reason = 'AI 사업계획 작성', previousListing) {
  let change = null;
  const saved = tx(() => {
    const v = getVentureRaw(id);
    const version = (v.planVersion || 0) + 1;
    plan.version = version; plan.savedAt = now();
    if (v.irVersion || q.get('SELECT 1 FROM pilot_periods WHERE venture_id=? LIMIT 1', id)) {
      const listingFor = (p) => p?.listingId ? getListing(p.listingId) : null;
      const before = planTerms(v.plan, previousListing === undefined ? listingFor(v.plan) : previousListing);
      const parts = describePlanChange(before, planTerms(plan, listingFor(plan)));
      if (parts.length) {
        change = `계획 v${v.planVersion} → v${version}. ${parts.join('. ')}. 변경 사유 · ${reason}`;
        recordPilotNotice(id, '사업 제안·손익 가정 변경', change, plan.savedAt, 'pilot_plan');
      }
    }
    q.run('UPDATE ventures SET plan=?, plan_version=?, name=?, updated_at=? WHERE id=?', J(plan), version, plan.ventureName || v.name, now(), id);
    q.run('INSERT INTO plan_versions(venture_id,version,plan,reason,created_at) VALUES(?,?,?,?,?)', id, version, J(plan), reason, now());
    return version;
  });
  emit('venture', { ventureId: id, planVersion: saved });
  if (change) emit('notify', { ventureId: id });
  return saved;
}

// 사업 논리 검증 결과를 지금 계획 버전에 붙인다. 계획 버전은 올리지 않고, 차수별 요약을 이력으로 남긴다.
export function setPlanReview(id, review) {
  return tx(() => {
    const v = getVentureRaw(id);
    const plan = structuredClone(v.plan);
    const history = plan.reviewHistory || [];
    const round = history.length + 1;
    plan.review = { ...review, round, planVersion: v.planVersion, at: now(), recommendedIdAtReview: plan.recommendedId };
    plan.reviewHistory = [...history, { round, planVersion: v.planVersion, at: plan.review.at, overall: review.overall, overallLabel: review.overallLabel, summary: review.summary,
      recommended: plan.alternatives.find((a) => a.id === plan.recommendedId)?.name, verdicts: review.alternatives.map((a) => ({ name: plan.alternatives.find((x) => x.id === a.id)?.name, verdict: a.verdict, verdictLabel: a.verdictLabel, counter: a.counter })) }];
    q.run('UPDATE ventures SET plan=?, updated_at=? WHERE id=?', J(plan), now(), id);
    q.run('UPDATE plan_versions SET plan=? WHERE venture_id=? AND version=?', J(plan), id, v.planVersion);
    emit('venture', { ventureId: id, review: review.overall });
    return plan.review;
  });
}

// 추천과 근거(plan.pitch)를 지금 계획 버전에 붙인다(계획 버전은 올리지 않는다)
export function setPlanPitch(id, pitch) {
  const v = getVentureRaw(id);
  const plan = structuredClone(v.plan);
  plan.pitch = { ...pitch, planVersion: v.planVersion, at: now() };
  q.run('UPDATE ventures SET plan=?, updated_at=? WHERE id=?', J(plan), now(), id);
  q.run('UPDATE plan_versions SET plan=? WHERE venture_id=? AND version=?', J(plan), id, v.planVersion);
  emit('venture', { ventureId: id });
  return plan.pitch;
}

export function patchPlan(id, fn, reason, previousListing) {
  const v = getVentureRaw(id);
  const plan = structuredClone(v.plan);
  fn(plan);
  return savePlan(id, plan, reason, previousListing);
}

export function setFunding(id, patch) {
  const v = getVentureRaw(id);
  const f = { ...v.funding, ...patch };
  q.run('UPDATE ventures SET funding=?, updated_at=? WHERE id=?', J(f), now(), id);
  emit('venture', { ventureId: id });
  return f;
}

export function planVersions(id) {
  return q.all('SELECT version, reason, created_at FROM plan_versions WHERE venture_id=? ORDER BY version DESC', id);
}
export function planAt(id, version) { return P(q.get('SELECT plan FROM plan_versions WHERE venture_id=? AND version=?', id, version)?.plan); }

// 검증용 사업: 실제 사업의 계획을 복제해 전 과정을 시험한다. 공개 목록에는 나오지 않는다.
export function cloneForTest(sourceId, label = '검증용', keepConcept = false) {
  const src = getVentureRaw(sourceId);
  if (!src?.plan?.alternatives) throw new Error('복제할 사업계획이 없습니다');
  const srcListing = getListing(src.plan.listingId);
  const id = uid('v_');
  const listingId = 'L-test-' + id.slice(2);
  const { id: _i, updatedAt: _u, ...ldata } = srcListing;
  saveListingRaw({ ...structuredClone(ldata), id: listingId, provider: 'test', title: `[${label}] ${srcListing.title}` });
  const plan = { ...structuredClone(src.plan), listingId, isTest: true, testSourceId: sourceId, ventureName: `[${label}] ${src.name}`, fieldCheck: undefined, siteConfirmed: undefined, interiorDecided: undefined };
  if (!keepConcept) for (const a of plan.alternatives) delete a.selectedConceptId;
  q.run(`INSERT INTO ventures(id,zone_id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, null, plan.ventureName, 'ir_open', src.lat, src.lng, src.sigungu, J({ listingId }), 0, 0, J({ minContribution: null, deadline: null, feeRate: null }), now(), now());
  savePlan(id, plan, '검증용 복제');
  return id;
}
