export const PILOT_WEEKS = 4;
export const POS_COLUMNS = ['결제일', '주문번호', '고객코드', '결제금액', '취소금액'];
export const POS_FILE_LIMIT = 1024 * 1024;
export const PILOT_DECISIONS = { continue: '기존 제안 유지', revise: '조건 조정 제안', stop: '진행 보류 제안' };
const koreaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' });
export const koreaToday = () => koreaDate.format(new Date());
export function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const value = new Date(day + 'T00:00:00Z');
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === day;
}
export function pilotDates(start) {
  const epoch = Date.parse(start + 'T00:00:00Z');
  return Array.from({ length: PILOT_WEEKS * 7 }, (_, i) => new Date(epoch + i * 86400000).toISOString().slice(0, 10));
}
