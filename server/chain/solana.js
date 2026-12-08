// Solana 연동 — 사업별 에스크로(예치·조건부 집행·환급·정산)
// 현재 모드: SPL Token 프로그램 + 사업별 에스크로 계정. 사업마다 에스크로 권한 키와 토큰 계정이 따로 있어 자금이 섞이지 않는다.
// 집행 조건(의결·현장 확인·승인 예산·수취인)은 서버가 확인한 뒤에만 에스크로 서명을 한다. 모든 이동에는 메모(사업·종류·참조)가 붙는다.
// 테스트 자산: KRWT(소수 0자리, 1 KRWT = 1원)라는 테스트 스테이블 토큰. 실제 자산이 아니다.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import bs58 from 'bs58';
import { checkTransaction, receiptKinds } from './receipt-check.js';
import { Connection, Keypair, Message, PublicKey, Transaction, TransactionInstruction, SystemProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getAccount, getMint, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createInitializeMint2Instruction, createMintToInstruction, MINT_SIZE, TOKEN_PROGRAM_ID, TokenAccountNotFoundError } from './token.js';
import { config } from '../config.js';
import { kvGet, kvSet, q, now, J } from '../db.js';
import { notConfigured } from '../mcp/registry.js';
import { checkGenesis, DEVNET_FAUCET, DEVNET_GENESIS, devnetExplorer } from './network.js';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const DECIMALS = 0;
export const TOKEN = { symbol: 'KRWT', name: '테스트 원화 스테이블 토큰', decimals: DECIMALS, note: '테스트 자산(1 KRWT = 1원으로 표시). 실제 가치가 없다.' };

// 로컬 밸리데이터(Windows)는 스냅샷 오류를 피하려고 슬롯을 길게 잡으므로 'processed' 단계로 확인한다. 공개 클러스터는 'confirmed'.
const LOCAL = config.solanaCluster === 'localnet';
const DEVNET = config.solanaCluster === 'devnet';
export const COMMIT = LOCAL ? 'processed' : 'confirmed';
let conn = null;
const connection = () => (conn ||= new Connection(config.solanaRpc, COMMIT));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 트랜잭션 확인은 HTTP 폴링으로 한다(Windows 로컬 밸리데이터는 웹소켓 포트를 열지 않는다)
async function confirmSig(sig, lastValidBlockHeight) {
  const c = connection();
  for (let i = 0; ; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error('체인에서 거부되었습니다: ' + JSON.stringify(st.err));
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized' || (COMMIT === 'processed' && st.confirmationStatus === 'processed'))) return st;
    if (i % 10 === 9 && lastValidBlockHeight && (await c.getBlockHeight(COMMIT)) > lastValidBlockHeight) throw new Error('트랜잭션이 만료되었습니다');
    if (i > 300) throw new Error('트랜잭션 확인 시간 초과');
    await sleep(300);
  }
}
async function sendTx(tx, signers) {
  const c = connection();
  const bh = await c.getLatestBlockhash(COMMIT);
  tx.recentBlockhash = bh.blockhash; tx.lastValidBlockHeight = bh.lastValidBlockHeight; tx.feePayer = signers[0].publicKey;
  tx.sign(...signers);
  const sig = await c.sendRawTransaction(tx.serialize(), { preflightCommitment: COMMIT });
  const st = await confirmSig(sig, bh.lastValidBlockHeight);
  return { signature: sig, slot: st.slot };
}

function loadKey(name, create = true) {
  const f = path.join(config.keysDir, name + '.json');
  if (fs.existsSync(f)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, 'utf8'))));
  if (!create) return null;
  const kp = Keypair.generate();
  const tmp = f + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify([...kp.secretKey]), { mode: 0o600, flag: 'wx' });
  try { fs.linkSync(tmp, f); return kp; }
  catch (e) { if (e.code !== 'EEXIST') throw e; return loadKey(name, false); }
  finally { fs.unlinkSync(tmp); }
}
const platform = () => loadKey('platform');
const escrowKey = (ventureId) => loadKey('escrow-' + ventureId);

// ── 로컬 밸리데이터 ────────────────────────────────────────────────────────
let validatorProc = null;
const binDir = path.join(config.dataDir, 'solana', 'solana-release', 'bin');
const validatorExe = path.join(binDir, process.platform === 'win32' ? 'solana-test-validator.exe' : 'solana-test-validator');

async function rpcAlive() { try { await connection().getSlot(); return true; } catch { return false; } }

// 이 서버가 띄우지 않은(이전 서버가 남긴) 멈춘 밸리데이터가 원장을 잡고 있으면 새로 띄울 수 없다
function killStrayValidators(ledger) {
  if (process.platform !== 'win32') return;
  try {
    const raw = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='solana-test-validator.exe'" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress`], { windowsHide: true, encoding: 'utf8' }).trim();
    for (const p of [JSON.parse(raw || '[]')].flat()) {
      const arg = p.CommandLine?.match(/--ledger\s+(?:"([^"]+)"|(\S+))/i);
      if (arg && p.ExecutablePath?.toLowerCase() === validatorExe.toLowerCase() && path.resolve(arg[1] || arg[2]).toLowerCase() === ledger.toLowerCase()) process.kill(p.ProcessId);
    }
  } catch { /* 다른 원장 또는 이미 종료된 프로세스 */ }
}

