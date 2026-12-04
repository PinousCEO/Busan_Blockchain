// 플랫폼 공통 정책 문구 — 화면·발표·질의응답이 같은 문구를 쓴다.

export const GOVERNANCE_ITEMS = [
  '후보 부지의 선택과 확정', '사업 방향과 주요 상품', '인테리어 가안', '중요한 예산 변경',
  '매니저와 주요 채용 조건', '광고안과 광고 예산', '추가 자금 모집', '사업 유지·개선·매각·종료',
];

export const VOTE_RULE = { basis: '회원 1인 1표', quorum: 0.5, pass: 0.5, text: '참여 회원 과반이 투표하고, 투표한 회원의 과반이 찬성하면 가결' };

export const PROCESS_STEPS = [
  { key: 'ir', label: 'IR 공개', detail: 'AI가 조사·기획한 내용을 공개하고 질문을 받는다' },
  { key: 'funding', label: '모집', detail: '사업별 에스크로에 예치한다. 목표를 채우지 못하면 집행하지 않는다' },
  { key: 'field', label: '현장 확인', detail: '현장 담당자가 공실·임대 가능·면적·조건·시설을 확인하고 사진을 올린다' },
  { key: 'contract', label: '부지 확정·계약', detail: '참여자 의결로 부지를 확정하고 조건이 맞는 지출부터 집행한다' },
  { key: 'build', label: '공사', detail: '의결한 인테리어 가안으로 공사하고 공정별로 검수 후 지급한다' },
  { key: 'hire', label: '채용·광고', detail: '급여안과 광고안을 의결하고 집행한다' },
  { key: 'open', label: '개업 정산', detail: '실제 설립비를 확정하고 남는 자본을 참여 비율대로 돌려준다' },
  { key: 'operate', label: '운영·정산', detail: '매일 회계를 갱신하고 확정된 분배 가능 현금만 분배한다' },
];

export const REFUND_RULES = [
  '현장 확인에서 핵심 전제(공실·임대 가능 등)가 틀린 것으로 확인되면 사업을 중지한다',
  '자금을 쓰지 않았고 구속력 있는 지급 의무도 없으면 예치금 전액을 돌려준다',
  '실패한 사업의 예치금을 다른 부지로 자동으로 옮기지 않는다',
  '개업 후 필요 이상으로 남은 자본은 참여 비율대로 돌려주며 영업 수익과 구분해 표시한다',
];

// 결론 먼저: 추천 → 근거 → 대안마다의 장점 → 경쟁 → 매장 → 돈 → 모집 → 중단 조건
export const IR_CHAPTERS = [
  { key: 'recommend', no: 1, title: 'AI의 추천' },
  { key: 'reasons', no: 2, title: '추천하는 근거' },
  { key: 'alternatives', no: 3, title: '각 사업이 주는 편의' },
  { key: 'counter', no: 4, title: '경쟁과 차별점' },
  { key: 'space', no: 5, title: '매장을 이용하는 모습' },
  { key: 'budget', no: 6, title: '필요한 돈과 수익 구조' },
  { key: 'funding', no: 7, title: '모집 조건과 공동 의결' },
  { key: 'risks', no: 8, title: '중단·환급 조건' },
];
