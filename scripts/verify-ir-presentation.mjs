import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { buildShell, CURRENT_LOOK } from '../web/src/space/build.js';
import { IR_CHAPTERS } from '../shared/policy.js';

process.env.DB_FILE = ':memory:';
const { nearbyGrocers } = await import('../server/lib/commerce.js');
const { validateScript } = await import('../server/lib/ir.js');
const { pitchOffers } = await import('../server/ai/pitch.js');

test('발표의 상품 비교에는 선택한 대안의 점포별 판매 근거만 쓴다', () => {
  const source = 'https://example.com/menu';
  const offer = { source, observed: '찬방 메뉴에는 장조림이 있다.', comparison: { seller: '찬방', offer: '장조림' } };
  const location = { source, observed: '동네마트가 등록되어 있다.' };
  const other = { source, observed: '펫숍에서 간식을 판다.', comparison: { seller: '펫숍', offer: '간식' } };
  const plan = [{ marketEvidence: [location, offer, { ...offer, observed: '찬방이 등록되어 있다.' }] }, { marketEvidence: [other] }];
  assert.deepEqual(pitchOffers(plan[0]).map(x => x.seller), ['찬방']);
  assert.deepEqual(pitchOffers(plan[1]).map(x => x.seller), ['펫숍']);
  assert.deepEqual(pitchOffers({}), []);
  const brief = { recommendation: { id: 'food' } };
  const cues = { site: {}, comp_food: {}, comp_pet: {} };
  const scenes = IR_CHAPTERS.map(({ key }) => ({ chapter: key, beats: [{ cue_id: 'site', text: '예약 수령을 위한 매장 가안입니다.' }] }));
  const counter = scenes.find(s => s.chapter === 'counter').beats[0];
  counter.cue_id = 'comp_pet';
  assert.ok(validateScript(scenes, brief, cues).some(err => err.includes('다른 사업 대안')));
  counter.cue_id = 'comp_food';
  assert.deepEqual(validateScript(scenes, brief, cues), []);
});

test('상호와 지번이 같은 마트의 두 등록 주소를 함께 보존한다', () => {
  const store = { sub: '슈퍼마켓', name: '동네마트', parcel: '123-4' };
  const result = nearbyGrocers([
    { ...store, id: 'a', addr: '시장길 1', d: 145 },
    { ...store, id: 'b', addr: '식당길 2', d: 125 },
    { ...store, id: 'c', parcel: '125-6', addr: '시장길 3', d: 180 },
    { ...store, id: 'd', name: '이웃마트', addr: '식당길 2', d: 118 },
    { ...store, id: 'e', sub: '음식점', d: 90 },
  ]);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(x => x.distanceM), [118, 125, 180]);
  assert.equal(result[1].records, 2);
  assert.deepEqual(result[1].roads, ['시장길 1', '식당길 2']);
});

test('장의 안내를 읽거나 대안을 빼거나 탈락시킨 대본은 저장 전에 검출한다', () => {
  const brief = { alternatives: [{ name: '단지 찬방' }, { name: '단지 빨래방' }, { name: '산책 간식점' }] };
  const scenes = IR_CHAPTERS.map(({ key }) => ({ chapter: key, beats: [{ cue_id: 'site', text: '저녁 식사를 퇴근 전에 예약하는 가게입니다.' }] }));
  const beat = scenes.find(s => s.chapter === 'alternatives').beats[0];
  const check = () => validateScript(scenes, brief, { site: {} });
  beat.text = '찬방은 주문한 만큼 챙기고, 빨래방은 큰 이불을 말리고, 간식점은 산책하며 들르는 곳이에요.';
  assert.deepEqual(check(), []);
  beat.text = '찬방은 퇴근길에, 빨래방은 큰 이불을 말릴 때 편해요.';
  assert.ok(check().some(s => s.includes('산책 간식점')));
  beat.text = '찬방은 예약할 수 있습니다. 빨래방과 간식점은 고르지 않았습니다.';
  assert.ok(check().some(s => s.includes('제안하는 근거')));
  beat.text = '찬방은 반경 500m 안에 같은 업종이 없고, 빨래방은 가까운 곳이 645m 거리이며, 간식점은 직원과 얘기하며 고르는 게 매력입니다.';
  assert.ok(check().some(s => s.includes('꾸미는 말')));
  beat.text = '찬방과 빨래방과 간식점의 고객은 현장에서 확인합니다.';
  assert.ok(check().some(s => s.includes('조사 절차')));
});

const rounded = n => Math.round(n * 10000) / 10000 || 0;
const pointKey = v => [rounded(v.x), rounded(v.z)].join(',');

test('비대칭 도면의 바닥 모서리와 사선 벽 양 끝이 같은 좌표에 놓인다', () => {
  const shell = buildShell({ rooms: [{ polygon: [[0, 0], [4, 0], [1, 3]] }] }, CURRENT_LOOK);
  shell.updateMatrixWorld();
  const floor = shell.getObjectByName('floor');
  const positions = floor.geometry.attributes.position;
  const corners = new Set();
  for (let i = 0; i < positions.count; i++) corners.add(pointKey(floor.localToWorld(new Vector3().fromBufferAttribute(positions, i))));
  assert.deepEqual(corners, new Set(['-2,1.5', '2,1.5', '-1,-1.5']));
  for (const wall of shell.userData.walls.children) {
    const half = wall.geometry.parameters.width / 2;
    for (const x of [-half, half]) assert.ok(corners.has(pointKey(wall.localToWorld(new Vector3(x, 0, 0)))));
  }
});

test('두 방이 벽 일부만 공유해도 공통 구간에는 벽이 하나이며 조감에서 유지된다', () => {
  const rooms = [{ polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] }, { polygon: [[4, 1], [6, 1], [6, 3], [4, 3]] }];
  for (const ordering of [rooms, rooms.toReversed().map(r => ({ polygon: r.polygon.toReversed() }))]) {
    const { walls } = buildShell({ rooms: ordering }, CURRENT_LOOK).userData;
    const shared = walls.children.filter(w => Math.abs(w.position.x - 1) < 0.0001 && Math.abs(w.position.z) < 0.0001);
    assert.equal(shared.length, 1);
    assert.equal(shared[0].geometry.parameters.width, 2);
    assert.equal(shared[0].userData.cutaway, false);
  }
});
