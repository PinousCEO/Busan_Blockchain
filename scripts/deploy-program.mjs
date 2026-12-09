// 사업 금고 프로그램을 Solana에 올린다(업그레이드 가능한 로더를 직접 호출한다. 구버전 CLI가 새 SBPFv3 파일을 읽지 못해 만들었다).
//   node scripts/deploy-program.mjs <venture_vault.so> [--rpc https://api.devnet.solana.com] [--cluster devnet]
// 수수료·보증금은 플랫폼 지갑(data/keys/platform.json)이 내고, 프로그램 주소는 data/keys/program-venture-vault.json 의 공개키다.
// 이미 배포돼 있으면 같은 주소를 새 파일로 업그레이드한다. 결과는 programs/venture-vault/deployment.json 에 적는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, SYSVAR_RENT_PUBKEY, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : d; };
const file = args.find((a) => a.endsWith('.so'));
if (!file) throw new Error('프로그램 파일(.so) 경로를 주세요.');
const rpc = opt('rpc', 'https://api.devnet.solana.com'), cluster = opt('cluster', 'devnet');
const keysDir = process.env.SOLANA_KEYS_DIR || path.join(ROOT, 'data', 'keys');
const loadKey = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
const payer = loadKey(path.join(keysDir, 'platform.json'));
const programFile = path.join(keysDir, 'program-venture-vault.json');
if (!fs.existsSync(programFile)) fs.writeFileSync(programFile, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const program = loadKey(programFile);
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const [programData] = PublicKey.findProgramAddressSync([program.publicKey.toBuffer()], LOADER);
const elf = fs.readFileSync(file);
const c = new Connection(rpc, 'confirmed');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const call = async (fn) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= 8 || !/429|Too Many|fetch failed|timeout|ECONN|503|502/i.test(String(e?.message))) throw e; await sleep(1500 * (i + 1)); } } };

async function sendAll(txs, label) {
  // 여러 거래를 조금씩 묶어 보내고 한 번의 조회로 확인한다(공개 RPC의 요청 제한을 넘지 않게)
  let pending = txs.map((build, i) => ({ build, i }));
  for (let round = 0; pending.length; round++) {
    if (round > 12) throw new Error(label + ': 확인하지 못한 거래 ' + pending.length + '건');
    const bh = await call(() => c.getLatestBlockhash('confirmed'));
    const sent = [];
    for (let k = 0; k < pending.length; k += 6) {
      const batch = pending.slice(k, k + 6);
      await Promise.all(batch.map(async (p) => {
        const { tx, signers } = p.build(); tx.recentBlockhash = bh.blockhash; tx.feePayer = payer.publicKey; tx.sign(...signers);
        try { p.sig = await call(() => c.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 3 })); sent.push(p); } catch (e) { p.error = e.message; }
      }));
      await sleep(700);
    }
    const done = new Set();
    for (let poll = 0; poll < 30 && done.size < sent.length; poll++) {
      await sleep(1500);
      const waiting = sent.filter((p) => !done.has(p));
      for (let k = 0; k < waiting.length; k += 100) {
        const part = waiting.slice(k, k + 100);
        const st = (await call(() => c.getSignatureStatuses(part.map((p) => p.sig)))).value;
        st.forEach((s, j) => { if (s?.err) throw new Error(label + ' 거부: ' + JSON.stringify(s.err)); if (s && ['confirmed', 'finalized'].includes(s.confirmationStatus)) done.add(part[j]); });
      }
      if ((await call(() => c.getBlockHeight('confirmed'))) > bh.lastValidBlockHeight) break;
    }
    pending = pending.filter((p) => !done.has(p));
    process.stdout.write(`\r  ${label} ${txs.length - pending.length}/${txs.length}   `);
  }
  process.stdout.write('\n');
}
const one = async (ixs, signers, label) => {
  const tx = new Transaction().add(...ixs); const bh = await call(() => c.getLatestBlockhash('confirmed'));
  tx.recentBlockhash = bh.blockhash; tx.feePayer = payer.publicKey; tx.sign(...signers);
  const sig = await call(() => c.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed', maxRetries: 5 }));
  for (let i = 0; ; i++) { const st = (await call(() => c.getSignatureStatuses([sig]))).value[0];
    if (st?.err) throw new Error(label + ' 거부: ' + JSON.stringify(st.err));
    if (st && ['confirmed', 'finalized'].includes(st.confirmationStatus)) return sig;
    if (i > 80) throw new Error(label + ' 확인 시간 초과'); await sleep(1000); }
};

console.log(`프로그램 ${program.publicKey.toBase58()} · ${cluster} · ${elf.length.toLocaleString()}바이트 · 수수료 지갑 ${payer.publicKey.toBase58()}`);
const before = await call(() => c.getBalance(payer.publicKey));
const existing = await call(() => c.getAccountInfo(program.publicKey));

// 1) 버퍼 계정에 파일을 나눠 쓴다
const buffer = Keypair.generate();
const bufferLen = 37 + elf.length;
await one([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: buffer.publicKey, lamports: await call(() => c.getMinimumBalanceForRentExemption(bufferLen)), space: bufferLen, programId: LOADER }),
  new TransactionInstruction({ programId: LOADER, keys: [meta(buffer.publicKey, false, true), meta(payer.publicKey, false, false)], data: u32(0) })], [payer, buffer], '버퍼 만들기');
