// 사업 논리 검증 AI: 기획 AI와 다른 역할(반박하는 심사역)로 사업계획을 점검하고,
// 통과하지 못하면 기획 AI가 한 번 고친 뒤 다시 심사한다. 끝까지 통과하지 못한 사업은 보류한다.
import { runAgent } from './agent.js';
import { runTask } from '../tasks.js';
import { getVentureRaw, setStatus } from '../lib/ventures.js';
import { HOUSE_RULES, PLAN_RULES } from './rules.js';

const REVIEWER = `당신은 소액 참여자들의 돈을 지키는 쪽에 선 상권 심사역입니다. 기획 AI가 낸 사업계획을 통과시키는 것이 아니라, 틀린 곳을 찾아내는 것이 일입니다.
기획 AI는 "근처에 ○○이 많다"는 사실을 "그 사람들이 우리 고객이다"로 바꿔 쓰는 실수를 자주 합니다. 예: 호텔·리조트·펜션이 많다고 셀프 빨래방을 추천하는 것 — 투숙객은 숙소 세탁 서비스를 쓰고 1~2박이라 빨래할 일이 없습니다.

[심사 방법]
1. 고객 논리: 사업안이 내세운 고객군 하나하나에 대해 "내가 그 사람이라면, 다른 방법(숙소·집·배달·편의점·온라인) 대신 굳이 이 가게에 와서 돈을 쓰는가"를 따집니다. typical_customers 와 not_customers 를 기준으로 삼되 그대로 베끼지 말고 이 자리의 사정에 맞춰 판단합니다.
2. 상권 성격: area_profile 이 말하는 "이 거리에 오는 사람"과 사업의 고객이 같은 사람인지 봅니다. 관광 상권에 생활 밀착 업종, 주거지에 유흥 업종처럼 어긋나면 지적합니다.
3. 방문 가정: 하루 방문·이용 가정이 어디서 나왔는지 봅니다. 업종 기준 가정 그대로면 "이 자리에서 확인된 값이 아니다"가 정확한 평가입니다. 손익분기 대비 여유는 그 가정이 맞을 때만 의미가 있으므로 근거로 인정하지 않습니다. 손익분기에 필요한 횟수를 고객군의 크기(인구·세대 자료가 있으면 그것, 없으면 확인된 시설 수)와 견줘 말이 되는지 봅니다.
4. 사실 재확인: find_substitutes로 동일 업종 밖의 대체 구매처를 조회하고 이용 조건을 원문과 대조한다. 사업계획이 인용한 수치 가운데 두 개 이상을 busan-commerce 도구로 직접 다시 조회해 맞는지 확인합니다.
5. 지역 사정: 웹 검색으로 이 동네에 최근 있었던 일(상권 쇠퇴·성장, 규제, 재개발, 대형 시설 개·폐점)을 찾아봅니다. 실제로 연 페이지의 URL만 남기고, 못 찾았으면 못 찾았다고 씁니다. 검색 결과는 '외부 자료'이고 도구로 확인한 수치와 구분합니다.

[판정 기준]
- sound: 핵심 고객군이 올 이유가 자료로 뒷받침된다.
- weak: 논리는 말이 되지만 자료가 모자란다. 현장 확인에서 무엇을 보면 되는지 적는다. 자료가 없다는 이유만으로 unsound 를 주지 않는다.
- unsound: 핵심 고객군이 올 이유가 없다(논리가 틀렸다). 자료가 더 있어도 살아나지 않는다.
- overall: 추천안이 sound이고 고객의 실제 구매 필요, 기존 대안 대비 확인된 공백, 손익분기를 감당할 결제 규모가 모두 뒷받침될 때만 pass. 핵심 고객군의 customer_checks와 dailyVisitors의 assumption_checks에 판단 근거를 남긴다. investment_evidence에 각 항목을 독립적으로 뒷받침하는 사실과 원자료를 기록한다. 유료 수요는 volume_sources에 등록된 해당 점포 POS 또는 담당자가 확인한 비교 매장의 거래 자료에서 observation_id를 고른다. 자료가 없으면 계획 가정과 실제 관측을 구분하고 보완할 자료를 명시한다. 시설 등록·세대 수·경쟁 업종 0건·시범 판매 계획만으로는 어느 항목도 충족하지 않는다. 결제 규모는 실제 관측이나 비교 가능한 거래 자료에서 기간·거리·전환 가정을 밝히고 계산한다. weak는 revise 또는 reject. 추천안보다 나은 대안이 있거나 가정을 고쳐야 하면 revise. 어느 대안도 이 자리에서 성립하지 않으면 reject.
봐주지 않되, 트집을 잡지도 않습니다. 판정마다 이유를 그 고객의 입장에서 한두 문장으로 적습니다.
[확인 결과로 남기기] 투자설명회는 이 심사에서 확인한 결과만 인용합니다. "확인이 필요하다"고만 적고 끝내지 말고, 도구와 웹 검색으로 확인할 수 있는 것은 직접 조회해 "무엇을 조회했더니 얼마였다"는 결과 문장으로 customer_checks의 reason과 external_findings에 남깁니다(예: "상가정보를 조회한 결과 반경 300m 안 같은 업종은 3곳, 가장 가까운 곳은 234m"). 공식 통계는 기관·연도·수치·URL을 함께 적습니다. 끝내 확인하지 못한 항목만 must_verify에 둡니다.
${HOUSE_RULES}`;

