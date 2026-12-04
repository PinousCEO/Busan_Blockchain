import { createHmac, randomBytes } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { POS_COLUMNS, POS_FILE_LIMIT } from '../../shared/pilot.js';
import { kvGet, kvSet, q } from '../db.js';
import { checkedSource, checkTradingDay, mutatePilot, pilotError } from './pilot.js';

// The daily file is the latest close for the original sale date, including later refunds.
function readOrders(csv, day, confirmEmpty) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > POS_FILE_LIMIT)
    throw pilotError(400, 'UTF-8 CSV 파일은 1MB 이하여야 합니다.');
  let rows;
  try { rows = parse(csv, { bom: true, trim: true, skip_empty_lines: true }); }
  catch { throw pilotError(400, 'CSV의 열 수와 따옴표를 확인하세요.'); }
  const columns = rows.shift();
  if (!columns || columns.length !== POS_COLUMNS.length || columns.some((c, i) => c !== POS_COLUMNS[i]))
    throw pilotError(400, 'CSV 첫 줄은 ' + POS_COLUMNS.join(',') + ' 순서여야 합니다.');
  if (!rows.length && confirmEmpty !== true) throw pilotError(400, '주문이 없는 날은 0건 마감을 확인해 주세요.');
  if (rows.length && confirmEmpty === true) throw pilotError(400, '주문이 있는 파일입니다. 0건 마감 선택을 해제하세요.');
  const orders = new Map();
  for (const [i, [saleDay, receipt, customer, grossText, cancelledText]] of rows.entries()) {
    const line = (i + 2) + '행 ';
    if (saleDay !== day) throw pilotError(400, line + '결제일이 선택한 날짜와 다릅니다.');
    if (!receipt || receipt.length > 100 || customer.length > 100) throw pilotError(400, line + '주문번호와 고객코드를 확인하세요.');
    if (orders.has(receipt)) throw pilotError(400, line + '주문번호가 중복됐습니다. 주문별 최종 누계 한 줄을 사용하세요.');
    const gross = Number(grossText), cancelled = Number(cancelledText);
    if (![grossText, cancelledText].every((n) => /^\d+$/.test(n)) || !Number.isSafeInteger(gross) ||
        !Number.isSafeInteger(cancelled) || gross <= 0 || cancelled > gross)
      throw pilotError(400, line + '결제금액은 양수, 누적 취소금액은 0원부터 결제금액까지의 정수여야 합니다.');
    orders.set(receipt, [customer, gross, cancelled]);
  }
  return orders;
}

function summarize(orders, ventureId) {
  const name = 'pilot.customer-key.' + ventureId;
  let secret = kvGet(name);
  if (!secret) { secret = randomBytes(32).toString('hex'); kvSet(name, secret); }
  const hash = (value) => createHmac('sha256', secret).update(value).digest('hex');
  const customers = new Set();
  let grossAmount = 0, cancelledAmount = 0, full = 0, partial = 0, anonymous = 0;
  const digest = createHmac('sha256', secret);
  for (const receipt of [...orders.keys()].sort()) {
    const [customer, gross, cancelled] = orders.get(receipt);
    digest.update(JSON.stringify([receipt, customer, gross, cancelled]) + '\n');
    grossAmount += gross;
    cancelledAmount += cancelled;
    if (gross === cancelled) { full++; continue; }
    if (cancelled > 0) partial++;
    if (customer) customers.add(hash('customer:' + customer));
    else anonymous++;
  }
  if (!Number.isSafeInteger(grossAmount)) throw pilotError(400, '마감 합계가 처리할 수 있는 금액을 넘었습니다.');
  return { digest: digest.digest('hex'), grossAmount, cancelledAmount, full, partial, anonymous, customers: [...customers] };
}

export function recordPosClosing(v, day, body, author) {
  const source = checkedSource(body.source);
  mutatePilot(v, body, (key, stamp) => {
    checkTradingDay(key, day, true);
    const close = [...key, day];
    const last = q.get('SELECT revision,digest,source FROM pilot_pos_closings WHERE venture_id=? AND plan_version=? AND alternative_id=? AND day=? ORDER BY revision DESC LIMIT 1', ...close);
    const orders = readOrders(body.csv, day, body.confirmEmpty);
    const s = summarize(orders, v.id);
    if (last?.digest === s.digest && last.source === source) return false;
    if (body.revision !== (last?.revision || 0)) throw pilotError(409, '다른 담당자가 마감을 수정했습니다. 최신 마감을 확인하세요.');
    q.run('INSERT INTO pilot_pos_closings VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ...close, body.revision + 1, s.digest, orders.size, s.full, s.partial, s.grossAmount, s.cancelledAmount,
      JSON.stringify(s.customers), s.anonymous, source, author, stamp);
    return true;
  });
}
