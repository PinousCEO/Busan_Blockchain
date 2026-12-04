// 실제 앱 API를 통해 시연용 사업에만 지급·서명·예치·환급한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, MINT_SIZE, ACCOUNT_SIZE } from '@solana/spl-token';
import nacl from 'tweetnacl';
import { checkGenesis, DEVNET_RPC, DEVNET_FAUCET, devnetExplorer } from '../server/chain/network.js';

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

async function preflight() {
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
    const required = walletRent + accountRent * 2 + (status.mint ? 0 : mintRent) + fee * (status.mint ? 5 : 7);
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

function tokenDelta(tx, address, mint) {
  const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey.toBase58() === address);
  assert.ok(index >= 0, '거래 계정 목록에 토큰 계정 포함');
  const amount = (list) => BigInt(list.find((b) => b.accountIndex === index && b.mint === mint)?.uiTokenAmount.amount || 0);
  return amount(tx.meta.postTokenBalances) - amount(tx.meta.preTokenBalances);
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
  assert.equal(tokenDelta(tx, source, mint), -BigInt(amount));
  assert.equal(tokenDelta(tx, destination, mint), BigInt(amount));
}

async function run() {
  const status = await preflight();
  const source = (await api('/api/ventures')).find((v) => !v.isTest && v.target)?.id;
  assert.ok(source, '시연 원본 사업');
  const { config } = await import('../server/config.js');
  const code = process.env.ADMIN_CODE || fs.readFileSync(path.join(config.keysDir, 'admin-code.txt'), 'utf8').trim();
  const signer = Keypair.generate();
  const wallet = signer.publicKey.toBase58();
  const member = await api('/api/auth/join', { nickname: '참여' + stamp, passcode: randomUUID() });
  const staff = await api('/api/auth/join', { nickname: '시연' + stamp, passcode: randomUUID() });
  await api('/api/auth/admin', { code }, staff.token);
  const { ventureId } = await api('/api/admin/test-venture', { from: source, label: 'Solana 서명 검증' }, staff.token);
  const root = '/api/ventures/' + ventureId;
  console.log('검증용 사업 ' + base + '/?venture=' + ventureId + '&tab=invest');
  await api(root + '/staff', { nickname: staff.nickname, role: 'field' }, staff.token);
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode('부산 트윈 지갑 연결: ' + member.id), signer.secretKey)).toString('base64');
  await api('/api/wallets/link', { address: wallet, signature, kind: 'test' }, member.token);
  await api(root + '/funding/open', { minContribution: 10000, deadline: new Date(Date.now() + 86400000).toISOString() }, staff.token);
  const { target } = await api(root + '/funding');
  assert.ok(Number.isSafeInteger(target) && target >= 10000 && target <= 200000000, '단일 지급으로 전액 검증 가능한 시연 사업');
  const issued = await api('/api/wallets/faucet', { address: wallet, amount: target }, member.token);
  const { escrow } = await api(root + '/funding');
  const mint = escrow.mint;
  const ata = getAssociatedTokenAddressSync(new PublicKey(mint), signer.publicKey).toBase58();
  const issuance = await transaction(issued.signature);
  assert.equal(tokenDelta(issuance, ata, mint), BigInt(target));
  assert.ok(issuance.transaction.message.instructions.some((i) => i.programId.equals(TOKEN_PROGRAM_ID) && i.parsed?.type === 'mintTo' && i.parsed.info.mint === mint && i.parsed.info.mintAuthority === status.platform));
  console.log('테스트 KRWT 발행 확인 · 슬롯 ' + issuance.slot);
  const built = await api(root + '/deposits', { wallet, amount: target }, member.token);
  const tx = Transaction.from(Buffer.from(built.tx, 'base64'));
  tx.partialSign(signer);
  const signed = { signedTxBase64: tx.serialize().toString('base64') };
  const submit = '/api/deposits/' + built.depositId + '/submit';
  const deposited = await api(submit, signed, member.token);
  assert.equal((await api(submit, signed, member.token)).signature, deposited.signature);
  assert.equal((await api(root + '/funding')).vault, target);
  const field = (await api(root + '/progress', undefined, staff.token)).work.find((w) => w.kind === 'field_check');
  assert.ok(field);
  // 이 가상 사업의 테스트 표식. 실제 매장의 현장 자료를 사용하지 않는다.
  const photo = new FormData();
  photo.append('photos', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJU8AAAAASUVORK5CYII=', 'base64')], { type: 'image/png' }), 'test-fixture.png');
  const { photos } = await api('/api/uploads', photo, staff.token);
  const report = await api('/api/work/' + field.id + '/field-check', { results: { exists: true, vacant: false, leasable: false, feasible: true },
    photos, takenAt: new Date().toISOString(), notes: '해커톤용 가상 조건으로 전액 환급을 검증했습니다.' }, staff.token);
  assert.equal(report.halt?.fullRefund, true);
  const records = (await api(root + '/chain')).txs;
  const dep = records.find((r) => r.kind === 'deposit'), refund = records.find((r) => r.kind === 'refund');
  assert.ok(dep && refund && dep.signature === deposited.signature && dep.signature !== refund.signature);
  for (const r of [dep, refund]) {
    assert.equal(r.status, 'confirmed'); assert.equal(r.detail.genesis, status.genesis);
    assert.equal(r.cluster, cluster); assert.equal(r.amount, target);
    assert.equal(r.explorer, local ? null : devnetExplorer('tx', r.signature));
    const depositing = r.kind === 'deposit';
    verifyTransfer(await transaction(r.signature), r, { mint, payer: status.platform, amount: target, venture: ventureId,
      source: depositing ? ata : escrow.vault, destination: depositing ? escrow.vault : ata, authority: depositing ? wallet : escrow.authority });
    console.log((depositing ? '참여자 서명 예치' : '사업 금고 전액 환급') + ' · 슬롯 ' + r.slot + ' · ' + (r.explorer || r.signature));
  }
  assert.equal((await api(root + '/funding')).vault, 0);
  assert.equal((await api('/api/wallets/' + wallet + '/balance')).balance, target);
  if (!local) assert.equal((await api('/api/ventures/' + source + '/chain')).demo?.ventureId, ventureId);
  console.log(cluster + ' 검증 통과 · ' + target.toLocaleString('ko-KR') + ' KRWT · 금고 잔액 0 · 지갑 전액 복구');
}

try { await run(); } catch (e) { console.error(e.message); process.exitCode = 1; }
