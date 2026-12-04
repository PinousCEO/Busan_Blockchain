// 사업 재무 모델 — 서버(AI 발표·Q&A)와 화면(패널·민감도 조정)이 같은 계산을 쓴다.
// 금액 단위: 원(KRW)

export const RESERVE_RATE = 0.3;

export function staffMonthly(staff = []) {
  return staff.reduce((s, x) => s + (x.count || 0) * (x.monthlyWage || 0), 0);
}

/** @param {object} a 가정값 */
export function compute(a, opts = {}) {
  const mult = opts.interiorMultiplier ?? a.interiorMultiplier ?? 1;
  const interior = Math.round(a.areaM2 * a.interiorPerM2 * mult);
  const setupItems = [
    { code: 'deposit', label: '임대 보증금', amount: a.deposit },
    { code: 'interior', label: '인테리어·간판 공사', amount: interior },
    { code: 'equipment', label: '장비·설비', amount: a.equipment },
    { code: 'inventory', label: '초도 재고', amount: a.initialInventory },
    { code: 'opening', label: '인허가·개업 준비', amount: a.openingMisc },
  ];
  const setup = setupItems.reduce((s, x) => s + x.amount, 0);

  const wages = staffMonthly(a.staff);
  const revenue = Math.round(a.dailyVisitors * a.ticket * a.openDays);
  const cogs = Math.round(revenue * a.cogsRate);
  const fee = Math.round(revenue * a.cardFeeRate);
  const fixedItems = [
    { code: 'rent', label: '임대료', amount: a.monthlyRent },
    { code: 'wage', label: '인건비', amount: wages },
    { code: 'utility', label: '관리비·공과금', amount: a.utilities },
    { code: 'ad', label: '광고비', amount: a.adsMonthly },
    { code: 'misc', label: '기타 운영비', amount: a.miscMonthly },
  ];
  const fixed = fixedItems.reduce((s, x) => s + x.amount, 0);

  // 초기 운영자금: 준비 기간 임대료·관리비 + 초기 N개월 고정비 + 재고 보충 1회분
  const restock = Math.round(a.initialInventory * (a.restockShare ?? 1));
  const opexItems = [
    { code: 'prep_rent', label: `준비 기간 임대료·관리비 (${a.prepMonths}개월)`, amount: Math.round(a.prepMonths * (a.monthlyRent + a.utilities * 0.5)) },
    { code: 'runway_rent', label: `초기 임대료 (${a.runwayMonths}개월)`, amount: a.runwayMonths * a.monthlyRent },
    { code: 'runway_wage', label: `초기 급여 (${a.runwayMonths}개월)`, amount: a.runwayMonths * wages },
    { code: 'runway_utility', label: `초기 관리비·공과금 (${a.runwayMonths}개월)`, amount: a.runwayMonths * a.utilities },
    { code: 'runway_ad', label: `초기 광고 (${a.runwayMonths}개월)`, amount: a.runwayMonths * a.adsMonthly },
    { code: 'runway_misc', label: `기타 운영비 (${a.runwayMonths}개월)`, amount: a.runwayMonths * a.miscMonthly },
    { code: 'restock', label: '재고 보충', amount: restock },
  ];
  const opex = opexItems.reduce((s, x) => s + x.amount, 0);

  const base = setup + opex;
  const reserve = Math.round(base * RESERVE_RATE);
  const target = base + reserve;

  const margin = 1 - a.cogsRate - a.cardFeeRate;
  const profit = revenue - cogs - fee - fixed;
  const bepRevenue = margin > 0 ? Math.round(fixed / margin) : null;
  const bepDailyVisitors = bepRevenue != null ? Math.ceil((bepRevenue / (a.ticket * a.openDays)) * 10) / 10 : null;
  const paybackMonths = profit > 0 ? Math.round((base / profit) * 10) / 10 : null;

  return {
    setupItems, setup, opexItems, opex, base, reserve, target,
    interior, wages, revenue, cogs, fee, fixedItems, fixed, margin, profit,
    bepRevenue, bepDailyVisitors, paybackMonths,
    safety: bepDailyVisitors ? Math.round((a.dailyVisitors / bepDailyVisitors - 1) * 1000) / 10 : null, // 손익분기 대비 여유(%)
  };
}

export const won = (n) => (n == null || Number.isNaN(n) ? '—' : Math.round(n).toLocaleString('ko-KR') + '원');
export function manwon(n, digits = 0) {
  if (n == null || Number.isNaN(n)) return '—';
  const v = n / 10000;
  if (Math.abs(v) >= 10000) return (v / 10000).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + '억원';
  return v.toLocaleString('ko-KR', { maximumFractionDigits: digits }) + '만원';
}

// 발표 대본용 한국어 금액 읽기(음성 합성기가 자연스럽게 읽도록)
export function profitLabel(amount) {
  if (amount == null || !Number.isFinite(amount)) return '계산 자료 없음';
  if (amount === 0) return '손익 균형';
  const magnitude = Math.abs(amount);
  return (magnitude < 10000 ? won(magnitude) : manwon(magnitude)) + (amount < 0 ? ' 적자' : ' 흑자');
}

export function spokenWon(n) {
  if (n == null) return '미정';
  const v = Math.round(n / 10000);
  if (v === 0) return '0원';
  const eok = Math.floor(Math.abs(v) / 10000);
  const man = Math.abs(v) % 10000;
  let s = '';
  if (eok) s += `${eok}억 `;
  if (man) s += `${man.toLocaleString('ko-KR')}만 `;
  return (v < 0 ? '마이너스 ' : '') + s.trim() + '원';
}

// 가정값 변경 적용(민감도·질문 재계산)
export function withOverrides(a, o = {}) {
  const b = { ...a, staff: (a.staff || []).map((s) => ({ ...s })) };
  for (const [k, v] of Object.entries(o)) {
    if (v == null) continue;
    if (k === 'staffCount') {
      // 상주 인력 수를 조정: 0이면 무인 운영
      let remain = Number(v);
      b.staff = b.staff.map((s) => { const c = Math.max(0, Math.min(s.count, remain)); remain -= c; return { ...s, count: c }; });
    } else if (k in b && typeof b[k] === 'number') b[k] = Number(v);
  }
  return b;
}
