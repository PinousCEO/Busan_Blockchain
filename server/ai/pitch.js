// 공개 발표에서 추천할 내용과 그 근거를 사업계획에 저장한다.
// 사업계획·검증 결과·상권 자료에서 결론과 근거를 뽑아 사업계획에 붙인다(plan.pitch).
// IR 대본, 사업 화면(개요), 슬라이드·PPT가 모두 이 한 곳을 쓴다.
import { ask } from './provider.js';
import { HOUSE_RULES } from './rules.js';
import { runTask } from '../tasks.js';
import { ventureView, setPlanPitch } from '../lib/ventures.js';
import { buildBrief } from '../lib/ir.js';
import { manwon } from '../../shared/model.js';

const SYSTEM = `당신은 부산 공동 창업 사업을 직접 기획한 AI 창업 기획자입니다. 투자설명회의 첫머리에 쓸 "추천과 근거"를 정리합니다.
듣는 사람이 가장 먼저 알아야 하는 것은 결론입니다. 결론을 먼저 말하고, 그 결론을 받치는 근거를 말합니다.
[원칙]
- headline: 어떤 동네에 무슨 사업을 제안하는지 한 문장으로 쓴다. 수요가 검증되지 않았다면 시범 판매 등 지금 추천할 수 있는 단계까지 밝힌다.
- one_line: 왜 이 자리에서 이 사업인지 핵심 이유 한 문장(고객이 누구이고 왜 여기서 사는지).
- reasons: 근거 3개. 각 근거는
  · title: 근거를 한 구절로 말한 주장(예: "고객이 바로 옆에 산다"). 숫자를 나열하지 말고 주장으로 쓴다.
  · claim: 그 주장을 풀어 쓴 한두 문장.
  · evidence: 주장을 받치는 증거 1~3개. 거리·업소 수·세대 수 같은 숫자는 여기에만 쓴다. 숫자는 [자료]에 있는 값만 쓴다.
  · strength: "자료로 확인" 또는 "추정"(가설이면 반드시 "추정").
  · cue_id: 이 근거를 보여 줄 화면. [장면 목록]의 cue_id 중에서 고른다.
- 고객의 구체적인 구매 상황, 서비스 동선, 비용을 골라 설명한다. 경쟁점의 영업·품목 자료가 없거나 검색 건수가 0이라는 점을 추천 근거로 쓰지 않는다. 같은 상호·지번의 행은 별도의 지점으로 세지 않는다.
- counter.offer_index는 recommended.offers에서 추천 사업과 구매 용도가 겹치는 점포별 자료의 배열 번호(0부터 시작)다. 적합한 자료가 없으면 null이다. 선택한 점포와 상품, 출처는 서버가 해당 자료에서 가져온다. counter.response에는 우리 사업의 구체적인 제안과 실제 구매를 판단할 기준을 쓴다. 점포의 상품이 확인되어도 고객이 겹치거나 더 싸다고 단정하지 않는다.
- 반경·업종 분류에서 검색된 등록 건수와 현장에서 확인한 경쟁을 구분합니다. 등록 0건을 경쟁점 부재로 확대하지 않습니다. 업소의 판매 품목·수요는 별도 관측 자료가 있어야 확인 사실입니다.
- condition: 어떤 관측이면 결정을 바꿀지 씁니다. 중단과 전액 환급 요건을 구분하고 환급을 단정하지 않습니다. 유료 주문과 미결제 예약을 구분합니다.
${HOUSE_RULES}
JSON만 출력:
{"headline":"","one_line":"","reasons":[{"title":"","claim":"","evidence":[""],"strength":"자료로 확인|추정","cue_id":""}],"counter":{"offer_index":null,"response":""},"condition":""}`;

const numTokens = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => x.replace(/,/g, '').replace(/\.0+$/, ''));

export function pitchOffers(alternative) {
  return (alternative.marketEvidence || []).filter(({ source, observed, comparison }) => {
    if (!comparison?.seller || !comparison.offer || !observed?.includes(comparison.seller) || !observed.includes(comparison.offer)) return false;
    if (!URL.canParse(source)) return false;
    const url = new URL(source);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  }).map(({ source, observed, comparison }) => ({ seller: comparison.seller, offer: comparison.offer, observed, url: source }));
}

function sourcePack(v, brief) {
  const rec = v.plan.alternatives.find((a) => a.id === v.plan.recommendedId) || v.plan.alternatives[0];
  const others = v.plan.alternatives.filter((a) => a.id !== rec.id);
  const review = v.plan.review?.planVersion === v.planVersion ? v.plan.review : null;
  const rv = (id) => review?.alternatives.find((x) => x.id === id);
  return {
    place: { address: v.listing.address, title: v.listing.title, dong: v.listing.adong, area_m2: v.listing.areaM2?.value ?? null, floor: v.listing.floor?.value ?? null,
      deposit: v.listing.deposit?.value != null ? manwon(v.listing.deposit.value) : null, monthly_rent: v.listing.monthlyRent?.value != null ? manwon(v.listing.monthlyRent.value) : null, status: brief.site.status },
    recommended: { name: rec.name, type: rec.typeName, tagline: rec.tagline, why_here: rec.whyHere, customer_logic: rec.customerLogic, observed_facts: rec.observedFacts, hypotheses: rec.hypotheses,
      offers: pitchOffers(rec), pros: rec.pros, cons: rec.cons, money: { 모집목표: manwon(rec.calc.target), 설립비: manwon(rec.calc.setup), 월손익: manwon(rec.calc.profit), 하루가정: `${rec.assumptions.dailyVisitors}건`, 손익분기: `하루 ${rec.calc.bepDailyVisitors}건` } },
    recommendation_reason: v.plan.recommendationReason,
    others: others.map((a) => ({ name: a.name, type: a.typeName, tagline: a.tagline, benefits: a.pros, 모집목표: manwon(a.calc.target) })),
    review: review ? { 결론: review.overallLabel, 요약: review.summary, 심사이후정정: v.plan.reviewAddendum?.planVersion === v.planVersion ? v.plan.reviewAddendum.text : null, 추천안반론: rv(rec.id)?.counter, 현장확인: rv(rec.id)?.mustVerify } : null,
    population: v.population || null, uncertainties: v.plan.uncertainties, stop_conditions: v.plan.stopConditions,
    area: brief.area, demand: brief.demand, refund_rules: brief.risks.refundRules,
  };
}

