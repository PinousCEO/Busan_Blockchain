export const evidenceTopics = ['customer_need', 'substitute_gap', 'paid_volume'];

// 새 심사 결과를 제출할 때만 호출한다.
export function requireInvestmentReview(assessment, evidence, supportedDaily, breakEven) {
  if (!assessment.customer_checks?.some(c => c.holds === 'yes') ||
      !assessment.assumption_checks?.some(c => c.field === 'dailyVisitors' && c.judgement === 'reasonable') ||
      assessment.assumption_checks.some(c => c.field === 'dailyVisitors' && c.judgement !== 'reasonable'))
    throw new Error('핵심 고객군의 구매 이유와 하루 유료 결제 가정을 다시 심사하세요.');
  for (const topic of evidenceTopics) {
    const supported = evidence.some(e => e.topic === topic && e.source?.trim() && e.finding?.trim() &&
      e.implication?.trim() && assessment.fact_checks?.[e.fact_index]?.result === 'confirmed');
    if (!supported) throw new Error(topic + '의 출처와 독립적으로 재확인한 사실을 연결하세요.');
  }
  if (!Number.isFinite(supportedDaily) || !Number.isFinite(breakEven) || supportedDaily < breakEven)
    throw new Error('자료에서 도출한 하루 결제 건수가 손익분기를 뒷받침하지 않습니다. 수요 추정이나 비용 구조를 다시 검토하세요.');
}
