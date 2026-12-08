import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escrowTotals, parseDemoDeposit, splitDemoTarget } from '../shared/escrow-demo.js';
import { matchesEscrowDemo } from '../server/lib/escrow-demo.js';

const record = JSON.parse(readFileSync(new URL('../server/examples/escrow-localnet.json', import.meta.url), 'utf8'));
const venture = { id: record.source.id, planVersion: record.source.planVersion, active: { ...record.source } };

test('배포본에 포함된 공개 Devnet 원장은 대연동 계획의 세 예치와 세 환급을 연결한다', () => {
  const publicRecord = JSON.parse(readFileSync(new URL('../server/examples/escrow-devnet.json', import.meta.url), 'utf8'));
  assert.equal(publicRecord.cluster, 'devnet'); assert.ok(matchesEscrowDemo(publicRecord, venture));
  assert.deepEqual(publicRecord.transfers.map(t => t.kind), ['deposit','deposit','deposit','refund','refund','refund']);
  assert.equal(publicRecord.transfers[2].vaultAfter, 89258000); assert.equal(publicRecord.transfers.at(-1).vaultAfter, 0);
});

test('세 참여자의 표시 금액이 개설과 각 SPL 이체의 잔액과 일치한다', () => {
  assert.ok(matchesEscrowDemo(record, venture));
  const amounts = record.participants.map(p => p.funded);
  assert.deepEqual(amounts, splitDemoTarget(venture.active.target));
  const events = [];
  for (const t of record.transfers) {
    assert.equal(escrowTotals(amounts.length, events).balance, t.vaultBefore);
    events.push(t);
    const state = escrowTotals(amounts.length, events);
    assert.equal(state.balance, t.vaultAfter);
    assert.equal(amounts[t.participant] - state.positions[t.participant].held, t.walletAfter);
  }
  const full = escrowTotals(amounts.length, events);
  assert.equal(full.deposited, venture.active.target);
  assert.equal(full.refunded, full.deposited);
  assert.equal(full.balance, 0);
});

test('다른 계획·가안·원장의 기록 및 순서나 잔액이 손상된 영수증을 걸러낸다', () => {
  assert.equal(matchesEscrowDemo(record, { ...venture, id: 'v_other' }), false);
  assert.equal(matchesEscrowDemo(record, { ...venture, planVersion: venture.planVersion + 1 }), false);
  for (const field of ['alternativeId', 'conceptId', 'target']) {
    assert.equal(matchesEscrowDemo(record, { ...venture, active: { ...venture.active, [field]: null } }), false);
  }
  for (const mutate of [
    r => { r.cluster = 'devnet'; },
    r => { r.transfers[1].vaultAfter++; },
    r => { r.transfers[2].walletBefore--; },
    r => { r.transfers.at(-1).participant = r.transfers.at(-2).participant; },
    r => { r.transfers.at(-1).signature = r.transfers[0].signature; },
    r => { r.participants[1].fundingSignature = r.opened.signature; },
    r => { r.transfers.reverse(); },
  ]) {
    const changed = structuredClone(record);
    mutate(changed);
    assert.equal(matchesEscrowDemo(changed, venture), false);
  }
});

test('예치금 계산에서 추가 예치, 남은 모집 한도, 원금 환급을 계산한다', () => {
  for (const value of ['', '0', '1.5', '-1', '1e3', '1,00', '2,001', '9007199254740993'])
    assert.throws(() => parseDemoDeposit(value, 2000));
  const events = [
    { kind: 'deposit', participant: 0, amount: parseDemoDeposit('1,500', 2000) },
    { kind: 'deposit', participant: 1, amount: parseDemoDeposit('200', 500) },
    { kind: 'deposit', participant: 0, amount: parseDemoDeposit('300', 300) },
    { kind: 'refund', participant: 0, amount: 1800 },
    { kind: 'refund', participant: 1, amount: 200 },
  ];
  assert.equal(escrowTotals(3, events.slice(0, 3)).positions[0].held, 1800);
  const cleared = escrowTotals(3, events);
  assert.deepEqual(cleared.positions.map(p => p.held), [0, 0, 0]);
  assert.equal(cleared.refunded, 2000);
  assert.deepEqual(splitDemoTarget(20500), [20500]);
  assert.deepEqual(splitDemoTarget(30000), [10000, 10000, 10000]);
});
