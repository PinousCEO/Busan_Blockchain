import { getWallets } from '@wallet-standard/app';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const registry = getWallets();
const CONNECT = 'standard:connect', MESSAGE = 'solana:signMessage', TRANSACTION = 'solana:signTransaction';

function phantomProvider(w) {
  const native = w.phantom?.solana;
  const provider = native || w.solana;
  if (!provider || (!native && !provider.isPhantom)) return null;
  // 다른 확장도 호환성을 위해 window.solana에 isPhantom을 표시할 수 있다.
  if (provider.isBraveWallet || provider.isBackpack || provider.isSolflare || provider.isTrustWallet || provider.isTrust ||
      provider.isBitKeep || provider.isBitget || provider.isOkxWallet || provider.isOKExWallet || provider.isCoinbaseWallet) return null;
  const others = [w.braveSolana, w.backpack?.solana || w.backpack, w.solflare, w.okxwallet?.solana,
    w.trustwallet?.solana || w.trustWallet?.solana, w.bitkeep?.solana, w.bitgetWallet?.solana, w.coinbaseSolana];
  if (others.includes(provider) || (!native && others.some(Boolean))) return null;
  return provider;
}

const catalog = [
  { kind: 'metamask', name: 'MetaMask', url: 'https://metamask.io/download/' },
  { kind: 'phantom', name: 'Phantom', url: 'https://phantom.com/download', injected: phantomProvider },
  { kind: 'solflare', name: 'Solflare', url: 'https://www.solflare.com/download/', injected: (w) => w.solflare },
  { kind: 'backpack', name: 'Backpack', url: 'https://backpack.app/', injected: (w) => w.backpack?.solana || w.backpack },
  { kind: 'okx', name: 'OKX Wallet', url: 'https://web3.okx.com/download', injected: (w) => w.okxwallet?.solana },
  { kind: 'trust', name: 'Trust Wallet', url: 'https://trustwallet.com/download', injected: (w) => w.trustwallet?.solana || w.trustWallet?.solana },
  { kind: 'bitget', name: 'Bitget Wallet', aliases: ['BitKeep'], url: 'https://web3.bitget.com/', injected: (w) => w.bitkeep?.solana || w.bitgetWallet?.solana },
  { kind: 'coinbase', name: 'Coinbase Wallet', aliases: ['Base', 'Base app'], url: 'https://help.coinbase.com/en/wallet/browser-extension/coinbase-wallet-extension', injected: (w) => w.coinbaseSolana },
  { kind: 'brave', name: 'Brave Wallet', url: 'https://brave.com/wallet/', injected: (w) => w.braveSolana },
];
const brand = (name) => name.toLowerCase().replace(/[\s_-]+/g, '').replace(/wallet$/, '');
export const walletName = (kind) => kind === 'test' ? '테스트 지갑' : catalog.find((w) => w.kind === kind)?.name || (kind || 'Solana 지갑').replace(/^standard:/, '');

function providers() {
  const result = new Map(catalog.map((entry) => [entry.kind, { ...entry }]));
  for (const standard of registry.get()) {
    const { name, features, chains } = standard;
    if (typeof name !== 'string' || !name.trim() || name.length > 90 || !chains?.some((c) => c.startsWith('solana:'))) continue;
    if (!features?.[CONNECT]?.connect || !features[MESSAGE]?.signMessage || !features[TRANSACTION]?.signTransaction) continue;
    const def = catalog.find((w) => [w.name, ...(w.aliases || [])].some((n) => brand(n) === brand(name)));
    const kind = def?.kind || 'standard:' + name;
    if (!result.get(kind)?.standard) result.set(kind, { ...def, kind, name: def?.name || name, standard, icon: standard.icon });
  }
  for (const entry of result.values()) {
    if (entry.standard || !entry.injected) continue;
    const provider = entry.injected(window);
    if (provider?.connect && provider.signMessage && provider.signTransaction) entry.legacy = provider;
  }
  return result;
}

export function walletOptions() {
  return Array.from(providers().values(), ({ kind, name, url, icon, standard, legacy }) => ({
    kind, name, url, icon: /^data:image\/(?:png|webp|svg\+xml|gif);/i.test(icon || '') ? icon : null, installed: !!(standard || legacy),
  }));
}

export function watchWallets(refresh) {
  const offRegister = registry.on('register', refresh);
  const offUnregister = registry.on('unregister', refresh);
  // 구형 확장 프로그램은 등록 이벤트 없이 페이지 로드 뒤에 공급자를 제공한다.
  const timers = [300, 1000, 3000, 7000].map((delay) => window.setTimeout(refresh, delay));
  window.addEventListener('focus', refresh);
  window.addEventListener('load', refresh);
  return () => {
    offRegister(); offUnregister(); timers.forEach((timer) => window.clearTimeout(timer));
    window.removeEventListener('focus', refresh); window.removeEventListener('load', refresh);
  };
}

function testKey(create = false) {
  let stored = localStorage.getItem('bt.testWallet');
  if (!stored && create) {
    stored = b64(nacl.sign.keyPair().secretKey);
    localStorage.setItem('bt.testWallet', stored);
  }
  return stored ? nacl.sign.keyPair.fromSecretKey(unb64(stored)) : null;
}

function addressOf(key) {
  const address = typeof key === 'string' ? key : key?.toBase58?.() || (key?.length === 32 && bs58.encode(key));
  try { if (address && bs58.decode(address).length === 32) return address; } catch { /* 잘못된 주소 */ }
  return null;
}

const changed = () => new Error('지갑에서 선택한 Solana 주소가 달라졌습니다. 사용하려는 계정으로 바꾸고 다시 연결해 주세요.');

