// 실제 운영 라우트에 요청하되 계정, 거래, 알림은 메모리 DB에서만 생성한다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { koreaToday, pilotDates, POS_COLUMNS } from '../shared/pilot.js';
import { compute } from '../shared/model.js';

process.env.DB_FILE = ':memory:';
const { q } = await import('../server/db.js');
const { default: mountOps } = await import('../server/routes/ops.js');
const { join, assignStaff } = await import('../server/auth.js');
const { getVentureRaw, savePlan, ventureView } = await import('../server/lib/ventures.js');

test('4주 시범 판매 운영', async (t) => {
  const app = express();
  app.use(express.json({ limit: '2mb' })); mountOps(app);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const v = 'pilot-ops-test', plan = { recommendedId: 'a', alternatives: [
    { id: 'a', typeId: 'banchan', name: '반찬', concepts: [], overrides: { dailyVisitors: 40 } },
    { id: 'b', typeId: 'self_laundry', name: '세탁', concepts: [] }] };
  for (const id of [v, 'other']) q.run('INSERT INTO ventures(id,name,plan,plan_version,status) VALUES(?,?,?,?,?)',
    id, '검증 매장', JSON.stringify(plan), 1, 'ir_open');
  const clerk = join('담당 검증', 'test-1234'), part = join('참여 검증', 'test-1234'), later = join('후발 검증', 'test-1234');
  assignStaff(v, clerk.id, 'field', null, '검증');
  const deposit = (m) => q.run("INSERT INTO deposits(id,venture_id,member_id,amount,status) VALUES(?,?,?,10000,'confirmed')", m.id, v, m.id);
  deposit(part);
  const scope = { planVersion: 1, alternativeId: 'a', revision: 0 };
  const path = '/api/ventures/' + v + '/pilot';
  async function request(pathname = path, method = 'GET', body, token = null) {
    const res = await fetch(origin + pathname, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  }
  const write = (suffix, body, token = clerk.token, method = 'PUT') => request(path + suffix, method, { ...scope, ...body }, token);
  const get = async () => (await request()).data;
  const ok = async (reply) => { const r = await reply; assert.equal(r.status, 200, r.data.error); return r.data; };
  const header = POS_COLUMNS.join(',');
  const calendar = pilotDates('2024-02-26'); // 윤년과 월 경계
  const open = [calendar[0], calendar[7], calendar[14], calendar[21]];
  const closed = calendar.filter((d) => !open.includes(d));
  const period = { start: calendar[0], closed };
  const [d1, d2, d3, d4] = open;
  const file = (day, entries) => [header, ...entries.map((entry) => day + ',' + entry)].join('\r\n');
  const pos = (day, csv, extras = {}) => write('/pos/' + day, { csv, source: '단말기 마감', ...extras });
  const manual = (day, paid, grossAmount, cancelledAmount, extras = {}) => write('/' + day,
    { source: '매장 마감표', paid, reserved: 2, grossAmount, cancelledAmount, ...extras });
  const receiptRows = ['R-sample,A-customer,12000,3000', 'R2,B-customer,5000,0', 'R3,,1000,0', 'R4,C-customer,6000,6000', 'R5,A-customer,1000,0'];
  const csv1 = file(d1, receiptRows);
  const row = (data, date) => data.calendar.find((d) => d.day === date);
  await t.test('사업별 입력 권한과 기간 설정, 예정·오늘·휴무·미입력 상태', async () => {
    assert.equal((await get()).period, null);
    assert.equal((await write('/period', period, null)).status, 401);
    assert.equal((await write('/period', period, part.token)).status, 403);
    assert.equal((await request('/api/ventures/other/pilot/period', 'PUT', { ...scope, ...period }, clerk.token)).status, 403);
    assert.equal((await write('/period', { ...period, closed: calendar })).status, 400);
    const today = koreaToday(), future = await ok(write('/period', { start: today, closed: [] }));
    assert.equal(future.calendar[0].state, 'today');
    assert.equal(future.calendar[1].state, 'planned');
    assert.equal((await manual(future.calendar[1].day, 1, 100, 0)).status, 400);
    const r = await ok(write('/period', { ...period, revision: 1 }));
    assert.equal(r.period.end, '2024-03-24');
    assert.equal(r.calendar[0].state, 'missing'); assert.equal(r.calendar[1].state, 'closed');
    assert.equal(r.comparison.daily, null); assert.equal(r.totals.tradingDays, 4);
    assert.equal((await ok(write('/period', period))).period.revision, 2);
    assert.equal((await manual(closed[0], 0, 0, 0)).status, 409);
  });
  await t.test('CSV 전부 검증한 뒤 저장, 전액·부분 취소, 건수만 있는 이전 마감표', async () => {
    for (const csv of ['', csv1 + '\n' + d1 + ',R2,,10,0', file(d2, receiptRows), file(d1, ['R6,,100,200']),
      file(d1, ['R6,AA,3.7,0']), file(d1, ['R6,,20,'])]) assert.equal((await pos(d1, csv)).status, 400);
    assert.equal((await pos(d1, header)).status, 400);
    assert.equal((await pos(d1, csv1, { confirmEmpty: true })).status, 400);
    assert.equal(q.get('SELECT count(*) n FROM pilot_pos_closings').n, 0);
    const saved = await ok(pos(d1, '\uFEFF' + csv1));
    const p = row(saved, d1).pos;
    assert.deepEqual([p.grossOrders, p.paid, p.full, p.partial, p.gross, p.cancelled, p.net], [5, 4, 1, 1, 25000, 9000, 16000]);
    assert.equal(row(saved, d1).state, 'needs_entry');
    assert.equal(row(await ok(pos(d1, file(d1, [...receiptRows].reverse()))), d1).pos.revision, 1);
    await ok(manual(d1, 4, undefined, undefined));
    assert.equal(row(await get(), d1).state, 'needs_amount');
    assert.equal((await manual(d1, 4, 5, 6, { revision: 1 })).status, 400);
    assert.equal((await write('/period', { ...period, revision: 2, closed: [...closed, d1] })).status, 409);
    assert.equal((await pos(d1, header, { confirmEmpty: true, revision: 0 })).status, 409);
  });
  await t.test('금액 또는 건수가 다르면 제외, 영수증과 고객코드 비공개', async () => {
    await ok(manual(d1, 4, 25000, 8000, { revision: 1 }));
    const diff = await get();
    assert.equal(row(diff, d1).state, 'mismatch'); assert.equal(row(diff, d1).cancelDifference, 1000);
    assert.equal(diff.totals.matchedDays, 0); assert.equal(diff.weeks[0].rate, null);
    const responses = await Promise.all([manual(d1, 4, 25000, 9000, { revision: 2 }), manual(d1, 3, 25000, 9000, { revision: 2 })]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200,409]);
    const current = row(await get(), d1).record;
    await ok(manual(d1, 4, 25000, 9000, { revision: current.revision }));
    const data = await get();
    assert.equal(data.totals.revenue, 16000); assert.equal(row(data, d1).state, 'matched');
    for (const saved of [JSON.stringify(data), JSON.stringify(q.all('SELECT * FROM pilot_pos_closings'))])
      for (const raw of ['A-customer', 'B-customer', 'C-customer', 'R-sample']) assert.ok(!saved.includes(raw));
  });
  await t.test('인접 주차 고객 중복 제거, 익명 주문과 전액 취소 제외, 실제 0건 마감', async () => {
    await ok(pos(d2, file(d2, ['S1,A-customer,1000,0', 'S2,A-customer,1000,0', 'S3,C-customer,2000,0'])));
    await ok(manual(d2, 3, 4000, 0));
    const w = (await get()).weeks[0];
    assert.deepEqual([w.customers, w.returning, w.rate, w.anonymous], [2,1,0.5,1]);
    assert.equal((await get()).ready, false);
    await ok(pos(d3, header, { confirmEmpty: true })); await ok(manual(d3, 0, 0, 0));
    await ok(pos(d4, header, { confirmEmpty: true })); await ok(manual(d4, 0, 0, 0));
    const r = await get();
    assert.equal(row(r, d4).state, 'zero'); assert.equal(r.ready, true);
    assert.equal(r.totals.matchedDays, 4); assert.equal(r.weeks[1].rate, 0); assert.equal(r.weeks[2].rate, null);
    assert.equal(r.comparison.daily, 7 / 4); assert.equal(r.comparison.ticket, 20000 / 7);
    const a = ventureView(v).plan.alternatives[0].assumptions;
    assert.equal(r.comparison.projected, compute({ ...a, dailyVisitors: 7 / 4, ticket: 20000 / 7 }).profit);
  });
  await t.test('공개 결과는 고정, 정정 재공개·중복 요청·공개 당시 참여자 알림', async () => {
    const before = await get(), body = { decision: 'revise', reason: '예약 시간대를 조정합니다.', fingerprint: before.fingerprint };
    const publish = (body) => write('/results', body, clerk.token, 'POST');
    assert.equal((await publish({ ...body, fingerprint: 'old' })).status, 409);
    await ok(publish(body)); await ok(publish(body));
    const notices = async (m) => (await ok(request('/api/me/overview', 'GET', undefined, m.token))).pilotNotices;
    deposit(later);
    assert.equal((await notices(part)).length, 1); assert.equal((await notices(later)).length, 0);
    await ok(pos(d2, file(d2, ['S1,A-customer,1000,1000','S2,A-customer,1000,0','S3,C-customer,2000,0']), { revision: 1 }));
    const pending = await get();
    assert.equal(pending.results[0].snapshot.totals.revenue, 20000);
    assert.notEqual(pending.fingerprint, before.fingerprint); assert.equal(pending.ready, false);
    assert.equal((await publish(body)).status, 409);
    await ok(manual(d2, 2, 4000, 1000, { revision: 1 }));
    const r = await ok(publish({ ...body, revision: 1, fingerprint: (await get()).fingerprint, reason: '부분 집계 정정 반영' }));
    assert.equal(r.results.length, 2); assert.equal(r.results[0].snapshot.totals.revenue, 19000);
    assert.equal((await notices(part)).length, 2); assert.equal((await notices(later)).length, 1);
    assert.equal(q.get('SELECT count(*) n FROM ledger').n, 0);
  });
  await t.test('계획 변경 시 비교와 이유 통지, 이전 일정 읽기 전용, 이후 계획에 실적 혼입 방지', async () => {
    const raw = getVentureRaw(v), changed = { ...raw.plan, recommendedId: 'b' };
    savePlan(v, changed, '시범 판매 결과에 따른 사업안 조정');
    const cur = await get(), old = await ok(request(path + '?planVersion=1&alternativeId=a'));
    assert.equal(cur.period, null); assert.equal(cur.periods.length, 1); assert.equal(old.totals.revenue, 19000);
    assert.equal(old.accepting, false); assert.match(cur.planUpdates[0].body, /반찬 → 세탁/);
    assert.match(cur.planUpdates[0].body, /시범 판매 결과/);
    assert.equal((await pos(d1, csv1)).status, 409);
    assert.equal((await request(path + '?planVersion=1&alternativeId=b')).status, 404);
    const count = q.get("SELECT count(*) n FROM notifications WHERE kind='pilot_plan'").n;
    savePlan(v, structuredClone(changed), '문구 갱신');
    assert.equal(q.get("SELECT count(*) n FROM notifications WHERE kind='pilot_plan'").n, count);
  });
});
