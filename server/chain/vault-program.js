// 사업 금고 프로그램(programs/venture-vault)의 클라이언트 — 주소 계산, 명령 만들기, 계정 읽기
// 프로그램 규칙: 금고 토큰 계좌는 프로그램 PDA 소유. 지출은 예치액 과반이 지갑으로 승인한 지출안만,
// 환급은 사업 중단 뒤 예치자 본인 소유 계좌로만 나간다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from './token.js';

const deploymentFile = new URL('../../programs/venture-vault/deployment.json', import.meta.url);
/** 저장소에 기록한 배포 정보(클러스터별 프로그램 주소). 배포 전이면 null */
export function deployment(cluster) {
  if (!fs.existsSync(deploymentFile)) return null;
  const all = JSON.parse(fs.readFileSync(deploymentFile, 'utf8'));
  return all[cluster] || null;
}

/** 화면에 보여 줄 프로그램 정보: 배포 주소, 규칙, Devnet에서 끝까지 돌려 본 거래 기록 */
export function vaultProgramInfo(cluster) {
  const d = deployment(cluster) || deployment('devnet');
  const runFile = new URL('../../programs/venture-vault/devnet-run.json', import.meta.url);
  const run = fs.existsSync(runFile) ? JSON.parse(fs.readFileSync(runFile, 'utf8')) : null;
  if (!d) return { deployed: false };
  return { deployed: true, cluster: d.cluster || 'devnet', programId: d.programId, explorer: d.explorer || null, deployedAt: d.deployedAt || null, sha256: d.sha256 || null, source: 'programs/venture-vault/src/lib.rs',
    run: run && run.programId === d.programId ? { at: run.at, venture: run.venture, ventureExplorer: run.ventureExplorer, vault: run.vault, vaultExplorer: run.vaultExplorer, deposited: run.deposited, spent: run.spent, refunded: run.refunded,
      steps: run.steps.map((s) => ({ label: s.label, kind: s.kind, explorer: s.explorer, signature: s.signature, rejected: s.rejected?.reason || null })) } : null };
}

export const ERRORS = { 1: '알 수 없는 명령', 2: '운영자 서명이 아님', 3: '계정이 맞지 않음', 4: '중단된 사업', 5: '중단되지 않은 사업', 6: '금액이 0', 7: '예치 기록 없음',
  8: '승인한 예치액이 과반에 못 미침', 9: '이미 집행된 지출안', 10: '지출안의 수취 계좌와 다름', 11: '이미 환급함', 12: '예치자 본인 소유 계좌가 아님', 13: '계산 범위 초과', 14: '이미 승인함' };

const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const ventureSeed = (ventureId) => crypto.createHash('sha256').update(String(ventureId)).digest();
const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });

export function vaultClient(programId) {
  const pid = new PublicKey(programId);
  const find = (...seeds) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  const venture = (ventureId) => find(Buffer.from('venture'), ventureSeed(ventureId));
  const vault = (venturePk) => find(Buffer.from('vault'), venturePk.toBuffer());
  const position = (venturePk, depositor) => find(Buffer.from('position'), venturePk.toBuffer(), depositor.toBuffer());
  const spend = (venturePk, id) => find(Buffer.from('spend'), venturePk.toBuffer(), u64(id));
  const approval = (spendPk, depositor) => find(Buffer.from('approval'), spendPk.toBuffer(), depositor.toBuffer());
  const ix = (data, keys) => new TransactionInstruction({ programId: pid, keys, data });
  return {
    programId: pid, venture, vault, position, spend, approval,
    init: ({ authority, ventureId, mint }) => { const v = venture(ventureId);
      return ix(Buffer.concat([Buffer.from([0]), ventureSeed(ventureId)]), [meta(authority, true, true), meta(v, false, true), meta(vault(v), false, true), meta(mint, false, false), meta(SystemProgram.programId, false, false), meta(TOKEN_PROGRAM_ID, false, false)]); },
    deposit: ({ depositor, payer, ventureId, source, amount }) => { const v = venture(ventureId);
      return ix(Buffer.concat([Buffer.from([1]), u64(amount)]), [meta(depositor, true, false), meta(payer, true, true), meta(v, false, true), meta(vault(v), false, true), meta(source, false, true), meta(position(v, depositor), false, true), meta(SystemProgram.programId, false, false), meta(TOKEN_PROGRAM_ID, false, false)]); },
    propose: ({ authority, ventureId, id, amount, memoHash, payee }) => { const v = venture(ventureId);
      if (memoHash.length !== 32) throw new Error('근거 해시는 32바이트');
      return ix(Buffer.concat([Buffer.from([2]), u64(id), u64(amount), memoHash]), [meta(authority, true, true), meta(v, false, false), meta(spend(v, id), false, true), meta(payee, false, false), meta(SystemProgram.programId, false, false)]); },
    approve: ({ depositor, payer, ventureId, id }) => { const v = venture(ventureId), s = spend(v, id);
      return ix(Buffer.from([3]), [meta(depositor, true, false), meta(payer, true, true), meta(v, false, false), meta(position(v, depositor), false, false), meta(s, false, true), meta(approval(s, depositor), false, true), meta(SystemProgram.programId, false, false)]); },
    execute: ({ ventureId, id, payee }) => { const v = venture(ventureId);
      return ix(Buffer.from([4]), [meta(v, false, true), meta(vault(v), false, true), meta(spend(v, id), false, true), meta(payee, false, true), meta(TOKEN_PROGRAM_ID, false, false)]); },
    halt: ({ authority, ventureId }) => { const v = venture(ventureId);
      return ix(Buffer.from([5]), [meta(authority, true, false), meta(v, false, true), meta(vault(v), false, false)]); },
    refund: ({ ventureId, depositor, destination }) => { const v = venture(ventureId);
      return ix(Buffer.from([6]), [meta(v, false, true), meta(vault(v), false, true), meta(position(v, depositor), false, true), meta(destination, false, true), meta(TOKEN_PROGRAM_ID, false, false)]); },
  };
}

// ── 계정 읽기(프로그램의 바이트 배치와 같다) ──────────────────
const key = (d, o) => new PublicKey(d.subarray(o, o + 32)).toBase58();
const n64 = (d, o) => Number(d.readBigUInt64LE(o));
export const decodeVenture = (d) => (d?.length === 176 && d[0] === 1 ? { state: d[3] === 1 ? 'halted' : 'open', depositors: d.readUInt32LE(4), authority: key(d, 8), mint: key(d, 40), vault: key(d, 72),
  deposited: n64(d, 104), spent: n64(d, 112), refundPool: n64(d, 120), refundBase: n64(d, 128), refunded: n64(d, 136) } : null);
export const decodePosition = (d) => (d?.length === 80 && d[0] === 2 ? { refunded: d[2] === 1, venture: key(d, 8), depositor: key(d, 40), amount: n64(d, 72) } : null);
export const decodeSpend = (d) => (d?.length === 128 && d[0] === 3 ? { state: d[2] === 1 ? 'executed' : 'open', approvals: d.readUInt32LE(4), venture: key(d, 8), payee: key(d, 40), amount: n64(d, 72), id: n64(d, 80),
  approvedAmount: n64(d, 88), memoHash: d.subarray(96, 128).toString('hex') } : null);
/** 거래 오류에서 프로그램 오류 번호를 꺼낸다 */
export function programError(e) {
  const text = [e?.message, JSON.stringify(e?.transactionLogs || e?.logs || ''), JSON.stringify(e?.err || '')].join(' ');
  const m = /custom program error: 0x([0-9a-f]+)/i.exec(text) || /"Custom":\s*(\d+)/.exec(text);
  if (!m) return null;
  const code = /0x/i.test(m[0]) ? parseInt(m[1], 16) : Number(m[1]);
  return { code, reason: ERRORS[code] || '프로그램 오류 ' + code };
}
