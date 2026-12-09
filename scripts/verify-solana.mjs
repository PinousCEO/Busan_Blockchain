// 실제 앱 API를 통해 시연용 사업에만 지급·서명·예치·환급한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, MINT_SIZE, ACCOUNT_SIZE } from '../server/chain/token.js';
import nacl from 'tweetnacl';
import { checkGenesis, DEVNET_RPC, DEVNET_FAUCET, devnetExplorer } from '../server/chain/network.js';
import { splitDemoTarget } from '../shared/escrow-demo.js';

const local = process.argv.includes('--localnet');
const cluster = local ? 'localnet' : 'devnet';
const port = local ? process.env.PORT || 8787 : process.env.DEVNET_PORT || 8788;
const base = 'http://127.0.0.1:' + port;
const rpc = new Connection(local ? process.env.SOLANA_RPC_URL || 'http://127.0.0.1:8899' : process.env.DEVNET_RPC_URL || DEVNET_RPC, 'confirmed');
const stamp = randomUUID().slice(0,8);
const memoProgram = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

async function api(route, body, token) {
  const form = body instanceof FormData;
  const headers = token ? { authorization: 'Bearer ' + token } : {};
  if (body && !form) headers['content-type'] = 'application/json';
  const res = await fetch(base + route, { method: body ? 'POST' : 'GET', headers, body: form ? body : JSON.stringify(body), signal: AbortSignal.timeout(160000) });
  const data = await res.json();
  if (!res.ok) throw new Error(route + ' → ' + res.status + ' ' + (data.error || '요청 실패'));
  return data;
}

async function preflight(count) {
  const genesis = await rpc.getGenesisHash();
  checkGenesis(cluster, genesis);
  let announced = false;
  for (;;) {
    const status = await api('/api/chain');
    assert.equal(status.cluster, cluster, '서버의 네트워크 선택');
    assert.equal(status.genesis, genesis, '앱과 독립 RPC의 원장');
    if (local) return status;
    const payer = new PublicKey(status.platform);
    const [balance, walletRent, accountRent, mintRent, block] = await Promise.all([
      rpc.getBalance(payer), rpc.getMinimumBalanceForRentExemption(0), rpc.getMinimumBalanceForRentExemption(ACCOUNT_SIZE),
      rpc.getMinimumBalanceForRentExemption(MINT_SIZE), rpc.getLatestBlockhash()
    ]);
    const feeSample = new Transaction({ feePayer: payer, recentBlockhash: block.blockhash }).add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: payer, lamports: 0 }));
    const fee = (await rpc.getFeeForMessage(feeSample.compileMessage())).value;
    assert.ok(fee != null, '현재 슬롯의 서명 수수료 조회');
    const required = walletRent + accountRent * (count + 1) + (status.mint ? 0 : mintRent) + fee * (1 + count * 5 + (status.mint ? 0 : 2));
    if (balance >= required && ['ready','mint_pending'].includes(status.state)) return status;
    if (balance >= required) throw new Error(status.reason || 'KRWT 발행 설정을 확인하세요.');
    const message = 'Devnet 수수료 지갑 ' + status.platform + ' · 잔액 ' + balance / 1e9 + ' SOL · 이 검증의 예상 필요 잔액 ' + required / 1e9 + ' SOL · ' + DEVNET_FAUCET;
    if (!process.argv.includes('--wait')) throw new Error(message);
    if (!announced) { console.log(message + ' · 입금 대기 중'); announced = true; }
    let available = balance;
    while (available < required) {
      await wait(30000);
      try { available = await rpc.getBalance(payer); }
      catch { /* 일시적인 연결 오류 후 같은 공개 주소를 다시 확인한다. */ }
    }
  }
}

async function transaction(signature) {
  for (let attempt = 0; attempt < 55; attempt++) {
    const tx = await rpc.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    if (tx) { assert.ok(tx.meta); assert.equal(tx.meta.err, null, '체인 실행 결과'); return tx; }
    await wait(1500);
  }
  throw new Error('확정된 거래 원문 조회 지연 · ' + signature);
}

function tokenAmounts(tx, address, mint) {
  const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toBase58() === address);
  assert.ok(index >= 0, '거래 계정 목록에 토큰 계정 포함');
  const amount = (list) => BigInt(list.find((b) => b.accountIndex === index && b.mint === mint)?.uiTokenAmount.amount || 0);
  return { before: amount(tx.meta.preTokenBalances), after: amount(tx.meta.postTokenBalances) };
}

