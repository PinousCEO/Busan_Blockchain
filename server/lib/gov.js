// 공동 의사결정: 안건(제안 → 토론 → 투표 → 결정 → 실행 → 결과 보고), 커뮤니티 글, 알림
// 경영 의결은 회원 1인 1표. 경제적 참여 비율(지분)과 의결권은 별개다.
import { q, now, J, P, uid, tx } from '../db.js';
import { emit } from '../tasks.js';
import { VOTE_RULE } from '../../shared/policy.js';

const row = (r) => r && ({ id: r.id, ventureId: r.venture_id, kind: r.kind, title: r.title, body: r.body, options: P(r.options, []), rule: P(r.rule, {}), status: r.status, result: P(r.result), execution: P(r.execution),
  author: r.author, closesAt: r.closes_at, createdAt: r.created_at, decidedAt: r.decided_at });

export const KIND_LABEL = { site_confirm: '부지 확정', direction: '사업 방향', interior: '인테리어 가안', budget_change: '예산 변경', hiring_terms: '채용 조건', manager_hire: '매니저 채용', vendor_select: '업체 선정', bid_reserve: '시공 예비비',
  ad_plan: '광고안·광고 예산', extra_funding: '추가 자금 모집', exit: '사업 유지·개선·매각·종료', spend: '지출 승인', reorder: '재고 발주', distribution: '분배 정책' };

// 결정되면 실행할 일(종류별). 다른 모듈이 등록한다.
const executors = new Map();
export function onDecided(kind, fn) { executors.set(kind, fn); }

export const eligibleVoters = (ventureId) => q.all(`SELECT DISTINCT member_id FROM deposits WHERE venture_id=? AND status='confirmed'`, ventureId).map((r) => r.member_id);

const yesNoOptions = options => options.length === 2 && options.some(o => o.id === 'yes') && options.some(o => o.id === 'no');
const selectionRule = '참여 회원 과반이 투표하면 단독 최다 득표안을 선정합니다. 최다 득표가 동률이면 선정하지 않습니다.';

