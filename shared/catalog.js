// 업종 분류(상가정보 소분류 기준)와 사업 유형 카탈로그
// ※ 사업 유형의 비용·매출 기준값은 "기획 가정"이다. 견적·현장 확인 전 값이며 화면에서 가정으로 표시한다.

export const DESSERT_SUBS = ['빵/도넛', '아이스크림/빙수', '떡/한과'];
export const GRILL_SUBS = ['돼지고기 구이/찜', '소고기 구이/찜', '곱창 전골/구이', '닭/오리고기 구이/찜', '해산물 구이/찜'];
export const FRY_SUBS = ['치킨', '일식 카레/돈가스/덮밥', '전/부침개'];
// 소분류만으로는 주메뉴를 알 수 없는 업종(메뉴 미확인)
export const MENU_UNKNOWN_SUBS = ['백반/한정식', '기타 한식 음식점', '경양식', '요리 주점', '기타 일식 음식점', '그 외 기타 간이 음식점',
  '뷔페', '구내식당', '패밀리레스토랑', '기타 서양식 음식점', '일반 유흥 주점', '무도 유흥 주점', '기타 동남아식 전문', '분류 안된 외국식 음식점'];

export const GROUPS = {
  restaurant: { label: '음식점', color: '#E4572E' },
  cafe: { label: '카페', color: '#8C5E34' },
  dessert: { label: '디저트', color: '#D6338A' },
  bar: { label: '주점', color: '#6B4FBB' },
  convenience: { label: '편의점·슈퍼', color: '#1F8A70' },
  retail: { label: '소매', color: '#3A7CA5' },
  service: { label: '생활서비스', color: '#7A8794' },
  other: { label: '기타', color: '#A9B1B8' },
};

export function storeGroup(s) {
  const l = s.cat_l_name, m = (s.cat_m_name || '').trim(), sub = s.cat_s_name;
  if (l === '음식') {
    if (sub === '카페') return 'cafe';
    if (DESSERT_SUBS.includes(sub)) return 'dessert';
    if (m === '주점') return 'bar';
    return 'restaurant';
  }
  if (l === '소매') return sub === '편의점' || sub === '슈퍼마켓' ? 'convenience' : 'retail';
  if (['수리·개인', '예술·스포츠', '교육', '보건의료', '숙박'].includes(l)) return 'service';
  return 'other';
}

export function menuTrait(sub) {
  if (GRILL_SUBS.includes(sub)) return 'grill';
  if (FRY_SUBS.includes(sub)) return 'fry';
  if (MENU_UNKNOWN_SUBS.includes(sub)) return 'unknown';
  return 'other';
}

const P = (role, count, monthlyWage, note) => ({ role, count, monthlyWage, note });

