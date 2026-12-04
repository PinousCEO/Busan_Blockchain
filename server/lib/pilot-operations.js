import { createHash } from 'node:crypto';
import { compute, won } from '../../shared/model.js';
import { koreaToday, pilotDates, PILOT_DECISIONS, PILOT_WEEKS, validDay } from '../../shared/pilot.js';
import { q } from '../db.js';
import { emit } from '../tasks.js';
import { fetchPeriod, mutatePilot, pilotError, pilotSummary, recordPilotNotice } from './pilot.js';

const scopeWhere = 'venture_id=? AND plan_version=? AND alternative_id=?';
const total = (rows, field) => rows.reduce((sum, r) => sum + r[field], 0);

export function savePeriod(v, body, author) {
  if (!validDay(body.start) || !Array.isArray(body.closed)) throw pilotError(400, '시작일과 휴무일을 확인하세요.');
  const dates = pilotDates(body.start);
  const closed = [...new Set(body.closed)].sort();
  if (!validDay(dates.at(-1)) || closed.some((d) => !dates.includes(d)) || closed.length === dates.length)
    throw pilotError(400, '4주 안에 영업일이 하루 이상 있어야 합니다. 휴무일은 기간 안에서 고르세요.');
  mutatePilot(v, body, (key, stamp) => {
    const last = fetchPeriod(key);
    if (last?.start === body.start && JSON.stringify(last.closed) === JSON.stringify(closed)) return false;
    if (body.revision !== (last?.revision || 0)) throw pilotError(409, '일정이 바뀌었습니다. 최신 일정을 확인하세요.');
    const priorDates = last ? pilotDates(last.start) : [];
    const recorded = q.all(`SELECT day FROM pilot_days WHERE ${scopeWhere} UNION SELECT day FROM pilot_pos_closings WHERE ${scopeWhere}`, ...key, ...key);
    if (recorded.some(({ day }) => closed.includes(day) || (priorDates.includes(day) && !dates.includes(day))))
      throw pilotError(409, '기록이 있는 영업일은 휴무로 바꾸거나 일정 밖으로 옮길 수 없습니다.');
    const alt = v.plan.alternatives?.find((a) => a.id === body.alternativeId);
    if (!last && !alt?.assumptions) throw pilotError(409, '사업계획의 결제 가정을 먼저 등록하세요.');
    const baseline = last?.baseline || { name: alt.name, assumptions: alt.assumptions };
    q.run(`INSERT INTO pilot_periods(venture_id,plan_version,alternative_id,start_day,closed_days,baseline,revision,author,recorded_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(venture_id,plan_version,alternative_id) DO UPDATE SET
      start_day=excluded.start_day, closed_days=excluded.closed_days, revision=excluded.revision, author=excluded.author, recorded_at=excluded.recorded_at`,
      ...key, body.start, JSON.stringify(closed), JSON.stringify(baseline), body.revision + 1, author, stamp);
    return true;
  });
}

function latestClosings(key) {
  const rows = q.all(`SELECT * FROM pilot_pos_closings p WHERE ${scopeWhere} AND revision=(
    SELECT max(revision) FROM pilot_pos_closings x WHERE x.venture_id=p.venture_id AND x.plan_version=p.plan_version
    AND x.alternative_id=p.alternative_id AND x.day=p.day)`, ...key);
  return new Map(rows.map((r) => [r.day, {
    pos: { paid: r.gross_orders - r.cancelled_orders, grossOrders: r.gross_orders, full: r.cancelled_orders, partial: r.partial_orders,
      gross: r.gross_amount, cancelled: r.cancelled_amount, net: r.gross_amount - r.cancelled_amount,
      anonymous: r.anonymous_orders, revision: r.revision, source: r.source, author: r.author, recordedAt: r.recorded_at },
    customers: JSON.parse(r.customers)
  }]));
}

function calendarEntry(day, closed, dayRecord, pos, today) {
  const difference = dayRecord && pos ? pos.paid - dayRecord.paid : null;
  const grossDifference = dayRecord?.grossAmount != null && pos ? pos.gross - dayRecord.grossAmount : null;
  const cancelDifference = dayRecord?.cancelledAmount != null && pos ? pos.cancelled - dayRecord.cancelledAmount : null;
  const reconciled = difference === 0 && grossDifference === 0 && cancelDifference === 0;
  let state;
  if (closed) state = 'closed';
  else if (day > today) state = 'planned';
  else if (reconciled) state = pos.paid === 0 ? 'zero' : 'matched';
  else if (difference === 0 && grossDifference === null) state = 'needs_amount';
  else if (difference !== null) state = 'mismatch';
  else if (dayRecord || pos) state = dayRecord ? 'needs_pos' : 'needs_entry';
  else state = day === today ? 'today' : 'missing';
  return { day, state, record: dayRecord || null, pos: pos || null, difference, grossDifference, cancelDifference, reconciled };
}

function weeklyRetention(calendar, closings, today) {
  const groups = Array.from({ length: PILOT_WEEKS }, (_, i) => {
    const days = calendar.slice(i * 7, i * 7 + 7);
    const trading = days.filter((d) => d.state !== 'closed');
    const matched = trading.filter((d) => d.reconciled);
    const buyers = new Set(matched.flatMap((d) => closings.get(d.day).customers));
    return { buyers, tradingDays: trading.length, complete: days.at(-1).day <= today && matched.length === trading.length,
      anonymous: matched.reduce((sum, d) => sum + d.pos.anonymous, 0) };
  });
  return groups.slice(1).map((next, i) => {
    const prior = groups[i], complete = prior.complete && next.complete;
    const returning = complete && next.tradingDays > 0 ? [...prior.buyers].filter((id) => next.buyers.has(id)).length : null;
    return { from: i + 1, to: i + 2, complete, customers: prior.complete ? prior.buyers.size : null, returning,
      rate: returning != null && prior.buyers.size ? returning / prior.buyers.size : null, anonymous: prior.anonymous + next.anonymous };
  });
}