export async function ensureValidator() {
  if (await rpcAlive()) return true;
  if (!LOCAL || !['http://127.0.0.1:8899', 'http://localhost:8899'].includes(config.solanaRpc.replace(/\/$/, ''))) return false;
  if (!fs.existsSync(validatorExe)) return false;
  // 스냅샷 오류(1314) 뒤 프로세스가 살아 있는 채로 멈추는 경우가 있다 → 시작 후 2분이 지났는데 응답이 없으면 끝내고 새로 띄운다
  if (validatorProc && Date.now() - (validatorProc.startedAt || 0) > 120000) { try { process.kill(validatorProc.pid); } catch {} validatorProc = null; boot = null; await sleep(1500); }
  if (!validatorProc) {
    const ledger = path.join(config.dataDir, 'solana', 'ledger');
    killStrayValidators(ledger);
    // Windows에서는 스냅샷 생성 시 심볼릭 링크 권한(관리자·개발자 모드)이 없으면 밸리데이터가 종료된다.
    // 긴 슬롯은 Windows 스냅샷 생성 간격을 늘린다. 기존 원장은 그대로 재개한다.
    kvSet('chain.validatorStartedAt', now());
    // --log: Windows에서 로그 심볼릭 링크 권한 오류(1314)를 피한다
    const out = fs.openSync(path.join(config.dataDir, 'solana', 'validator.log'), 'w');
    // --mint: 제네시스에서 플랫폼 수수료 지갑에 SOL을 배정한다(Windows에서 에어드랍 파우셋이 동작하지 않는 문제를 피한다)
    validatorProc = spawn(validatorExe, ['--ledger', ledger, '--bind-address', '127.0.0.1', '--mint', platform().publicKey.toBase58(), '--ticks-per-slot', process.env.SOLANA_TICKS_PER_SLOT || '3200', '--rpc-port', new URL(config.solanaRpc).port || '8899', '--log'], { stdio: ['ignore', out, out], windowsHide: true, env: { ...process.env, RUST_LOG: 'error' }, detached: true });
    fs.closeSync(out);
    validatorProc.startedAt = Date.now();
    validatorProc.unref();
    validatorProc.on('exit', () => { validatorProc = null; boot = null; });
  }
  for (let i = 0; i < 60; i++) { await sleep(1000); if (await rpcAlive()) return true; }
  return false;
}

let boot = null;
let bootGenesis = null;

async function checkedGenesis() {
  if (!LOCAL && !DEVNET) throw notConfigured('지원하는 테스트 네트워크를 선택하세요.', 'localnet 또는 devnet을 사용하세요.');
  const genesis = await connection().getGenesisHash();
  checkGenesis(config.solanaCluster, genesis);
  return genesis;
}

async function ready() {
  if (!LOCAL && !DEVNET) throw notConfigured('Solana 테스트 네트워크가 설정되지 않았습니다.', 'localnet 또는 devnet을 사용하세요.');
  if (LOCAL && !(await ensureValidator())) throw notConfigured('로컬 Solana RPC에 연결할 수 없습니다.', '밸리데이터와 SOLANA_RPC_URL을 확인하세요.');
  const genesis = await checkedGenesis();
  if (!boot || bootGenesis !== genesis) {
    bootGenesis = genesis;
    boot = bootstrap(genesis).catch((e) => { if (bootGenesis === genesis) boot = null; throw e; });
  }
  return boot;
}

function mintTransaction(payer, address, rent) {
  return new Transaction().add(
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: address, space: MINT_SIZE, lamports: rent, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(address, DECIMALS, payer, null)
  );
}

function needsSol(payer) {
  return notConfigured('수수료 지갑에 Devnet 테스트 SOL이 필요합니다.', DEVNET_FAUCET + ' 에서 Devnet을 선택하고 ' + payer.toBase58() + ' 주소로 받으세요.');
}

async function quotedFee(tx, payer) {
  const c = connection();
  tx.feePayer = payer;
  tx.recentBlockhash = (await c.getLatestBlockhash(COMMIT)).blockhash;
  const fee = (await c.getFeeForMessage(tx.compileMessage(), COMMIT)).value;
  if (fee == null) throw new Error('현재 트랜잭션 수수료를 조회할 수 없습니다.');
  return fee;
}

