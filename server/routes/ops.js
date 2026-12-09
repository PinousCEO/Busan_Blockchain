// 2~4단계 API: 회원·지갑 · 모집·예치 · 커뮤니티·의결 · 현장 확인·집행 · 공사·채용·광고 · 운영·정산 · 추가 모집·종료
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { config } from '../config.js';
import { q, kvGet, now } from '../db.js';
import * as A from '../auth.js';
import { challenge, verifyWallet, enroll, walletOrigin } from '../wallet-auth.js';
import * as F from '../lib/funding.js';
import { volumeSources, recordComparable } from '../lib/investment-review.js';
import { escrowDemo } from '../lib/escrow-demo.js';
import { readInterest, changeInterest } from '../lib/investment-interest.js';
import * as G from '../lib/gov.js';
import * as W from '../lib/work.js';
import * as B from '../lib/bids.js';
import { contractDocument, contractSummary, expectedProof, resumeContracts } from '../lib/contract-proof.js';
import { pilotNoticesFor, recordPilotDay } from '../lib/pilot.js';
import { pilotOperations, publishResult, savePeriod } from '../lib/pilot-operations.js';
import { recordPosClosing } from '../lib/pilot-pos.js';
import * as O from '../lib/operate.js';
import * as chain from '../chain/solana.js';
import { vaultProgramInfo } from '../chain/vault-program.js';
import { ventureView, getVentureRaw } from '../lib/ventures.js';
import { getListing, applyFieldData } from '../lib/listings.js';
import { callTool } from '../mcp/registry.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((r) => { if (r !== undefined && !res.headersSent) res.json(r); }).catch(next);
const bidUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 6, fields: 15, fieldSize: 32000 } })
  .fields([{ name:'deck', maxCount:1 }, { name:'design', maxCount:1 }, { name:'portfolio', maxCount:4 }]);
