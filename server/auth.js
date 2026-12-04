// 회원·역할 인증
//  - 회원: 별명·비밀번호(scrypt) 또는 연결한 Solana 지갑의 일회성 메시지 서명.
//  - 참여자: 해당 사업에 확인된 예치가 있는 회원 → 경영 커뮤니티·의결 권한
//  - 운영 역할(사업별): field(현장 담당) · vendor(공급·시공 업체) · manager(매장 매니저) · recruiter(채용 담당)
//  - admin: 플랫폼 운영자. data/keys/admin-code.txt 의 코드로 승격
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, db, now, uid, tx } from './db.js';
import { emit } from './tasks.js';
import { config } from './config.js';

try { db.exec('ALTER TABLE members ADD COLUMN passhash TEXT'); } catch { /* 이미 있음 */ }

const codeFile = path.join(config.keysDir, 'admin-code.txt');
if (!fs.existsSync(codeFile)) fs.writeFileSync(codeFile, crypto.randomBytes(5).toString('hex'));
export const adminCode = () => process.env.ADMIN_CODE || fs.readFileSync(codeFile, 'utf8').trim();

const hash = (pw, salt = crypto.randomBytes(12).toString('hex')) => `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
const verify = (pw, stored) => { if (!stored) return false; const [salt, h] = stored.split(':'); const a = Buffer.from(h, 'hex'); const b = crypto.scryptSync(pw, salt, 32); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const err = (status, message) => Object.assign(new Error(message), { status });

export const publicMember = (m) => m && ({ id: m.id, nickname: m.nickname, role: m.role, joinedAt: m.created_at });

export function join(nickname, passcode) {
  if (String(passcode || '').length < 4) throw err(400, '비밀번호는 4자 이상이어야 합니다');
  return createMember(nickname, hash(String(passcode)));
}
export function createMember(nickname, passhash = null) {
  const name = String(nickname || '').trim();
  if (name.length < 2 || name.length > 16) throw err(400, '별명은 2~16자로 정하세요');
  if (q.get('SELECT 1 FROM members WHERE nickname=?', name)) throw err(409, '이미 쓰는 별명입니다');
  const id = uid('m_'), token = crypto.randomBytes(24).toString('hex');
  q.run('INSERT INTO members(id,nickname,token,role,passhash,created_at) VALUES(?,?,?,?,?,?)', id, name, token, 'member', passhash, now());
  return { ...publicMember(q.get('SELECT * FROM members WHERE id=?', id)), token };
}
export function login(nickname, passcode) {
  const m = q.get('SELECT * FROM members WHERE nickname=?', String(nickname || '').trim());
  if (!m || !verify(String(passcode || ''), m.passhash)) throw err(401, '별명 또는 비밀번호가 맞지 않습니다');
  // 다른 기기에서 로그인해도 기존 접속이 끊기지 않게 같은 토큰을 돌려준다
  return { ...publicMember(m), token: m.token };
}
export function promoteAdmin(member, code) {
  if (String(code || '').trim() !== adminCode()) throw err(403, '운영자 코드가 맞지 않습니다');
  q.run(`UPDATE members SET role='admin' WHERE id=?`, member.id);
  return publicMember(q.get('SELECT * FROM members WHERE id=?', member.id));
}

export function memberOf(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  return token ? q.get('SELECT * FROM members WHERE token=?', token) : null;
}
export function requireMember(req) { const m = memberOf(req); if (!m) throw err(401, '로그인이 필요합니다'); return m; }
export function requireAdmin(req) { const m = requireMember(req); if (m.role !== 'admin') throw err(403, '플랫폼 운영자 권한이 필요합니다'); return m; }

export const isParticipant = (ventureId, memberId) => !!q.get(`SELECT 1 FROM deposits WHERE venture_id=? AND member_id=? AND status='confirmed' LIMIT 1`, ventureId, memberId);
export const rolesOf = (ventureId, memberId) => q.all('SELECT role, title FROM staff WHERE venture_id=? AND member_id=?', ventureId, memberId);
export function access(ventureId, m) {
  if (!m) return { member: false, participant: false, roles: [], admin: false, insider: false };
  const roles = rolesOf(ventureId, m.id).map((r) => r.role);
  const participant = isParticipant(ventureId, m.id);
  return { member: true, participant, roles, admin: m.role === 'admin', insider: participant || roles.length > 0 || m.role === 'admin' };
}
// 경영 커뮤니티: 참여자·사업 담당자·운영자만
export function requireInsider(req, ventureId) { const m = requireMember(req); const a = access(ventureId, m); if (!a.insider) throw err(403, '이 사업의 참여자만 볼 수 있습니다'); return { m, a }; }
export function requireParticipant(req, ventureId) { const m = requireMember(req); if (!isParticipant(ventureId, m.id)) throw err(403, '이 사업에 예치가 확인된 참여자만 할 수 있습니다'); return m; }
export function requireRole(req, ventureId, roles) { const m = requireMember(req); const a = access(ventureId, m); if (!a.admin && !roles.some((r) => a.roles.includes(r))) throw err(403, `담당 권한(${roles.join('·')})이 필요합니다`); return m; }

export function assignStaff(ventureId, memberId, role, title, by) {
  tx(() => {
    const stamp = now();
    q.run('INSERT OR REPLACE INTO staff(venture_id,member_id,role,title,assigned_by,created_at) VALUES(?,?,?,?,?,?)', ventureId, memberId, role, title || null, by, stamp);
    q.run('UPDATE ventures SET updated_at=? WHERE id=?', stamp, ventureId);
  });
  emit('venture', { ventureId });
}
export function staffList(ventureId) { return q.all('SELECT s.role, s.title, s.created_at, m.id member_id, m.nickname FROM staff s JOIN members m ON m.id=s.member_id WHERE s.venture_id=?', ventureId); }

// 지갑 연결: 지갑 하나는 회원 한 명에게만 연결된다(중복 투표·중복 계정 방지의 기준)
export function linkWallet(member, address, kind = 'test') {
  const cur = q.get('SELECT * FROM wallets WHERE address=?', address);
  if (cur && cur.member_id !== member.id) throw err(409, '이미 다른 회원에게 연결된 지갑입니다');
  if (!cur) q.run('INSERT INTO wallets(address,member_id,kind,linked_at) VALUES(?,?,?,?)', address, member.id, kind, now());
  return walletsOf(member.id);
}
export const walletsOf = (memberId) => q.all('SELECT address, kind, linked_at FROM wallets WHERE member_id=?', memberId);
