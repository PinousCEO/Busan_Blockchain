import { q, now, uid } from '../db.js';
import { pilotOperations } from './pilot-operations.js';
import { koreaToday, validDay } from '../../shared/pilot.js';

export const evidenceTopics = ['customer_need', 'substitute_gap', 'paid_volume'];
const fail = message => { throw Object.assign(new Error(message), {status:400}); };
export function recordComparable(v, body, author) {
  if (v.planVersion !== body.planVersion || !v.plan.alternatives?.some(a => a.id === body.alternativeId))
    fail('최신 계획과 비교할 사업 대안을 선택하세요.');
  const { start, end, tradingDays, orders, cancellations, share, sourceUrl, comparison } = body;
  const periodDays = (Date.parse(end)-Date.parse(start))/86400000 + 1;
  if (!validDay(start) || !validDay(end) || end < start || end > koreaToday() ||
    !Number.isSafeInteger(tradingDays) || tradingDays < 1 || tradingDays > periodDays) fail('관측 기간과 실제 영업일을 확인하세요.');
  if (![orders,cancellations].every(n=>Number.isSafeInteger(n) && n >= 0) || cancellations > orders ||
    !Number.isFinite(share) || share <= 0 || share > 1) fail('주문·전액 취소 건수와 적용 비율을 확인하세요.');
  let url;
  try { url = new URL(sourceUrl); } catch { fail('비교 매장의 거래 집계 원문 주소를 입력하세요.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 1800 ||
    typeof comparison !== 'string' || comparison.trim().length < 1 || comparison.length > 1500) fail('원문과 입지·가격·시간대 차이, 비율을 적용한 이유를 기록하세요.');
  const id = uid('obs_');
  const details = {id,type:'comparable',start,end,tradingDays,orders,cancellations,net:orders-cancellations,share,
    sourceUrl:url.href,comparison:comparison.trim(),author};
  q.run('INSERT INTO market_observations VALUES(?,?,?,?,?,?)',id,v.id,body.planVersion,body.alternativeId,JSON.stringify(details),now());
  return id;
}
export function volumeSources(v, alternativeId = v.plan.recommendedId) {
  const sources = q.all('SELECT details FROM market_observations WHERE venture_id=? AND plan_version=? AND alternative_id=? ORDER BY rowid DESC',
    v.id,v.planVersion,alternativeId).map(r=>JSON.parse(r.details));
  if (alternativeId === v.plan.recommendedId) {
    const r = pilotOperations(v);
    const days = r.calendar?.filter(d=>d.reconciled);
    if (days?.length && r.totals.pending === 0) sources.unshift({id:'pilot:'+r.fingerprint,type:'pilot',start:days[0].day,end:days.at(-1).day,
      tradingDays:days.length,net:r.totals.paid,share:1,sourceUrl:'/?venture='+encodeURIComponent(v.id)+'&tab=pilot',
      comparison:'같은 점포의 담당자 마감과 POS가 일치하는 영업일 기준'});
  }
  return sources.map(s=>({...s,daily:s.net*s.share/s.tradingDays}));
}
export function requireInvestmentReview(assessment, evidence, observation, breakEven, plannedDaily) {
  if (!assessment.customer_checks?.some(c => c.holds === 'yes') ||
      !assessment.assumption_checks?.some(c => c.field === 'dailyVisitors' && c.judgement === 'reasonable') ||
      assessment.assumption_checks.some(c => c.field === 'dailyVisitors' && c.judgement !== 'reasonable'))
    fail('핵심 고객군의 구매 이유와 하루 유료 결제 가정을 다시 심사하세요.');
  const claims = new Set();
  for (const topic of evidenceTopics) {
    const e = evidence.find(e=>e.topic === topic && e.source?.trim() && e.finding?.trim() && e.implication?.trim() &&
      assessment.fact_checks?.[e.fact_index]?.result === 'confirmed' && !claims.has(assessment.fact_checks[e.fact_index].claim?.trim()));
    if (!e) fail(topic+'의 고유한 관측 사실과 출처를 연결하세요.');
    claims.add(assessment.fact_checks[e.fact_index].claim?.trim());
  }
  if (!observation || !Number.isFinite(observation.daily) || !Number.isFinite(breakEven) || !Number.isFinite(plannedDaily) ||
      observation.daily < Math.max(breakEven,plannedDaily)) fail('거래 원자료의 하루 순결제가 손익분기와 계획 결제 수를 뒷받침해야 합니다.');
  if (!evidence.some(e=>e.topic==='paid_volume' && (e.source===observation.sourceUrl || e.source===observation.id)))
    fail('결제 규모의 출처로 선택한 관측 자료의 원문 주소 또는 ID를 인용하세요.');
}