// 사진 확장자는 원래 파일 이름이 아니라 허용한 이미지 형식으로 정한다(.html·.svg 를 사진으로 위장해 올리지 못하게)
const PHOTO_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({ storage: multer.diskStorage({ destination: config.uploadDir, filename: (req, f, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${PHOTO_EXT[f.mimetype]}`) }),
  limits: { fileSize: 12 * 1024 * 1024, files: 8 }, fileFilter: (req, f, cb) => cb(null, !!PHOTO_EXT[f.mimetype]) });
const FAUCET_LIMIT = 300_000_000; // 회원당 테스트 KRWT 발행 한도(가짜 계정으로 의결권을 모으거나 수수료 지갑을 비우지 못하게)
const E = (status, message) => Object.assign(new Error(message), { status });
const need = (v, msg = '사업 없음') => { if (!v) throw E(404, msg); return v; };

export default function (app) {
  // ── 회원 ──
  app.post('/api/auth/join', wrap((req) => A.join(req.body?.nickname, req.body?.passcode)));
  // 로그인 창 첫 단계: 이 별명으로 가입한 회원이 있는지(있으면 비밀번호, 없으면 가입으로 이어진다)
  app.post('/api/auth/check', wrap((req) => {
    const member = q.get('SELECT passhash IS NULL AS wallet_only FROM members WHERE nickname=?', String(req.body?.nickname || '').trim());
    return { exists: !!member, walletOnly: !!member?.wallet_only };
  }));
  app.post('/api/auth/login', wrap((req) => A.login(req.body?.nickname, req.body?.passcode)));
  app.post('/api/auth/wallet/challenge', wrap((req) => challenge(req.body || {}, walletOrigin(req), A.memberOf(req))));
  app.post('/api/auth/wallet/verify', wrap((req) => verifyWallet(req.body || {}, walletOrigin(req), A.memberOf(req))));
  app.post('/api/auth/wallet/join', wrap((req) => enroll(req.body || {}, walletOrigin(req))));
  app.get('/api/me', wrap((req) => { const m = A.memberOf(req); if (!m) return { member: null };
    const ventures = q.all(`SELECT DISTINCT venture_id FROM deposits WHERE member_id=? AND status='confirmed'`, m.id).map((r) => r.venture_id);
    const roles = q.all('SELECT venture_id, role, title FROM staff WHERE member_id=?', m.id);
    return { member: A.publicMember(m), wallets: A.walletsOf(m.id), ventures, roles }; }));
  // 내 페이지: 참여한 사업, 담당 업무, 받은 돈, 투표할 안건
  app.get('/api/me/overview', wrap((req) => { const m = A.requireMember(req);
    const participations = q.all('SELECT DISTINCT venture_id FROM deposits WHERE member_id=?', m.id).map((r) => { const v = ventureView(r.venture_id, { light: true }); if (!v) return null; const pos = F.memberPosition(v.id, m.id);
      return { ventureId: v.id, name: v.name, statusLabel: v.statusLabel, statusColor: v.statusColor, amount: pos.amount, share: pos.share, received: pos.payouts.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0), openVotes: pos.amount > 0 && !['closed', 'halted'].includes(v.status) ? G.listProposals(v.id, m.id).filter((p) => p.status === 'voting' && !p.myVote).length : 0 }; }).filter(Boolean);
    const roles = q.all('SELECT venture_id, role, title FROM staff WHERE member_id=?', m.id).map((r) => ({ ventureId: r.venture_id, role: r.role, title: r.title, name: getVentureRaw(r.venture_id)?.name, todo: W.listWork(r.venture_id).filter((w) => w.assigneeRole === r.role && w.status !== 'done').length }));
    return { member: A.publicMember(m), wallets: A.walletsOf(m.id), participations, roles, pilotNotices: pilotNoticesFor(m.id) }; }));
  app.post('/api/auth/admin', wrap((req) => A.promoteAdmin(A.requireMember(req), req.body?.code)));

  // ── 지갑 ── 지갑 소유 증명: 지갑으로 서명한 문구를 검증한 뒤 회원에 연결
  app.post('/api/wallets/link', wrap((req) => { const m = A.requireMember(req); const { address, signature, kind } = req.body || {};
    const msg = new TextEncoder().encode(`Gachi 지갑 연결: ${m.id}`);
    let ok = false; try { ok = nacl.sign.detached.verify(msg, Buffer.from(signature, 'base64'), bs58.decode(address)); } catch { ok = false; }
    if (!ok) throw E(400, '지갑 서명을 확인하지 못했습니다');
    return { wallets: A.linkWallet(m, address, kind || 'test') }; }));
  app.post('/api/wallets/faucet', wrap(async (req) => { const m = A.requireMember(req); const { address, amount } = req.body || {};
    if (!q.get('SELECT 1 FROM wallets WHERE address=? AND member_id=?', address, m.id)) throw E(403, '내 지갑이 아닙니다');
    const want = Math.min(200_000_000, Math.max(10_000, Math.floor(Number(amount) || 5_000_000)));
    const issued = q.get(`SELECT COALESCE(sum(t.amount),0) s FROM chain_txs t JOIN wallets w ON w.address=t.ref_id
      WHERE t.kind='faucet' AND t.status='confirmed' AND w.member_id=?`, m.id).s;
    if (issued + want > FAUCET_LIMIT) throw E(429, `테스트 자산은 회원당 ${(FAUCET_LIMIT / 1e4).toLocaleString('ko-KR')}만 KRWT까지 받을 수 있습니다.`);
    return chain.faucet(address, want); }));
  app.get('/api/wallets/:address/balance', wrap(async (req) => ({ balance: await chain.walletBalance(req.params.address), token: chain.TOKEN })));
  // Solana 연결 상태는 RPC를 여러 번 부르므로(약 2초) 10초 동안 같은 결과를 쓴다
  let chainCache = null;
  app.get('/api/chain', wrap(async () => {
    if (chainCache && Date.now() - chainCache.at < 10000) return chainCache.value;
    const value = await chain.chainStatus();
    chainCache = { at: Date.now(), value };
    return value;
  }));
  // 사업 금고 프로그램의 배포 주소와 Devnet 검증 기록(저장소에 함께 둔 파일)
  app.get('/api/chain/program', wrap(() => vaultProgramInfo(config.solanaCluster)));
  app.get('/api/ventures/:id/escrow-demo', wrap((req) => ({ record: escrowDemo(need(ventureView(req.params.id))) })));
  const interest = '/api/ventures/:id/investment-interest';
  app.get(interest, wrap((req, res) => {
    res.set('Cache-Control', 'private, no-store');
    return readInterest(req.params.id, req.query.terms, A.memberOf(req)?.id);
  }));
  app.put(interest, wrap((req) => changeInterest(req.params.id, req.query.terms, A.requireMember(req).id, req.body || {})));
  app.delete(interest, wrap((req) => changeInterest(req.params.id, req.query.terms, A.requireMember(req).id, null)));

  // ── 개업 전 시범 판매 ──
  app.get('/api/ventures/:id/pilot', wrap((req) => {
    const v = need(getVentureRaw(req.params.id));
    if (!v.plan?.recommendedId) throw E(409, '시범 판매를 진행할 사업계획이 없습니다.');
    const { planVersion, alternativeId } = req.query;
    if (planVersion === undefined && alternativeId === undefined) return pilotOperations(v);
    if (typeof planVersion !== 'string' || !/^\d+$/.test(planVersion) || typeof alternativeId !== 'string' || !alternativeId)
      throw E(400, '조회할 계획 버전과 대안을 함께 지정하세요.');
    return pilotOperations(v, Number(planVersion), alternativeId);
  }));
  const writePilot = (write) => wrap((req) => {
    const v = need(getVentureRaw(req.params.id));
    const m = A.requireRole(req, v.id, ['field']);
    write(v, req, m.nickname);
    return pilotOperations(v);
  });
  app.put('/api/ventures/:id/pilot/period', writePilot((v, req, author) => savePeriod(ventureView(v.id), req.body || {}, author)));
  app.put('/api/ventures/:id/pilot/pos/:day', writePilot((v, req, author) => recordPosClosing(v, req.params.day, req.body || {}, author)));
  app.post('/api/ventures/:id/pilot/results', writePilot((v, req, author) => publishResult(v, req.body || {}, author)));
  app.put('/api/ventures/:id/pilot/:day', wrap((req) => {
    const v = need(getVentureRaw(req.params.id));
    const m = A.requireRole(req, v.id, ['field']);
    return recordPilotDay(v, req.params.day, req.body || {}, m.nickname);
  }));
  app.get('/api/ventures/:id/demand-evidence', wrap((req, res) => {
    const v = need(getVentureRaw(req.params.id)), acc = A.access(v.id,A.memberOf(req));
    if (req.query.planVersion !== undefined && req.query.planVersion !== String(v.planVersion)) throw E(409, '사업계획이 변경되었습니다. 현재 계획을 다시 열어 주세요.');
    const alternative = req.query.alternative || v.plan?.recommendedId;
    if (!v.plan?.alternatives?.some(a => a.id === alternative)) throw E(404, '사업 대안 없음');
    res.set('Cache-Control', 'private, no-store');
    return {sources:volumeSources(v,alternative),canEdit:acc.admin || acc.roles.includes('field')};
  }));
  app.post('/api/ventures/:id/demand-evidence', wrap(req => {
    const v = need(getVentureRaw(req.params.id));
    return {id:recordComparable(v, req.body || {}, A.requireRole(req,v.id,['field']).nickname)};
  }));
  // ── 모집·예치 ── (열람은 공개)
  app.get('/api/ventures/:id/funding', wrap(async (req) => { const m = A.memberOf(req); const st = need(await F.fundingState(req.params.id));
    return { ...st, access: A.access(req.params.id, m), mine: m ? F.memberPosition(req.params.id, m.id) : null, halt: F.haltInfo(req.params.id), opening: F.openingInfo(req.params.id), changes: F.planChanges(req.params.id),
      positions: F.positions(req.params.id).map((p) => ({ nickname: p.nickname, share: p.share, amount: p.amount, units: p.units, me: m?.id === p.memberId })) }; }));
  app.post('/api/ventures/:id/funding/open', wrap((req) => { A.requireAdmin(req); return { roundId: F.openFunding(req.params.id, req.body || {}) }; }));
  app.post('/api/ventures/:id/escrow', wrap((req) => {
    A.requireAdmin(req);
    const v = need(ventureView(req.params.id));
    if (!v.active || ['closed', 'halted'].includes(v.status) || !q.get("SELECT 1 FROM rounds WHERE venture_id=? AND status='open'", v.id))
      throw E(409, '모집 중인 사업의 금고를 개설할 수 있습니다.');
    return chain.prepareEscrow(v.id);
  }));
  app.post('/api/ventures/:id/deposits', wrap((req) => F.requestDeposit(A.requireMember(req), req.params.id, req.body?.wallet, req.body?.amount)));
  app.post('/api/deposits/:id/submit', wrap((req) => F.submitDeposit(A.requireMember(req), req.params.id, req.body || {})));
  app.get('/api/ventures/:id/chain', wrap((req) => ({ txs: chain.txList(req.params.id), demo: chain.demoReceipts(req.params.id), contract:contractSummary(req.params.id) })));
  app.get('/api/ventures/:id/chain/contract.json',wrap((req,res)=>{const body=contractDocument(req.params.id); res.attachment('awarded-contract.json').type('application/json').send(body);}));
  app.get('/api/ventures/:id/chain/receipts/:signature',wrap(req=>chain.verifyReceipt(req.params.id,req.params.signature,expectedProof)));
  app.get('/api/ventures/:id/spends', wrap((req) => ({ spends: F.listSpends(req.params.id), payouts: F.listPayouts(req.params.id), payees: F.payees(req.params.id).map((p) => ({ name: p.name, role: p.role, wallet: p.wallet, approvedBy: p.approvedBy })), codes: F.CODE_LABEL, budget: F.budgetOf(need(ventureView(req.params.id))) })));
  app.post('/api/ventures/:id/payees', wrap((req) => { const m = A.requireAdmin(req); const { name, wallet, role } = req.body || {}; if (!name || !wallet) throw E(400, '이름과 지갑 주소가 필요합니다');
    F.approvePayee(req.params.id, { name, wallet, role: role || 'vendor' }, m.nickname);
    for (const code of ({ landlord: ['deposit'], media: ['ad'], supplier: ['restock', 'inventory', 'equipment', 'opening'], vendor: [] })[role] || []) q.run(`UPDATE spends SET payee_name=?, payee_wallet=? WHERE venture_id=? AND payee_wallet IS NULL AND budget_code=? AND status='conditions_pending'`, name, wallet, req.params.id, code);
    return { payees: F.payees(req.params.id) }; }));
  app.post('/api/spends/:id/execute', wrap(async (req) => { const s = need(F.getSpend(req.params.id), '지출 없음'); A.requireRole(req, s.ventureId, ['manager']); return F.executeSpend(s.id); }));
  app.post('/api/ventures/:id/auto-execute', wrap(async (req) => { A.requireInsider(req, req.params.id); return { executed: await W.autoExecute(req.params.id) }; }));
  app.post('/api/consents/:changeId', wrap((req) => F.decideConsent(A.requireMember(req), req.params.changeId, req.body?.decision)));
  app.get('/api/server-wallet/:name', wrap((req) => { A.requireAdmin(req); return { address: chain.serverWallet(req.params.name.replace(/[^a-z0-9-]/gi, '')) }; }));

  // ── 경영 커뮤니티(참여자 전용) ──
  app.get('/api/ventures/:id/community', wrap((req) => { const { m } = A.requireInsider(req, req.params.id); G.closeExpired();
    return { proposals: G.listProposals(req.params.id, m.id), feed: G.feed(req.params.id), notifications: G.notifications(req.params.id), kinds: G.KIND_LABEL, voters: G.eligibleVoters(req.params.id).length }; }));
  app.post('/api/ventures/:id/posts', wrap((req) => { const { m } = A.requireInsider(req, req.params.id); if (!String(req.body?.body || '').trim()) throw E(400, '내용을 입력하세요');
    return { id: G.post({ ventureId: req.params.id, proposalId: req.body.proposalId || null, member: m, kind: req.body.proposalId ? 'comment' : 'post', body: req.body.body }) }; }));
  app.post('/api/proposals/:id/vote', wrap((req) => G.vote(req.params.id, A.requireMember(req), req.body?.optionId, req.body?.wallet || null)));
  app.post('/api/proposals/:id/close', wrap((req) => { const p = need(G.getProposal(req.params.id), '안건 없음'); A.requireAdmin(req); return G.close(p.id); }));

  // ── 담당자 지정(운영자) ──
  app.post('/api/ventures/:id/staff', wrap((req) => { const adm = A.requireAdmin(req); const m = q.get('SELECT * FROM members WHERE nickname=?', req.body?.nickname); if (!m) throw E(404, '그 별명의 회원이 없습니다');
    if (!['field', 'vendor', 'manager', 'recruiter'].includes(req.body?.role)) throw E(400, '역할이 올바르지 않습니다'); A.assignStaff(req.params.id, m.id, req.body.role, req.body.title, adm.nickname); return { staff: A.staffList(req.params.id) }; }));
  app.get('/api/ventures/:id/staff', wrap((req) => ({ staff: A.staffList(req.params.id).map((s) => ({ role: s.role, title: s.title, nickname: s.nickname })) })));

  // ── 사진 업로드 ──
  app.post('/api/uploads', (req, res, next) => { A.requireMember(req); next(); }, upload.array('photos', 8),
    wrap((req) => ({ photos: (req.files || []).map((f) => ({ url: `/media/uploads/${f.filename}`, name: f.originalname, size: f.size, uploadedAt: now() })) })));

  // ── 진행(현장·공사·채용·광고): 열람은 공개, 입력은 담당자 ──
  app.get('/api/ventures/:id/progress', wrap((req) => { const id = req.params.id; const v = need(ventureView(id)); const m = A.memberOf(req); const acc = A.access(id, m);
    const canPrivate = acc.admin || acc.roles.includes('recruiter');
    const reports = W.listReports(id);
    const construction = kvGet('construction.' + id, null);
    if (!acc.insider) {
      for (const report of reports.filter(r => r.kind === 'quote' && r.data)) {
        const {memberId, wallet, ...description} = report.data;
        report.data = description;
        report.author = description.company || '시공 업체';
      }
      if (construction?.vendor) {
        const {memberId, wallet, ...description} = construction.vendor;
        construction.vendor = description;
      }
    }
    return { access: acc, fieldCheck: v.plan.fieldCheck || null, siteConfirmed: v.plan.siteConfirmed || null, fieldItems: W.FIELD_ITEMS, work: W.listWork(id), reports, construction, readiness: ['construction', 'operating'].includes(v.status) ? W.readiness(id) : null,
      hiring: W.listHiring(id), applicants: acc.insider ? W.listApplicants(id, canPrivate) : [], campaigns: W.listCampaigns(id), adStatus: W.AD_STATUS, staff: A.staffList(id).map((s) => ({ role: s.role, title: s.title, nickname: s.nickname })), halt: F.haltInfo(id) }; }));
  app.post('/api/work/:id/field-check', wrap((req) => { const w = need(W.getWork(req.params.id), '업무 없음'); return W.submitFieldCheck(A.requireRole(req, w.ventureId, ['field']), w.id, req.body || {}); }));
  app.post('/api/ventures/:id/construction/plan', wrap(async (req) => { A.requireInsider(req, req.params.id); return { work: await W.planConstruction(req.params.id) }; }));
  app.get('/api/ventures/:id/bids', wrap(req => {
    const member = A.memberOf(req);
    const board = B.bidBoard(req.params.id,member);
    return { ...board, canPropose:board.canPropose && A.access(req.params.id,member).insider };
  }));
  app.get('/api/ventures/:id/bids/:bid/files/:file', wrap((req,res) => {
    const f=need(q.get('SELECT name,mime,bytes,kind FROM bid_files WHERE id=? AND bid_id=? AND venture_id=?',req.params.file,req.params.bid,req.params.id),'입찰 자료가 없습니다.');
    res.attachment(f.name).type(f.mime).set('X-Content-Type-Options','nosniff');
    if (req.query.view==='1' && (f.mime.startsWith('image/') || f.mime==='application/pdf'))
      res.set('Content-Disposition',res.get('Content-Disposition').replace(/^attachment/,'inline'));
    res.send(Buffer.from(f.bytes));
  }));
  app.post('/api/ventures/:id/quotes', (req,res,next) => {
    const member = A.requireMember(req);
    bidUpload(req,res,e => {
      if (e) return next(E(400, '업체 IR과 설계안은 각 1개, 포트폴리오는 4개까지 올릴 수 있습니다. 파일당 최대 12MB입니다.'));
      B.readBidFiles(req.files).then(files=>B.submitBid(member,req.params.id,req.body || {},files)).then(id=>res.json({id})).catch(next);
    });
  });
  app.post('/api/ventures/:id/bids/:bid/confirm', wrap(req => {
    B.confirmBid(A.requireMember(req),req.params.id,req.params.bid,req.body?.wallet);
    return {ok:true};
  }));
  app.post('/api/ventures/:id/vendor-proposal', wrap((req) => { A.requireInsider(req, req.params.id); return W.proposeVendor(req.params.id); }));
  app.post('/api/work/:id/report', wrap((req) => { const w = need(W.getWork(req.params.id), '업무 없음'); const m = A.requireRole(req, w.ventureId, ['vendor', 'manager', 'field']); return { id: W.progressReport(m, A.rolesOf(w.ventureId, m.id)[0]?.role || 'admin', w.id, req.body || {}) }; }));
  app.post('/api/work/:id/inspection-request', wrap((req) => { const w = need(W.getWork(req.params.id), '업무 없음'); return W.requestInspection(A.requireRole(req, w.ventureId, ['vendor']), w.id, req.body?.note); }));
  app.post('/api/work/:id/inspection', wrap((req) => { const w = need(W.getWork(req.params.id), '업무 없음'); const member=A.requireRole(req,w.ventureId,['field','manager']); const role=A.rolesOf(w.ventureId,member.id).find(r=>['field','manager'].includes(r.role))?.role || member.role; return W.recordInspection(member,w.id,req.body || {},role); }));
  app.post('/api/work/:id/done', wrap((req) => { const w = need(W.getWork(req.params.id), '업무 없음'); const m = A.requireRole(req, w.ventureId, [w.assigneeRole]); if (w.kind==='construction') throw E(409,'시공 공정은 검수 결과로 완료합니다.'); return W.updateWork(w.id, { status: 'done', assignee: m.nickname, result: { ...(w.result || {}), note: req.body?.note || '', doneAt: now() } }); }));
  // 매물 자료 등록(현장 담당·운영자): 사진·도면·임대 조건 → 트윈 공간 자료
  const requireListingField = (req, listingId) => { const m = A.requireMember(req);
    const v = q.all('SELECT id, plan FROM ventures').find((x) => JSON.parse(x.plan || '{}').listingId === listingId);
    if (m.role !== 'admin' && !(v && A.rolesOf(v.id, m.id).some((r) => r.role === 'field'))) throw E(403, '현장 담당 권한이 필요합니다');
    return m; };
  app.post('/api/listings/:id/field', wrap((req) => { const l = need(getListing(req.params.id), '매물 없음'); const m = requireListingField(req, l.id);
    return applyFieldData(l.id, req.body || {}, m.nickname); }));
  // 도면·사진 → AI 비전으로 공간 자료를 다시 만든다(유료 호출이고 매물 도면을 바꾸므로 현장 담당·운영자만)
  app.post('/api/listings/:id/space/:tool', wrap(async (req) => { requireListingField(req, need(getListing(req.params.id), '매물 없음').id); const tool = { floorplan: 'floorplan_from_image', photos: 'space_from_photos' }[req.params.tool]; if (!tool) throw E(400, '알 수 없는 도구'); return callTool('digital-twin', tool, { listing_id: req.params.id }, {}); }));

  // 채용
  app.post('/api/ventures/:id/hiring/plan', wrap(async (req) => { A.requireInsider(req, req.params.id); return { hiring: await W.planHiring(req.params.id) }; }));
  app.post('/api/hiring/:id/wage-opinion', wrap((req) => { const h = need(q.get('SELECT * FROM hiring WHERE id=?', req.params.id), '채용 건 없음'); const m = A.requireParticipant(req, h.venture_id); if (!(req.body?.value > 0)) throw E(400, '급여 의견 금액을 입력하세요'); W.addOpinion(m, h.venture_id, 'wage', h.id, Math.round(req.body.value), req.body.body); return W.wageStats(h.id); }));
  app.post('/api/hiring/:id/propose-terms', wrap((req) => { const h = need(q.get('SELECT * FROM hiring WHERE id=?', req.params.id), '채용 건 없음'); A.requireInsider(req, h.venture_id); return W.proposeHiringTerms(h.id); }));
  app.post('/api/hiring/:id/applicants', wrap((req) => { const h = need(q.get('SELECT * FROM hiring WHERE id=?', req.params.id), '채용 건 없음'); return { id: W.addApplicant(A.requireRole(req, h.venture_id, ['recruiter']), h.id, req.body || {}) }; }));
  app.post('/api/applicants/:id/interview', wrap((req) => { const a = need(q.get('SELECT * FROM applicants WHERE id=?', req.params.id), '지원자 없음'); W.recordInterview(A.requireRole(req, a.venture_id, ['recruiter']), a.id, req.body || {}); return { ok: true }; }));
  app.post('/api/applicants/:id/opinion', wrap((req) => { const a = need(q.get('SELECT * FROM applicants WHERE id=?', req.params.id), '지원자 없음'); const m = A.requireParticipant(req, a.venture_id); const kind = req.body?.kind === 'question' ? 'question' : 'rating'; if (kind === 'rating' && !(req.body.value >= 1 && req.body.value <= 5)) throw E(400, '평가는 1~5점입니다'); W.addOpinion(m, a.venture_id, kind, a.id, kind === 'rating' ? req.body.value : null, req.body.body || ''); return { ok: true }; }));
  app.post('/api/hiring/:id/propose-hire', wrap((req) => { const h = need(q.get('SELECT * FROM hiring WHERE id=?', req.params.id), '채용 건 없음'); A.requireInsider(req, h.venture_id); return W.proposeHire(h.id); }));
  // 광고
  app.post('/api/ventures/:id/ads/plan', wrap(async (req) => { A.requireInsider(req, req.params.id); return W.planAds(req.params.id, req.body?.phase || '개업'); }));
  app.post('/api/campaigns/:id/status', wrap((req) => { const c = need(q.get('SELECT venture_id FROM campaigns WHERE id=?', req.params.id), '광고 없음'); return W.setCampaignStatus(A.requireRole(req, c.venture_id, ['manager']), req.params.id, req.body?.status); }));
  app.post('/api/campaigns/:id/change', wrap((req) => { const c = need(q.get('SELECT venture_id FROM campaigns WHERE id=?', req.params.id), '광고 없음'); return W.changeCampaign(A.requireRole(req, c.venture_id, ['manager']), req.params.id, req.body || {}); }));
  app.post('/api/campaigns/:id/report', wrap((req) => { const c = need(q.get('SELECT venture_id FROM campaigns WHERE id=?', req.params.id), '광고 없음'); return W.reportCampaign(A.requireRole(req, c.venture_id, ['manager']), req.params.id, req.body || {}); }));

  // ── 운영·정산 ──
  app.get('/api/ventures/:id/operations', wrap(async (req) => { const id = req.params.id; need(getVentureRaw(id)); const m = A.memberOf(req); const acc = A.access(id, m);
    const a = await O.accounting(id, m?.id); if (!acc.insider) { delete a.positions; a.mine = null; }
    return { access: acc, ...a, reports: O.dailyReports(id), opened: kvGet(`opened.${id}`, null), opening: F.openingInfo(id), exit: O.exitInfo(id) }; }));
  app.post('/api/ventures/:id/open', wrap((req) => { const m = A.requireRole(req, req.params.id, ['manager']); return O.openForBusiness(req.params.id, m.nickname); }));
  app.get('/api/ventures/:id/opening-preview', wrap((req) => F.openingSettlement(req.params.id)));
  app.post('/api/ventures/:id/sales', wrap((req) => O.recordSales(A.requireRole(req, req.params.id, ['manager']), req.params.id, req.body || {})));
  app.post('/api/ventures/:id/revenue/:ledgerId/settle', wrap((req) => O.settleRevenue(A.requireRole(req, req.params.id, ['manager']), req.params.id, req.params.ledgerId)));
  app.post('/api/ventures/:id/stock-orders', wrap(req => O.orderStock(A.requireRole(req, req.params.id, ['manager']), req.params.id, req.body || {})));
  app.post('/api/ventures/:id/bills', wrap((req) => O.recordBill(A.requireRole(req, req.params.id, ['manager']), req.params.id, req.body || {})));
  app.post('/api/ventures/:id/issues', wrap((req) => { const m = A.requireRole(req, req.params.id, ['manager', 'field']); return { id: W.addReport({ ventureId: req.params.id, kind: ['issue', 'staff', 'facility'].includes(req.body?.kind) ? req.body.kind : 'issue', author: m.nickname, authorRole: 'manager', body: String(req.body?.body || '').slice(0, 600) }) }; }));
  app.post('/api/ventures/:id/close-day', wrap((req) => { A.requireRole(req, req.params.id, ['manager']); return O.closeDay(req.params.id, req.body?.date); }));
  app.post('/api/ventures/:id/distribute', wrap((req) => { A.requireRole(req, req.params.id, ['manager']); return F.distribute(req.params.id); }));
  app.post('/api/ventures/:id/extra-funding', wrap((req) => { A.requireInsider(req, req.params.id); if (!(req.body?.amount > 0) || !req.body?.purpose) throw E(400, '금액과 목적이 필요합니다'); return O.proposeExtraFunding(req.params.id, { amount: Math.round(req.body.amount), purpose: String(req.body.purpose).slice(0, 200) }); }));
  app.post('/api/ventures/:id/exit-options', wrap((req) => { A.requireInsider(req, req.params.id); return O.proposeExit(req.params.id); }));
  app.post('/api/ventures/:id/liquidate', wrap((req) => { A.requireAdmin(req); return O.liquidate(req.params.id, req.body || {}); }));

  app.post('/api/admin/test-venture', wrap(async (req) => { A.requireAdmin(req); const { cloneForTest } = await import('../lib/ventures.js'); return { ventureId: cloneForTest(req.body?.from, req.body?.label, req.body?.keepConcept === true) }; }));
  app.get('/api/admin/code-hint', wrap(() => ({ file: 'data/keys/admin-code.txt' })));

  let sweeping = false;
  const sweep = async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      for (const job of [G.closeExpired, B.resumeBidDecisions, resumeContracts, F.sweepFundingDeadlines, F.sweepPlanChanges, F.resumeRefunds]) {
        try { await job(); } catch (e) { console.error('모집·의결 재확인',e.message); }
      }
    } finally { sweeping = false; }
  };
  sweep();
  setInterval(sweep, 60000).unref();
}