export function createProposal({ ventureId, kind, title, body, options, closesInHours = 72, author = 'AI', meta = {}, rule = {} }) {
  const id = uid('p_');
  const r = { basis: VOTE_RULE.basis, quorum: VOTE_RULE.quorum, pass: VOTE_RULE.pass, text: yesNoOptions(options) ? VOTE_RULE.text : selectionRule, ...rule, meta };
  q.run(`INSERT INTO proposals(id,venture_id,kind,title,body,options,rule,status,author,closes_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    id, ventureId, kind, title, body, J(options.map((o, i) => ({ id: o.id || `o${i + 1}`, ...o }))), J(r), 'voting', author, new Date(Date.now() + closesInHours * 3600e3).toISOString(), now());
  post({ ventureId, proposalId: id, authorName: author, kind: 'proposal', body: `새 안건: ${title}` });
  notify(ventureId, 'participants', `의결 안건: ${title}`, `${KIND_LABEL[kind] || kind} 안건이 올라왔습니다. 마감 ${new Date(Date.now() + closesInHours * 3600e3).toLocaleString('ko-KR')}`, 'proposal');
  emit('gov', { ventureId, proposalId: id });
  return getProposal(id);
}

export function tally(p) {
  const voters = eligibleVoters(p.ventureId);
  const votes = q.all('SELECT member_id, option_id FROM votes WHERE proposal_id=?', p.id).filter((v) => voters.includes(v.member_id));
  const counts = Object.fromEntries(p.options.map((o) => [o.id, 0]));
  for (const v of votes) counts[v.option_id] = (counts[v.option_id] || 0) + 1;
  const turnout = voters.length ? votes.length / voters.length : 0;
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const [topId, top] = sorted[0] || [null, 0];
  const required = p.rule.quorum ?? 0.5;
  const quorumMet = votes.length > 0 && (required === 0.5 ? votes.length * 2 > voters.length : turnout >= required);
  // 찬반 안건: 찬성이 투표자의 과반. 선택 안건: 최다 득표(동률이면 미결)
  const yesNo = yesNoOptions(p.options);
  let winner = null;
  if (quorumMet) {
    if (yesNo) winner = counts.yes / votes.length > (p.rule.pass ?? 0.5) ? 'yes' : 'no';
    else if (sorted.length === 1 || top > sorted[1][1]) winner = topId;
  }
  return { eligible: voters.length, voted: votes.length, turnout, quorumMet, counts, winner, yesNo, passed: yesNo ? winner === 'yes' : !!winner };
}

export function getProposal(id, memberId = null) {
  const p = row(q.get('SELECT * FROM proposals WHERE id=?', id));
  if (!p) return null;
  p.kindLabel = KIND_LABEL[p.kind] || p.kind;
  if (!yesNoOptions(p.options) && p.rule.text === VOTE_RULE.text) p.rule.text = selectionRule;
  p.tally = p.status === 'voting' || !p.result ? tally(p) : p.result;
  p.myVote = memberId ? q.get('SELECT option_id FROM votes WHERE proposal_id=? AND member_id=?', id, memberId)?.option_id || null : null;
  p.comments = q.all('SELECT * FROM posts WHERE proposal_id=? AND kind=? ORDER BY created_at', id, 'comment').map(postRow);
  return p;
}
export const listProposals = (ventureId, memberId) => q.all('SELECT id FROM proposals WHERE venture_id=? ORDER BY created_at DESC', ventureId).map((r) => getProposal(r.id, memberId));

export function vote(proposalId, member, optionId, wallet = null) {
  const p = getProposal(proposalId);
  if (!p) throw Object.assign(new Error('안건 없음'), { status: 404 });
  if (p.status !== 'voting') throw Object.assign(new Error('투표가 끝난 안건입니다'), { status: 409 });
  if (new Date(p.closesAt) < new Date()) { close(proposalId); throw Object.assign(new Error('투표 마감 시간이 지났습니다'), { status: 409 }); }
  if (!eligibleVoters(p.ventureId).includes(member.id)) throw Object.assign(new Error('이 사업에 예치가 확인된 참여자만 투표할 수 있습니다'), { status: 403 });
  if (!p.options.some((o) => o.id === optionId)) throw Object.assign(new Error('없는 선택지'), { status: 400 });
  // 회원당 한 표(다시 누르면 선택 변경). 지갑이 여러 개여도 표는 하나다.
  q.run(`INSERT INTO votes(proposal_id,member_id,option_id,wallet,created_at) VALUES(?,?,?,?,?) ON CONFLICT(proposal_id,member_id) DO UPDATE SET option_id=excluded.option_id, created_at=excluded.created_at`, proposalId, member.id, optionId, wallet, now());
  emit('gov', { ventureId: p.ventureId, proposalId });
  const t = tally(getProposal(proposalId));
  if (t.voted === t.eligible) return close(proposalId); // 전원 투표 시 즉시 확정
  return getProposal(proposalId, member.id);
}

export async function close(proposalId) {
  const p = getProposal(proposalId);
  if (!p || p.status !== 'voting') return p;
  const t = tally(p);
  const status = t.passed ? 'passed' : t.quorumMet ? 'rejected' : 'no_quorum';
  const chosen = p.options.find((o) => o.id === t.winner) || null;
  q.run('UPDATE proposals SET status=?, result=?, decided_at=? WHERE id=?', status, J({ ...t, chosen }), now(), proposalId);
  post({ ventureId: p.ventureId, proposalId, authorName: 'AI', kind: 'decision', body: status === 'passed' ? `의결 결과: "${p.title}" — ${t.yesNo ? '가결' : `${chosen.label} 선택`} (투표 ${t.voted}/${t.eligible}명)` : status === 'rejected' ? `의결 결과: "${p.title}" — 부결 (투표 ${t.voted}/${t.eligible}명)` : `의결 결과: "${p.title}" — 정족수 미달(투표 ${t.voted}/${t.eligible}명)` });
  let execution = null;
  if (status === 'passed' && executors.has(p.kind)) {
    try { execution = { status: 'done', at: now(), ...(await executors.get(p.kind)(getProposal(proposalId), chosen)) }; } catch (e) { execution = { status: 'failed', at: now(), error: e.message }; }
    q.run('UPDATE proposals SET execution=? WHERE id=?', J(execution), proposalId);
    post({ ventureId: p.ventureId, proposalId, authorName: 'AI', kind: 'execution', body: execution.status === 'done' ? `실행: ${execution.summary || '결정 내용을 반영했습니다'}` : `실행 실패: ${execution.error}` });
  }
  emit('gov', { ventureId: p.ventureId, proposalId });
  emit('venture', { ventureId: p.ventureId });
  return getProposal(proposalId);
}

export async function closeExpired() { for (const r of q.all(`SELECT id FROM proposals WHERE status='voting' AND closes_at < ?`, now())) await close(r.id); }
export function setExecution(proposalId, patch) { const p = getProposal(proposalId); q.run('UPDATE proposals SET execution=? WHERE id=?', J({ ...(p.execution || {}), ...patch }), proposalId); }

// ── 커뮤니티 글 ─────────────────────────────────────────────────────────────
const postRow = (r) => ({ id: r.id, ventureId: r.venture_id, proposalId: r.proposal_id, memberId: r.member_id, author: r.author_name, kind: r.kind, body: r.body, meta: P(r.meta), createdAt: r.created_at });
export function post({ ventureId, proposalId = null, member = null, authorName = null, kind = 'post', body, meta = null }) {
  const id = uid('c_');
  q.run('INSERT INTO posts(id,venture_id,proposal_id,member_id,author_name,kind,body,meta,created_at) VALUES(?,?,?,?,?,?,?,?,?)', id, ventureId, proposalId, member?.id || null, authorName || member?.nickname || '익명', kind, String(body).slice(0, 2000), J(meta), now());
  emit('gov', { ventureId });
  return id;
}
export const feed = (ventureId, limit = 200) => q.all('SELECT * FROM posts WHERE venture_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?', ventureId, limit).map(postRow);

export function notify(ventureId, audience, title, body, kind = 'info') {
  q.run('INSERT INTO notifications(id,venture_id,audience,title,body,kind,created_at) VALUES(?,?,?,?,?,?,?)', uid('n_'), ventureId, audience, title, body, kind, now());
  emit('notify', { ventureId, title });
}
export const notifications = (ventureId, limit = 50) => q.all('SELECT * FROM notifications WHERE venture_id=? ORDER BY created_at DESC LIMIT ?', ventureId, limit);