async function bootstrap(genesis) {
  const c = connection();
  const p = platform();
  const prev = kvGet('chain.genesis');
  const reset = Boolean(LOCAL && prev && prev !== genesis);
  let mint = reset ? null : kvGet('chain.mint');
  if (LOCAL) {
    for (let i = 0; i < 900 && (await c.getSlot()) < 1; i++) await sleep(1000);
    if ((await c.getBalance(p.publicKey)) < 2 * LAMPORTS_PER_SOL) {
      for (let i = 0; ; i++) {
        try { const sig = await c.requestAirdrop(p.publicKey, 100 * LAMPORTS_PER_SOL); await confirmSig(sig); break; }
        catch (e) { if (i >= 12) throw e; await sleep(2500); }
      }
    }
  }
  if (mint) {
    // RPC 오류나 일시적 미조회로 기존 발행 주소가 바뀌지 않게 한다.
    const info = await getMint(c, new PublicKey(mint), COMMIT);
    if (info.decimals !== DECIMALS || !info.mintAuthority?.equals(p.publicKey)) throw new Error('저장한 KRWT 발행 계정과 플랫폼 권한이 일치하지 않습니다.');
  } else {
    const balance = await c.getBalance(p.publicKey, COMMIT);
    if (DEVNET && !balance) throw needsSol(p.publicKey);
    const mk = DEVNET ? loadKey('mint-devnet') : Keypair.generate();
    let exists = false;
    if (DEVNET) {
      try {
        const info = await getMint(c, mk.publicKey, COMMIT);
        if (info.decimals !== DECIMALS || !info.mintAuthority?.equals(p.publicKey)) throw new Error('Devnet 발행 계정의 권한을 확인하세요.');
        exists = true;
      } catch (e) { if (!(e instanceof TokenAccountNotFoundError)) throw e; }
    }
    if (!exists) {
      const rent = await c.getMinimumBalanceForRentExemption(MINT_SIZE);
      const tx = mintTransaction(p.publicKey, mk.publicKey, rent);
      if (DEVNET) {
        const fee = await quotedFee(tx, p.publicKey);
        if (balance < rent + fee) throw needsSol(p.publicKey);
      }
      const receipt = await sendTx(tx, [p, mk]);
      kvSet('chain.mintReceipt', receipt);
    }
    mint = mk.publicKey.toBase58();
  }
  if (reset) {
    q.run("UPDATE chain_txs SET status='ledger_reset' WHERE status='confirmed'");
    q.run("UPDATE deposits SET status='failed',error='로컬 원장이 교체되어 예치 요청이 만료됐습니다.' WHERE status='requested'");
    // 이전 원장에서 서명했던 지급 전표는 새 원장에서 다시 만들도록 지운다(남겨 두면 지출·환급이 영원히 재시도에 실패한다)
    q.run("DELETE FROM outgoing_transfers WHERE genesis<>?",genesis);
    kvSet('chain.resetAt', now());
  }
  kvSet('chain.mint', mint);
  kvSet('chain.genesis', genesis);
  const result = { mint: new PublicKey(mint), genesis, reset };
  if (reset) await restoreVaults(result.mint);
  return result;
}

export async function chainStatus() {
  const p = platform().publicKey;
  const base = { ready: false, rpcReachable: false, mode: 'spl-escrow', cluster: config.solanaCluster, platform: p.toBase58(), token: TOKEN,
    platformExplorer: DEVNET ? devnetExplorer('address', p.toBase58()) : null, faucetUrl: DEVNET ? DEVNET_FAUCET : null,
    note: 'KRWT는 테스트 SPL 토큰입니다. 사업별 금고의 집행 조건은 서버에서 확인하고 서버가 출금에 서명합니다.' };
  try {
    const c = connection();
    // 상태 화면은 계정 생성, 에어드롭, 밸리데이터 재시작을 일으키지 않는다.
    const genesis = await checkedGenesis();
    const [slot, balanceLamports] = await Promise.all([c.getSlot(COMMIT), c.getBalance(p, COMMIT)]);
    const status = { ...base, rpcReachable: true, genesis, slot, balanceLamports };
    const mint = kvGet('chain.genesis') === genesis ? kvGet('chain.mint') : null;
    if (DEVNET && !balanceLamports) return { ...status, mint, mintExplorer: devnetExplorer('address', mint), state: 'needs_sol', reason: needsSol(p).message };
    if (DEVNET) {
      // 발행과 예치 모두 두 개의 서명을 사용한다.
      const rent = mint ? 0 : await c.getMinimumBalanceForRentExemption(MINT_SIZE);
      const fee = await quotedFee(mintTransaction(p, Keypair.generate().publicKey, rent), p);
      if (balanceLamports < rent + fee) return { ...status, state: 'needs_sol', mint, mintExplorer: devnetExplorer('address', mint), minimumLamports: rent + fee, reason: needsSol(p).message };
    }
    if (!mint) {
      return { ...status, state: 'mint_pending', reason: '테스트 자산을 처음 지급할 때 KRWT 발행 계정을 준비합니다.' };
    }
    const info = await getMint(c, new PublicKey(mint), COMMIT);
    if (info.decimals !== DECIMALS || !info.mintAuthority?.equals(p)) return { ...status, state: 'mint_error', reason: 'KRWT 발행 계정의 권한을 확인하세요.' };
    const receipt = kvGet('chain.mintReceipt');
    return { ...status, ready: true, state: 'ready', mint, mintExplorer: DEVNET ? devnetExplorer('address', mint) : null,
      mintSignature: receipt?.signature || null, ledgerResetAt: kvGet('chain.resetAt') };
  } catch {
    return { ...base, state: 'unavailable', reason: '설정한 Solana 네트워크와 발행 계정을 확인할 수 없습니다.' };
  }
}

