import { randomBytes } from 'node:crypto';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { q, tx } from './db.js';
import { createMember, linkWallet, login, publicMember } from './auth.js';

const ttl = 5 * 60_000;
const error = (status, message) => Object.assign(new Error(message), { status });
const newId = () => randomBytes(32).toString('hex');

export function walletOrigin(req) {
  const host = req.get('host');
  const origin = req.get('origin');
  if (!origin) return req.protocol + '://' + host;
  let url;
  try { url = new URL(origin); } catch { /* 아래에서 검증 */ }
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.host !== host || url.origin !== origin) {
    throw error(403, '이 사이트에서 지갑 연결을 다시 시작해 주세요.');
  }
  return origin;
}

export function challenge({ address, kind, purpose }, origin, member = null) {
  let publicKey;
  try { if (typeof address === 'string' && address.length <= 44) publicKey = bs58.decode(address); } catch { /* 잘못된 주소 */ }
  if (publicKey?.length !== 32 || bs58.encode(publicKey) !== address) throw error(400, 'Solana 계정 주소를 확인해 주세요.');
  if (typeof kind !== 'string' || !kind.trim() || kind.length > 100 || /[\x00-\x1f\x7f]/.test(kind)) throw error(400, '지갑 종류를 확인해 주세요.');
  if (!['login', 'link'].includes(purpose)) throw error(400, '지갑으로 수행할 작업을 선택해 주세요.');
  if (purpose === 'link' && !member) throw error(401, '먼저 로그인해 주세요.');
  const memberId = purpose === 'link' ? member.id : null;
  const id = newId();
  const issued = Date.now();
  const expires = issued + ttl;
  const action = memberId ? '부산 트윈 회원 계정에 지갑을 연결합니다. 회원 번호 ' + memberId : '부산 트윈에 로그인합니다.';
  const message = [new URL(origin).host + ' wants you to sign in with your Solana account:', address, '',
    action + ' 이 서명에는 수수료가 없습니다.', '', 'URI: ' + origin, 'Version: 1', 'Nonce: ' + id,
    'Issued At: ' + new Date(issued).toISOString(), 'Expiration Time: ' + new Date(expires).toISOString()].join('\n');
  q.run('DELETE FROM wallet_auth_requests WHERE expires_at <= ?', issued);
  q.run('INSERT INTO wallet_auth_requests(id,purpose,origin,address,kind,member_id,message,expires_at) VALUES (?,?,?,?,?,?,?,?)',
    id, purpose, origin, address, kind, memberId, message, expires);
  return { challengeId: id, message };
}

function pending(id, origin) {
  const request = typeof id === 'string' && q.get('SELECT * FROM wallet_auth_requests WHERE id=? AND origin=? AND expires_at>?', id, origin, Date.now());
  if (!request) throw error(409, '지갑 요청이 만료되었습니다. 지갑을 다시 선택해 주세요.');
  return request;
}
const consume = (id) => q.run('DELETE FROM wallet_auth_requests WHERE id=?', id);

export function verifyWallet({ challengeId, signature }, origin, member = null) {
  return tx(() => {
    const req = pending(challengeId, origin);
    if (req.purpose === 'enroll') throw error(400, '서명 요청을 다시 시작해 주세요.');
    if (req.purpose === 'link' && req.member_id !== member?.id) throw error(403, '연결을 요청한 회원으로 로그인해 주세요.');
    const bytes = typeof signature === 'string' && signature.length === 88 ? Buffer.from(signature, 'base64') : null;
    if (bytes?.length !== 64 || !nacl.sign.detached.verify(Buffer.from(req.message), bytes, bs58.decode(req.address))) {
      throw error(400, '선택한 Solana 계정의 서명을 확인할 수 없습니다.');
    }
    consume(req.id);
    if (req.purpose === 'link') return { wallets: linkWallet(member, req.address, req.kind) };
    const owner = q.get('SELECT m.* FROM wallets w JOIN members m ON m.id=w.member_id WHERE w.address=?', req.address);
    if (owner) return { ...publicMember(owner), token: owner.token };
    const ticket = newId();
    q.run('INSERT INTO wallet_auth_requests(id,purpose,origin,address,kind,expires_at) VALUES (?,?,?,?,?,?)',
      ticket, 'enroll', origin, req.address, req.kind, Date.now() + ttl);
    return { registrationToken: ticket };
  });
}

export function enroll({ registrationToken, nickname, passcode, existing, accountRule, terms }, origin) {
  return tx(() => {
    const req = pending(registrationToken, origin);
    if (req.purpose !== 'enroll') throw error(400, '지갑 서명을 먼저 완료해 주세요.');
    if (existing !== true && (accountRule !== true || terms !== true)) throw error(400, '두 항목에 모두 동의해 주세요.');
    const member = existing === true ? login(nickname, passcode) : createMember(nickname);
    linkWallet(member, req.address, req.kind);
    consume(req.id);
    return member;
  });
}