const CHUNK = 880; const writes = [];
for (let offset = 0; offset < elf.length; offset += CHUNK) {
  const bytes = elf.subarray(offset, offset + CHUNK);
  writes.push(() => ({ tx: new Transaction().add(new TransactionInstruction({ programId: LOADER, keys: [meta(buffer.publicKey, false, true), meta(payer.publicKey, true, false)], data: Buffer.concat([u32(1), u32(offset), u64(bytes.length), bytes]) })), signers: [payer] }));
}
try {
  await sendAll(writes, '파일 쓰기');
  const written = (await call(() => c.getAccountInfo(buffer.publicKey))).data.subarray(37);
  if (!written.equals(elf)) throw new Error('버퍼에 쓴 내용이 파일과 다릅니다');

  // 2) 배포 또는 업그레이드
  let signature;
  if (!existing) {
    signature = await one([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: program.publicKey, lamports: await call(() => c.getMinimumBalanceForRentExemption(36)), space: 36, programId: LOADER }),
      new TransactionInstruction({ programId: LOADER, data: Buffer.concat([u32(2), u64(elf.length)]), keys: [meta(payer.publicKey, true, true), meta(programData, false, true), meta(program.publicKey, false, true), meta(buffer.publicKey, false, true),
        meta(SYSVAR_RENT_PUBKEY, false, false), meta(SYSVAR_CLOCK_PUBKEY, false, false), meta(SystemProgram.programId, false, false), meta(payer.publicKey, true, false)] })], [payer, program], '배포');
  } else {
    const have = (await call(() => c.getAccountInfo(programData))).data.length - 45;
    const ixs = [];
    if (have < elf.length) ixs.push(new TransactionInstruction({ programId: LOADER, data: Buffer.concat([u32(6), u32(elf.length - have)]), keys: [meta(programData, false, true), meta(program.publicKey, false, true), meta(SystemProgram.programId, false, false), meta(payer.publicKey, true, true)] }));
    ixs.push(new TransactionInstruction({ programId: LOADER, data: u32(3), keys: [meta(programData, false, true), meta(program.publicKey, false, true), meta(buffer.publicKey, false, true), meta(payer.publicKey, false, true),
      meta(SYSVAR_RENT_PUBKEY, false, false), meta(SYSVAR_CLOCK_PUBKEY, false, false), meta(payer.publicKey, true, false)] }));
    signature = await one(ixs, [payer], '업그레이드');
  }
  const after = await call(() => c.getBalance(payer.publicKey));
  const out = path.join(ROOT, 'programs', 'venture-vault', 'deployment.json');
  const all = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
  const explorer = (kind, v) => (cluster === 'devnet' ? `https://explorer.solana.com/${kind}/${v}?cluster=devnet` : null);
  all[cluster] = { cluster, programId: program.publicKey.toBase58(), programData: programData.toBase58(), explorer: explorer('address', program.publicKey.toBase58()), upgradeAuthority: payer.publicKey.toBase58(),
    deployedAt: new Date().toISOString(), signature, signatureExplorer: explorer('tx', signature), bytes: elf.length, sha256: crypto.createHash('sha256').update(elf).digest('hex'), firstDeployedAt: all[cluster]?.firstDeployedAt || new Date().toISOString() };
  fs.writeFileSync(out, JSON.stringify(all, null, 1) + '\n');
  console.log(`${existing ? '업그레이드' : '배포'} 완료 · 거래 ${signature}\n사용한 SOL ${((before - after) / 1e9).toFixed(5)} · 기록 programs/venture-vault/deployment.json`);
} catch (e) {
  // 실패하면 버퍼를 닫아 보증금을 돌려받는다
  try { await one([new TransactionInstruction({ programId: LOADER, data: u32(5), keys: [meta(buffer.publicKey, false, true), meta(payer.publicKey, false, true), meta(payer.publicKey, true, false)] })], [payer], '버퍼 닫기'); console.error('버퍼를 닫고 보증금을 돌려받았습니다.'); } catch (x) { console.error('버퍼 닫기 실패: ' + x.message + ' — 버퍼 ' + buffer.publicKey.toBase58()); }
  throw e;
}