function verifyTransfer(tx, receipt, args) {
  const { mint, source, destination, authority, payer, amount, venture } = args;
  assert.equal(tx.slot, receipt.slot);
  assert.ok(tx.transaction.message.accountKeys.some((k) => k.signer && k.pubkey.toBase58() === authority));
  assert.equal(tx.transaction.message.accountKeys[0].pubkey.toBase58(), payer);
  const ixs = tx.transaction.message.instructions;
  const transfer = ixs.find((ix) => ix.programId.equals(TOKEN_PROGRAM_ID) && ix.parsed?.type === 'transferChecked')?.parsed.info;
  assert.ok(transfer, 'SPL Token transferChecked 명령');
  assert.deepEqual([transfer.mint, transfer.source, transfer.destination, transfer.authority, transfer.tokenAmount.amount, transfer.tokenAmount.decimals],
    [mint, source, destination, authority, String(amount), 0]);
  const memo = ixs.find((ix) => ix.programId.toBase58() === memoProgram);
  assert.deepEqual(JSON.parse(memo.parsed), { v: venture, k: receipt.kind, r: receipt.ref_id });
  const sent = tokenAmounts(tx, source, mint), received = tokenAmounts(tx, destination, mint);
  assert.equal(sent.after - sent.before, -BigInt(amount));
  assert.equal(received.after - received.before, BigInt(amount));
  return { sent, received };
}

async function signAndDeposit(index, amount, context) {
  const { status, mint, root, vault, runningTotal } = context;
  const signer = Keypair.generate(), wallet = signer.publicKey.toBase58();
  const member = await api('/api/auth/join', { nickname: '모의' + (index + 1) + stamp, passcode: randomUUID() });
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode('Gachi 지갑 연결: ' + member.id), signer.secretKey)).toString('base64');
  await api('/api/wallets/link', { address: wallet, signature, kind: 'test' }, member.token);
  const ata = getAssociatedTokenAddressSync(new PublicKey(mint), signer.publicKey).toBase58();
  const issuance = await api('/api/wallets/faucet', { address: wallet, amount }, member.token);
  const minted = await transaction(issuance.signature), tokens = tokenAmounts(minted, ata, mint);
  assert.equal(tokens.before, 0n); assert.equal(tokens.after, BigInt(amount));
  assert.ok(minted.transaction.message.instructions.some(i => i.programId.equals(TOKEN_PROGRAM_ID) && i.parsed?.type === 'mintTo' && i.parsed.info.mint === mint && i.parsed.info.mintAuthority === status.platform));
  const built = await api(root + '/deposits', { wallet, amount }, member.token);
  assert.equal(built.cluster, cluster); assert.equal(built.vault, vault);
  const resumed = await api(root + '/deposits', { wallet, amount }, member.token);
  assert.equal(resumed.depositId, built.depositId);
  assert.equal(resumed.tx, built.tx);
  if (runningTotal + amount === context.target && amount !== 10000) {
    await assert.rejects(api(root + '/deposits', { wallet, amount: 10000 }, member.token), /남은 모집액/);
    const pending = await api(root + '/funding');
    assert.equal(pending.raised, runningTotal);
    assert.equal(pending.requested, amount);
  }
  const tx = Transaction.from(Buffer.from(built.tx, 'base64'));
  tx.partialSign(signer);
  const signed = { signedTxBase64: tx.serialize().toString('base64') };
  const submit = '/api/deposits/' + built.depositId + '/submit';
  const deposit = await api(submit, signed, member.token);
  assert.equal((await api(submit, signed, member.token)).signature, deposit.signature);
  const state = await api(root + '/funding');
  assert.equal(state.members, index + 1); assert.equal(state.raised, runningTotal + amount);
  assert.equal(state.vault, state.raised);
  console.log('모의 지갑 ' + (index + 1) + ' 예치 ' + amount.toLocaleString('ko-KR') + ' · 금고 ' + state.vault.toLocaleString('ko-KR') + ' KRWT');
  return { wallet, tokenAccount: ata, funded: amount, fundingSignature: issuance.signature, depositId: built.depositId, depositSignature: deposit.signature };
}

