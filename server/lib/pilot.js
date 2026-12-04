import { q, now, tx, uid } from '../db.js';
import { emit } from '../tasks.js';
import { koreaToday, pilotDates, validDay } from '../../shared/pilot.js';

export const pilotError = (status, message) => Object.assign(new Error(message), { status });
export const pilotOpen = (status) => ['ir_open', 'funding', 'field_check', 'construction'].includes(status);

export function fetchPeriod(key) {
  const p = q.get('SELECT * FROM pilot_periods WHERE venture_id=? AND plan_version=? AND alternative_id=?', ...key);
  return p ? { start: p.start_day, closed: JSON.parse(p.closed_days), baseline: JSON.parse(p.baseline),
    revision: p.revision, author: p.author, recordedAt: p.recorded_at } : null;
}

export function checkTradingDay(key, day, requirePeriod = false) {
  if (!validDay(day) || day > koreaToday()) throw pilotError(400, '기록일은 한국 시간 기준 오늘까지의 유효한 날짜여야 합니다.');
  const period = fetchPeriod(key);
  if (!period && requirePeriod) throw pilotError(409, '먼저 4주 시범 판매 일정을 등록하세요.');
  if (period && (!pilotDates(period.start).includes(day) || period.closed.includes(day)))
    throw pilotError(409, '시범 판매 일정에 포함된 영업일을 선택하세요.');
}

export function checkedSource(value) {
  const source = typeof value === 'string' ? value.trim() : '';
  if (!source || source.length > 160) throw pilotError(400, '자료 이름을 160자 이내로 입력하세요.');
  return source;
}

// Capture the recipients at publication time, including members who subsequently withdraw.
export function recordPilotNotice(ventureId, title, body, stamp, kind = 'pilot') {
  const id = uid('n_');
  q.run("INSERT INTO notifications(id,venture_id,audience,title,body,kind,created_at) VALUES(?,?,'participants',?,?,?,?)",
    id, ventureId, title, body, kind, stamp);
  q.run(`INSERT INTO pilot_notice_members(member_id,notice_id)
    SELECT DISTINCT member_id,? FROM deposits WHERE venture_id=? AND status='confirmed'`, id, ventureId);
}

export const pilotNoticesFor = (memberId) => q.all(`SELECT n.id,n.venture_id AS ventureId,v.name,n.title,n.body,n.created_at AS createdAt
  FROM pilot_notice_members r JOIN notifications n ON n.id=r.notice_id JOIN ventures v ON v.id=n.venture_id
  WHERE r.member_id=? ORDER BY n.created_at DESC,n.rowid DESC LIMIT 50`, memberId);

export function mutatePilot(v, body, write) {
  if (!v.plan?.recommendedId || v.planVersion !== body.planVersion || v.plan.recommendedId !== body.alternativeId)
    throw pilotError(409, '계획 또는 대안이 바뀌었습니다. 최신 사업을 열어 주세요.');
  if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw pilotError(400, '기록 버전이 올바르지 않습니다.');
  const key = [v.id, v.planVersion, body.alternativeId];
  const changed = tx(() => {
    const current = q.get(`SELECT status FROM ventures WHERE id=? AND plan_version=? AND json_extract(plan, '$.recommendedId')=?
      AND coalesce(json_extract(plan, '$.selectedAlternativeId'), ?) = ?`, ...key, body.alternativeId, body.alternativeId);
    if (!current || !pilotOpen(current.status)) throw pilotError(409, '사업 상태나 대안이 바뀌어 이 기록을 수정할 수 없습니다.');
    const stamp = now();
    if (!write(key, stamp)) return false;
    q.run('UPDATE ventures SET updated_at=? WHERE id=?', stamp, v.id);
    return true;
  });
  if (changed) emit('venture', { ventureId: v.id });
  return changed;
}

export function pilotSummary(v, version = v.planVersion, altId = v.plan.recommendedId) {
  const latest = q.all(`SELECT plan_version AS planVersion, alternative_id AS alternativeId, day, revision, paid, reserved,
    gross_amount AS grossAmount,cancelled_amount AS cancelledAmount,source,author,recorded_at AS recordedAt
    FROM pilot_days p WHERE venture_id=? AND revision=(
      SELECT MAX(revision) FROM pilot_days WHERE venture_id=p.venture_id AND plan_version=p.plan_version
        AND alternative_id=p.alternative_id AND day=p.day) ORDER BY plan_version DESC, day DESC`, v.id);
  const current = (r) => r.planVersion === version && r.alternativeId === altId;
  const days = latest.filter(current);
  const previous = latest.filter((r) => !current(r));
  const paid = days.reduce((total, d) => total + d.paid, 0);
  const reserved = days.reduce((total, d) => total + d.reserved, 0);
  const staff = q.all(`SELECT m.nickname FROM staff s JOIN members m ON m.id=s.member_id
    WHERE s.venture_id=? AND s.role='field' ORDER BY m.nickname`, v.id).map((r) => r.nickname);
  return { days, previous, paid, reserved, dailyPaid: days.length ? paid / days.length : null, staff,
    accepting: pilotOpen(v.status) && (!v.plan.selectedAlternativeId || v.plan.selectedAlternativeId === altId) };
}

export function recordPilotDay(v, day, body, author) {
  if (![body.paid, body.reserved].every((n) => Number.isSafeInteger(n) && n >= 0))
    throw pilotError(400, '결제 건수와 미결제 예약 건수는 0 이상의 정수여야 합니다.');
  const source = checkedSource(body.source);
  mutatePilot(v, body, (scope, stamp) => {
    checkTradingDay(scope, day);
    const key = [...scope, day];
    const last = q.get('SELECT * FROM pilot_days WHERE venture_id=? AND plan_version=? AND alternative_id=? AND day=? ORDER BY revision DESC LIMIT 1', ...key);
    const gross = body.grossAmount === undefined ? last?.gross_amount ?? null : body.grossAmount;
    const cancelled = body.cancelledAmount === undefined ? last?.cancelled_amount ?? null : body.cancelledAmount;
    if ((gross !== null || cancelled !== null) && (![gross, cancelled].every((n) => Number.isSafeInteger(n) && n >= 0) || cancelled > gross))
      throw pilotError(400, '총결제액과 취소액을 함께 원 단위로 입력하세요. 취소액은 총결제액 이하여야 합니다.');
    if (last && last.paid === body.paid && last.reserved === body.reserved && last.source === source && last.gross_amount === gross && last.cancelled_amount === cancelled) return false;
    if ((last?.revision || 0) !== body.revision) throw pilotError(409, '이 날짜의 기록이 바뀌었습니다. 최신 기록을 확인하고 수정하세요.');
    q.run('INSERT INTO pilot_days(venture_id,plan_version,alternative_id,day,revision,paid,reserved,source,author,recorded_at,gross_amount,cancelled_amount) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      ...key, body.revision + 1, body.paid, body.reserved, source, author, stamp, gross, cancelled);
    return true;
  });
  return pilotSummary(v);
}
