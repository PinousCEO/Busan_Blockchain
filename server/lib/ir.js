// IR 구성(MCP6의 구현부): 사업 자료 → 브리프(사실·장면 큐·슬라이드) → 대본 저장·검증
import { q, now, J, P } from '../db.js';
import { ventureView, getVentureRaw } from './ventures.js';
import { zoneLayer, tradeArea, registrySource } from './commerce.js';
import { selectStores, hoursSplit } from '../../shared/twin.js';
import { archetype, GROUPS } from '../../shared/catalog.js';
import { manwon, RESERVE_RATE } from '../../shared/model.js';
import { GOVERNANCE_ITEMS, VOTE_RULE, PROCESS_STEPS, REFUND_RULES, IR_CHAPTERS } from '../../shared/policy.js';
import { emit } from '../tasks.js';
import { IR_FORBIDDEN } from '../ai/rules.js';
import { marketFactsFor } from '../../shared/market-facts.js';

const R = 300;
const M = (n) => manwon(n);

export function buildSlides(v) {
  const alts = v.plan.alternatives;
  const rec = alts.find((a) => a.id === v.plan.recommendedId) || alts[0];
  const l = v.listing;
  const c = rec.calc;
  const { demand, pilot } = v;
  const decision = { type: 'decision', title: '하루 몇 건이 팔려야 할까', ...demand, altName: rec.name,
    days: pilot.days.length, dailyPaid: pilot.dailyPaid, paid: pilot.paid, reserved: pilot.reserved,
    firstDay: pilot.days.at(-1)?.day || null, lastDay: pilot.days[0]?.day || null, staff: pilot.staff };
  return {
    decision,
    site: { type: 'site', title: '후보 위치와 현재 상태', name: l.title, address: l.address, addressBasis: l.addressBasis,
      status: Object.entries({ vacancy: '공실 여부', leasable: '임대 가능 여부', terms: '임대 조건', condition: '현장 상태', longUnused: '장기 미사용' }).map(([k, label]) => ({ label, value: l.status[k]?.label, state: l.status[k]?.state, basis: l.status[k]?.basis })),
      evidence: l.evidence.map((e) => ({ text: e.text, source: e.source, date: e.date || e.fetchedAt?.slice(0, 10) })) },
    thesis: { type: 'thesis', title: '확인한 사실과 사업 가설', facts: rec.observedFacts, hypotheses: rec.hypotheses },
    ...(v.plan.pitch?.planVersion === v.planVersion ? {
      pitch: { type: 'pitch', title: 'AI의 추천', headline: v.plan.pitch.headline, oneLine: v.plan.pitch.oneLine, reasons: v.plan.pitch.reasons, target: c.target, condition: v.plan.pitch.condition },
      counter: { type: 'counter', title: '경쟁과 차별점', counter: v.plan.pitch.counter },
    } : {}),
    alternatives: { type: 'compare', title: '사업안 비교', recommendedId: rec.id, reason: v.plan.recommendationReason,
      rows: alts.map((a) => ({ id: a.id, name: a.name, type: a.typeName, tagline: a.tagline, setup: a.calc.setup, opex: a.calc.opex, target: a.calc.target, revenue: a.calc.revenue, profit: a.calc.profit,
        bep: a.calc.bepDailyVisitors, visitors: a.assumptions.dailyVisitors, pros: a.pros.slice(0, 2) })) },
    budget: { type: 'budget', title: '필요 자금과 모집 목표', altName: rec.name, formula: '목표 모집액 = (예상 설립비 + 초기 운영자금) × 1.30',
      setupItems: c.setupItems, setup: c.setup, opexItems: c.opexItems, opex: c.opex, base: c.base, reserve: c.reserve, target: c.target, flags: rec.flags, rentNote: rec.rentNote },
    monthly: { type: 'monthly', title: '월 손익과 손익분기', altName: rec.name, revenue: c.revenue, cogs: c.cogs, fee: c.fee, fixedItems: c.fixedItems, fixed: c.fixed, profit: c.profit,
      visitors: rec.assumptions.dailyVisitors, ticket: rec.assumptions.ticket, openDays: rec.assumptions.openDays, bepVisitors: c.bepDailyVisitors, bepRevenue: c.bepRevenue, payback: c.paybackMonths, sens: demand.scenarios },
    interior: { type: 'interior', title: '인테리어 가안', altId: rec.id, altName: rec.name, areaM2: rec.assumptions.areaM2,
      concepts: rec.concepts.map((x) => ({ id: x.id, name: x.name, tier: x.tierId, mood: x.mood, palette: x.palette, materials: x.materials, signage: x.signage, lighting: x.lighting, features: x.features, interior: x.interior, target: x.target, deltaTarget: x.deltaTarget, recommended: x.id === rec.recommendedConceptId })) },
    funding: { type: 'funding', title: '모집 조건', setup: c.setup, opex: c.opex, reserve: c.reserve, target: c.target, reserveRate: RESERVE_RATE,
      minContribution: v.funding?.minContribution ?? null, deadline: v.funding?.deadline ?? null, feeRate: v.funding?.feeRate ?? null, note: v.funding?.note || null },
    governance: { type: 'list', title: '공동 의결 항목', items: GOVERNANCE_ITEMS, footer: `${VOTE_RULE.basis} · ${VOTE_RULE.text}. 수익과 자본 반환은 경제적 참여 비율로 계산합니다.` },
    process: { type: 'steps', title: '사업 진행 절차', steps: PROCESS_STEPS },
    risks: { type: 'risks', title: '불확실성과 중단·환급 조건', uncertainties: v.plan.uncertainties, stops: v.plan.stopConditions, refund: REFUND_RULES },
  };
}