const memoIx = (obj, signer) => new TransactionInstruction({ programId: MEMO, keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [], data: Buffer.from(JSON.stringify(obj), 'utf8') });

function record(signature, ventureId, kind, refId, amount, status, detail) {
  const proven = { ...detail, cluster: config.solanaCluster, genesis: kvGet('chain.genesis'), mint: kvGet('chain.mint') };
  q.run(`INSERT INTO chain_txs(signature,venture_id,kind,ref_id,amount,status,slot,detail,created_at) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(signature) DO UPDATE SET status=excluded.status, slot=excluded.slot, detail=excluded.detail
    WHERE chain_txs.status NOT IN ('confirmed','ledger_reset')`, signature, ventureId, kind, refId, amount, status, detail?.slot ?? null, J(proven), now());
}
export const txList = (ventureId) => q.all('SELECT * FROM chain_txs WHERE venture_id=? ORDER BY created_at DESC LIMIT 300', ventureId).map((r) => {
  const detail = JSON.parse(r.detail || '{}');
  return { ...r, detail, verifiable:r.status==='confirmed' && receiptKinds.includes(r.kind), cluster: detail.cluster || kvGet('chain.cluster'), explorer: receiptUrl(r.signature, r.status, detail) };
});

// 조회는 키·민트·금고를 만들지 않는다. 앱 전표를 대조할 실제 전송 명세로 사용한다.
export async function verifyReceipt(ventureId,signature,proofOf) {
  const row=q.get('SELECT * FROM chain_txs WHERE venture_id=? AND signature=?',ventureId,signature);
  if (!row) throw Object.assign(new Error('이 사업의 거래 영수증이 없습니다.'),{status:404});
  const detail=JSON.parse(row.detail);
  const result={signature,kind:row.kind,cluster:config.solanaCluster,ref:row.ref_id};
  if (row.status!=='confirmed' || !receiptKinds.includes(row.kind)) return {...result,status:'unavailable',reason:row.status==='ledger_reset'?'초기화 전 원장의 거래입니다.':'아직 원문 대조를 할 수 없는 거래입니다.'};
  let raw;
  try {
    const genesis=await checkedGenesis();
    if (detail.genesis!==genesis || detail.cluster!==config.solanaCluster) return {...result,status:'unavailable',reason:'기록 당시의 원장과 현재 연결된 원장이 다릅니다.'};
    raw=await connection().getTransaction(signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});
  } catch { return {...result,status:'unavailable',reason:'Solana RPC에서 거래를 조회할 수 없습니다. 잠시 뒤 다시 대조하세요.'}; }
  if (!raw) return {...result,status:'unavailable',reason:'이 RPC가 아직 거래 원문을 제공하지 않습니다.'};
  try {
    let order;
    if (row.kind==='deposit') order=q.get('SELECT wallet,amount FROM deposits WHERE venture_id=? AND id=?',ventureId,row.ref_id);
    else if (row.kind==='spend') order=q.get('SELECT payee_wallet AS wallet,amount FROM spends WHERE venture_id=? AND id=?',ventureId,row.ref_id);
    else if (row.kind!=='contract_award' && row.kind!=='escrow_open') order=q.get('SELECT wallet,amount FROM payouts WHERE venture_id=? AND id=?',ventureId,row.ref_id)
      || q.get('SELECT wallet,amount FROM outgoing_transfers WHERE venture_id=? AND kind=? AND ref_id=?',ventureId,row.kind,row.ref_id);
    if (!['contract_award','escrow_open'].includes(row.kind) && (!order || order.amount!==row.amount)) throw new Error('원 거래의 지급 전표가 일치하지 않습니다.');
    const escrow=loadKey('escrow-'+ventureId,false), payer=loadKey('platform',false);
    if (!escrow || !payer) return {...result,status:'unavailable',reason:'이 원장의 금고 주소를 대조할 수 없습니다.'};
    const facts=checkTransaction(raw,{kind:row.kind,ventureId,ref:row.ref_id,signature,mint:detail.mint,escrow:escrow.publicKey.toBase58(),
      payer:payer.publicKey.toBase58(),wallet:order?.wallet,amount:row.amount,proof:proofOf(row)});
    if (row.slot!==raw.slot) throw new Error('거래 슬롯이 영수증과 다릅니다.');
    return {...result,...facts,status:'verified',slot:raw.slot,mint:detail.mint};
  } catch(e) { return {...result,status:'mismatch',reason:e.message}; }
}

