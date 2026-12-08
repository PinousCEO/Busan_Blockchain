export const INTEREST_CHOICES = {
  interested: '참여하고 싶음', conditional: '조건을 확인한 뒤 결정', declined: '참여 의향 없음',
};

export const INTEREST_REASONS = {
  demand: '고객 수요와 예상 손익', site: '매장 위치와 임대 조건',
  escrow: '금고의 집행·환급 조건', voting: '투자자의 의결권', other: '기타',
};

// 같은 계획 버전에서도 선택한 업종·인테리어와 모집 목표가 바뀔 수 있다.
export function interestPlanKey(venture) {
  const active = venture.active;
  if (!active?.alternativeId || !Number.isSafeInteger(active.target) || active.target <= 0) return null;
  return JSON.stringify([venture.planVersion, active.alternativeId, active.conceptId ?? null, active.target]);
}