export const ARCHETYPES = [
  {
    id: 'unmanned_icecream', name: '무인 아이스크림 매장', needsGroundFloor: true, unmanned: true,
    competitorSubs: ['아이스크림/빙수'], softCompetitorSubs: ['편의점'],
    drivers: { grillFry: 1.0, restaurants: 0.5, bars: 0.4, residential: 0.6, students: 0.4 },
    hours: '24시간 무인 운영', peak: ['저녁 식후 19~22시', '심야 22~01시'],
    equipmentList: ['냉동 쇼케이스 6대', '무인 결제 키오스크', 'CCTV·출입 관제', '진열 선반'],
    defaults: { areaM2: 33, interiorPerM2: 450000, equipment: 14000000, initialInventory: 7000000, openingMisc: 2000000,
      staff: [P('매장 관리(파트타임)', 1, 600000, '하루 1~2시간 재고 보충·청소')], utilities: 550000, adsMonthly: 200000, miscMonthly: 300000,
      dailyVisitors: 85, ticket: 5500, openDays: 30, cogsRate: 0.62, cardFeeRate: 0.015 },
  },
  {
    id: 'takeout_cafe', name: '소규모 테이크아웃 카페', needsGroundFloor: true,
    competitorSubs: ['카페'], softCompetitorSubs: ['편의점'],
    drivers: { offices: 0.9, students: 0.8, transit: 0.8, restaurants: 0.4, lodging: 0.3 },
    hours: '08:00~21:00', peak: ['출근·등교 08~10시', '점심 직후 12~14시'],
    equipmentList: ['2그룹 에스프레소 머신', '그라인더 2대', '제빙기', '냉장·냉동고', 'POS·키오스크'],
    defaults: { areaM2: 26, interiorPerM2: 900000, equipment: 22000000, initialInventory: 2500000, openingMisc: 3000000,
      staff: [P('매니저', 1, 2500000, '오픈·발주·정산'), P('파트타임', 2, 1100000, '피크 시간 2교대')], utilities: 500000, adsMonthly: 300000, miscMonthly: 400000,
      dailyVisitors: 150, ticket: 4300, openDays: 30, cogsRate: 0.35, cardFeeRate: 0.015 },
  },
  {
    id: 'dessert_shop', name: '디저트 전문점', needsGroundFloor: true,
    competitorSubs: ['빵/도넛', '떡/한과', '아이스크림/빙수'], softCompetitorSubs: ['카페'],
    drivers: { grillFry: 0.8, restaurants: 0.7, students: 0.6, lodging: 0.5, cafes: 0.2 },
    hours: '11:00~22:00', peak: ['오후 14~17시', '저녁 식후 19~21시'],
    equipmentList: ['컨벡션 오븐', '쇼케이스 냉장고', '반죽기·작업대', '포장 설비', 'POS'],
    defaults: { areaM2: 33, interiorPerM2: 1100000, equipment: 28000000, initialInventory: 3000000, openingMisc: 3000000,
      staff: [P('제과 매니저', 1, 2800000, '생산·품질'), P('파트타임', 1, 1200000, '판매·포장')], utilities: 600000, adsMonthly: 400000, miscMonthly: 400000,
      dailyVisitors: 75, ticket: 9500, openDays: 26, cogsRate: 0.38, cardFeeRate: 0.015 },
  },
  {
    id: 'self_laundry', name: '셀프 빨래방', needsGroundFloor: true, unmanned: true,
    competitorSubs: ['셀프 빨래방'], softCompetitorSubs: ['세탁소'],
    drivers: { residential: 1.0, students: 0.8 },
    hours: '24시간 무인 운영', peak: ['저녁 19~23시', '주말 오전'],
    equipmentList: ['세탁기 5대', '건조기 5대', '코인·카드 결제기', '세제 자판기', 'CCTV'],
    defaults: { areaM2: 40, interiorPerM2: 600000, equipment: 65000000, initialInventory: 1000000, openingMisc: 3000000,
      staff: [P('매장 관리(파트타임)', 1, 500000, '하루 1시간 청소·점검')], utilities: 1500000, adsMonthly: 150000, miscMonthly: 400000,
      dailyVisitors: 55, ticket: 6500, openDays: 30, cogsRate: 0.08, cardFeeRate: 0.015 },
  },
  {
    id: 'study_cafe', name: '스터디 카페', needsGroundFloor: false, unmanned: true,
    competitorSubs: ['독서실/스터디 카페'], softCompetitorSubs: ['카페'],
    drivers: { students: 1.0, residential: 0.5, transit: 0.4 },
    hours: '24시간 무인 운영', peak: ['시험 기간 종일', '평일 18~24시'],
    equipmentList: ['좌석 60석', '무인 키오스크·출입 통제', '공조·환기 설비', '스낵 바'],
    defaults: { areaM2: 130, interiorPerM2: 700000, equipment: 25000000, initialInventory: 1000000, openingMisc: 3000000,
      staff: [P('매장 관리(파트타임)', 1, 900000, '청소·민원 대응')], utilities: 1300000, adsMonthly: 300000, miscMonthly: 400000,
      dailyVisitors: 80, ticket: 6000, openDays: 30, cogsRate: 0.07, cardFeeRate: 0.015 },
  },
  {
    id: 'unmanned_photo', name: '무인 셀프 사진관', needsGroundFloor: true, unmanned: true,
    competitorSubs: ['사진촬영업'], softCompetitorSubs: [],
    drivers: { students: 0.9, bars: 0.7, restaurants: 0.5, lodging: 0.5, cafes: 0.3 },
    hours: '24시간 무인 운영', peak: ['저녁 18~23시', '주말 오후'],
    equipmentList: ['촬영 부스 3대', '인화기', '소품·거울 존', 'CCTV'],
    defaults: { areaM2: 26, interiorPerM2: 800000, equipment: 36000000, initialInventory: 1500000, openingMisc: 2000000,
      staff: [P('매장 관리(파트타임)', 1, 500000, '소모품 교체·청소')], utilities: 350000, adsMonthly: 300000, miscMonthly: 300000,
      dailyVisitors: 60, ticket: 5500, openDays: 30, cogsRate: 0.12, cardFeeRate: 0.015 },
  },
  {
    id: 'salad_sandwich', name: '샐러드·샌드위치 전문점', needsGroundFloor: true,
    competitorSubs: ['토스트/샌드위치/샐러드'], softCompetitorSubs: ['김밥/만두/분식', '버거'],
    drivers: { offices: 1.0, students: 0.6, transit: 0.5, fitness: 0.6 },
    hours: '08:00~20:00', peak: ['점심 11~13시', '아침 08~09시'],
    equipmentList: ['냉장 토핑 테이블', '샌드위치 그릴', '냉장 쇼케이스', 'POS·배달 단말'],
    defaults: { areaM2: 30, interiorPerM2: 850000, equipment: 15000000, initialInventory: 2500000, openingMisc: 3000000,
      staff: [P('매니저', 1, 2500000, '조리·발주'), P('파트타임', 1, 1100000, '점심 피크')], utilities: 450000, adsMonthly: 300000, miscMonthly: 400000,
      dailyVisitors: 80, ticket: 8500, openDays: 26, cogsRate: 0.4, cardFeeRate: 0.015 },
  },
  {
    id: 'banchan', name: '반찬 가게', needsGroundFloor: true,
    competitorSubs: ['반찬/식료품 소매업'], softCompetitorSubs: ['슈퍼마켓'],
    drivers: { residential: 1.0, offices: 0.3, transit: 0.3 },
    hours: '10:00~20:00', peak: ['퇴근 17~20시'],
    equipmentList: ['조리 설비', '냉장 쇼케이스', '진공 포장기', 'POS'],
    defaults: { areaM2: 33, interiorPerM2: 600000, equipment: 14000000, initialInventory: 3000000, openingMisc: 3000000,
      staff: [P('조리 매니저', 1, 2600000, '조리·위생'), P('파트타임', 1, 1100000, '판매')], utilities: 500000, adsMonthly: 200000, miscMonthly: 400000,
      dailyVisitors: 55, ticket: 13000, openDays: 26, cogsRate: 0.48, cardFeeRate: 0.015 },
  },
  {
    id: 'flower', name: '꽃집', needsGroundFloor: false,
    competitorSubs: ['꽃집'], softCompetitorSubs: [],
    drivers: { cafes: 0.5, restaurants: 0.4, students: 0.5, offices: 0.4, transit: 0.5 },
    hours: '10:00~20:00', peak: ['졸업·기념일 시즌', '금·토 오후'],
    equipmentList: ['꽃 냉장고', '작업대', '포장 자재'],
    defaults: { areaM2: 26, interiorPerM2: 600000, equipment: 6000000, initialInventory: 3000000, openingMisc: 2000000,
      staff: [P('플로리스트 매니저', 1, 2400000, '제작·판매')], utilities: 300000, adsMonthly: 300000, miscMonthly: 300000,
      dailyVisitors: 14, ticket: 28000, openDays: 26, cogsRate: 0.45, cardFeeRate: 0.015 },
  },
  {
    id: 'coin_karaoke', name: '코인 노래연습장', needsGroundFloor: false,
    competitorSubs: ['노래방'], softCompetitorSubs: [],
    drivers: { students: 0.9, bars: 0.8, restaurants: 0.4 },
    hours: '12:00~02:00', peak: ['저녁 19~24시'],
    equipmentList: ['노래 부스 14실', '코인·카드 결제기', '방음·공조 설비'],
    defaults: { areaM2: 100, interiorPerM2: 800000, equipment: 45000000, initialInventory: 500000, openingMisc: 4000000,
      staff: [P('파트타임', 2, 1100000, '카운터·청소 2교대')], utilities: 900000, adsMonthly: 200000, miscMonthly: 400000,
      dailyVisitors: 110, ticket: 4500, openDays: 30, cogsRate: 0.05, cardFeeRate: 0.015 },
  },
  {
    id: 'pet_supplies', name: '반려동물 용품·간식점', needsGroundFloor: true,
    competitorSubs: ['애완동물/애완용품 소매업'], softCompetitorSubs: [],
    drivers: { residential: 1.0, transit: 0.2 },
    hours: '10:00~21:00', peak: ['저녁 산책 시간 18~21시', '주말'],
    equipmentList: ['진열 선반', '냉동 간식 쇼케이스', 'POS'],
    defaults: { areaM2: 33, interiorPerM2: 550000, equipment: 5000000, initialInventory: 9000000, openingMisc: 2000000,
      staff: [P('매니저', 1, 2300000, '판매·발주')], utilities: 300000, adsMonthly: 200000, miscMonthly: 300000,
      dailyVisitors: 22, ticket: 21000, openDays: 28, cogsRate: 0.6, cardFeeRate: 0.015 },
  },
];