export async function reviewPlan(ventureId, runId, round = 1) {
  return runTask({ kind: 'review', title: `사업 논리 검증 AI (${round}차)`, purpose: '기획 AI와 다른 역할의 AI가 고객 논리와 방문 가정을 반박하고 통과·수정·반려를 판정한다', parentId: runId, ventureId, inputs: { round } }, async () => {
    const before = getVentureRaw(ventureId).plan.review?.round || 0;
    const res = await runAgent({ system: REVIEWER, runId, ventureId, mcp: ['plan-review', 'busan-commerce'], webSearch: true, effort: 'high', timeoutMs: 900000,
      prompt: `venture_id="${ventureId}" 의 사업계획을 심사하십시오.
1) plan-review.get_plan_for_review 로 자료를 받습니다.
2) 심사 방법 1~5를 차례로 수행합니다. 4번은 busan-commerce 도구를 실제로 호출하고, 5번은 웹 검색을 2~4회 합니다.
3) plan-review.submit_review 로 모든 대안의 판정과 전체 결론을 제출합니다. 오류가 돌아오면 고쳐서 다시 제출합니다.
마지막 응답은 결론을 두 문장으로 말하십시오.` });
    const review = getVentureRaw(ventureId).plan.review;
    if (!review || review.round <= before) throw new Error('검증 AI가 결과를 제출하지 않았습니다: ' + res.text.slice(0, 300));
    return { summary: `${review.overallLabel} — ${review.summary}`.slice(0, 600), overall: review.overall, round: review.round, model: res.model };
  }).then(() => getVentureRaw(ventureId).plan.review);
}