async function simulateSiteFailure(root, staff) {
  const field = (await api(root + '/progress', undefined, staff.token)).work.find(w => w.kind === 'field_check');
  assert.ok(field);
  const photo = new FormData();
  photo.append('photos', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJU8AAAAASUVORK5CYII=', 'base64')], { type: 'image/png' }), 'test-fixture.png');
  const { photos } = await api('/api/uploads', photo, staff.token);
  const report = await api('/api/work/' + field.id + '/field-check', { results: { exists: true, vacant: false, leasable: false, feasible: true },
    photos, takenAt: new Date().toISOString(), notes: '금고 시연에서 설정한 계약 불가 조건입니다.' }, staff.token);
  assert.equal(report.halt?.fullRefund, true);
}

async function auditTransfers(root, record, participants) {
  // 공개 RPC의 요청 제한으로 환급 확인이 지연되면 서버가 같은 지급 건을 다시 확인한다.
  const deadline = Date.now() + 180_000;
  let rows;
  for (;;) {
    rows = (await api(root + '/chain')).txs.filter(r => ['deposit', 'refund'].includes(r.kind));
    const refunded = rows.filter(r => r.kind === 'refund' && r.status === 'confirmed').length;
    if (refunded >= participants.length) break;
    if (Date.now() >= deadline) throw new Error('환급 영수증 확인 지연 · ' + record.scenarioId + ' · ' + refunded + '/' + participants.length + '건');
    await wait(3000);
  }
  const transfers = [];
  for (const r of rows) {
    const incoming = r.kind === 'deposit';
    const i = participants.findIndex(p => incoming ? p.depositSignature === r.signature : p.wallet === r.detail.to);
    assert.ok(i >= 0); const p = participants[i];
    assert.equal(r.status, 'confirmed'); assert.equal(r.detail.genesis, record.genesis);
    assert.equal(r.cluster, cluster); assert.equal(r.amount, p.funded);
    assert.equal(r.explorer, local ? null : devnetExplorer('tx', r.signature));
    if (incoming) assert.equal(r.ref_id, p.depositId);
    const tx = await transaction(r.signature);
    const { sent, received } = verifyTransfer(tx, r, { mint: record.mint, payer: record.feePayer, amount: p.funded, venture: record.scenarioId,
      source: incoming ? p.tokenAccount : record.vault, destination: incoming ? record.vault : p.tokenAccount, authority: incoming ? p.wallet : record.authority });
    const v = incoming ? received : sent, w = incoming ? sent : received;
    transfers.push({ kind: r.kind, participant: i, amount: r.amount, signature: r.signature, slot: tx.slot,
      vaultBefore: Number(v.before), vaultAfter: Number(v.after), walletBefore: Number(w.before), walletAfter: Number(w.after) });
  }
  // 병렬 환급은 같은 슬롯에 들어갈 수 있다. 각 거래 원문의 금고 잔액을 이어 실제 실행 순서를 복원한다.
  const deposits = transfers.filter(t => t.kind === 'deposit').sort((a,b) => a.vaultBefore - b.vaultBefore);
  const refunds = transfers.filter(t => t.kind === 'refund').sort((a,b) => b.vaultBefore - a.vaultBefore);
  assert.equal(deposits.length, participants.length); assert.equal(refunds.length, participants.length);
  for (const p of participants) {
    assert.equal((await rpc.getTokenAccountBalance(new PublicKey(p.tokenAccount), 'confirmed')).value.amount, String(p.funded));
    assert.equal((await api('/api/wallets/' + p.wallet + '/balance')).balance, p.funded);
  }
  assert.equal((await rpc.getTokenAccountBalance(new PublicKey(record.vault), 'confirmed')).value.amount, '0');
  assert.equal((await api(root + '/funding')).vault, 0);
  return [...deposits, ...refunds];
}

async function run() {
  const sourceId = process.argv.find(x => x.startsWith('--venture='))?.slice(10) ||
    (await api('/api/ventures')).find(v => !v.isTest && v.target)?.id;
  assert.ok(sourceId && /^v_[a-zA-Z0-9_-]+$/.test(sourceId), '공개 원본 사업이 필요합니다.');
  const source = await api('/api/ventures/' + sourceId);
  assert.ok(!source.plan?.isTest && source.active, '사업계획이 있는 공개 원본이어야 합니다.');
  const amounts = splitDemoTarget(source.active.target);
  assert.ok(amounts.every(n => n <= 200000000), '각 모의 지갑의 지급 한도를 확인하세요.');
  const status = await preflight(amounts.length);
  const { config } = await import('../server/config.js');
  const code = process.env.ADMIN_CODE || fs.readFileSync(path.join(config.keysDir, 'admin-code.txt'), 'utf8').trim();
  const staff = await api('/api/auth/join', { nickname: '시연' + stamp, passcode: randomUUID() });
  await api('/api/auth/admin', { code }, staff.token);
  const { ventureId } = await api('/api/admin/test-venture', { from: sourceId, label: '사업 금고 시연', keepConcept: true }, staff.token);
  const root = '/api/ventures/' + ventureId;
  await api(root + '/staff', { nickname: staff.nickname, role: 'field' }, staff.token);
  await api(root + '/funding/open', { minContribution: 10000, deadline: new Date(Date.now() + 86400000).toISOString() }, staff.token);
  assert.equal((await api(root + '/funding')).target, source.active.target);
  const opened = await api(root + '/escrow', {}, staff.token);
  const { mint, vault, authority } = opened.escrow;
  assert.ok(opened.created && opened.signature); assert.equal(opened.escrow.balance, 0);
  const repeated = await api(root + '/escrow', {}, staff.token);
  assert.equal(repeated.created, false); assert.equal(repeated.escrow.vault, vault);
  const creation = await transaction(opened.signature);
  assert.equal(creation.slot, opened.slot);
  assert.ok(creation.transaction.message.accountKeys[0].pubkey.equals(new PublicKey(status.platform)));
  assert.deepEqual(JSON.parse(creation.transaction.message.instructions.find(ix => ix.programId.toBase58() === memoProgram).parsed),
    { v: ventureId, k: 'escrow_open', r: vault });
  assert.equal(getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(authority)).toBase58(), vault);
  const escrowAccount = await getAccount(rpc, new PublicKey(vault), 'confirmed');
  assert.equal(escrowAccount.amount, 0n); assert.equal(escrowAccount.owner.toBase58(), authority); assert.equal(escrowAccount.mint.toBase58(), mint);
  console.log('사업 금고 개설 · ' + cluster + ' · ' + vault + ' · 0 KRWT');
  const participants = [];
  let runningTotal = 0;
  for (const [i, amount] of amounts.entries()) {
    participants.push(await signAndDeposit(i, amount, { status, root, vault, mint, runningTotal, target: source.active.target }));
    runningTotal += amount;
  }
  await simulateSiteFailure(root, staff);
  const record = { version: 1, cluster, genesis: status.genesis, mint, vault, authority, feePayer: status.platform,
    scenarioId: ventureId, source: { id: source.id, planVersion: source.planVersion, alternativeId: source.active.alternativeId,
      conceptId: source.active.conceptId, target: source.active.target }, opened: { signature: opened.signature, slot: creation.slot },
    participants: participants.map(({ wallet, tokenAccount, funded, fundingSignature }) => ({ wallet, tokenAccount, funded, fundingSignature })) };
  await verifyAndSaveReceipts(record, source, participants);
}

