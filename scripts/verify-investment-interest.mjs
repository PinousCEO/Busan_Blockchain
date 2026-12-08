import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { interestPlanKey } from '../shared/investment-interest.js';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
const { q } = await import('../server/db.js');
const { join, isParticipant } = await import('../server/auth.js');
const { ventureView } = await import('../server/lib/ventures.js');
const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
const { default: mountOps } = await import('../server/routes/ops.js');

test('회원별 투자 의향은 현재 사업 조건에 귀속되고 실제 모집·의결과 독립적이다', async t => {
  seedSolanaDemo();
  const id = 'v_solana_demo', first = join('응답회원1', 'fixture'), second = join('응답회원2', 'fixture');
  const app = express(); app.use(express.json()); mountOps(app);
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const root = `http://127.0.0.1:${server.address().port}/api/ventures/${id}`;
  const initial = interestPlanKey(ventureView(id));
  function answer(member, method = 'GET', body, terms = initial) {
    return fetch(root + '/investment-interest?terms=' + encodeURIComponent(terms), { method,
      headers: { ...(member && { authorization: 'Bearer ' + member.token }), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
  }
  const response = await answer(); assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal((await response.json()).total, 0);
  assert.equal((await answer(null, 'PUT', { choice: 'interested' })).status, 401);
  assert.equal((await answer(first, 'PUT', { choice: 'invalid' })).status, 400);
  const input = { choice: 'conditional', reason: 'escrow' };
  await Promise.all([answer(first, 'PUT', input), answer(first, 'PUT', input)]);
  await answer(second, 'PUT', { choice: 'declined' });
  const publicView = await (await answer()).json();
  assert.equal(publicView.total, 2); assert.equal(publicView.mine, null);
  assert.deepEqual(publicView.counts, { interested: 0, conditional: 1, declined: 1 });
  assert.deepEqual(publicView.reasons, { escrow: 1 });
  assert.deepEqual((await (await answer(first)).json()).mine, input);
  assert.equal(JSON.stringify(publicView).includes(first.id), false);
  const updated = await (await answer(first, 'PUT', { choice: 'interested' })).json();
  assert.deepEqual(updated.counts, { interested: 1, conditional: 0, declined: 1 }); assert.deepEqual(updated.reasons, {});
  assert.equal((await (await answer(second, 'DELETE')).json()).total, 1);
  assert.deepEqual(ventureView(id).raised, { amount: 0, members: 0 }); assert.ok(!isParticipant(id, first.id));

  q.run("UPDATE ventures SET plan=json_set(plan,'$.alternatives[0].concepts[0].costMultiplier',1.2) WHERE id=?", id);
  const changed = interestPlanKey(ventureView(id)); assert.notEqual(changed, initial);
  assert.equal((await answer(first, 'PUT', input)).status, 409); assert.equal((await answer(first, 'DELETE')).status, 409);
  assert.equal((await (await answer(first, 'GET', undefined, changed)).json()).total, 0);
  await answer(first, 'PUT', input, changed);
  q.run("UPDATE ventures SET status='closed' WHERE id=?", id);
  assert.equal((await answer(first, 'PUT', input, changed)).status, 409);
  assert.equal((await (await answer(first, 'DELETE', undefined, changed)).json()).total, 0);
  assert.equal((await fetch(root + '/demand-evidence?planVersion=0&alternative=a1')).status, 409);
});