export const archetype = (id) => ARCHETYPES.find((a) => a.id === id);

// 업종별 고객 상식: "주변에 시설이 있다"와 "그 시설 이용자가 고객이 된다"는 다르다.
// who = 실제로 이 업종에 돈을 쓰는 사람, notWho = 근처에 있어도 고객이 되기 어려운 사람(흔한 오판).
// 지수 계산에는 쓰지 않고, 기획 AI와 검증 AI가 고객 논리를 세우고 반박할 때 기준으로 쓴다.
export const DEMAND_NOTES = {
  unmanned_icecream: { who: ['걸어서 5분 안에 사는 세대(아이가 있는 가정)', '학원·학교를 오가는 초중고생', '식사·술자리 뒤 걸어서 귀가하는 사람'], notWho: ['차로 지나가는 통행량', '숙박객(편의점에서 해결)'], visitBasis: '하루 결제 건수' },
  takeout_cafe: { who: ['출근·등교 동선의 보행자(역·정류장·사무실·대학 앞)', '점심 직후의 직장인', '관광지라면 산책하는 관광객'], notWho: ['주거지 안쪽 거주자(집·배달로 해결)', '앉아서 오래 머물 자리를 찾는 손님'], visitBasis: '하루 결제 건수' },
  dessert_shop: { who: ['식사 뒤 2차로 들르는 20~30대', '선물·포장 구매', '관광 상권이면 관광객'], notWho: ['매일 반복 구매하는 거주자는 적다'], visitBasis: '하루 결제 건수' },
  self_laundry: { who: ['세탁기·건조기가 없거나 작은 원룸·고시원·오피스텔 1인 가구', '대학 자취생', '이불·대형 빨래를 맡기러 오는 인근 세대(도보·차량 5분)'], notWho: ['호텔·리조트·펜션 투숙객(숙소 세탁 서비스가 있고 1~2박이라 빨래할 일이 없다)', '당일 관광객', '세탁기·건조기를 갖춘 아파트 세대의 일상 세탁'], visitBasis: '하루 세탁·건조 이용 횟수' },
  study_cafe: { who: ['중고생(학원가·학교 인근)', '대학생·취업 준비생', '자격증을 준비하는 직장인'], notWho: ['관광객', '유흥 상권 방문객'], visitBasis: '하루 이용권 결제 건수' },
  unmanned_photo: { who: ['10~20대 친구·연인 모임(번화가·대학가·관광지 보행 동선)', '술자리 전후에 들르는 일행'], notWho: ['주거지 거주자의 반복 수요', '중장년 가족 단위 손님'], visitBasis: '하루 촬영 팀 수' },
  salad_sandwich: { who: ['평일 점심의 직장인', '헬스·필라테스 이용자', '대학생'], notWho: ['저녁·주말 유흥객', '가족 단위 관광객'], visitBasis: '하루 결제 건수' },
  banchan: { who: ['인근 주거 세대(맞벌이·1~2인·고령 가구)', '퇴근 동선에 있는 거주자'], notWho: ['관광객·숙박객', '가격에 민감한 대학 자취생'], visitBasis: '하루 결제 건수' },
  flower: { who: ['기념일·행사 예약 주문(예식장·병원·학교 인근)', '사무실 정기 배송'], notWho: ['지나가다 사는 충동구매는 비중이 작다'], visitBasis: '하루 주문 건수' },
  coin_karaoke: { who: ['10~20대(학교·학원가·대학가)', '술자리 전후의 일행'], notWho: ['가족 주거지 거주자', '고령층'], visitBasis: '하루 이용 팀 수' },
  pet_supplies: { who: ['반려동물을 키우는 인근 세대', '산책로를 이용하는 반려인'], notWho: ['관광객(구매액이 작다)', '온라인 가격과 비교하는 대량 구매 고객'], visitBasis: '하루 결제 건수' },
};

