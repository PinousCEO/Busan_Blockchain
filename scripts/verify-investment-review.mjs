import assert from 'node:assert/strict';
import test from 'node:test';


process.env.DB_FILE = ':memory:';
const { q } = await import('../server/db.js');
const { evidenceTopics, recordComparable } = await import('../server/lib/investment-review.js');
const { callTool } = await import('../server/mcp/registry.js');
await import('../server/mcp/review-server.js');
const { getVentureRaw } = await import('../server/lib/ventures.js');


test('새 MCP 심사에서 출처·수요·손익분기를 대조하고 기존 공개 상태를 보존한다', async () => {
  const id = 'reviewed-shop';
  const plan = { recommendedId: 'a', alternatives: [{ id: 'a', name: '사업안', typeId: 'banchan' }] };
  q.run('INSERT INTO ventures(id,plan,plan_version) VALUES(?,?,1)', id, JSON.stringify(plan));
  const candidate = { alternative_id: 'a', verdict: 'weak', customer_checks: [{ holds: 'yes' }],
    assumption_checks: [{ field: 'dailyVisitors', judgement: 'reasonable' }], fact_checks: [], must_verify_on_site: [] };
  const input = { venture_id: id, plan_version: 1, alternatives: [candidate], overall: 'pass', external_findings: [] };
  const submit = () => callTool('plan-review', 'submit_review', input, { silent: true });
  await assert.rejects(submit, /sound/);
  candidate.verdict = 'sound';
  await assert.rejects(submit, /출처/);
  q.run("UPDATE ventures SET status='ir_open' WHERE id=?", id);
  input.investment_evidence = evidenceTopics.map((topic, fact_index) => ({ topic, fact_index, source: '검증 자료', finding: '관측', implication: '판단' }));
  candidate.assumption_checks[0].judgement = 'unsupported';
  await assert.rejects(submit, /유료 결제/);
  candidate.assumption_checks[0].judgement = 'reasonable';
  await assert.rejects(submit, /출처/);
  candidate.fact_checks = evidenceTopics.map(topic => ({ claim: topic, result: 'confirmed', note: '검증용 관측' }));
  input.supported_daily = 0;
  await assert.rejects(submit, /손익분기/);
  input.supported_daily = 100;
  await assert.rejects(submit, /손익분기/);
  const original=candidate.fact_checks;
  candidate.fact_checks=original.map(f=>({...f,claim:'주변에 마트가 있음'}));
  await assert.rejects(submit, /고유한/);
  candidate.fact_checks=original;
  input.observation_id=recordComparable(getVentureRaw(id),{alternativeId:'a',planVersion:1,start:'2025-01-01',end:'2025-01-10',
    tradingDays:10,orders:1050,cancellations:50,share:1,sourceUrl:'https://example.org/fixture',comparison:'검증용 비교 매장 집계'},'현장 담당');
  await assert.rejects(submit,/원문 주소/);
  input.investment_evidence[2].source=input.observation_id;
  await submit();
  assert.equal(getVentureRaw(id).plan.review.volumeObservation.daily,100);
  assert.equal(getVentureRaw(id).plan.review.overall, 'pass');
  q.run('UPDATE ventures SET plan_version=2 WHERE id=?', id);
  await assert.rejects(submit, /다시 심사/);
  assert.equal(getVentureRaw(id).status, 'ir_open');
});