function resultsFor(id) {
  return q.all(`SELECT plan_version AS planVersion,alternative_id AS alternativeId,revision,fingerprint,decision,reason,snapshot,
    author,published_at AS publishedAt FROM pilot_results WHERE venture_id=? ORDER BY published_at DESC,rowid DESC`, id)
    .map((r) => ({ ...r, snapshot: JSON.parse(r.snapshot) }));
}

export function pilotOperations(v, version = v.planVersion, altId = v.plan.recommendedId) {
  const key = [v.id, version, altId];
  const summary = pilotSummary(v, version, altId);
  const results = resultsFor(v.id);
  const period = fetchPeriod(key);
  const current = version === v.planVersion && altId === v.plan.recommendedId;
  if (!period && !current) throw pilotError(404, '보관된 시범 판매 일정이 없습니다.');
  const periods = q.all(`SELECT plan_version AS planVersion, alternative_id AS alternativeId, start_day AS start,
    json_extract(baseline,'$.name') AS name FROM pilot_periods WHERE venture_id=? ORDER BY plan_version DESC,start_day DESC`, v.id);
  const planUpdates = q.all("SELECT id,body,created_at AS at FROM notifications WHERE venture_id=? AND kind='pilot_plan' ORDER BY created_at DESC,rowid DESC", v.id);
  const base = { staff: summary.staff, accepting: current && summary.accepting, planVersion: version,
    alternativeId: altId, periods, results, planUpdates };
  if (!period) return { ...base, period: null };
  const today = koreaToday(), dates = pilotDates(period.start);
  const manual = new Map(summary.days.map((d) => [d.day, d]));
  const closings = latestClosings(key);
  const calendar = dates.map((day) => calendarEntry(day, period.closed.includes(day), manual.get(day), closings.get(day)?.pos, today));
  const observed = calendar.filter((d) => d.reconciled);
  const receipts = observed.map((d) => d.pos);
  const paid = total(receipts, 'paid'), revenue = total(receipts, 'net');
  const tradingDays = dates.length - period.closed.length;
  const daily = observed.length ? paid / observed.length : null;
  const ticket = paid ? revenue / paid : null;
  const a = period.baseline.assumptions, original = compute(a);
  // Round once at the monthly revenue level in the shared planning model, including zero-sale days.
  const projected = daily == null ? null : compute({ ...a, dailyVisitors: daily, ticket: ticket ?? a.ticket }).profit;
  const comparison = { name: period.baseline.name, plannedDaily: a.dailyVisitors, plannedTicket: a.ticket, plannedProfit: original.profit,
    breakEven: original.bepDailyVisitors, daily, ticket, projected, monthlyOpenDays: a.openDays };
  const weeks = weeklyRetention(calendar, closings, today);
  const fingerprint = createHash('sha256').update(JSON.stringify([key, period.revision,
    calendar.map((d) => [d.day, d.record?.revision || 0, d.pos?.revision || 0])])).digest('hex');
  return { ...base, period: { start: dates[0], end: dates.at(-1), closed: period.closed, revision: period.revision,
    recordedAt: period.recordedAt, author: period.author }, calendar, weeks, comparison, fingerprint,
    ready: dates.at(-1) <= today && observed.length === tradingDays,
    totals: { tradingDays, matchedDays: observed.length, paid, revenue, cancelled: total(receipts, 'cancelled'),
      reserved: observed.reduce((sum, d) => sum + d.record.reserved, 0), pending: calendar.filter((d) => d.day <= today && d.state !== 'closed' && !d.reconciled).length } };
}

export function publishResult(v, body, author) {
  if (!Object.hasOwn(PILOT_DECISIONS, body.decision)) throw pilotError(400, '시범 판매 결과에 따른 제안을 선택하세요.');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 1000) throw pilotError(400, '제안의 근거를 1~1,000자로 작성하세요.');
  const changed = mutatePilot(v, body, (key, stamp) => {
    const r = pilotOperations(v);
    if (!r.ready || body.fingerprint !== r.fingerprint) throw pilotError(409, '최신 4주 기록을 확인하세요. 모든 영업일의 대조가 끝나야 결과를 공개할 수 있습니다.');
    const last = r.results.find((x) => x.planVersion === v.planVersion && x.alternativeId === body.alternativeId);
    if (last?.fingerprint === r.fingerprint && last.decision === body.decision && last.reason === reason) return false;
    if (body.revision !== (last?.revision || 0)) throw pilotError(409, '이미 새 결과가 공개되었습니다. 내용을 확인하세요.');
    const snapshot = { start: r.period.start, end: r.period.end, totals: r.totals, comparison: r.comparison, weeks: r.weeks };
    q.run('INSERT INTO pilot_results VALUES(?,?,?,?,?,?,?,?,?,?)', ...key, body.revision + 1, r.fingerprint,
      body.decision, reason, JSON.stringify(snapshot), author, stamp);
    const c = r.comparison;
    const message = `하루 결제 가정 ${c.plannedDaily}건, 실측 ${c.daily.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}건. 월 손익 추산 ${won(c.plannedProfit)} → ${won(c.projected)}. ${reason}`;
    recordPilotNotice(v.id, '4주 시범 판매 결과 · ' + PILOT_DECISIONS[body.decision], message, stamp);
    return true;
  });
  if (changed) emit('notify', { ventureId: v.id });
}
