// 공개 저장소만 받은 환경(원본 DB 없음)에서 `npm run devnet`이 대연동 공개 사업을 그대로 여는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
const { listVentures, ventureView } = await import('../server/lib/ventures.js');
const { getIr } = await import('../server/lib/ir.js');
const { escrowDemo } = await import('../server/lib/escrow-demo.js');
const C = await import('../server/lib/commerce.js');
const L = await import('../server/lib/listings.js');
const B = await import('../server/lib/bids.js');

test('원본 DB가 없으면 저장소의 대연동 공개 자료로 사업계획·IR·상권·금고 기록을 연다', () => {
  seedSolanaDemo(path.join(os.tmpdir(), 'busan-no-source-' + process.pid + '.db'), { publicSnapshot: true });
  const list = listVentures();
  assert.ok(list.some((v) => v.id === 'v_66e3ea029a43' && v.status === 'funding'));
  assert.ok(list.length >= 2 && list.every((v) => v.id === 'v_66e3ea029a43' || v.status === 'shelved' || (v.conditional && v.status === 'ir_open')),
    '검증 보류 사업과 조건부 공개 사업은 예치 모집을 열지 않는다');
  assert.ok(L.searchListings({ limit: 400 }).filter((l) => l.provider !== 'test').length > 50, '실제 매물 전체를 넣는다');
  const board = B.bidBoard('v_66e3ea029a43', null);
  assert.equal(board.offers.filter((o) => o.example).length, 3);
  assert.ok(board.offers.every((o) => !o.eligible), '예시 견적은 업체 선정 대상이 아니다');
  const v = ventureView('v_66e3ea029a43');
  assert.equal(v.active.target, 89258000);
  assert.equal(v.status, 'funding');
  const ir = getIr(v.id);
  assert.equal(ir.version, 7); assert.equal(ir.planVersion, v.planVersion);
  assert.ok(ir.scenes.every((s) => s.beats.every((b) => b.audio?.url?.startsWith('/media/audio/'))));
  assert.equal(escrowDemo(v)?.cluster, 'devnet');
  // 부산 전체 비교값은 전체 상가정보로 계산한 값을 쓰고, 주변 점포는 실제 행으로 계산한다
  assert.equal(C.registrySource().rows, 157296);
  assert.equal(C.districtStats().length, 16);
  assert.ok(C.cityGrid().cells.length > 2000);
  const near = C.storesAround(v.lat, v.lng, 500);
  assert.ok(near.length > 300);
  assert.ok(C.locationQuotients(near).every((x) => Number.isFinite(x.lq)));
});

test('검증 스크립트용 시연은 여전히 가상 매장을 쓴다', async () => {
  const { q } = await import('../server/db.js');
  q.run("DELETE FROM kv WHERE key='demo.solanaSeeded'"); q.run('DELETE FROM ventures');
  seedSolanaDemo();
  assert.deepEqual(q.all('SELECT id FROM ventures').map((r) => r.id), ['v_solana_demo']);
});
