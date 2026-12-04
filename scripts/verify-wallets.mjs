// 실제 Ed25519 서명과 수수료 대납 거래를 사용한다. 검증용 키와 장부는 메모리에만 둔다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { getWallets } from '@wallet-standard/app';
import bs58 from 'bs58';
import nacl from 'tweetnacl';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
globalThis.window = new EventTarget();
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) }, configurable: true });
const { connect, signMessage, signDeposit, walletOptions } = await import('../web/src/wallet.js');
const { challenge, verifyWallet, enroll } = await import('../server/wallet-auth.js');
const { join, walletsOf } = await import('../server/auth.js');
const { q } = await import('../server/db.js');
const origin = 'http://localhost:8788';
const owner = Keypair.generate(), payer = Keypair.generate();
const address = owner.publicKey.toBase58();
const wallet = { address, kind: 'metamask' };
const bytesOf = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
const sign = (msg, key = owner) => nacl.sign.detached(msg, key.secretKey);
const verifyArgs = (c, key = owner) => ({ challengeId: c.challengeId, signature: Buffer.from(sign(Buffer.from(c.message), key)).toString('base64') });
const terms = { accountRule: true, terms: true };
const target = Keypair.generate().publicKey;
const transaction = new Transaction({ recentBlockhash: Keypair.generate().publicKey.toBase58(), feePayer: payer.publicKey })
  .add(SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: target, lamports: 1 }));
transaction.partialSign(payer);
const built = { cluster: 'devnet', tx: transaction.serialize({ requireAllSignatures: false }).toString('base64'), message: transaction.serializeMessage().toString('base64') };

test('지갑 서명으로 가입·재로그인하고 기존 별명 계정에도 연결한다', () => {
  const request = () => challenge({ ...wallet, purpose: 'login' }, origin);
  const c = request();
  assert.ok(c.message.includes(origin) && c.message.includes(address));
  assert.throws(() => verifyWallet(verifyArgs(c, payer), origin), /서명/);
  assert.throws(() => verifyWallet(verifyArgs(c), 'http://localhost:8787'), /만료/);
  const { registrationToken } = verifyWallet(verifyArgs(c), origin);
  assert.ok(registrationToken);
  assert.throws(() => verifyWallet(verifyArgs(c), origin), /만료/);
  assert.throws(() => enroll({ registrationToken, nickname: '지갑회원' }, origin), /동의/);
  const user = enroll({ ...terms, registrationToken, nickname: '지갑회원' }, origin);
  assert.equal(walletsOf(user.id)[0].address, address);
  assert.throws(() => enroll({ ...terms, registrationToken, nickname: '두번째' }, origin), /만료/);
  assert.equal(verifyWallet(verifyArgs(request()), origin).id, user.id);
  const expired = request();
  q.run('UPDATE wallet_auth_requests SET expires_at=0 WHERE id=?', expired.challengeId);
  assert.throws(() => verifyWallet(verifyArgs(expired), origin), /만료/);
  const existing = join('기존회원', 'pw-valid');
  const second = { kind: 'okx', address: payer.publicKey.toBase58() };
  const proof = challenge({ ...second, purpose: 'login' }, origin);
  const ticket = verifyWallet(verifyArgs(proof, payer), origin);
  assert.throws(() => enroll({ ...ticket, existing: true, nickname: '기존회원', passcode: '틀린값' }, origin), /비밀번호/);
  assert.equal(enroll({ ...ticket, existing: true, nickname: '기존회원', passcode: 'pw-valid' }, origin).id, existing.id);
  const link = challenge({ ...wallet, purpose: 'link' }, origin, existing);
  assert.throws(() => verifyWallet(verifyArgs(link), origin, user), /요청한 회원/);
  assert.throws(() => verifyWallet(verifyArgs(link), origin, existing), /다른 회원/);
  assert.equal(walletsOf(existing.id)[0].address, second.address);
});

