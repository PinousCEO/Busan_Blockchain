// 업종별 시장 근거 — 발표(IR)에서 인용하는 공식 통계. 출처를 연 페이지의 수치만 넣는다(2026-12-08 조회).
// say: 발표에서 그대로 읽는 문장. 숫자·기관·연도는 출처 기사·보고서의 표기를 따른다.
const WORKING_COUPLES = { id: 'dual-income-2025', say: '국가데이터처의 2025년 하반기 지역별 고용조사에서 맞벌이 가구 비중은 48.6%로 역대 가장 높았습니다.', value: '48.6%',
  source: '국가데이터처 2025년 하반기 지역별고용조사(맞벌이 가구 및 1인 가구 취업 현황)', url: 'https://www.dt.co.kr/article/12068350' };
const READY_MEALS = { id: 'ready-meal-2024', say: '한국농촌경제연구원의 2024년 식품소비행태조사에서 간편식을 주 1회 이상 사는 가구는 전체의 30%였습니다.', value: '30%',
  source: '한국농촌경제연구원 2024 식품소비행태조사', url: 'https://www.thinkfood.co.kr/news/articleView.html?idxno=101719' };
const PET_HOUSEHOLDS = { id: 'pet-households-2024', say: 'KB금융의 2025 한국 반려동물 보고서에 따르면 반려동물을 키우는 가구는 591만 가구로 전체의 26.7%입니다.', value: '26.7%',
  source: 'KB금융지주 경영연구소 2025 한국 반려동물 보고서(2024년 말 기준)', url: 'https://kbthink.com/investment/deepdive/research/250629-2.html' };
const SINGLE_HOUSEHOLDS = { id: 'single-households-2024', say: '국가데이터처의 2024년 하반기 조사에서 1인 가구는 800만 3천 가구로 처음 800만을 넘었습니다.', value: '800만 3천 가구',
  source: '통계청(현 국가데이터처) 2024년 하반기 지역별고용조사', url: 'https://www.etoday.co.kr/news/view/2480328' };
const UNMANNED_ICECREAM = { id: 'unmanned-icecream-2022', say: '업계 집계로 무인 아이스크림 할인점은 2019년 1,975곳에서 2022년 6,682곳으로 늘었습니다.', value: '6,682곳',
  source: '빙과업계 추정치(쿠키뉴스 2023-06-19 보도)', url: 'https://www.kukinews.com/article/view/kuk202306190196' };
export const GWANGALLI_VISITORS = { id: 'gwangalli-2024', say: '부산관광공사의 2024년 조사에서 부산을 찾은 외국인 관광객의 58.5%가 광안리해수욕장을 방문했습니다.', value: '58.5%',
  source: '부산관광공사 2024 부산 방문 관광객 실태조사(외국인 1,060명)', url: 'https://www.pressian.com/pages/articles/2025061712255339733' };

const BY_TYPE = {
  banchan: [WORKING_COUPLES, READY_MEALS],
  salad_sandwich: [READY_MEALS, SINGLE_HOUSEHOLDS],
  pet_supplies: [PET_HOUSEHOLDS],
  self_laundry: [SINGLE_HOUSEHOLDS],
  unmanned_icecream: [UNMANNED_ICECREAM],
  study_cafe: [],
  unmanned_photo: [],
  flower: [],
  coin_karaoke: [],
  dessert_shop: [],
  takeout_cafe: [],
};
/** 업종에 맞는 시장 근거(없으면 빈 배열). 광안리 인근(수영구 민락·광안·남천) 관광 업종에는 광안리 방문 통계를 더한다 */
export function marketFactsFor(typeId, { sigungu, adong } = {}) {
  const facts = [...(BY_TYPE[typeId] || [])];
  if (sigungu === '수영구' && /민락|광안|남천/.test(adong || '') && ['dessert_shop', 'unmanned_photo', 'unmanned_icecream', 'takeout_cafe'].includes(typeId)) facts.push(GWANGALLI_VISITORS);
  return facts;
}