export function demoReceipts(sourceId) {
  if (!DEVNET) return null;
  const r = q.get(`SELECT d.venture_id, d.signature AS deposit, p.signature AS refund, p.amount
    FROM deposits d JOIN payouts p ON p.venture_id=d.venture_id AND p.wallet=d.wallet AND p.amount=d.amount AND json_extract(p.basis,'$.depositId')=d.id
    JOIN ventures v ON v.id=d.venture_id
    WHERE json_extract(v.plan,'$.isTest')=1 AND json_extract(v.plan,'$.testSourceId')=?
      AND d.status='refunded' AND p.kind='refund' AND p.status='paid'
    ORDER BY p.paid_at DESC LIMIT 1`, sourceId);
  if (!r) return null;
  const deposit = explorerUrl(r.deposit), refund = explorerUrl(r.refund);
  return deposit && refund ? { ventureId: r.venture_id, amount: r.amount, deposit, refund } : null;
}

async function mintForReading() {
  const genesis = await checkedGenesis();
  const mint = kvGet('chain.genesis') === genesis && kvGet('chain.mint');
  return mint ? new PublicKey(mint) : null;
}

async function tokenBalance(address) {
  try { return Number((await getAccount(connection(), address, COMMIT)).amount); }
  catch (e) { if (e instanceof TokenAccountNotFoundError) return 0; throw e; }
}

async function readEscrow(mint, authority) {
  const vault = getAssociatedTokenAddressSync(mint, authority);
  let account;
  try { account = await getAccount(connection(), vault, COMMIT); }
  catch (e) { if (!(e instanceof TokenAccountNotFoundError)) throw e; }
  if (account && (!account.isInitialized || !account.mint.equals(mint) || !account.owner.equals(authority)))
    throw new Error('사업 금고의 토큰 또는 출금 권한이 일치하지 않습니다.');
  return { authority: authority.toBase58(), vault: vault.toBase58(), mint: mint.toBase58(), initialized: !!account,
    balance: account ? Number(account.amount) : null, explorer: DEVNET && account ? devnetExplorer('address', vault.toBase58()) : null };
}

export async function ventureEscrow(ventureId) {
  const mint = await mintForReading();
  const key = loadKey('escrow-' + ventureId, false);
  return mint && key ? readEscrow(mint, key.publicKey) : null;
}

const openingVaults = new Map();
export function prepareEscrow(ventureId) {
  if (!openingVaults.has(ventureId))
    openingVaults.set(ventureId, openVault(ventureId).finally(() => openingVaults.delete(ventureId)));
  return openingVaults.get(ventureId);
}
async function openVault(ventureId) {
  const { mint } = await ready();
  const payer = platform(), authority = escrowKey(ventureId).publicKey;
  const before = await readEscrow(mint, authority);
  if (before.initialized) return { escrow: before, created: false };
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, new PublicKey(before.vault), authority, mint),
    memoIx({ v: ventureId, k: 'escrow_open', r: before.vault })
  );
  const receipt = await sendTx(tx, [payer]);
  record(receipt.signature, ventureId, 'escrow_open', before.vault, 0, 'confirmed', { vault: before.vault, slot: receipt.slot });
  const escrow = await readEscrow(mint, authority);
  if (!escrow.initialized) throw new Error('금고 개설 거래를 전송했습니다. 원장 상태를 다시 확인하세요.');
  return { escrow, created: true, ...receipt };
}

export async function vaultBalance(ventureId) {
  return (await ventureEscrow(ventureId))?.balance ?? null;
}
export async function walletBalance(address) {
  const mint = await mintForReading();
  return mint ? tokenBalance(getAssociatedTokenAddressSync(mint, new PublicKey(address))) : 0;
}

/** 테스트 자산 지급(테스트 토큰 발행) */
export async function faucet(address, amount) {
  const { mint } = await ready();
  const c = connection(); const p = platform(); const owner = new PublicKey(address);
  const ata = getAssociatedTokenAddressSync(mint, owner);
  const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(p.publicKey, ata, owner, mint), createMintToInstruction(mint, ata, p.publicKey, BigInt(amount)));
  const { signature: sig, slot } = await sendTx(tx, [p]);
  record(sig, null, 'faucet', address, amount, 'confirmed', { to: address, slot });
  return { signature: sig, slot, balance: await walletBalance(address) };
}

/** 예치 트랜잭션 작성: 수수료는 플랫폼이 내고, 참여자 지갑이 이체에 서명한다 */
export async function buildDeposit(ventureId, wallet, amount, depositId) {
  const { mint, genesis } = await ready();
  const c = connection(); const p = platform(); const owner = new PublicKey(wallet);
  const esc = escrowKey(ventureId);
  const from = getAssociatedTokenAddressSync(mint, owner);
  const vault = getAssociatedTokenAddressSync(mint, esc.publicKey);
  const tx = new Transaction();
  tx.add(createAssociatedTokenAccountIdempotentInstruction(p.publicKey, vault, esc.publicKey, mint));
  tx.add(createTransferCheckedInstruction(from, mint, vault, owner, BigInt(amount), DECIMALS));
  tx.add(memoIx({ v: ventureId, k: 'deposit', r: depositId }));
  const bh = await c.getLatestBlockhash();
  tx.recentBlockhash = bh.blockhash; tx.lastValidBlockHeight = bh.lastValidBlockHeight; tx.feePayer = p.publicKey;
  tx.partialSign(p);
  return { cluster: config.solanaCluster, genesis, tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), message: tx.serializeMessage().toString('base64'), blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight, vault: vault.toBase58() };
}