/** IR 작성에 쓰는 자료 묶음. 모든 수치는 여기서만 나온다. */
export async function buildBrief(ventureId) {
  const v = ventureView(ventureId);
  if (!v?.plan?.alternatives) throw new Error('사업계획이 없습니다');
  const l = v.listing;
  const zone = await zoneLayer(l.lat, l.lng, 500);
  const ta = await tradeArea(l.lat, l.lng, R);
  const st = zone.stores;
  const n = (sel) => selectStores(st, { radius: R, ...sel }).length;
  const hp = zone.hoursPois.filter((p) => p.d <= R);
  const alts = v.plan.alternatives;
  const rec = alts.find((a) => a.id === v.plan.recommendedId) || alts[0];
  const slides = buildSlides(v);
  const cues = {};
  const add = (id, label, cue, numbers = {}, hint = '') => { cues[id] = { id, label, cue, numbers, hint }; };

  add('city', '부산 전체에서 본 위치', { camera: { target: 'city' } }, {}, '도입 또는 마무리');
  add('district', `${l.sigungu} 전체`, { camera: { target: 'district' } });
  add('site', '후보지 위치', { camera: { target: 'site' } });
  add('site_card', '후보지의 확인 자료와 상태', { camera: { target: 'site' }, overlay: { type: 'slide', id: 'site' } }, {}, '공실·임대 가능·임대 조건·현장 상태를 구분해 말할 때');
  add('zone_all', `반경 ${R}m 등록 업소 전체`, { camera: { target: 'zone' }, ring: R, show: { type: 'stores', sel: { radius: R }, lift: false, label: `반경 ${R}m 등록 업소` } }, { 등록업소: n({ radius: R }) });
  add('zone_food', '음식 업종 전체', { camera: { target: 'zone' }, ring: R, show: { type: 'stores', sel: { foodOnly: true, radius: R }, label: '음식 업종' } }, { 음식업종: n({ foodOnly: true }), 등록업소: n({}) });
  const groupCue = (g, label) => { const c = n({ groups: [g] }); if (c > 0) add('zone_' + g, label, { camera: { target: 'zone' }, ring: R, show: { type: 'stores', sel: { groups: [g], radius: R }, label } }, { [label]: c }); };
  groupCue('restaurant', '음식점'); groupCue('bar', '주점'); groupCue('cafe', '카페'); groupCue('dessert', '디저트 업종'); groupCue('convenience', '편의점·슈퍼');
  const gf = n({ trait: 'grillfry' });
  if (gf > 0) add('zone_grillfry', '구이·튀김 업종(업종 소분류 기준)', { camera: { target: 'zone' }, ring: R,
    show: { type: 'stores', sel: { trait: 'grillfry', radius: R }, label: '구이·튀김 업종', split: { label: '소분류로 메뉴를 알 수 없는 점포', sel: { trait: 'menu_unknown', radius: R } } } },
    { 구이업종: n({ trait: 'grill' }), 튀김업종: n({ trait: 'fry' }), 구이튀김합계: gf, 메뉴미확인: n({ trait: 'menu_unknown' }), 메뉴확인가능: n({ trait: 'menu_known' }) }, '개별 메뉴판이 아니라 업종 소분류로 판단했다고 밝힐 것');
  if (hp.length) for (const [d, h, id] of [[4, 21, 'hours_fri21'], [4, 23, 'hours_fri23']]) {
    const s = hoursSplit(hp, d, h);
    add(id, `금요일 ${h}시 영업 기록`, { camera: { target: 'zone' }, ring: R, show: { type: 'hours', day: d, hour: h, radius: R } }, { 영업시간확보: hp.length, 영업중: s.open.length, 영업종료: s.closed.length }, '영업 기록일 뿐 유동인구가 아니라고 밝힐 것');
  }
  for (const a of alts) {
    const subs = archetype(a.typeId).competitorSubs;
    const comp = selectStores(st, { subs, radius: 500 }).sort((x, y) => x.d - y.d);
    add('comp_' + a.id, `${a.name}의 비교 업종 등록 위치(${subs.join('·')})`, { camera: { target: 'zone', zoom: 15.2 }, ring: 500, show: { type: 'competitors', subs, radius: 500, label: `${subs.join('·')} 등록 위치` } },
      { '150m내': comp.filter((x) => x.d <= 150).length, '300m내': comp.filter((x) => x.d <= 300).length, '500m내': comp.length, ...(comp[0] ? { 가장가까운곳: `${comp[0].n} ${comp[0].d}m` } : {}) });
  }
  const fac = (id, label, kinds) => { const items = zone.facilities.filter((f) => kinds.includes(f.k) && f.n); if (items.length) add(id, label, { camera: { target: 'zone', zoom: 15 }, show: { type: 'facilities', kinds, label } },
    Object.fromEntries(kinds.map((k) => [k, ta.facilities?.[k]?.nearest?.slice(0, 2).map((x) => `${x.name} ${x.d}m`).join(', ')]).filter(([, x]) => x))); };
  fac('fac_transit', '가까운 역', ['station']); fac('fac_campus', '대학·학교', ['university', 'school']); fac('fac_lodging', '숙박·관광', ['lodging', 'tourism', 'beach']);
  add('space_current', l.floorplan ? (/샘플/.test(l.floorplan.source) ? '샘플 도면으로 세운 3D 구조(실측 아님)' : `도면으로 세운 현재 공간 3D 구조(${l.floorplan.verified ? '실측 확인' : '실측 전'})`) : '면적 가정으로 만든 공간 3D(도면 미확보)', { camera: { target: 'site' }, overlay: { type: 'space', mode: 'current' } }, l.floorplan ? { 도면면적: `${l.floorplan.areaM2}㎡`, 실수: `${l.floorplan.rooms.length}개` } : {}, l.floorplan ? `도면 출처: ${l.floorplan.source}${l.floorplan.verified ? '' : ' — 실측 전이라고 밝힐 것'}` : '도면 미확보 — 면적 가정의 공간이라고 밝힐 것');
  for (const c of rec.concepts) add(`space_${c.id}`, `인테리어 가안: ${c.name}`, { camera: { target: 'site' }, overlay: { type: 'space', mode: 'concept', altId: rec.id, conceptId: c.id } }, { 인테리어비용: M(c.interior), 총모집목표: M(c.target) });
  for (const [id, s] of Object.entries(slides)) if (id !== 'site') {
    const downside = slides.decision.scenarios[0];
    const numbers = id === 'decision' ? { 모집목표: M(s.target), 하루결제가정: s.daily, 기준월손익: M(s.profit), 하락시하루결제: downside.dailyVisitors,
      하락시월손익: M(downside.monthlyProfit), 손익분기: s.breakEven, 시범판매기록일수: s.days } : {};
    add('slide_' + id, `슬라이드: ${s.title}`, { overlay: { type: 'slide', id } }, numbers);
  }
  if ((l.areaPhotos || []).length) add('photos', '주변 실제 사진', { camera: { target: 'site' }, overlay: { type: 'photos' } }, { 사진수: l.areaPhotos.length }, '매물 내부가 아니라 주변 거리 사진');
  const clips = P(q.get('SELECT value FROM kv WHERE key=?', `clips.${ventureId}`)?.value, []) || [];
  for (const c of clips) add('video_' + c.id, `영상: ${c.title}`, { overlay: { type: 'video', id: c.id, src: c.url } });

  const c = rec.calc;
  const brief = {
    venture: { id: v.id, name: v.name, tagline: v.plan.tagline, planVersion: v.planVersion },
    site: { title: l.title, address: l.address, district: l.sigungu, dong: l.adong, previousUse: l.previousUse?.kindKo || null,
      status: Object.fromEntries(Object.entries(l.status).map(([k, x]) => [k, x.label])), evidence: l.evidence.map((e) => e.text),
      buildingFootprint: l.building ? `${l.building.footprintM2}㎡ (건물 전체 바닥면적, OSM 윤곽 계산)` : null, rationale: v.plan.siteRationale, communityBenefit: v.plan.communityBenefit },
    area: { nearbyGrocers: zone.nearbyGrocers, radius: `${R}m`, 등록업소: n({}), 음식업종: ta.totals.food, groups: Object.fromEntries(Object.entries(ta.groups).filter(([, x]) => x > 0).map(([k, x]) => [GROUPS[k].label, x])),
      topFood: ta.foodBySub.slice(0, 8).map((x) => `${x.name} ${x.count}곳`), menu: ta.menu, hours: ta.hours ? { basis: ta.hours.basis, 영업시간확보점포: ta.hours.poisWithHours } : null,
      facilities: Object.fromEntries(Object.entries(ta.facilities || {}).filter(([, x]) => x.nearest.length).map(([, x]) => [x.label, x.nearest.slice(0, 2).map((y) => `${y.name} ${y.d}m`)])),
      source: `${registrySource().title} (${registrySource().baseDate} 기준)` },
    alternatives: alts.map((a) => ({ id: a.id, name: a.name, type: a.typeName, recommended: a.id === rec.id, tagline: a.tagline, whyHere: a.whyHere, observedFacts: a.observedFacts, hypotheses: a.hypotheses, marketEvidence: a.marketEvidence || [],
      targetCustomers: a.targetCustomers, customerLogic: (a.customerLogic || []).map((x) => ({ 고객군: x.segment, 오는이유: x.why, 근거: x.evidence, 근거수준: ({ confirmed: '자료로 확인', inferred: '추정', none: '근거 없음' })[x.level] || x.level, 비중: `${x.sharePct}%` })), timeBands: a.timeBands, competition: a.competition, operations: a.operations, pros: a.pros, cons: a.cons, risks: a.risks, toVerify: a.toVerify,
      money: { 설립비: M(a.calc.setup), 초기운영자금: M(a.calc.opex), 예비비30퍼센트: M(a.calc.reserve), 모집목표: M(a.calc.target), 월매출: M(a.calc.revenue), 월손익: M(a.calc.profit), 월고정비: M(a.calc.fixed) },
      assumptions: { 하루예상결제건수: `${a.assumptions.dailyVisitors}건`, 객단가: `${a.assumptions.ticket.toLocaleString('ko-KR')}원`, 면적: `${a.assumptions.areaM2}㎡`, 월임대료: M(a.assumptions.monthlyRent), 보증금: M(a.assumptions.deposit),
        임대조건출처: a.flags.monthlyRent === 'assumed' ? '기획 가정(매물 자료 미확보)' : '매물 자료' },
      bep: { 손익분기하루결제건수: a.calc.bepDailyVisitors == null ? '도달 불가' : `${a.calc.bepDailyVisitors}건`, 회수기간: a.calc.paybackMonths ? `${a.calc.paybackMonths}개월` : '현재 가정으로는 흑자가 아님' } })),
    recommendation: { id: rec.id, name: rec.name, reason: v.plan.recommendationReason },
    // 발표에서 근거로 말할 수 있는 것: 조회해서 확인한 사실과 출처가 있는 공식 통계(확인하지 못한 항목은 여기에 없다)
    verified: alts.map((a) => ({ id: a.id, name: a.name, facts: (a.observedFacts || []).filter((f) => !IR_FORBIDDEN.test(f)) })),
    marketFacts: alts.map((a) => ({ id: a.id, name: a.name, facts: marketFactsFor(a.typeId, { sigungu: l.sigungu, adong: l.adong }).map((m) => ({ say: m.say, source: m.source, url: m.url })) })).filter((x) => x.facts.length),
    demand: slides.decision,
    // 발표의 뼈대: 결론과 근거(이 순서로 말한다). 근거마다 보여 줄 화면(cue_id)이 정해져 있다.
    pitch: v.plan.pitch?.planVersion === v.planVersion ? { headline: v.plan.pitch.headline, oneLine: v.plan.pitch.oneLine, reasons: v.plan.pitch.reasons.map((r) => ({ no: r.no, title: r.title, claim: r.claim, evidence: r.evidence, strength: r.strength, cue_id: r.cueId })), counter: v.plan.pitch.counter, condition: v.plan.pitch.condition } : null,
    // 다른 AI가 이 계획을 반박한 기록. IR은 반론을 숨기지 않고 말한다.
    review: v.plan.review && v.plan.review.planVersion === v.planVersion ? (() => { const r = v.plan.review; const ra = r.alternatives.find((x) => x.id === rec.id);
      return { 결론: r.overallLabel, 요약: r.summary, 심사이후정정: v.plan.reviewAddendum?.planVersion === r.planVersion ? v.plan.reviewAddendum.text : null, 차수: `${r.round}차`, 추천안판정: ra?.verdictLabel, 가장강한반론: ra?.counter, 고객군판정: (ra?.customerChecks || []).map((x) => `${x.segment}: ${({ yes: '온다', partly: '일부만 온다', no: '오지 않는다' })[x.holds]} — ${x.reason}`),
        현장확인필수: ra?.mustVerify || [], 외부자료: (r.external || []).map((x) => x.finding),
        이전차수: (v.plan.reviewHistory || []).slice(0, -1).map((h) => `${h.round}차 ${h.overallLabel}(당시 추천안 ${h.recommended}): ${h.summary}`) }; })() : null,
    budget: { formula: '목표 모집액 = (예상 설립비 + 초기 운영자금) × 1.30', setupItems: c.setupItems.map((x) => `${x.label} ${M(x.amount)}`), opexItems: c.opexItems.map((x) => `${x.label} ${M(x.amount)}`),
      설립비: M(c.setup), 초기운영자금: M(c.opex), 기본필요자금: M(c.base), 예비비: M(c.reserve), 모집목표: M(c.target), rentNote: rec.rentNote },
    interior: rec.concepts.map((x) => ({ id: x.id, name: x.name, mood: x.mood, 인테리어비용: M(x.interior), 모집목표: M(x.target), 추천가안대비: x.deltaTarget === 0 ? '기준' : `${x.deltaTarget > 0 ? '+' : '-'}${M(Math.abs(x.deltaTarget))}`, features: x.features })),
    funding: { 최소참여금: v.funding?.minContribution ? M(v.funding.minContribution) : '미정', 모집기한: v.funding?.deadline || '미정', governance: GOVERNANCE_ITEMS, voteRule: `${VOTE_RULE.basis}, ${VOTE_RULE.text}` },
    process: PROCESS_STEPS.map((s) => `${s.label}: ${s.detail}`),
    risks: { uncertainties: v.plan.uncertainties, stopConditions: v.plan.stopConditions, refundRules: REFUND_RULES },
    chapters: IR_CHAPTERS,
    cues: Object.values(cues).map((x) => ({ cue_id: x.id, shows: x.label, numbers_on_screen: x.numbers, hint: x.hint || undefined })),
  };
  return { brief, cues, slides, view: v };
}

