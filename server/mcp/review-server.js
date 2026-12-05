// MCP12 사업 논리 검증: 기획 AI가 낸 사업계획을 다른 AI가 반박한다.
// "근처에 시설이 있다"가 "그 사람들이 고객이 된다"로 둔갑하지 않았는지, 방문 가정이 어디서 나왔는지를 따진다.
import * as z from 'zod/v4';
import { defineServer } from './registry.js';
import * as L from '../lib/listings.js';
import * as PL from '../lib/planning.js';
import * as V from '../lib/ventures.js';
import { areaPopulation } from '../lib/population.js';
import { DEMAND_NOTES } from '../../shared/catalog.js';

import { evidenceTopics, requireInvestmentReview, volumeSources } from '../lib/investment-review.js';

const VERDICT = { sound: '성립', weak: '약함 — 현장 확인으로 보완', unsound: '성립하지 않음' };
const OVERALL = { pass: '통과', revise: '수정 필요', reject: '이 자리에서는 반려' };

export async function reviewPacket(ventureId) {
  const v = V.ventureView(ventureId);
  if (!v?.plan?.alternatives) throw new Error('사업계획이 없습니다');
  const listing = v.listing;
  const screen = await PL.screenBusinessTypes(listing);
  const pop = await areaPopulation(listing).catch(() => null);
  return {
    volume_sources: volumeSources(v),
    venture: { id: v.id, name: v.name, address: listing.address, plan_version: v.planVersion },
    site: { status: Object.fromEntries(Object.entries(listing.status || {}).map(([k, s]) => [k, s.label])), floor: listing.floor?.label || listing.floor?.value, area_m2: listing.areaM2?.value ?? null },
    area_profile: screen.features.areaProfile, counts_300m: screen.features.counts, nearest_university: screen.features.nearestUniversity, nearest_station: screen.features.nearestStation,
    population: pop || { available: false, note: '행정동 인구·세대 자료를 확보하지 못함' },
    screening_guidance: screen.guidance,
    recommended_id: v.plan.recommendedId, recommendation_reason: v.plan.recommendationReason, site_rationale: v.plan.siteRationale,
    alternatives: v.plan.alternatives.map((a) => {
      const row = screen.types.find((t) => t.typeId === a.typeId);
      const bep = a.calc.bepDailyVisitors;
      return {
        id: a.id, name: a.name, type: a.typeName, why_here: a.whyHere, target_customers: a.targetCustomers,
        market_evidence: a.marketEvidence || [], customer_logic: a.customerLogic || [], customer_logic_missing: !(a.customerLogic || []).length,
        observed_facts: a.observedFacts, hypotheses: a.hypotheses, competition: a.competition,
        visit_assumption: { per_day: a.assumptions.dailyVisitors, unit: DEMAND_NOTES[a.typeId]?.visitBasis || '하루 방문', source: a.flags?.dailyVisitors === 'ai' ? '기획 AI가 조정' : '업종 기준 가정 그대로(이 자리에서 확인된 값 아님)', reasons: (a.assumptionReasons || []).filter((r) => r.field === 'dailyVisitors') },
        ticket: a.assumptions.ticket, open_days: a.assumptions.openDays,
        money: { monthly_revenue: a.calc.revenue, monthly_profit: a.calc.profit, funding_target: a.calc.target, breakeven_per_day: bep,
          breakeven_per_month: bep ? Math.round(bep * a.assumptions.openDays) : null,
          breakeven_vs_households: bep && pop?.households ? `손익분기에 필요한 월 ${Math.round(bep * a.assumptions.openDays).toLocaleString('ko-KR')}회는 ${pop.dong} 전체 ${pop.households.toLocaleString('ko-KR')}세대가 세대당 월 ${(Math.round((bep * a.assumptions.openDays / pop.households) * 100) / 100)}회 이용하는 양` : null },
        screening: row ? { fit_index: row.fitIndex, fit_label: row.fitLabel, demand_index: row.demandIndex, saturation_index: row.saturationIndex, top_drivers: row.topDrivers, competitors: row.competitors, cautions: row.cautions } : null,
        typical_customers: DEMAND_NOTES[a.typeId]?.who || [], not_customers: DEMAND_NOTES[a.typeId]?.notWho || [],
      };
    }),
    data_limits: ['유동인구·매출·카드 결제 자료 없음', '영업시간은 OSM에 기록된 점포만', '임대 조건·면적은 매물 자료가 없으면 기획 가정', ...screen.features.notes],
    previous_reviews: (v.plan.reviewHistory || []).map((r) => ({ round: r.round, overall: r.overall, summary: r.summary })),
  };
}