// 금고 잔액을 넘는 중복 배정을 막되, 만료되거나 이미 전송된 서명 요청이 자리를 계속 차지하지 않게 한다.
export async function inspectDepositRequest(d) {
  const c = connection();
  const genesis = await checkedGenesis();
  if (d.request_genesis && d.request_genesis !== genesis) return { state: 'expired' };
  if (!d.tx_message && !d.prepared_tx && d.signature) {
    const confirmed = q.get("SELECT slot FROM chain_txs WHERE signature=? AND venture_id=? AND ref_id=? AND status='confirmed'",d.signature,d.venture_id,d.id);
    if (confirmed) return {state:'confirmed',receipt:{signature:d.signature,slot:confirmed.slot}};
    const st=(await c.getSignatureStatuses([d.signature],{searchTransactionHistory:true})).value[0];
    if (st?.err) return {state:'expired'};
    // Older preparations may lack wire bytes. Confirm only a transaction with this deposit's memo and amount.
    if (st && (LOCAL || ['confirmed','finalized'].includes(st.confirmationStatus))) {
      const parsed=await c.getParsedTransaction(d.signature,{commitment:'confirmed',maxSupportedTransactionVersion:0});
      const memo=parsed?.transaction.message.instructions.find(i=>i.programId.equals(MEMO))?.parsed;
      const data=typeof memo==='string' ? JSON.parse(memo) : null;
      const vault=(await ventureEscrow(d.venture_id)).vault;
      const transfer=parsed?.transaction.message.instructions.find(i=>i.programId.equals(TOKEN_PROGRAM_ID) && i.parsed?.type==='transferChecked')?.parsed.info;
      if (!parsed?.meta || parsed.meta.err || data?.v!==d.venture_id || data.r!==d.id || data.k!=='deposit' ||
        transfer?.authority!==d.wallet || transfer.destination!==vault || BigInt(transfer.tokenAmount.amount)!==BigInt(d.amount))
        throw new Error('이전 예치의 거래 원문을 확인해야 합니다.');
      record(d.signature,d.venture_id,'deposit',d.id,d.amount,'confirmed',{from:d.wallet,vault,slot:st.slot});
      return {state:'confirmed',receipt:{signature:d.signature,slot:st.slot}};
    }
    return {state:'pending'};
  }
  const transaction = d.prepared_tx ? Transaction.from(Buffer.from(d.prepared_tx, 'base64')) : Transaction.populate(Message.from(Buffer.from(d.tx_message, 'base64')));
  if (!transaction.signature) transaction.partialSign(platform());
  const signature = bs58.encode(transaction.signature);
  const height = await c.getBlockHeight('finalized');
  const status = (await c.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  if (status?.err || (!status && (d.last_valid_height ? height > d.last_valid_height :
      !(await c.isBlockhashValid(transaction.recentBlockhash,{commitment:'finalized'})).value))) return { state: 'expired' };
  const vault = transaction.instructions.find(ix => ix.programId.equals(TOKEN_PROGRAM_ID)).keys[2].pubkey.toBase58();
  if (status && (LOCAL || ['confirmed', 'finalized'].includes(status.confirmationStatus))) {
    record(signature, d.venture_id, 'deposit', d.id, d.amount, 'confirmed', { from: d.wallet, vault, slot: status.slot, commitment: status.confirmationStatus });
    return { state: 'confirmed', receipt: { signature, slot: status.slot } };
  }
  return { state:'pending', built:{ depositId:d.id, cluster:config.solanaCluster, tx:transaction.serialize({ requireAllSignatures:false }).toString('base64'),
    message:d.tx_message, blockhash:transaction.recentBlockhash, lastValidBlockHeight:d.last_valid_height, vault } };
}

/** 참여자가 서명한 예치 제출 → 체인 확인 → 실제 입금액 검증 */
export async function submitDeposit(ventureId, { wallet, amount, depositId, txBase64, signatureBase64, signedTxBase64, expectedMessage, lastValidBlockHeight }) {
  const { mint } = await ready();
  const c = connection();
  let tx;
  if (signedTxBase64) tx = Transaction.from(Buffer.from(signedTxBase64, 'base64'));
  else { tx = Transaction.from(Buffer.from(txBase64, 'base64')); tx.addSignature(new PublicKey(wallet), Buffer.from(signatureBase64, 'base64')); }
  if (!tx.verifySignatures()) throw new Error('서명이 올바르지 않습니다');
  const vault = getAssociatedTokenAddressSync(mint, escrowKey(ventureId).publicKey);
  if (tx.serializeMessage().toString('base64') !== expectedMessage) throw new Error('서버가 만든 예치 트랜잭션과 내용이 다릅니다');
  const sig = bs58.encode(tx.signature);
  const seen = (await c.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
  if (!seen) await c.sendRawTransaction(tx.serialize(), { preflightCommitment: COMMIT });
  record(sig, ventureId, 'deposit', depositId, amount, 'requested', { from: wallet });
  // 검증: (1) 서명된 내용이 서버가 만든 이체(금액·금고·메모)와 같고 (2) 체인이 그 트랜잭션을 오류 없이 처리했다
  if (seen?.err) throw new Error('체인에서 예치가 거부되었습니다.');
  const st = seen && (LOCAL || ['confirmed','finalized'].includes(seen.confirmationStatus)) ? seen : await confirmSig(sig, lastValidBlockHeight);
  record(sig, ventureId, 'deposit', depositId, amount, 'confirmed', { from: wallet, slot: st.slot, vault: vault.toBase58(), commitment: st.confirmationStatus });
  return { signature: sig, slot: st.slot };
}

/** 에스크로에서 내보내기(집행·환급·분배). 조건 확인은 호출하는 쪽(funding/spends)에서 끝낸 뒤 호출한다. */
async function transferOnce(ventureId, toWallet, amount, kind, refId, vault, makeTransaction, evidence={}) {
  const c=connection(), p=platform();
  const key = [ventureId, kind, refId];
  const genesis = await checkedGenesis();
  // A receipt can predate the durable transfer table.
  const receipt = q.get("SELECT * FROM chain_txs WHERE venture_id=? AND kind=? AND ref_id=? AND status='confirmed'", ...key);
  if (receipt) {
    const detail = JSON.parse(receipt.detail);
    if (receipt.amount !== amount || detail.to !== toWallet || detail.genesis !== genesis) throw new Error('기존 지급 영수증과 지급 조건이 다릅니다.');
    if ((detail.contractHash || null)!==(evidence.h || null) || (detail.inspectionHash || null)!==(evidence.i || null)) throw new Error('기존 거래에 기록된 계약·검수 해시가 다릅니다.');
    return { signature:receipt.signature, slot:receipt.slot };
  }
  const getPending = () => q.get('SELECT * FROM outgoing_transfers WHERE venture_id=? AND kind=? AND ref_id=?', ...key);
  let saved = getPending();
  if (!saved) {
    const {wire,signers}=await makeTransaction();
    const block = await c.getLatestBlockhash(COMMIT);
    wire.recentBlockhash = block.blockhash; wire.feePayer = p.publicKey; wire.sign(...signers);
    q.run('INSERT INTO outgoing_transfers VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING', ...key, toWallet, amount, genesis,
      bs58.encode(wire.signature), wire.serialize().toString('base64'), block.lastValidBlockHeight);
    saved = getPending();
  }
  if (saved.genesis !== genesis || saved.wallet !== toWallet || saved.amount !== amount) throw new Error('지급 전표와 현재 지급 조건을 확인하세요.');
  const signed = Transaction.from(Buffer.from(saved.wire,'base64'));
  const memo = JSON.parse(signed.instructions.find(ix=>ix.programId.equals(MEMO)).data.toString('utf8'));
  if (memo.v!==ventureId || memo.k!==kind || memo.r!==refId || memo.h!==evidence.h || memo.i!==evidence.i) throw new Error('서명한 거래와 요청한 근거가 다릅니다.');
  const height = await c.getBlockHeight('finalized');
  let status = (await c.getSignatureStatuses([saved.signature], {searchTransactionHistory:true})).value[0];
  if ((status?.err && (LOCAL || status.confirmationStatus==='finalized')) || (!status && height > saved.last_valid_height)) {
    q.run('DELETE FROM outgoing_transfers WHERE venture_id=? AND kind=? AND ref_id=? AND signature=?', ...key, saved.signature);
    throw new Error('미지급 거래가 거부되거나 만료되었습니다. 다시 확인 후 지급합니다.');
  }
  if (status?.err) throw new Error('Solana가 거래를 거부했습니다. 최종 상태를 다시 확인합니다.');
  if (!status) await c.sendRawTransaction(Buffer.from(saved.wire, 'base64'), {preflightCommitment:COMMIT});
  if (!status || (!LOCAL && !['confirmed','finalized'].includes(status.confirmationStatus))) status = await confirmSig(saved.signature, saved.last_valid_height);
  record(saved.signature, ventureId, kind, refId, amount, 'confirmed', { to:toWallet, vault:vault.toBase58(), slot:status.slot, contractHash:memo.h || null, inspectionHash:memo.i || null });
  return { signature:saved.signature, slot:status.slot };
}

// 금고 권한 지갑이 선정 견적의 해시에 서명한다. 이 거래는 토큰을 이동시키지 않는다.
export async function anchorContract(ventureId,bidId,digest) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('계약 해시를 확인하세요.');
  const {mint}=await ready();
  const payer=platform(), escrow=escrowKey(ventureId);
  const vault=getAssociatedTokenAddressSync(mint,escrow.publicKey);
  return transferOnce(ventureId,escrow.publicKey.toBase58(),0,'contract_award',bidId,vault,()=>({
    wire:new Transaction().add(memoIx({v:ventureId,k:'contract_award',r:bidId,h:digest},escrow.publicKey)),signers:[payer,escrow]
  }),{h:digest});
}

// 시작된 지급은 이미 서명한 거래로만 복구한다.
export async function resumeSignedSpend(ventureId,wallet,amount,spendId,evidence) {
  const mint=await mintForReading(), escrow=loadKey('escrow-'+ventureId,false);
  if (!mint || !escrow) throw new Error('서명 당시의 금고를 확인할 수 없습니다.');
  const vault=getAssociatedTokenAddressSync(mint,escrow.publicKey);
  return transferOnce(ventureId,wallet,amount,'spend',spendId,vault,()=>{
    throw new Error('이전 서명이 만료되었습니다. 지급 조건을 다시 확인합니다.');
  },evidence);
}

export async function payOut(ventureId,toWallet,amount,kind,refId,evidence={}) {
  const {mint}=await ready();
  const p=platform(), esc=escrowKey(ventureId), owner=new PublicKey(toWallet);
  const vault=getAssociatedTokenAddressSync(mint,esc.publicKey), to=getAssociatedTokenAddressSync(mint,owner);
  return transferOnce(ventureId,toWallet,amount,kind,refId,vault,async()=>{
    if (await vaultBalance(ventureId)<amount) throw new Error('금고 잔액이 지급 금액보다 적습니다.');
    const wire=new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(p.publicKey,to,owner,mint),
      createTransferCheckedInstruction(vault,mint,to,esc.publicKey,BigInt(amount),DECIMALS),memoIx({v:ventureId,k:kind,r:refId,...evidence}));
    return {wire,signers:[p,esc]};
  },evidence);
}

