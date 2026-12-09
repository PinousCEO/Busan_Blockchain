// 공개 저장소만 받은 환경(원본 DB 없음)에서 `npm run devnet`이 대연동 공개 사업을 그대로 여는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';

import path from 'node:path';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
const { q } = await import('../server/db.js');
const { listVentures, ventureView } = await import('../server/lib/ventures.js');
const { planMedia, planPresentation } = await import('../server/lib/plan-ir.js');
const { getIr } = await import('../server/lib/ir.js');
const { escrowDemo } = await import('../server/lib/escrow-demo.js');
const C = await import('../server/lib/commerce.js');
const L = await import('../server/lib/listings.js');
const B = await import('../server/lib/bids.js');

test('원본 DB가 없으면 저장소의 대연동 공개 자료로 사업계획·IR·상권·금고 기록을 연다', () => {
  seedSolanaDemo(path.join(os.tmpdir(), 'busan-no-source-' + process.pid + '.db'), { publicSnapshot: true });
  const list = listVentures();
  assert.ok(list.some((v) => v.id === 'v_66e3ea029a43' && v.status === 'funding'));
  assert.equal(new Set(list.map(v => v.sigungu)).size, 16);
  const rounds = () => list.map(v => q.get("SELECT id,target,terms FROM rounds WHERE venture_id=? AND status='open'", v.id));
  const opened = rounds();
  for (const [i,v] of list.entries()) {
    assert.equal(v.status, 'funding', v.name);
    assert.equal(ventureView(v.id).funding.simulation, true);
    if (v.irVersion) {
      const ir = getIr(v.id);
      assert.equal(ir.media.narration.provider, 'openai');
      assert.equal(ir.slides.funding.minContribution, 10000);
      for (const b of ir.scenes.flatMap(s => s.beats).filter(b => b.audio)) {
        assert.ok(fs.existsSync(new URL('../server/examples/public-demo' + b.audio.url, import.meta.url)), v.name);
      }
    }
    assert.ok(opened[i]?.target > 0 && JSON.parse(opened[i].terms).minContribution === 10000, v.name);
  }
  seedSolanaDemo(undefined, {publicSnapshot:true});
  assert.deepEqual(rounds(), opened);
  assert.ok(L.searchListings({ limit: 400 }).filter((l) => l.provider !== 'test').length > 50, '실제 매물 전체를 넣는다');
  for (const candidate of list.filter(item => !item.irVersion)) {
    const ir = planPresentation(ventureView(candidate.id));
    assert.equal(ir.media.narration?.provider, 'openai');
    assert.equal(ir.ventureId, candidate.id);
    assert.equal(ir.planVersion, candidate.planVersion);
    assert.ok(ir.scenes.some(scene => scene.chapter === 'monthly'));
    assert.ok(ir.deck && fs.existsSync(new URL(path.basename(ir.deck.url), planMedia)));
    for (const beat of ir.scenes.flatMap(scene => scene.beats)) {
      assert.ok(beat.audio?.durationMs > 0 && fs.existsSync(new URL(path.basename(beat.audio.url), planMedia)));
    }
  }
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