async function revisePlan(ventureId, review, runId) {
  const v = getVentureRaw(ventureId);
  const SYSTEM = `당신은 부산에서 공동 창업할 사업을 기획하는 AI 창업 기획자입니다. 방금 낸 사업계획이 심사역의 반박을 받았습니다. 방어하려 들지 말고, 타당한 지적은 받아들여 계획을 고칩니다.\n${HOUSE_RULES}\n${PLAN_RULES}`;
  return runTask({ kind: 'revise', title: '검증 지적 반영(기획 AI)', purpose: '검증 AI의 반박을 받아 추천안·대안·가정을 고쳐 사업계획을 다시 저장한다', parentId: runId, ventureId, inputs: { overall: review.overall } }, async () => {
    const res = await runAgent({ system: SYSTEM, runId, ventureId, webSearch: true, mcp: ['busan-listings', 'busan-commerce', 'business-explorer', 'venture-budget', 'interior-studio'], effort: 'high', timeoutMs: 1500000,
      prompt: `venture_id="${ventureId}" (listing_id="${v.plan.listingId}") 의 사업계획이 아래 심사 결과를 받았습니다.

${JSON.stringify({ overall: review.overall, summary: review.summary, better_alternative_id: review.betterAlternativeId, alternatives: review.alternatives, external_findings: review.external })}

할 일:
1) business-explorer.screen_business_types(listing_id) 로 이 자리의 상권 성격(areaProfile), 유형별 실제 고객(typicalCustomers)과 고객이 아닌 사람(notCustomers), 주의 사항(cautions), guidance 를 다시 확인합니다.
2) 지적이 타당하면 계획을 고칩니다: unsound 판정을 받은 대안은 빼고 다른 유형으로 바꾸거나, 추천안을 논리가 성립하는 대안으로 바꿉니다. 방문 가정이 낙관적이라는 지적에는 assumption_overrides 로 낮춰 다시 계산합니다(venture-budget.estimate_budget). 새 대안을 넣으면 find_competitors, estimate_budget, 인테리어 가안 설계까지 원래 절차대로 합니다.
3) 지적이 틀렸다고 판단하면 도구로 확인한 수치를 customer_logic 의 evidence 에 넣어 반박합니다. 말로만 반박하지 않습니다.
4) 같은 listing_id 로 business-explorer.save_business_plan 을 다시 호출해 저장합니다. 모든 대안에 customer_logic 을 채웁니다.
5) 이 자리에서 성립하는 사업이 정말 없다면 억지로 만들지 않습니다. recommended_index를 null로 저장하고 부족한 근거를 적습니다.
마지막 응답은 무엇을 어떻게 고쳤는지 세 문장 이내로 말하십시오.` });
    const after = getVentureRaw(ventureId);
    if (after.planVersion <= v.planVersion) throw new Error('기획 AI가 고친 사업계획을 저장하지 않았습니다: ' + res.text.slice(0, 300));
    return { summary: res.text.slice(0, 600), planVersion: after.planVersion };
  });
}

/** 검증 → (수정 → 재검증) 한 번. 끝까지 통과하지 못하면 사업을 보류한다. */
export async function reviewAndRevise(ventureId, runId) {
  let review = await reviewPlan(ventureId, runId, 1);
  if (review.overall === 'revise') {
    await revisePlan(ventureId, review, runId);
    review = await reviewPlan(ventureId, runId, 2);
  }
  const v = getVentureRaw(ventureId);
  const conditional = conditionalOpen(review, v.plan);
  if (review.overall !== 'pass' && !conditional) { if (['researching', 'ir_open'].includes(v.status)) setStatus(ventureId, 'shelved', 'AI 리스크 분석 결과 투자 의향 접수 단계로 공개'); }
  else if (v.status === 'shelved') setStatus(ventureId, 'researching', conditional ? '조건부 공개 — 시범 판매로 결제 규모를 확인한 뒤 개업' : '사업 논리 검증 통과');
  return review;
}

/** 조건부 공개: 검증 AI가 고객 논리는 인정했지만 이 자리의 결제 근거가 부족하다고 본 '보완' 판정이고, 기획 AI가 추천안을 냈을 때.
 *  IR과 모집은 열되, 시범 판매·사전 예약으로 손익분기 결제 수를 확인하기 전에는 개업 자금을 집행하지 않는다는 조건을 붙인다. '반려'는 계속 보류한다. */
export const conditionalOpen = (review, plan) => review?.overall === 'revise' && !!plan?.recommendedId;

/** IR을 만들기 전에: 지금 사업계획 버전을 검증한 기록이 없으면 검증부터 한다. */
export async function ensureReviewed(ventureId, runId) {
  const v = getVentureRaw(ventureId);
  const r = v.plan.review;
  if (r && r.planVersion === v.planVersion) return r;
  return reviewAndRevise(ventureId, runId);
}
