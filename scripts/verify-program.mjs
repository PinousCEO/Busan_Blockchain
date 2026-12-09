// 사업 금고 프로그램(programs/venture-vault)을 실제 원장에서 끝까지 돌려 본다.
//   npm run verify:program              Devnet(배포한 프로그램, 플랫폼 지갑이 수수료를 낸다) → programs/venture-vault/devnet-run.json 에 거래 기록
//   npm run verify:program -- --local   임시 로컬 밸리데이터에 프로그램을 올려 같은 과정을 검사(기록을 남기지 않는다)
// 과정: 금고 개설 → 지갑 3개 예치 → 지출안 등록 → [승인 없이 집행 시도: 거부] → 소수 승인 → [집행 시도: 거부]
//       → [다른 계좌로 집행 시도: 거부] → 과반 승인 → 집행 → 사업 중단 → [남의 계좌로 환급 시도: 거부] → 세 지갑 비례 환급
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, createInitializeMint2Instruction, MINT_SIZE, TOKEN_PROGRAM_ID } from '../server/chain/token.js';
import { vaultClient, deployment, decodeVenture, decodePosition, decodeSpend, programError, ERRORS } from '../server/chain/vault-program.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOCAL = process.argv.includes('--local');
const keysDir = process.env.SOLANA_KEYS_DIR || path.join(ROOT, 'data', 'keys');
const SO = path.join(ROOT, 'programs', 'venture-vault', 'target', 'deploy', 'venture_vault.so');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loadKey = (file) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, 'utf8'))));
const explorer = (kind, v) => (LOCAL ? null : `https://explorer.solana.com/${kind}/${v}?cluster=devnet`);

let validator = null, ledger = null;
let rpc = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
let payer, programId, mint;
const COMMIT = LOCAL ? 'processed' : 'confirmed';

if (LOCAL) {
  const exe = path.join(ROOT, 'data', 'solana', 'solana-release', 'bin', 'solana-test-validator.exe');
  if (!fs.existsSync(exe) || !fs.existsSync(SO)) throw new Error('로컬 검사에는 Agave 실행 파일과 빌드한 프로그램(target/deploy/venture_vault.so)이 필요합니다.');
  payer = Keypair.generate(); programId = Keypair.generate().publicKey;
  ledger = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-vault-ledger-'));
  rpc = 'http://127.0.0.1:8999';
  const log = fs.openSync(path.join(ledger, 'validator.out.log'), 'a');
  validator = spawn(exe, ['--ledger', path.join(ledger, 'l'), '--bind-address', '127.0.0.1', '--rpc-port', '8999', '--faucet-port', '9911', '--gossip-port', '8011', '--dynamic-port-range', '8020-8050',
    '--mint', payer.publicKey.toBase58(), '--ticks-per-slot', '3200', '--bpf-program', programId.toBase58(), SO, '--log'], { stdio: ['ignore', log, log], windowsHide: true, env: { ...process.env, RUST_LOG: 'error' } });
} else {
  const d = deployment('devnet');
  if (!d) throw new Error('programs/venture-vault/deployment.json 에 Devnet 배포 기록이 없습니다.');
  programId = new PublicKey(d.programId);
  payer = loadKey(path.join(keysDir, 'platform.json'));
  mint = loadKey(path.join(keysDir, 'mint-devnet.json')).publicKey;
}
const c = new Connection(rpc, COMMIT);
const V = vaultClient(programId);

async function confirm(sig, lastValid) {
  for (let i = 0; ; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st && (st.err || ['confirmed', 'finalized'].includes(st.confirmationStatus) || (LOCAL && st.confirmationStatus === 'processed'))) return st;
    if (i % 10 === 9 && (await c.getBlockHeight(COMMIT)) > lastValid) throw new Error('거래가 만료되었습니다');
    if (i > 400) throw new Error('거래 확인 시간 초과');
    await sleep(LOCAL ? 250 : 600);
  }
}
// 거부될 것을 기대하는 거래도 원장에 남긴다(사전 실행을 건너뛰어 실패 기록과 프로그램 로그가 Explorer에 보이게 한다)
async function send(ixs, signers, { expectError } = {}) {
  const tx = new Transaction().add(...ixs);
  const bh = await c.getLatestBlockhash(COMMIT);
  tx.recentBlockhash = bh.blockhash; tx.feePayer = payer.publicKey;
  tx.sign(payer, ...signers.filter((s) => !s.publicKey.equals(payer.publicKey)));
  const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: !!expectError, preflightCommitment: COMMIT, maxRetries: 5 });
  const st = await confirm(sig, bh.lastValidBlockHeight);
  if (expectError) {
    const got = programError({ err: st.err });
    assert.equal(got?.code, expectError, `거부 사유가 다릅니다: ${JSON.stringify(st.err)}`);
    return { signature: sig, slot: st.slot, rejected: got };
  }
  if (st.err) throw new Error('체인에서 거부되었습니다: ' + JSON.stringify(st.err) + (programError({ err: st.err }) ? ' — ' + programError({ err: st.err }).reason : ''));
  return { signature: sig, slot: st.slot };
}
const balance = async (account) => Number((await c.getTokenAccountBalance(account, COMMIT)).value.amount);
const read = async (pk, decode) => decode((await c.getAccountInfo(pk, COMMIT))?.data);