function check(p, src, cueIds) {
  const errs = [];
  const hasText = (value) => typeof value === 'string' && value.trim().length > 0;
  if (!hasText(p?.headline) || !hasText(p?.one_line)) errs.push('headline·one_line 이 비었습니다');
  if (![p?.counter?.response, p?.condition].every(hasText)) errs.push('구매를 판단할 방법과 진행 조건을 모두 쓰십시오');
  const offerIndex = p?.counter?.offer_index;
  if (offerIndex !== null && !(Number.isInteger(offerIndex) && src.recommended.offers[offerIndex])) errs.push('추천안의 점포별 자료 번호를 선택하거나 null로 표시하세요');
  const reasons = Array.isArray(p?.reasons) ? p.reasons : [];
  if (reasons.length < 2 || reasons.length > 4) errs.push('reasons 는 2~4개(보통 3개)');
  const allowed = new Set(numTokens(JSON.stringify(src)));
  for (let i = 0; i <= 12; i++) allowed.add(String(i));
  const scan = (where, text) => { for (const t of numTokens(text)) if (!allowed.has(t)) errs.push(`${where}: 자료에 없는 숫자 "${t}"`); };
  scan('headline', p?.headline); scan('one_line', p?.one_line); scan('condition', p?.condition);
  reasons.forEach((r, i) => {
    const evidence = Array.isArray(r?.evidence) ? r.evidence : [];
    if (!hasText(r?.title) || !hasText(r?.claim) || !evidence.length || !evidence.every(hasText)) errs.push(`근거 ${i + 1}: title·claim·evidence 필요`);
    if (/\d/.test(r?.title || '')) errs.push(`근거 ${i + 1}: title 은 숫자 없이 주장으로 쓴다`);
    if (!cueIds.includes(r?.cue_id)) errs.push(`근거 ${i + 1}: 근거를 보여 줄 cue_id가 필요합니다`);
    if (!['추정', '자료로 확인'].includes(r?.strength)) errs.push(`근거 ${i + 1}: 근거 수준을 명시하십시오`);
    scan(`근거 ${i + 1}`, `${r?.claim} ${evidence.join(' ')}`);
  });
  if (p?.counter) scan('경쟁과 차별점', p.counter.response);
  return errs;
}

/** 지금 사업계획 버전에 맞는 추천·근거가 없으면 만든다 */
export async function ensurePitch(ventureId, runId, { force = false } = {}) {
  let v = ventureView(ventureId);
  if (!force && v.plan.pitch?.planVersion === v.planVersion && v.plan.pitch?.counter?.response) return v.plan.pitch;
  return runTask({ kind: 'pitch', title: '추천과 근거 정리', purpose: '결론(무엇을 추천하는가)을 먼저, 그 근거 세 가지를 뒤에 놓는 발표의 뼈대를 만든다', parentId: runId, ventureId }, async () => {
    const { brief } = await buildBrief(ventureId);
    const src = sourcePack(v, brief);
    const cueMenu = brief.cues.filter(({ cue_id }) => !cue_id.startsWith('video_') &&
      (!cue_id.startsWith('comp_') || cue_id === 'comp_' + brief.recommendation.id)).map(({ cue_id, shows }) => ({ cue_id, shows }));
    const cueIds = cueMenu.map((c) => c.cue_id);
    let prompt = `[자료]\n${JSON.stringify(src)}\n\n[장면 목록 — 근거마다 하나 고른다]\n${JSON.stringify(cueMenu)}`;
    let p = null, errs = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await ask({ system: SYSTEM, prompt, json: true, effort: 'high' });
      p = r.data; errs = check(p, src, cueIds);
      if (!errs.length) break;
      prompt += `\n\n[이전 답의 문제 — 고쳐서 다시 출력]\n${errs.join('\n')}`;
    }
    if (errs.length) throw new Error('추천·근거 정리 실패: ' + errs.slice(0, 5).join(' / '));
    const offer = src.recommended.offers[p.counter.offer_index];
    const pitch = {
      headline: p.headline.trim(), oneLine: p.one_line.trim(), condition: (p.condition || '').trim(),
      reasons: p.reasons.map((r, i) => ({ no: i + 1, title: r.title.trim(), claim: r.claim.trim(), evidence: r.evidence.map((e) => String(e).trim()).filter(Boolean), strength: r.strength, cueId: r.cue_id })),
      counter: { text: offer?.observed || '이 사업과 같은 용도의 상품이나 서비스를 제공하는 점포는 아직 자료로 확인하지 못했습니다.',
        response: p.counter.response.trim(), sources: offer ? [{ title: offer.seller + ' 상품·서비스 자료', url: offer.url }] : [] },
    };
    setPlanPitch(ventureId, pitch);
    return { summary: `${pitch.headline} — 근거 ${pitch.reasons.length}개: ${pitch.reasons.map((r) => r.title).join(' / ')}`, pitch };
  }).then(() => ventureView(ventureId).plan.pitch);
}
