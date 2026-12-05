// 모든 금액은 소수점 없는 테스트 KRWT다. 실거래 기록과 브라우저의 모의 계산이 같은 단위를 쓴다.
export function splitDemoTarget(target, minimum = 10000) {
  if (!Number.isSafeInteger(target) || target < minimum) throw new Error('시연 모집 목표가 최소 예치금보다 작습니다.');
  if (target < minimum * 3) return [target];
  const unit = 10 ** Math.floor(Math.log10(target / 4));
  const first = Math.max(minimum, Math.floor(target / 4 / unit) * unit);
  const second = Math.max(minimum, Math.floor(target * 0.35 / unit) * unit);
  return [first, second, target - first - second];
}

export function escrowTotals(count, events) {
  const positions = Array.from({ length: count }, () => ({ deposited: 0, refunded: 0, held: 0 }));
  let deposited = 0, refunded = 0;
  for (const { kind, participant, amount } of events) {
    const p = positions[participant];
    if (kind === 'deposit') { p.deposited += amount; p.held += amount; deposited += amount; }
    else if (kind === 'refund') { p.refunded += amount; p.held -= amount; refunded += amount; }
  }
  return { positions, deposited, refunded, balance: deposited - refunded };
}

export function parseDemoDeposit(input, remaining) {
  const value = String(input).trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) throw new Error('예치할 KRWT를 양의 정수로 입력하세요.');
  const amount = Number(value.replaceAll(',', ''));
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('예치할 KRWT를 양의 정수로 입력하세요.');
  if (amount > remaining) throw new Error('남은 모집액은 ' + remaining.toLocaleString('ko-KR') + ' KRWT입니다.');
  return amount;
}