async function getAccount(kind, expectedAddress) {
  const entry = providers().get(kind);
  if (!entry?.standard && !entry?.legacy) throw new Error(walletName(kind) + '의 Solana 지갑을 브라우저에서 열고 다시 선택해 주세요.');
  if (entry.standard) {
    const w = entry.standard;
    const accounts = expectedAddress && w.accounts.length ? w.accounts : (await w.features[CONNECT].connect()).accounts;
    const account = accounts.find((a) => a.chains?.some((c) => c.startsWith('solana:')) &&
      a.features?.includes(MESSAGE) && a.features?.includes(TRANSACTION) &&
      addressOf(a.address) && addressOf(a.publicKey) === a.address && (!expectedAddress || a.address === expectedAddress));
    if (!account) throw expectedAddress ? changed() : new Error('지갑에서 메시지와 거래에 서명할 Solana 계정을 선택해 주세요.');
    return { ...entry, account, address: account.address };
  }
  const p = entry.legacy;
  let address = expectedAddress && addressOf(p.publicKey);
  if (!address) {
    const connection = await p.connect();
    address = addressOf(connection?.publicKey || connection?.accounts?.[0]?.address || p.publicKey);
  }
  if (!address) throw new Error('지갑에서 Solana 주소를 가져오지 못했습니다.');
  if (expectedAddress && address !== expectedAddress) throw changed();
  return { ...entry, address };
}

export async function connect(kind) {
  if (kind === 'test') return { kind, address: bs58.encode(testKey(true).publicKey) };
  const { address } = await getAccount(kind);
  return { kind, address };
}

function signTest(wallet, bytes) {
  const kp = testKey();
  if (!kp || bs58.encode(kp.publicKey) !== wallet.address) throw new Error('이 테스트 지갑을 만든 브라우저에서 서명해 주세요.');
  return b64(nacl.sign.detached(bytes, kp.secretKey));
}

export async function signMessage(wallet, text) {
  const message = new TextEncoder().encode(text);
  if (wallet.kind === 'test') return signTest(wallet, message);
  const { standard, account, legacy } = await getAccount(wallet.kind, wallet.address);
  const result = standard ? await standard.features[MESSAGE].signMessage({ account, message }) : await legacy.signMessage(message, 'utf8');
  const first = Array.isArray(result) ? result[0] : result;
  let signature = first?.signature ?? first;
  if (typeof signature === 'string') signature = bs58.decode(signature);
  const bytes = Uint8Array.from(signature || []);
  if (bytes.length !== 64 || !nacl.sign.detached.verify(message, bytes, bs58.decode(wallet.address))) throw changed();
  return b64(bytes);
}

export async function signDeposit(wallet, built) {
  if (wallet.kind === 'test') return { txBase64: built.tx, signatureBase64: signTest(wallet, unb64(built.message)) };
  if (!['devnet', 'localnet'].includes(built.cluster)) throw new Error('예치할 Solana 테스트 네트워크를 확인할 수 없습니다.');
  const chain = 'solana:' + built.cluster;
  const { standard, account, legacy } = await getAccount(wallet.kind, wallet.address);
  if (standard && (!standard.chains.includes(chain) || !account.chains.includes(chain))) {
    throw new Error(walletName(wallet.kind) + '에서 ' + built.cluster + ' 거래를 지원하는 계정을 선택해 주세요.');
  }
  const { Transaction, PublicKey } = await import('@solana/web3.js');
  const wire = unb64(built.tx);
  const original = Transaction.from(wire);
  const result = standard ? await standard.features[TRANSACTION].signTransaction({ account, transaction: wire, chain })
    : await legacy.signTransaction(Transaction.from(wire));
  const first = Array.isArray(result) ? result[0] : result;
  const output = first?.signedTransaction ?? first;
  const signed = Transaction.from(typeof output?.serialize === 'function' ? output.serialize({ requireAllSignatures: false }) : output);
  const message = original.serializeMessage();
  if (b64(signed.serializeMessage()) !== b64(message)) throw new Error('지갑이 반환한 거래의 내용이 예치 요청과 다릅니다.');
  const owner = new PublicKey(wallet.address);
  const signature = signed.signatures.find((s) => s.publicKey.equals(owner))?.signature;
  if (!signature || !nacl.sign.detached.verify(message, signature, owner.toBytes())) throw changed();
  // 일부 지갑은 본인 서명만 돌려준다. 서버가 미리 서명한 수수료 계정은 원본에서 유지한다.
  original.addSignature(owner, signature);
  return { signedTxBase64: b64(original.serialize()) };
}

export function walletError(error) {
  if (error?.code === 4001 || /reject|user cancel|user denied|declined/i.test(error?.message)) return '지갑 요청을 취소했습니다. 다시 선택할 수 있습니다.';
  if (error?.code === -32002) return '지갑에 승인 대기 중인 요청이 있습니다. 지갑 창을 열어 주세요.';
  // 지갑이 거래를 메인넷에서 미리 실행하면 테스트 원장의 계정·잔액이 없어 실패한다(같은 거래는 Devnet에서 정상 실행된다)
  if (/simulat|reverted|InvalidAccountForFee|blockhash not found|AccountNotFound|unknown error occurred/i.test(error?.message || ''))
    return '지갑이 이 거래를 Solana 메인넷에서 미리 실행해 실패했습니다. 지갑 설정에서 테스트 네트워크를 켜고 Solana Devnet을 선택한 뒤 다시 예치하세요.';
  return error?.message || '지갑과 통신할 수 없습니다. 지갑을 열고 다시 시도해 주세요.';
}
