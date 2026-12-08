// AI 사업 발굴·기획 실행(매물 → 상권 → 사업 탐색 → 예산 → 인테리어 가안 → 사업계획 저장)
import { runAgent } from './agent.js';
import { startTask, finishTask, failTask, updateTask } from '../tasks.js';
import { listVentures, ventureView, setStatus, getVentureRaw } from '../lib/ventures.js';
import { q } from '../db.js';

export { HOUSE_RULES, PLAN_RULES } from './rules.js';
import { HOUSE_RULES, PLAN_RULES } from './rules.js';
import { reviewAndRevise } from './reviewer.js';

const SYSTEM = `당신은 부산에서 공동 창업할 사업을 직접 발굴하고 기획하는 AI 창업 기획자입니다.
사람이 사업계획서를 내는 것이 아니라, 당신이 MCP 도구로 부산의 실제 자료를 조회해 후보 공간을 고르고 사업을 설계합니다.
${HOUSE_RULES}
${PLAN_RULES}`;

export async function planNewVenture({ sigungu = null, listingId = null, note = '', attempt = 1 } = {}) {
  const runId = startTask({ kind: 'plan', title: listingId ? '후보 공간 사업 기획' : `${sigungu || '부산'} 사업 후보 발굴`, purpose: '매물 후보를 조사하고 상권을 분석해 사업 대안과 예산, 인테리어 가안을 만든다',
    inputs: { sigungu, listingId }, nextAction: '사업계획 저장 후 IR 작성' });
  const before = new Set(listVentures().map((v) => v.id));
  const planned = listVentures().map((v) => `${v.name}(${getVentureRaw(v.id).plan?.listingId})`).join(', ') || '없음';
  const prompt = `다음 순서로 일하십시오. 각 단계는 반드시 도구를 호출해 수행합니다.

1) [매물] busan-listings.list_providers 로 연결된 공급원을 확인합니다. daangn_realty 가 연결돼 있으면 refresh_listings(provider="daangn_realty", sigungu=…) 로 임대 매물(면적·층·보증금·월세 게시)을 먼저 수집하고, refresh_listings(provider="osm_unused") 로 미사용 점포 후보도 수집한 뒤 search_listings${sigungu ? `(sigungu="${sigungu}")` : ''} 로 후보를 봅니다.
   ${listingId ? `이번에는 listing_id="${listingId}" 를 대상으로 합니다.` : `이미 기획한 사업: ${planned}. already_planned 가 아닌 후보 가운데, 임대 조건(면적·층·보증금·월세)이 게시된 매물을 우선해, 소규모 공동 창업에 맞는 곳을 2~3곳 고릅니다. 월세·보증금이 소액 공동 창업에 과한 매물, 2층 이상인데 1층이 필요한 업종밖에 안 맞는 매물은 피합니다. 위치가 대략(location_approx)인 매물은 상권 분석이 그 주변 기준이라는 점을 site_rationale 에 밝힙니다. 대형 시설(마트 전체, 회의시설 등)은 피합니다. 고른 후보마다 business-explorer.screen_business_types 를 먼저 호출해 상권 성격과 유형별 적합 지수를 보고, 적합한 사업 유형이 실제로 있는 자리를 정합니다. 모든 유형이 "약함"인 자리는 고르지 않습니다.`}
   정한 매물은 get_listing 으로 근거와 상태를 확인하고, get_area_photos 로 주변 사진을 붙입니다.
2) [상권] busan-commerce.trade_area_summary(반경 300m)로 업종 분포를 확인하고, dong_population 으로 행정동 인구·세대·1인 세대를 확인하고, category_gaps 로 부족·과밀 업종을, opening_hours_at 으로 금요일 21시(day=4,hour=21) 영업 기록을 확인합니다.
3) [사업 탐색] business-explorer.screen_business_types 결과에서 상권 성격(areaProfile)과 유형별 실제 고객(typicalCustomers)·고객이 아닌 사람(notCustomers)·주의 사항(cautions)을 읽습니다. 이 거리에 실제로 오는 사람이 고객이 되는 유형만 남기고, 경쟁점 거리와 층 조건을 함께 판단해 서로 다른 유형 3개를 대안으로 고릅니다. 지수가 높아도 고객 논리가 서지 않는 유형은 뺍니다. 각 대안마다 find_substitutes로 고객이 지금 쓰는 대체 구매처를 상호·업종에 걸쳐 조회하고, 원문 상품·가격·이용 조건을 비교합니다. 각 대안의 경쟁점은 busan-commerce.find_competitors 로 이름과 거리를 확인합니다.
4) [예산] 각 대안마다 venture-budget.estimate_budget 을 호출합니다(추천할 인테리어 가안의 배율을 interior_multiplier 로 넣어 계산). 이 입지에 맞게 바꿔야 할 가정(하루 유료 이용·결제 건수, 객단가 등)이 있으면 overrides 로 넣고 이유를 남깁니다. 근거 없이 낙관적으로 올리지 않습니다. 적자가 나는 대안이면 그대로 적자로 보고합니다.
5) [인테리어] 각 대안마다 interior-studio.get_space 와 list_interior_tiers 를 확인하고, 대안별로 성격이 다른 인테리어 가안 3개(이름, 분위기, 색상 팔레트 hex, 자재, 간판, 조명, 특징, 비용 배율)를 설계합니다.
6) [저장] business-explorer.save_business_plan 으로 저장합니다. observed_facts 에는 도구로 확인한 수치만, hypotheses 에는 해석과 확인 방법을 넣습니다. customer_logic 에는 고객군마다 누가·왜 여기서 돈을 쓰는지·근거·근거 수준을 넣습니다. market_evidence에 직접 확인한 구매 필요·기존 대안·손익 근거를 기록합니다. 자료로 지지할 아이템이 없으면 recommended_index=null로 저장합니다. 추천 이유, 유휴 공간 활용이 지역에 주는 도움, 주요 불확실성, 중단·환급 조건을 채웁니다.
${note ? '\n[추가 지시] ' + note : ''}
마지막 응답은 저장한 venture_id 와 추천안을 두세 문장으로 요약하십시오.`;
  try {
    const res = await runAgent({ system: SYSTEM, prompt, webSearch: true, mcp: ['busan-listings', 'busan-commerce', 'business-explorer', 'venture-budget', 'interior-studio'], runId, effort: 'high', timeoutMs: 1500000 });
    // 매물을 지정한 기획은 그 매물의 사업만 찾는다(여러 기획이 동시에 돌 때 다른 기획의 새 사업을 가져오지 않게)
    const forListing = (v) => getVentureRaw(v.id).plan?.listingId === listingId && getVentureRaw(v.id).planVersion > 0;
    const created = listingId ? (listVentures().find((v) => !before.has(v.id) && forListing(v)) || listVentures().find(forListing))
      : listVentures().find((v) => !before.has(v.id) && (!sigungu || v.sigungu === sigungu));
    if (!created) throw new Error('AI가 사업계획을 저장하지 않았습니다: ' + res.text.slice(0, 300));
    q.run('UPDATE ai_tasks SET venture_id=? WHERE id=? OR parent_id=?', created.id, runId, runId);
    // 다른 AI가 고객 논리를 반박한다. 통과하지 못하면 기획 AI가 한 번 고치고, 그래도 안 되면 보류한다.
    const review = await reviewAndRevise(created.id, runId);
    const passed = review.overall === 'pass';
    finishTask(runId, { summary: `${res.text.slice(0, 700)}\n\n[사업 논리 검증 ${review.round}차] ${review.overallLabel} — ${review.summary}`.slice(0, 1500), ventureId: created.id, review: review.overall, model: res.model, turns: res.turns, ms: res.ms, provider: res.provider }, passed ? 'IR 대본 작성' : '보류 — 다른 후보 공간 검토');
    // 지역만 지정받은 조사였다면, 보류된 자리 대신 다른 후보 공간으로 한 번 더 기획한다
    if (!passed && !listingId && attempt < 2) {
      const next = await planNewVenture({ sigungu, note: `${note ? note + ' ' : ''}앞서 기획한 "${created.name}"은 검증 AI가 반려했습니다(${review.summary}). 같은 이유로 반려될 자리는 피하십시오.`, attempt: attempt + 1 }).catch(() => null);
      if (next) return { ...next, shelved: [created.id, ...(next.shelved || [])] };
    }
    return { ventureId: created.id, runId, text: res.text, review };
  } catch (e) {
    failTask(runId, e, { blocked: e.code === 'AI_NOT_CONFIGURED', action: e.action });
    throw e;
  }
}