const chains = ['solana:mainnet', 'solana:devnet'];
const account = { address, publicKey: owner.publicKey.toBytes(), chains, features: ['solana:signMessage', 'solana:signTransaction'] };
function signOnlyMember(tx) {
  tx.sign(owner); // 수수료 납부자의 기존 서명이 빠지는 지갑도 지원한다.
  return tx;
}
function standardWallet(name) {
  const w = {
    name, chains, accounts: [account], features: {
      'standard:connect': { connect: async () => ({ accounts: w.accounts }) },
      'solana:signMessage': { signMessage: async ({ account: a, message }) => {
        assert.equal(a.address, address);
        return [{ signature: sign(message), signedMessage: message }];
      } },
      'solana:signTransaction': { signTransaction: async ({ chain, account: a, transaction: wire }) => {
        assert.equal(chain, 'solana:devnet'); assert.equal(a.address, address);
        return [{ signedTransaction: signOnlyMember(Transaction.from(wire)).serialize({ requireAllSignatures: false }) }];
      } },
    },
  };
  return w;
}

async function checkSignatures(kind) {
  const selected = await connect(kind);
  assert.deepEqual(selected, { kind, address });
  const signature = await signMessage(selected, '소유 확인');
  assert.ok(nacl.sign.detached.verify(Buffer.from('소유 확인'), bytesOf(signature), account.publicKey));
  const payload = await signDeposit(selected, built);
  const signedTx = Transaction.from(bytesOf(payload.signedTxBase64));
  assert.ok(signedTx.verifySignatures());
  assert.ok(signedTx.serializeMessage().equals(transaction.serializeMessage()));
  return selected;
}

test('주요 지갑과 새 Wallet Standard 지갑의 탐지, 계정 선택, 메시지·예치 공동 서명', async () => {
  const names = { metamask: 'MetaMask', phantom: 'Phantom', solflare: 'Solflare', backpack: 'Backpack', okx: 'OKX Wallet',
    trust: 'Trust Wallet', bitget: 'Bitget Wallet', coinbase: 'Coinbase Wallet', brave: 'Brave Wallet', 'standard:새 지갑': '새 지갑' };
  const adapters = Object.values(names).map(standardWallet);
  const off = getWallets().register(...adapters, { name: 'EVM only', features: {}, chains: ['eip155:1'] });
  try {
    const installed = walletOptions().filter((o) => o.installed).map((o) => o.kind);
    assert.deepEqual(installed.sort(), Object.keys(names).sort());
    for (const kind of Object.keys(names)) await checkSignatures(kind);
    await assert.rejects(signDeposit(wallet, { ...built, cluster: 'localnet' }), /지원/);
    await assert.rejects(signDeposit(wallet, { ...built, cluster: 'mainnet-beta' }), /테스트 네트워크/);
    adapters[0].accounts = [{ ...account, address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes() }];
    await assert.rejects(signMessage(wallet, '계정 변경'), /주소가 달라/);
  } finally { off(); }
  await assert.rejects(connect('metamask'), /브라우저/);
  await assert.rejects(connect('unknown'), /브라우저/);
  assert.equal(storage.size, 0);
});

test('확장 프로그램 호환 경로의 서명 응답과 기존 테스트 지갑', async () => {
  const legacy = { publicKey: owner.publicKey, connect: async () => ({ publicKey: owner.publicKey }),
    signMessage: async (msg) => ({ signature: sign(msg) }), signTransaction: async (tx) => signOnlyMember(tx) };
  window.solana = window.braveSolana = { ...legacy, isPhantom: true };
  assert.deepEqual(walletOptions().filter((w) => w.installed).map((w) => w.kind), ['brave']);
  window.phantom = { solana: { ...legacy } };
  window.solflare = { ...legacy, connect: async () => undefined, signMessage: async (msg) => sign(msg) };
  window.backpack = legacy; window.trustwallet = { solana: legacy }; window.okxwallet = { solana: legacy };
  window.coinbaseSolana = legacy; window.braveSolana = legacy;
  window.bitkeep = { solana: { connect: async () => ({ accounts: [account] }), signMessage: async (msg) => [{ signature: sign(msg) }],
    signTransaction: async (tx) => [{ signedTransaction: signOnlyMember(tx).serialize({ requireAllSignatures: false }) }] } };
  for (const kind of ['phantom', 'solflare', 'backpack', 'trust', 'okx', 'coinbase', 'brave', 'bitget']) await checkSignatures(kind);
  const local = await connect('test');
  assert.ok(nacl.sign.detached.verify(bytesOf(built.message), bytesOf((await signDeposit(local, built)).signatureBase64), bs58.decode(local.address)));
  await assert.rejects(signMessage({ kind: 'test', address }, '다른 키'), /만든 브라우저/);
});