export async function verifyAndSaveReceipts(record, source, participants) {
  const { config } = await import('../server/config.js');
  const { matchesEscrowDemo } = await import('../server/lib/escrow-demo.js');
  const ventureId = record.scenarioId, sourceId = source.id;
  assert.equal(record.cluster, cluster);
  checkGenesis(cluster, record.genesis);
  record.transfers = await auditTransfers('/api/ventures/' + ventureId, record, participants);
  record.verifiedAt = new Date().toISOString();
  assert.ok(matchesEscrowDemo(record, source), '참여자 원금·금고 잔액·슬롯을 처음부터 끝까지 대조');
  if (!local) {
    assert.equal((await api('/api/ventures/' + sourceId + '/chain')).demo?.ventureId, ventureId);
    for (const t of record.transfers) console.log((t.kind === 'deposit' ? '예치 ' : '환급 ') + t.amount + ' KRWT · ' + devnetExplorer('tx', t.signature));
  }
  const dir = path.join(config.dataDir, 'gen', sourceId);
  fs.mkdirSync(dir, { recursive: true });
  const output = path.join(dir, 'escrow-' + cluster + '.json'), tmp = output + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(tmp, output);
  console.log('환급 ' + participants.length + '건 확인 · 지갑별 원금 복구 · 금고 잔액 0 KRWT\n' + output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await run(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
