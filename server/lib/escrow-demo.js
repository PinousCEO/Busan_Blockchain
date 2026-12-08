import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from '../config.js';
import { checkGenesis } from '../chain/network.js';

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const pubkey = (s) => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
const signature = (s) => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s);

// 원장 확인을 마친 한 번의 모의 모집만 공개한다. 계획·선택 가안·목표가 바뀌면 이전 기록을 붙이지 않는다.
export function matchesEscrowDemo(record, venture) {
  const s = record?.source, a = venture?.active;
  if (!s || !a || record.version !== 1 || s.id !== venture.id || s.planVersion !== venture.planVersion ||
      s.alternativeId !== a.alternativeId || s.conceptId !== a.conceptId || s.target !== a.target || !positive(s.target) ||
      !record.scenarioId || record.scenarioId === s.id || !pubkey(record.genesis) || !pubkey(record.vault) ||
      !pubkey(record.authority) || !pubkey(record.mint) || !pubkey(record.feePayer) || !signature(record.opened?.signature) ||
      !Number.isSafeInteger(record.opened.slot) || record.opened.slot < 0 || !Number.isFinite(Date.parse(record.verifiedAt))) return false;
  try { checkGenesis(record.cluster, record.genesis); } catch { return false; }
  const people = record.participants, events = record.transfers;
  if (!Array.isArray(people) || !people.length || !Array.isArray(events) || events.length !== 2 * people.length ||
      people.some(p => !pubkey(p?.wallet) || !pubkey(p.tokenAccount) || !positive(p.funded) || !signature(p.fundingSignature)) ||
      new Set(people.map(p => p.wallet)).size !== people.length ||
      new Set(people.map(p => p.tokenAccount)).size !== people.length) return false;
  const held = people.map(() => 0);
  const seen = new Set([record.opened.signature, ...people.map(p => p.fundingSignature)]);
  if (seen.size !== people.length + 1) return false;
  let balance = 0, deposited = 0, slot = record.opened.slot;
  for (const [index, t] of events.entries()) {
    const p = people[t?.participant];
    if (!p || !Number.isInteger(t.participant) || !positive(t.amount) || !signature(t.signature) || seen.has(t.signature) ||
        !Number.isSafeInteger(t.slot) || t.slot < slot || t.vaultBefore !== balance ||
        t.walletBefore !== p.funded - held[t.participant]) return false;
    const incoming = index < people.length;
    if (t.kind !== (incoming ? 'deposit' : 'refund') || t.amount !== p.funded ||
        held[t.participant] !== (incoming ? 0 : t.amount)) return false;
    const delta = incoming ? t.amount : -t.amount;
    if (incoming) deposited += t.amount;
    balance += delta; held[t.participant] += delta;
    if (t.vaultAfter !== balance || t.walletAfter !== p.funded - held[t.participant]) return false;
    slot = t.slot; seen.add(t.signature);
  }
  return deposited === s.target && balance === 0 && held.every(n => n === 0);
}

export function escrowDemo(venture) {
  if (!venture?.active || !/^v_[a-zA-Z0-9_-]+$/.test(venture.id)) return null;
  const dir = path.join(config.dataDir, 'gen', venture.id);
  const sources = [
    [path.join(dir, 'escrow-devnet.json'), 'devnet'],
    [path.join(ROOT, 'server', 'examples', 'escrow-devnet.json'), 'devnet'],
    [path.join(dir, 'escrow-localnet.json'), 'localnet'],
    [path.join(ROOT, 'server', 'examples', 'escrow-localnet.json'), 'localnet'],
  ];
  for (const [file, cluster] of sources) {
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (record.cluster === cluster && matchesEscrowDemo(record, venture)) return record;
    } catch (error) { if (error.code !== 'ENOENT') console.warn('모의 금고 기록을 읽을 수 없습니다.', path.basename(file)); }
  }
  return null;
}
