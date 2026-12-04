// 시범 판매 기록의 권한·정정·집계·계획 버전 경계를 실제 HTTP 라우트로 검사한다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';

process.env.DB_FILE = ':memory:';
const { q } = await import('../server/db.js');
const { default: mountOps } = await import('../server/routes/ops.js');
const { assignStaff, join } = await import('../server/auth.js');
const { getVentureRaw } = await import('../server/lib/ventures.js');
const { pilotSummary } = await import('../server/lib/pilot.js');

test('사업별 시범 판매 기록', async (t) => {
  const app = express();
  app.use(express.json());
  mountOps(app);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const first = 'pilot-test-a', second = 'pilot-test-b';
  for (const id of [first, second]) q.run('INSERT INTO ventures(id,plan,plan_version,status) VALUES(?,?,?,?)', id, '{"recommendedId":"a"}', 1, 'ir_open');
  const field = join('현장테스트', 'test-1234'), guest = join('일반테스트', 'test-1234');
  assignStaff(first, field.id, 'field', null, '테스트');
  const body = { planVersion: 1, alternativeId: 'a', revision: 0, paid: 0, reserved: 3, source: '시험 마감표' };
  const write = async (changes = {}, { token = field.token, day = '2025-05-03', id = first } = {}) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/ventures/' + id + '/pilot/' + day, {
      method: 'PUT', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ ...body, ...changes })
    });
    const data = await response.json();
    return { status: response.status, data };
  };
  const summary = () => pilotSummary(getVentureRaw(first));

  await t.test('미입력·비회원·타 사업 담당', async () => {
    assert.equal(summary().dailyPaid, null);
    assert.deepEqual(summary().staff, ['현장테스트']);
    assert.equal((await write({}, { token: null })).status, 401);
    assert.equal((await write({}, { token: guest.token })).status, 403);
    assert.equal((await write({}, { id: second })).status, 403);
  });
  await t.test('날짜·건수·출처·계획 검증', async () => {
    for (const day of ['2025-02-30', '2999-01-01', '2025-2-01']) assert.equal((await write({}, { day })).status, 400);
    for (const changes of [{ paid: -1 }, { paid: '2' }, { reserved: 1.5 }, { source: ' ' }]) assert.equal((await write(changes)).status, 400);
    assert.equal((await write({ planVersion: 2 })).status, 409);
    assert.equal((await write({ alternativeId: 'b' })).status, 409);
  });
  await t.test('결제 0건을 보존하고 미결제 예약과 독립 집계', async () => {
    const { status, data } = await write();
    assert.equal(status, 200);
    assert.equal(data.dailyPaid, 0);
    assert.equal(data.reserved, 3);
    assert.equal(data.days[0].revision, 1);
    assert.equal((await write()).data.days[0].revision, 1);
    const next = await write({ paid: 8, reserved: 1 }, { day: '2025-05-06' });
    assert.equal(next.data.dailyPaid, 4);
    assert.equal(next.data.days.length, 2);
    assert.equal(next.data.reserved, 4);
  });
  await t.test('동일 날짜 수정·동시 수정 충돌·기존 이력 보존', async () => {
    const replies = await Promise.all([write({ revision: 1, paid: 4 }), write({ revision: 1, paid: 6 })]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    const saved = replies.find((r) => r.status === 200).data;
    const changed = saved.days.find((d) => d.day === '2025-05-03');
    assert.equal(changed.revision, 2);
    assert.equal(saved.dailyPaid, (8 + changed.paid) / 2);
    assert.equal(q.get('SELECT count(*) n FROM pilot_days').n, 3);
  });
  await t.test('새 계획과 이전 기록을 분리하고 개업 후 입력 차단', async () => {
    q.run('UPDATE ventures SET plan_version=2 WHERE id=?', first);
    assert.equal(summary().dailyPaid, null);
    assert.equal(summary().previous.length, 2);
    assert.equal((await write()).status, 409);
    q.run("UPDATE ventures SET status='operating' WHERE id=?", first);
    assert.equal((await write({ planVersion: 2 })).status, 409);
  });
});