// 임대 조건 가정(매물 미확보 시) — 화면에 "가정값"으로 표시하고 현장 확인 대상에 넣는다.
export const RENT_ASSUMPTION = {
  firstFloorPerM2: 40000, upperFloorPerM2: 20000, depositMonths: 10, prepMonths: 2, runwayMonths: 3,
  note: '임대 매물 자료를 확보하지 못해 둔 기획 가정값(1층 ㎡당 월 4만원, 2층 이상 ㎡당 월 2만원, 보증금은 월세 10개월분). 현장 확인 시 실제 조건으로 교체한다.',
};

export const VENTURE_STATUS = {
  researching: { label: '조사 중', color: '#7A8794' },
  shelved: { label: '투자 의향 접수 중', color: '#3E7CB1' }, // 예치 모집 전: 사업계획·리스크 분석을 공개하고 의향만 받는다
  ir_open: { label: 'IR 공개', color: '#1F6FEB' },
  funding: { label: '모집 중', color: '#E4572E' },
  field_check: { label: '현장 확인', color: '#B7791F' },
  construction: { label: '공사 중', color: '#6B4FBB' },
  operating: { label: '운영 중', color: '#1F8A70' },
  halted: { label: '중단·환급', color: '#B42318' },
  closed: { label: '종료', color: '#4A5560' },
};