const check = z.enum(['yes', 'partly', 'no']);
defineServer({
  name: 'plan-review', order: 12, title: 'MCP12 사업 논리 검증',
  description: '기획 AI가 낸 사업계획의 고객 논리와 방문 가정을 반박하는 검증 도구. 고객군마다 "그 사람이 왜 여기서 돈을 쓰는가"가 성립하는지 판정하고, 추천안을 통과·수정·반려로 결론 낸다. 자료가 없는 것과 논리가 틀린 것을 구분한다.',
  tools: [
    { name: 'get_plan_for_review', title: '검증 자료', description: '검증할 사업계획과 입지 자료를 돌려준다: 상권 성격, 대안별 고객 논리·방문 가정·손익분기, 업종별 실제 고객과 고객이 아닌 사람, 인구 자료(있으면), 자료의 한계.',
      input: { venture_id: z.string() },
      handler: async ({ venture_id }) => { const p = await reviewPacket(venture_id); return { ...p, _summary: `검증 자료: 대안 ${p.alternatives.length}개, 상권 성격 ${p.area_profile.map((x) => x.tag).join('·') || '특징 없음'}` }; } },
    { name: 'submit_review', title: '검증 결과 제출', description: '대안별 판정과 전체 결론을 저장한다. 모든 대안을 판정해야 한다. 추천안의 구매 필요·대체재 공백·결제 규모에 근거가 있어야 통과한다.',
      input: {
        venture_id: z.string(), plan_version: z.number().int().describe("get_plan_for_review에서 받은 계획 버전"),
        alternatives: z.array(z.object({
          alternative_id: z.string(),
          verdict: z.enum(['sound', 'weak', 'unsound']).describe('sound=고객 논리가 자료로 뒷받침됨, weak=논리는 가능하나 자료가 부족해 현장 확인이 필요, unsound=고객이 올 이유가 성립하지 않음'),
          customer_checks: z.array(z.object({ segment: z.string(), holds: check, reason: z.string().describe('그 사람의 입장에서 왜 오는지/왜 안 오는지. 대체 수단을 따져 볼 것') })).min(1),
          assumption_checks: z.array(z.object({ field: z.string(), value: z.string(), judgement: z.enum(['reasonable', 'optimistic', 'unsupported']), reason: z.string(), suggested: z.string().optional() })).default([]),
          fact_checks: z.array(z.object({ claim: z.string(), result: z.enum(['confirmed', 'differs', 'not_checkable']), note: z.string() })).default([]).describe('도구로 다시 조회해 본 사실'),
          strongest_counterargument: z.string().describe('이 사업안에 대한 가장 강한 반론 한두 문장'),
          must_verify_on_site: z.array(z.string()).default([]),
        })).min(1),
        overall: z.enum(['pass', 'revise', 'reject']).describe('pass=추천안으로 IR을 열어도 됨, revise=추천안 교체나 가정 수정이 필요, reject=이 자리에서 통과할 사업안이 없음'),
        investment_evidence: z.array(z.object({ topic: z.enum(evidenceTopics), fact_index: z.number().int().nonnegative().describe("추천안 fact_checks에서 이 관측을 독립 확인한 항목의 0부터 시작하는 번호"), source: z.string().trim().min(1).describe("직접 조회한 원문 URL 또는 MCP 조회 조건·자료 기준일"), finding: z.string().trim().min(1).describe("출처에서 확인한 관측과 적용 범위"), implication: z.string().trim().min(1).describe("이 입지의 고객 선택 또는 손익분기에 어떻게 연결되는지 계산·비교") })).default([]),
        observation_id: z.string().optional().describe("volume_sources에서 선택한 원자료 ID. paid_volume의 source에도 이 ID 또는 해당 sourceUrl을 기입한다."),
        supported_daily: z.number().nonnegative().optional().describe("paid_volume 출처와 산식으로 설명 가능한 하루 유료 결제 건수. 손익분기는 서버가 별도로 계산"),
        better_alternative_id: z.string().optional().describe('추천안보다 논리가 나은 대안이 있으면 그 id'),
        summary: z.string().describe('결론 두세 문장(합니다체)'),
        external_findings: z.array(z.object({ finding: z.string(), url: z.string(), title: z.string().optional() })).default([]).describe('웹 검색으로 찾은 이 지역의 사정. 실제로 연 페이지의 URL만'),
      },
      handler: async (a, ctx) => {
        const v = V.getVentureRaw(a.venture_id);
        if (!v?.plan?.alternatives) throw new Error('사업계획이 없습니다');
        if (a.plan_version !== v.planVersion) throw new Error("계획이 바뀌었습니다. 현재 버전의 자료를 다시 심사하세요.");
        const ids = v.plan.alternatives.map((x) => x.id);
        const missing = ids.filter((id) => !a.alternatives.some((x) => x.alternative_id === id));
        if (missing.length) throw new Error(`판정하지 않은 대안: ${missing.join(', ')}`);
        const unknown = a.alternatives.filter((x) => !ids.includes(x.alternative_id)).map((x) => x.alternative_id);
        if (unknown.length) throw new Error(`없는 대안 id: ${unknown.join(', ')}`);
        const rec = a.alternatives.find((x) => x.alternative_id === v.plan.recommendedId);
        if (a.overall === 'pass' && rec?.verdict !== 'sound') throw new Error('자료로 뒷받침된 sound 추천안만 통과할 수 있습니다. revise 또는 reject 로 제출하십시오.');
        if (a.overall === 'reject' && a.alternatives.some((x) => x.verdict === 'sound')) throw new Error('sound 인 대안이 있으면 reject 가 아니라 revise(추천안 교체)입니다.');
        if (a.better_alternative_id && !ids.includes(a.better_alternative_id)) throw new Error('better_alternative_id 가 대안 목록에 없습니다');
        const review = {
          overall: a.overall, overallLabel: OVERALL[a.overall], summary: a.summary, recommendedVerdict: rec?.verdict || null, betterAlternativeId: a.better_alternative_id || null,
          alternatives: a.alternatives.map((x) => ({ id: x.alternative_id, verdict: x.verdict, verdictLabel: VERDICT[x.verdict],
            customerChecks: x.customer_checks, assumptionChecks: x.assumption_checks, factChecks: x.fact_checks, counter: x.strongest_counterargument, mustVerify: x.must_verify_on_site })),
          investmentEvidence: a.investment_evidence || [], supportedDaily: a.supported_daily ?? null,
          external: a.external_findings.filter((f) => /^https?:\/\//.test(f.url)), model: ctx.model || null,
        };
        if (a.overall === 'pass') {
          const proposed = v.plan.alternatives.find(x => x.id === v.plan.recommendedId);
          const listing = v.plan.listingId ? L.getListing(v.plan.listingId) : null;
          const { calc, assumptions } = V.calcAlternative(proposed, listing);
          const observation = volumeSources(v).find(s=>s.id === a.observation_id);
          requireInvestmentReview(rec, review.investmentEvidence, observation, calc.bepDailyVisitors, assumptions.dailyVisitors);
          review.volumeObservation = observation;
          review.supportedDaily = observation.daily;
        }
        const saved = V.setPlanReview(a.venture_id, review);
        return { saved: true, round: saved.round, overall: a.overall, _summary: `검증 ${saved.round}차: ${OVERALL[a.overall]} — 추천안 ${VERDICT[rec?.verdict] || '추천 없음'}` };
      } },
  ],
});