const steps = [];
const step = async (label, fn, extra = {}) => {
  const r = await fn();
  steps.push({ label, signature: r.signature, slot: r.slot, ...(r.rejected ? { rejected: r.rejected } : {}), ...extra, explorer: explorer('tx', r.signature) });
  console.log((r.rejected ? '  ✓ 거부됨 ' : '  ✓ ') + label + (r.rejected ? ` — ${r.rejected.reason}` : ''));
  return r;
};

try {
  if (LOCAL) {
    for (let i = 0; ; i++) { try { if ((await c.getSlot()) >= 1 && (await c.getAccountInfo(programId))) break; } catch { /* 아직 시작 중 */ } if (i > 240) throw new Error('로컬 밸리데이터가 시작되지 않았습니다'); await sleep(1000); }
    const mk = Keypair.generate(); mint = mk.publicKey;
    await send([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mint, lamports: await c.getMinimumBalanceForRentExemption(MINT_SIZE), space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
      createInitializeMint2Instruction(mint, 0, payer.publicKey, null)], [mk]);
  }
  const info = await c.getAccountInfo(programId, COMMIT);
  assert.ok(info?.executable, '프로그램이 배포되어 있지 않습니다: ' + programId.toBase58());
  const startLamports = await c.getBalance(payer.publicKey, COMMIT);
  console.log(`사업 금고 프로그램 ${programId.toBase58()} · ${LOCAL ? '임시 로컬 원장' : 'Solana Devnet'}`);

  const ventureId = 'vault-demo-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const venture = V.venture(ventureId), vault = V.vault(venture);
  const members = [['참여자 A', 5_000_000], ['참여자 B', 3_000_000], ['참여자 C', 2_000_000]].map(([name, amount]) => ({ name, amount, kp: Keypair.generate() }));
  const vendor = Keypair.generate();
  for (const m of members) m.token = getAssociatedTokenAddressSync(mint, m.kp.publicKey);
  const vendorToken = getAssociatedTokenAddressSync(mint, vendor.publicKey);
  const operatorToken = getAssociatedTokenAddressSync(mint, payer.publicKey);

  // 준비: 토큰 계좌와 테스트 KRWT(검증 대상이 아니므로 기록에는 준비 단계로 남긴다)
  await step('준비 — 참여자 3명·시공 업체의 KRWT 계좌 개설과 테스트 KRWT 발행', () => send([
    ...members.flatMap((m) => [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, m.token, m.kp.publicKey, mint), createMintToInstruction(mint, m.token, payer.publicKey, BigInt(m.amount))]),
    createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, vendorToken, vendor.publicKey, mint),
    createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, operatorToken, payer.publicKey, mint),
  ], []), { kind: 'setup' });

  await step('사업 금고 개설 — 금고 토큰 계좌의 소유자는 프로그램 주소(PDA)', () => send([V.init({ authority: payer.publicKey, ventureId, mint })], []), { kind: 'init' });
  assert.equal((await read(venture, decodeVenture)).vault, vault.toBase58());

  for (const m of members) await step(`${m.name} 예치 ${m.amount.toLocaleString('ko-KR')} KRWT — 본인 지갑 서명`, () => send([V.deposit({ depositor: m.kp.publicKey, payer: payer.publicKey, ventureId, source: m.token, amount: m.amount })], [m.kp]), { kind: 'deposit', wallet: m.kp.publicKey.toBase58(), amount: m.amount });
  assert.equal(await balance(vault), 10_000_000);
  assert.deepEqual((({ deposited, depositors }) => ({ deposited, depositors }))(await read(venture, decodeVenture)), { deposited: 10_000_000, depositors: 3 });

  const spendId = 1, spendAmount = 4_000_000;
  const memo = '인테리어 1차 공정(철거·전기) 대금 — 검수 사진과 견적서 해시';
  const memoHash = crypto.createHash('sha256').update(memo).digest();
  await step(`지출안 등록 — 시공 업체 계좌로 ${spendAmount.toLocaleString('ko-KR')} KRWT (수취 계좌·금액·근거 해시 고정)`, () => send([V.propose({ authority: payer.publicKey, ventureId, id: spendId, amount: spendAmount, memoHash, payee: vendorToken })], []), { kind: 'propose', amount: spendAmount, memo });

  await step('승인 없이 집행 시도', () => send([V.execute({ ventureId, id: spendId, payee: vendorToken })], [], { expectError: 8 }), { kind: 'reject' });
  await step('참여자 C 승인(예치액 20%)', () => send([V.approve({ depositor: members[2].kp.publicKey, payer: payer.publicKey, ventureId, id: spendId })], [members[2].kp]), { kind: 'approve', wallet: members[2].kp.publicKey.toBase58() });
  await step('승인 20%에서 집행 시도', () => send([V.execute({ ventureId, id: spendId, payee: vendorToken })], [], { expectError: 8 }), { kind: 'reject' });
  await step('참여자 C가 같은 지출안을 다시 승인 시도', () => send([V.approve({ depositor: members[2].kp.publicKey, payer: payer.publicKey, ventureId, id: spendId })], [members[2].kp], { expectError: 14 }), { kind: 'reject' });
  await step('참여자 A 승인(누적 70%)', () => send([V.approve({ depositor: members[0].kp.publicKey, payer: payer.publicKey, ventureId, id: spendId })], [members[0].kp]), { kind: 'approve', wallet: members[0].kp.publicKey.toBase58() });
  await step('운영자가 수취 계좌를 자기 계좌로 바꿔 집행 시도', () => send([V.execute({ ventureId, id: spendId, payee: operatorToken })], [], { expectError: 10 }), { kind: 'reject' });
  assert.equal(await balance(vault), 10_000_000, '거부된 시도로 금고 잔액이 바뀌면 안 된다');
  await step(`지출 집행 — 금고에서 시공 업체로 ${spendAmount.toLocaleString('ko-KR')} KRWT`, () => send([V.execute({ ventureId, id: spendId, payee: vendorToken })], []), { kind: 'execute', amount: spendAmount });
  assert.equal(await balance(vendorToken), spendAmount);
  assert.equal(await balance(vault), 6_000_000);
  assert.equal((await read(V.spend(venture, spendId), decodeSpend)).state, 'executed');
  await step('같은 지출안을 한 번 더 집행 시도', () => send([V.execute({ ventureId, id: spendId, payee: vendorToken })], [], { expectError: 9 }), { kind: 'reject' });

  await step('중단 전 환급 시도', () => send([V.refund({ ventureId, depositor: members[0].kp.publicKey, destination: members[0].token })], [], { expectError: 5 }), { kind: 'reject' });
  await step('사업 중단 — 남은 6,000,000 KRWT를 환급 재원으로 고정', () => send([V.halt({ authority: payer.publicKey, ventureId })], []), { kind: 'halt' });
  await step('중단 뒤 새 예치 시도', () => send([createMintToInstruction(mint, members[1].token, payer.publicKey, 1000n), V.deposit({ depositor: members[1].kp.publicKey, payer: payer.publicKey, ventureId, source: members[1].token, amount: 1000 })], [members[1].kp], { expectError: 4 }), { kind: 'reject' });
  await step('운영자가 참여자 A의 환급금을 자기 계좌로 받으려는 시도', () => send([V.refund({ ventureId, depositor: members[0].kp.publicKey, destination: operatorToken })], [], { expectError: 12 }), { kind: 'reject' });
  for (const m of members) {
    const expect = Math.floor((6_000_000 * m.amount) / 10_000_000);
    await step(`${m.name} 환급 ${expect.toLocaleString('ko-KR')} KRWT — 남은 잔액 × 예치 비율`, () => send([V.refund({ ventureId, depositor: m.kp.publicKey, destination: m.token })], []), { kind: 'refund', wallet: m.kp.publicKey.toBase58(), amount: expect });
    assert.equal(await balance(m.token), expect);
    assert.equal((await read(V.position(venture, m.kp.publicKey), decodePosition)).refunded, true);
  }
  await step('참여자 A 환급을 한 번 더 시도', () => send([V.refund({ ventureId, depositor: members[0].kp.publicKey, destination: members[0].token })], [], { expectError: 11 }), { kind: 'reject' });
  assert.equal(await balance(vault), 0);
  const final = await read(venture, decodeVenture);
  assert.deepEqual({ state: final.state, deposited: final.deposited, spent: final.spent, refunded: final.refunded }, { state: 'halted', deposited: 10_000_000, spent: 4_000_000, refunded: 6_000_000 });

  const used = startLamports - (await c.getBalance(payer.publicKey, COMMIT));
  console.log(`통과 ${steps.length}단계 · 거부 확인 ${steps.filter((s) => s.rejected).length}건 · 금고 잔액 0 · 수수료·계정 보증금 ${(used / 1e9).toFixed(5)} SOL`);
  if (!LOCAL) {
    const out = { cluster: 'devnet', programId: programId.toBase58(), programExplorer: explorer('address', programId.toBase58()), ventureId, venture: venture.toBase58(), ventureExplorer: explorer('address', venture.toBase58()),
      vault: vault.toBase58(), vaultExplorer: explorer('address', vault.toBase58()), mint: mint.toBase58(), at: new Date().toISOString(), deposited: 10_000_000, spent: 4_000_000, refunded: 6_000_000,
      rules: Object.fromEntries(Object.entries(ERRORS)), steps };
    fs.writeFileSync(path.join(ROOT, 'programs', 'venture-vault', 'devnet-run.json'), JSON.stringify(out, null, 1) + '\n');
    console.log('기록: programs/venture-vault/devnet-run.json');
  }
} finally {
  if (validator) { validator.kill(); await sleep(1500); fs.rmSync(ledger, { recursive: true, force: true, maxRetries: 5 }); }
}