export async function payIn(ventureId,amount,kind,refId) {
  const {mint}=await ready();
  const p=platform(), esc=escrowKey(ventureId), vault=getAssociatedTokenAddressSync(mint,esc.publicKey);
  return transferOnce(ventureId,vault.toBase58(),amount,kind,refId,vault,()=>{
    const wire=new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(p.publicKey,vault,esc.publicKey,mint),
      createMintToInstruction(mint,vault,p.publicKey,BigInt(amount)),memoIx({v:ventureId,k:kind,r:refId}));
    return {wire,signers:[p]};
  });
}

export function serverWallet(name) { return loadKey('wallet-' + name).publicKey.toBase58(); }
function receiptUrl(signature, status, detail) {
  return DEVNET && status === 'confirmed' && detail.cluster === 'devnet' && detail.genesis === DEVNET_GENESIS ? devnetExplorer('tx', signature) : null;
}
export function explorerUrl(sig) {
  if (!DEVNET || !sig) return null;
  const row = q.get('SELECT status,detail FROM chain_txs WHERE signature=?', sig);
  return row ? receiptUrl(sig, row.status, JSON.parse(row.detail || '{}')) : null;
}
export function stopValidator() { try { validatorProc?.kill(); } catch { /* ignore */ } }

// 로컬 원장이 초기화되면(밸리데이터 재생성) 사업 금고 잔액을 DB 기록에 맞춰 다시 채운다. 테스트 체인 전용 복구이며 'restore'로 기록한다.
async function restoreVaults(mint) {
  const p = platform();
  for (const v of q.all('SELECT id FROM ventures')) {
    const dep = q.get("SELECT coalesce(sum(amount),0) s FROM deposits WHERE venture_id=? AND status IN ('confirmed','refunded','withdrawn','withdraw_pending')", v.id).s;
    const inflow = q.get("SELECT coalesce(sum(amount),0) s FROM chain_txs WHERE venture_id=? AND kind IN ('revenue_in','asset_proceeds') AND status='ledger_reset'", v.id).s;
    const out = q.get("SELECT coalesce(sum(amount),0) s FROM chain_txs WHERE venture_id=? AND kind IN ('spend','refund','withdrawal','surplus_return','distribution','liquidation','liability') AND status='ledger_reset'", v.id).s;
    const expect = dep + inflow - out;
    if (expect <= 0) continue;
    const esc = escrowKey(v.id); const vault = getAssociatedTokenAddressSync(mint, esc.publicKey);
    const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(p.publicKey, vault, esc.publicKey, mint), createMintToInstruction(mint, vault, p.publicKey, BigInt(expect)), memoIx({ v: v.id, k: 'restore' }));
    const { signature } = await sendTx(tx, [p]);
    record(signature, v.id, 'restore', null, expect, 'confirmed', { note: '로컬 원장 초기화 후 DB 기록에 맞춰 금고 잔액 복구(테스트 체인 전용)' });
  }
}