// ── 대본 검증 ───────────────────────────────────────────────────────────────
const numTokens = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => x.replace(/,/g, '').replace(/\.0+$/, ''));

export function validateScript(scenes, brief, cues) {
  const errors = [];
  const allowed = new Set(numTokens(JSON.stringify(brief)));
  for (let i = 0; i <= 12; i++) allowed.add(String(i));
  ['30', '1.3', '1.30', '130', '100', '24'].forEach((x) => allowed.add(x));
  const keys = IR_CHAPTERS.map((c) => c.key);
  const got = scenes.map((s) => s.chapter);
  const comparison = scenes.find((s) => s.chapter === 'alternatives');
  if (comparison && brief.alternatives?.length) {
    const normalize = (text) => String(text || '').replace(/\(가제\)|[\s‘’“”'"]/g, '');
    const spoken = normalize(comparison.beats?.map((b) => b.text).join(' '));
    const names = brief.alternatives.map((a) => a.name.replace(/\(가제\)/g, '').trim());
    const shortNames = names.map((name) => name.split(/\s+/).at(-1));
    names.forEach((name, i) => {
      const short = shortNames[i];
      const distinctive = short.length >= 2 && shortNames.filter((n) => n === short).length === 1;
      if (!spoken.includes(normalize(name)) && !(distinctive && spoken.includes(normalize(short)))) {
        errors.push(`사업 대안 비교: ${name}의 이름과 이 자리에 제안하는 자료상의 근거를 설명하십시오`);
      }
    });
  }
  for (const k of keys) if (!got.includes(k)) errors.push(`장면 누락: ${k}`);
  for (const k of new Set(got)) if (got.indexOf(k) !== got.lastIndexOf(k)) errors.push(`장면 중복: ${k}`);
  scenes.forEach((s, si) => {
    if (!keys.includes(s.chapter)) errors.push(`장면 ${si + 1}: 알 수 없는 chapter "${s.chapter}"`);
    if (!s.beats?.length || s.beats.length > 7) errors.push(`장면 ${si + 1}(${s.chapter}): 문장 묶음(beats)은 1~7개`);
    (s.beats || []).forEach((b, bi) => {
      const where = `장면 ${si + 1}(${s.chapter}) ${bi + 1}번째`;
      if (!cues[b.cue_id]) errors.push(`${where}: 없는 cue_id "${b.cue_id}"`);
      if (['recommend', 'reasons', 'counter'].includes(s.chapter) && brief.recommendation?.id &&
          b.cue_id?.startsWith('comp_') && b.cue_id !== 'comp_' + brief.recommendation.id) {
        errors.push(`${where}: 추천안에 다른 사업 대안의 점포 지도를 사용할 수 없습니다`);
      }
      if (!b.text || b.text.length < 8) errors.push(`${where}: 문장이 비어 있음`);
      if (b.text?.length > 170) errors.push(`${where}: 문장이 너무 김(${b.text.length}자, 170자 이하)`);
      for (const t of numTokens(b.text || '')) if (!allowed.has(t)) errors.push(`${where}: 자료에 없는 숫자 "${t}" — 브리프의 값만 쓰십시오`);
      if (/(이 근거[는도] 추정|현장에서 확인|현장 확인이 필요|현장 확인[을 ]*해야|근거는 [두세네] 가지입니다)/.test(b.text)) errors.push(`${where}: 조사 절차 대신 고객에게 달라지는 점을 말하십시오`);
      const banned = IR_FORBIDDEN.exec(b.text || '');
      if (banned) errors.push(`${where}: "${banned[0].trim()}" — 확인하지 못한 것이나 앞으로 할 조사를 말하지 말고, 자료로 확인한 결과(verified·marketFacts)만 발표문 말투로 말하십시오`);
      if (s.chapter === 'alternatives' && /(고르지 않|선택하지 않|탈락|제외했|권하지 않)/.test(b.text)) errors.push(`${where}: 각 대안을 이 자리에 제안하는 근거를 설명하십시오`);
      if (s.chapter === 'alternatives' && /(매력입니다|매력이|장점은|장점이 있|편합니다)/.test(b.text)) errors.push(`${where}: 꾸미는 말 대신 브리프의 숫자로 근거를 말하십시오`);
    });
  });
  return errors;
}

export function saveIr(ventureId, { title, scenes, model }, cues, slides, planVersion) {
  const cur = q.get('SELECT ir_version v FROM ventures WHERE id=?', ventureId).v || 0;
  const version = cur + 1;
  let n = 0;
  const allSlides = { ...slides };
  const out = [];
  for (const ch of IR_CHAPTERS) {
    const src = scenes.find((s) => s.chapter === ch.key);
    const beats = (src?.beats || []).map((b) => ({ text: b.text.trim(), cueId: b.cue_id, cue: cues[b.cue_id].cue, cueLabel: cues[b.cue_id].label }));
    if (!beats.length) continue;
    out.push({ id: `s${out.length + 1}`, chapter: ch.key, no: ch.no, title: src?.title || ch.title, beats: beats.map((b) => ({ id: `b${++n}`, audio: null, ...b })) });
  }
  const script = { ventureId, version, planVersion, title, createdAt: now(), model, slides: allSlides, scenes: out, verification: null, media: {} };
  q.run('INSERT INTO ir_versions(venture_id,version,plan_version,script,model,created_at) VALUES(?,?,?,?,?,?)', ventureId, version, planVersion, J(script), model || null, now());
  q.run('UPDATE ventures SET ir_version=?, updated_at=? WHERE id=?', version, now(), ventureId);
  emit('venture', { ventureId, irVersion: version });
  return script;
}

export function getIr(ventureId, version = null) {
  const r = version ? q.get('SELECT * FROM ir_versions WHERE venture_id=? AND version=?', ventureId, version)
    : q.get('SELECT * FROM ir_versions WHERE venture_id=? ORDER BY version DESC LIMIT 1', ventureId);
  if (!r) return null;
  const ir = P(r.script);
  const v = getVentureRaw(ventureId);
  if (v?.funding?.simulation && ir.version === v.irVersion && ir.planVersion === v.planVersion && ir.slides?.funding) {
    const {minContribution, deadline, feeRate} = v.funding;
    ir.slides.funding = {...ir.slides.funding, title:'모의 투자 조건', minContribution, deadline, feeRate, note:'참여 탭에서 테스트 KRWT로 모의 예치할 수 있습니다.'};
  }
  return ir;
}
export function updateIr(ventureId, version, fn) {
  const ir = getIr(ventureId, version);
  if (!ir) throw new Error('IR 없음');
  fn(ir);
  q.run('UPDATE ir_versions SET script=? WHERE venture_id=? AND version=?', J(ir), ventureId, version);
  emit('venture', { ventureId, irVersion: version });
  return ir;
}
export function irVersions(ventureId) { return q.all('SELECT version, plan_version, model, created_at FROM ir_versions WHERE venture_id=? ORDER BY version DESC', ventureId); }
