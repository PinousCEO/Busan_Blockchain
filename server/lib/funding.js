// 자금: 모집 라운드 · 예치 · 지분 · 조건부 지출 · 환급 · 초과 자본 반환 · 분배 · 재동의/철회
import { q, db, now, J, P, uid, kvGet, kvSet, tx } from '../db.js';
import { emit } from '../tasks.js';
import * as chain from '../chain/solana.js';
import { ventureView, getVentureRaw, setStatus, setFunding, savePlan } from './ventures.js';
import { post, notify } from './gov.js';
import { manwon } from '../../shared/model.js';
import { paymentEvidence, registerContract } from './contract-proof.js';

try { db.exec('ALTER TABLE deposits ADD COLUMN units REAL'); } catch { /* 이미 있음 */ }
try { db.exec('ALTER TABLE deposits ADD COLUMN tx_message TEXT'); } catch { /* 이미 있음 */ }
try { db.exec('ALTER TABLE deposits ADD COLUMN last_valid_height INTEGER'); } catch { /* 이미 있음 */ }
try { db.exec('ALTER TABLE deposits ADD COLUMN prepared_tx TEXT'); } catch { /* 이미 있음 */ }
try { db.exec('ALTER TABLE deposits ADD COLUMN request_genesis TEXT'); } catch { /* 이미 있음 */ }
const E = (status, message) => Object.assign(new Error(message), { status });

export const SETUP_CODES = ['deposit', 'interior', 'equipment', 'inventory', 'opening'];
export const OPEX_CODES = ['rent', 'wage', 'utility', 'ad', 'misc', 'restock'];
export const CODE_LABEL = { deposit: '임대 보증금', interior: '인테리어·간판 공사', equipment: '장비·설비', inventory: '초도 재고', opening: '인허가·개업 준비', rent: '임대료', wage: '인건비', utility: '관리비·공과금', ad: '광고', misc: '기타 운영비', restock: '재고 보충', reserve: '예비비' };

export function budgetOf(v) {
  const alt = v.plan.alternatives.find((a) => a.id === v.active.alternativeId);
  const c = alt.calc;
  const b = Object.fromEntries(c.setupItems.map((x) => [x.code, x.amount]));
  const o = Object.fromEntries(c.opexItems.map((x) => [x.code, x.amount]));
  Object.assign(b, { rent: o.prep_rent + o.runway_rent, wage: o.runway_wage, utility: o.runway_utility, ad: o.runway_ad, misc: o.runway_misc, restock: o.restock, reserve: c.reserve });
  return { codes: b, setup: c.setup, opex: c.opex, reserve: c.reserve, target: c.target, planVersion: v.planVersion };
}

const openRound = (ventureId) => q.get(`SELECT * FROM rounds WHERE venture_id=? AND status='open' ORDER BY created_at DESC LIMIT 1`, ventureId);
const sum = (sql, ...a) => q.get(sql, ...a).s || 0;
// 아직 지갑으로 나가지 않은 반환·철회·분배: 금고에 남아 있지만 이미 주인이 정해진 돈이다
const owedPayouts = (ventureId) => sum("SELECT sum(amount) s FROM payouts WHERE venture_id=? AND status IN ('pending','failed')", ventureId);

/** 사업 자금 현황(화면·AI가 같은 값을 본다) */
export async function fundingState(ventureId, { withChain = true } = {}) {
  const v = ventureView(ventureId);
  if (!v?.active) return null;
  const round = openRound(ventureId);
  const rounds = q.all('SELECT * FROM rounds WHERE venture_id=? ORDER BY created_at', ventureId).map((r) => ({ ...r, terms: P(r.terms, {}) }));
  const confirmed = sum(`SELECT sum(amount) s FROM deposits WHERE venture_id=? AND status='confirmed'`, ventureId);
  const withdrawPending = sum(`SELECT sum(amount) s FROM deposits WHERE venture_id=? AND status='withdraw_pending'`, ventureId);
  const requested = sum(`SELECT sum(amount) s FROM deposits WHERE venture_id=? AND status='requested' AND tx_message IS NOT NULL`, ventureId);
  const spent = sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND status='confirmed'`, ventureId);
  const committed = sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND status IN ('approved','requested')`, ventureId);
  const paidOut = (kind) => sum(`SELECT sum(amount) s FROM payouts WHERE venture_id=? AND kind=? AND status='paid'`, ventureId, kind);
  const target = round ? round.target : (rounds.at(-1)?.target ?? v.active.target);
  let vault = null, escrow = null, chainError = null;
  // 체인 조회는 4초까지만 기다린다(밸리데이터가 다시 시작 중이면 화면이 멈추지 않게 DB 기록으로 보여 준다)
  if (withChain) { try { const lim = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('체인 응답 지연 — 기록은 DB 기준으로 표시')), 4000))]); escrow = await lim(chain.ventureEscrow(ventureId)); vault = escrow?.balance ?? null; } catch (e) { chainError = e.message; } }
  return {
    ventureId, status: v.status, terms: v.funding, round: round ? { ...round, terms: P(round.terms, {}) } : null, rounds,
    breakdown: { setup: v.active.setup, opex: v.active.opex, reserve: v.active.reserve, target: v.active.target, formula: '목표 모집액 = (예상 설립비 + 초기 운영자금) × 1.30' },
    target, raised: confirmed, remaining: Math.max(0, target - confirmed), requested, withdrawPending, members: q.get(`SELECT count(DISTINCT member_id) c FROM deposits WHERE venture_id=? AND status='confirmed'`, ventureId).c,
    spent, committed, refunded: paidOut('refund'), surplusReturned: paidOut('surplus_return'), distributed: paidOut('distribution'), withdrawn: paidOut('withdrawal'),
    vault, escrow, chainError, token: chain.TOKEN,
  };
}

export function openFunding(ventureId, { minContribution, deadline, feeRate = 0 }) {
  const v = ventureView(ventureId);
  if (!v?.active) throw E(400, '사업계획이 없습니다');
  if (!(minContribution > 0)) throw E(400, '개인 최소 참여금을 정해야 모집을 열 수 있습니다');
  if (!Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) <= Date.now()) throw E(400, '모집 기한을 미래 날짜로 정하세요');
  if (q.get("SELECT id FROM rounds WHERE venture_id=? AND status IN ('open','closing')", ventureId) || ['halted','closed'].includes(v.status)) throw E(409, '기존 모집의 진행 상태를 확인하세요.');
  setFunding(ventureId, { minContribution, deadline, feeRate, note: null, openedAt: now() });
  const id = uid('r_');
  q.run('INSERT INTO rounds(id,venture_id,kind,target,status,terms,created_at) VALUES(?,?,?,?,?,?,?)', id, ventureId, 'initial', v.active.target, 'open', J({ unitPrice: 1, minContribution, deadline, planVersion: v.planVersion }), now());
  setStatus(ventureId, 'funding', '모집 개시');
  return id;
}

export const unitsTotal = (ventureId) => sum(`SELECT sum(units) s FROM deposits WHERE venture_id=? AND status='confirmed'`, ventureId);

export function positions(ventureId) {
  const total = unitsTotal(ventureId);
  return q.all(`SELECT d.member_id, m.nickname, sum(d.amount) amount, sum(d.units) units, min(d.wallet) wallet FROM deposits d JOIN members m ON m.id=d.member_id WHERE d.venture_id=? AND d.status='confirmed' GROUP BY d.member_id`, ventureId)
    .map((r) => ({ memberId: r.member_id, nickname: r.nickname, amount: r.amount, units: r.units, wallet: r.wallet, share: total ? r.units / total : 0 }));
}

export function memberPosition(ventureId, memberId) {
  const deposits = q.all('SELECT * FROM deposits WHERE venture_id=? AND member_id=? ORDER BY created_at DESC', ventureId, memberId);
  const pos = positions(ventureId).find((p) => p.memberId === memberId) || { amount: 0, units: 0, share: 0 };
  const payouts = q.all('SELECT * FROM payouts WHERE venture_id=? AND member_id=? ORDER BY created_at DESC', ventureId, memberId).map((p) => ({ ...p, basis: P(p.basis) }));
  return { ...pos, deposits, payouts, consents: q.all('SELECT * FROM consents WHERE venture_id=? AND member_id=? ORDER BY created_at DESC', ventureId, memberId) };
}

function depositRoom(ventureId, target) {
  const committed = sum(`SELECT sum(amount) s FROM deposits WHERE venture_id=? AND
    (status='confirmed' OR (status='requested' AND tx_message IS NOT NULL))`, ventureId);
  return Math.max(0, target - committed);
}

export async function requestDeposit(member, ventureId, wallet, amount) {
  const v = ventureView(ventureId);
  if (!v) throw E(404, '사업 없음');
  if (['halted', 'closed'].includes(v.status)) throw E(409, '중단되었거나 종료된 사업에는 예치할 수 없습니다');
  const round = openRound(ventureId);
  if (!round) throw E(409, '지금은 모집 중이 아닙니다');
  const terms = P(round.terms, {});
  if (terms.deadline && new Date(terms.deadline) < new Date()) throw E(409, '모집 기한이 지났습니다');
  amount = Number(amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw E(400, '예치 금액을 양의 정수로 입력하세요');
  const remaining = round.target - sum("SELECT sum(amount) s FROM deposits WHERE venture_id=? AND status='confirmed'", ventureId);
  // 마지막 남은 금액이 최소 참여금보다 작으면 그 금액 전부는 받는다(그렇지 않으면 목표를 채울 수 없다)
  if (terms.minContribution && amount < terms.minContribution && amount !== remaining) throw E(400, `최소 참여금은 ${manwon(terms.minContribution)}입니다`);
  if (!q.get('SELECT 1 FROM wallets WHERE address=? AND member_id=?', wallet, member.id)) throw E(403, '내 계정에 연결된 지갑이 아닙니다');
  if (amount > remaining) throw E(400, `남은 모집액(${manwon(remaining)})보다 많이 예치할 수 없습니다`);
  const pending = q.all("SELECT * FROM deposits WHERE venture_id=? AND status='requested' AND tx_message IS NOT NULL", ventureId);
  const same = d => d.round_id === round.id && d.member_id === member.id && d.wallet === wallet && d.amount === amount;
  const checkAll = amount > depositRoom(ventureId, round.target);
  for (const d of pending.filter(d => checkAll || same(d))) {
    const result = await chain.inspectDepositRequest(d);
    if (result.state === 'expired') {
      q.run("UPDATE deposits SET status='failed', error='서명 요청이 만료되었거나 원장에서 거부되었습니다.' WHERE id=? AND status='requested'", d.id);
    } else if (result.state === 'confirmed') {
      await saveConfirmedDeposit(d, result.receipt);
      if (same(d)) throw E(409, '이 예치가 원장에서 확인됐습니다. 모집 현황을 새로고침하세요.');
    } else if (same(d)) {
      return result.built;
    }
  }
  const checkRoom = () => {
    if (amount > depositRoom(ventureId, round.target)) throw E(409, '다른 예치의 서명 대기 금액을 포함하면 남은 모집액을 초과합니다.');
  };
  checkRoom();
  const id = uid('d_');
  const built = await chain.buildDeposit(ventureId, wallet, amount, id);
  tx(() => {
    if (openRound(ventureId)?.id !== round.id || getVentureRaw(ventureId)?.planVersion !== v.planVersion ||
        (terms.deadline && new Date(terms.deadline) <= new Date())) throw E(409, '모집 조건이 바뀌었습니다. 다시 조회하세요.');
    if (q.get("SELECT 1 FROM deposits WHERE round_id=? AND member_id=? AND wallet=? AND amount=? AND status='requested' AND tx_message IS NOT NULL", round.id, member.id, wallet, amount))
      throw E(409, '같은 예치의 서명을 기다리고 있습니다. 다시 선택하면 해당 요청을 이어갈 수 있습니다.');
    checkRoom();
    q.run(`INSERT INTO deposits(id,venture_id,member_id,wallet,amount,status,plan_version,round_id,units,created_at,tx_message,last_valid_height,prepared_tx,request_genesis)
      VALUES(?,?,?,?,?,'requested',?,?,?,?,?,?,?,?)`, id, ventureId, member.id, wallet, amount, v.planVersion, round.id,
      amount / (terms.unitPrice || 1), now(), built.message, built.lastValidBlockHeight, built.tx, built.genesis);
  });
  emit('funding', { ventureId });
  return { depositId: id, ...built };
}

export async function submitDeposit(member, depositId, body) {
  const d = q.get('SELECT * FROM deposits WHERE id=?', depositId);
  if (!d || d.member_id !== member.id) throw E(404, '예치 요청을 찾을 수 없습니다');
  if (d.status === 'confirmed') return { status: 'confirmed', signature: d.signature, slot: q.get('SELECT slot FROM chain_txs WHERE signature=?', d.signature)?.slot };
  if (d.status !== 'requested' || !d.tx_message) throw E(409, '서명할 수 있는 예치 요청이 아닙니다');
  const round = q.get('SELECT status, terms FROM rounds WHERE id=?', d.round_id);
  if (!round || round.status !== 'open' || Date.parse(P(round.terms, {}).deadline) <= Date.now()) {
    const seen = await chain.inspectDepositRequest(d);
    if (seen.state === 'confirmed') return saveConfirmedDeposit(d, seen.receipt);
    throw E(409, '종료된 모집에는 새 거래를 제출할 수 없습니다.');
  }
  let r;
  try {
    const { txBase64, signatureBase64, signedTxBase64 } = body;
    r = await chain.submitDeposit(d.venture_id, { wallet: d.wallet, amount: d.amount, depositId, txBase64, signatureBase64, signedTxBase64, expectedMessage: d.tx_message, lastValidBlockHeight: d.last_valid_height });
  } catch (e) {
    q.run(`UPDATE deposits SET error=? WHERE id=? AND status='requested'`, e.message, depositId);
    emit('funding', { ventureId: d.venture_id });
    throw E(400, '예치 실패: ' + e.message);
  }
  return saveConfirmedDeposit(d, r);
}

async function saveConfirmedDeposit(d, r) {
  const saved = q.run(`UPDATE deposits SET status='confirmed', signature=?, confirmed_at=?, error=NULL WHERE id=? AND status='requested'`, r.signature, now(), d.id);
  if (saved.changes) {
    const member = q.get('SELECT nickname FROM members WHERE id=?', d.member_id);
    post({ ventureId: d.venture_id, authorName: 'AI', kind: 'system', body: `${member.nickname} 님이 ${manwon(d.amount)}을 예치했습니다(체인 확인 완료).` });
    await afterDeposit(d.venture_id);
    emit('funding', { ventureId: d.venture_id }); emit('venture', { ventureId: d.venture_id });
  }
  return { status: 'confirmed', ...r };
}

const filledHooks = [];
export const onRoundFilled = (fn) => filledHooks.push(fn);
async function afterDeposit(ventureId) {
  const st = await fundingState(ventureId, { withChain: false });
  const round = openRound(ventureId);
  if (round && st.raised >= round.target) {
    if (!q.run("UPDATE rounds SET status='filled', closed_at=? WHERE id=? AND status='open'", now(), round.id).changes) return;
    notify(ventureId, 'participants', '모집 목표 달성', `모집 목표 ${manwon(round.target)}을 채웠습니다.`, 'funding');
    for (const fn of filledHooks) await fn(ventureId, round);
  }
}

// ── 지출(조건부 집행) ───────────────────────────────────────────────────────
const spendRow = (r) => r && ({ id: r.id, ventureId: r.venture_id, title: r.title, budgetCode: r.budget_code, budgetLabel: CODE_LABEL[r.budget_code], payeeName: r.payee_name, payeeWallet: r.payee_wallet, amount: r.amount, status: r.status,
  conditions: P(r.conditions, []), proposalId: r.proposal_id, evidence: P(r.evidence, []), signature: r.signature, error: r.error, createdAt: r.created_at, executedAt: r.executed_at, explorer: r.signature ? chain.explorerUrl(r.signature) : null });

export const payees = (ventureId) => kvGet(`payees.${ventureId}`, []);
export function approvePayee(ventureId, payee, by) { const list = payees(ventureId).filter((p) => p.wallet !== payee.wallet); kvSet(`payees.${ventureId}`, [...list, { ...payee, approvedBy: by, approvedAt: now() }]); }

export const BIG_SPEND = 5_000_000; // 이 금액 이상이거나 보증금·공사 대금은 의결이 필요

export function createSpend({ ventureId, title, budgetCode, payeeName, payeeWallet = null, amount, proposalId = null, workItemId = null, evidence = [], needsVote = null }) {
  if (!CODE_LABEL[budgetCode]) throw E(400, '알 수 없는 예산 항목');
  const id = uid('s_');
  const requireVote = needsVote ?? (amount >= BIG_SPEND || ['deposit', 'interior', 'reserve'].includes(budgetCode));
  const conditions = [{ type: 'budget' }, { type: 'payee' }, { type: 'field_check' }, ...(SETUP_CODES.includes(budgetCode) && budgetCode !== 'opening' ? [{ type: 'site_confirmed' }] : []), ...(requireVote ? [{ type: 'proposal', proposalId }] : []), ...(workItemId ? [{ type: 'inspection', workItemId }] : [])];
  q.run(`INSERT INTO spends(id,venture_id,title,budget_code,payee_name,payee_wallet,amount,status,conditions,proposal_id,evidence,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, ventureId, title, budgetCode, payeeName, payeeWallet, Math.round(amount), 'conditions_pending', J(conditions), proposalId, J(evidence), now());
  emit('funding', { ventureId });
  return getSpend(id);
}
export function linkSpendProposal(spendId, proposalId) {
  const s = getSpendRaw(spendId);
  if (!s) throw E(404, '지출 없음');
  if (!q.get('SELECT 1 FROM proposals WHERE id=? AND venture_id=?', proposalId, s.venture_id)) throw E(409, '이 사업의 지출 의결안을 확인해 주세요.');
  const conds = P(s.conditions, []).map((c) => (c.type === 'proposal' ? { ...c, proposalId } : c));
  q.run('UPDATE spends SET proposal_id=?, conditions=? WHERE id=?', proposalId, J(conds), spendId);
}
const getSpendRaw = (id) => q.get('SELECT * FROM spends WHERE id=?', id);

export function checkSpend(spendId) {
  const s = spendRow(getSpendRaw(spendId));
  if (!s) return null;
  const v = ventureView(s.ventureId);
  const b = budgetOf(v);
  const usedCode = sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND budget_code=? AND status IN ('approved','requested','confirmed') AND id<>?`, s.ventureId, s.budgetCode, s.id);
  const fc = v.plan.fieldCheck;
  if (['interior','reserve'].includes(s.budgetCode) && s.conditions.some(c=>c.type==='inspection')) {
    const contract=kvGet('construction.'+s.ventureId);
    s.conditions.push({type:'vendor_contract',wallet:contract?.vendor?.wallet});
  }
  const out = s.conditions.map((c) => {
    if (c.type==='vendor_contract') return {...c,label:'시공 업체 선정',met:!!c.wallet && c.wallet===s.payeeWallet};
    if (c.type === 'budget') { const left = (b.codes[s.budgetCode] || 0) - usedCode; return { ...c, label: `승인 예산 범위(${CODE_LABEL[s.budgetCode]} 잔여 ${manwon(left)})`, met: s.amount <= left }; }
    if (c.type === 'payee') { const ok = !!s.payeeWallet && payees(s.ventureId).some((p) => p.wallet === s.payeeWallet); return { ...c, label: '승인된 수취인', met: ok, detail: ok ? s.payeeName : '수취인 지갑이 승인 목록에 없음' }; }
    if (c.type === 'field_check') return { ...c, label: '현장 확인 통과', met: fc?.status === 'passed', detail: fc ? `현장 확인 ${fc.status === 'passed' ? '통과' : fc.status === 'failed' ? '실패' : '진행 중'}` : '현장 확인 전' };
    if (c.type === 'site_confirmed') return { ...c, label: '부지 확정 의결', met: !!v.plan.siteConfirmed };
    if (c.type === 'proposal') { const p = c.proposalId && q.get('SELECT status, title FROM proposals WHERE id=? AND venture_id=?', c.proposalId, s.ventureId); return { ...c, label: '참여자 의결 가결', met: p?.status === 'passed', detail: p ? `${p.title} — ${p.status}` : '안건 미상정' }; }
    if (c.type === 'inspection') { const w = q.get('SELECT title, result FROM work_items WHERE id=? AND venture_id=?', c.workItemId, s.ventureId); return { ...c, label: '검수 통과', met: P(w?.result)?.inspection === 'passed', detail: w?.title }; }
    return { ...c, met: false };
  });
  return { ...s, conditions: out, executable: out.every((c) => c.met) && ['conditions_pending', 'approved', 'failed'].includes(s.status) };
}
export const getSpend = (id) => checkSpend(id);
export const listSpends = (ventureId) => q.all('SELECT id FROM spends WHERE venture_id=? ORDER BY created_at DESC', ventureId).map((r) => checkSpend(r.id));

/** 조건을 모두 충족한 지출만 체인에서 집행한다 */
export async function executeSpend(spendId, by = 'AI') {
  const s = checkSpend(spendId);
  if (!s) throw E(404, '지출 없음');
  if (s.status === 'confirmed') throw E(409, '이미 집행된 지출입니다');
  if (['rejected','cancelled'].includes(s.status) || !(s.amount > 0)) throw E(409, '취소된 지출입니다.');
  const hasSigned=!!(q.get("SELECT 1 FROM outgoing_transfers WHERE venture_id=? AND kind='spend' AND ref_id=?",s.ventureId,spendId)
    || q.get("SELECT 1 FROM chain_txs WHERE venture_id=? AND kind='spend' AND ref_id=? AND status='confirmed'",s.ventureId,spendId));
  if (!hasSigned) {
    const unmet=s.conditions.filter(c=>!c.met);
    if (unmet.length) throw E(409,'집행 조건 미충족: '+unmet.map(c=>c.label).join(', '));
    if (['halted','closed'].includes(getVentureRaw(s.ventureId).status)) throw E(409,'중단된 사업은 집행할 수 없습니다');
  }
  q.run("UPDATE spends SET status='requested' WHERE id=? AND status<>'confirmed'",spendId);
  emit('funding',{ventureId:s.ventureId});
  try {
    let r;
    if (hasSigned) {
      const saved=q.get('SELECT contract_hash AS h,inspection_hash AS i FROM payment_proofs WHERE spend_id=?',spendId);
      r=await chain.resumeSignedSpend(s.ventureId,s.payeeWallet,s.amount,spendId,saved || {});
    } else {
      const proof=paymentEvidence(s);
      if (proof) await registerContract(s.ventureId);
      r=await chain.payOut(s.ventureId,s.payeeWallet,s.amount,'spend',spendId,proof || {});
    }
    tx(() => {
      if (!q.run("UPDATE spends SET status='confirmed', signature=?, executed_at=?, error=NULL WHERE id=? AND status<>'confirmed'", r.signature, now(), spendId).changes) return;
    q.run(`INSERT INTO ledger(id,venture_id,date,kind,category,memo,amount,cash_status,ref,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`, uid('l_'), s.ventureId, now().slice(0, 10), SETUP_CODES.includes(s.budgetCode) ? 'capex' : s.budgetCode === 'wage' ? 'wage' : s.budgetCode === 'rent' ? 'rent' : s.budgetCode === 'ad' ? 'ad' : s.budgetCode === 'utility' ? 'utility' : s.budgetCode === 'restock' ? 'cogs' : 'other', s.budgetCode, s.title, -s.amount, 'settled', spendId, now());
    const lines = s.budgetCode === 'restock' && kvGet(`reorder.${spendId}`);
    if (lines && !kvGet(`received.${spendId}`)) {
      for (const line of lines) q.run('UPDATE inventory SET qty=qty+?, updated_at=? WHERE venture_id=? AND sku=?', line.qty, now(), s.ventureId, line.sku);
      kvSet(`received.${spendId}`, now());
    }
    post({ ventureId: s.ventureId, authorName: 'AI', kind: 'spend', body: `지출 집행: ${s.title} — ${s.payeeName}에게 ${manwon(s.amount)} (${CODE_LABEL[s.budgetCode]})`, meta: { spendId, signature: r.signature } });
    });
    emit('funding', { ventureId: s.ventureId });
    return checkSpend(spendId);
  } catch (e) {
    // 서명한 이체가 있을 때만 '처리 중'으로 둔다. 서명 전에 실패한 지출(예: 금고 잔액 부족)은 실패로 표시해
    // 사업 중단·환급을 막지 않게 한다. 검수 증빙이 있는 실패 지출은 resumeRefunds 가 다시 시도한다.
    const intent=q.get("SELECT 1 FROM outgoing_transfers WHERE venture_id=? AND kind='spend' AND ref_id=?",s.ventureId,spendId);
    q.run("UPDATE spends SET status=?, error=? WHERE id=? AND status<>'confirmed'",intent?'requested':'failed',e.message,spendId);
    emit('funding', { ventureId: s.ventureId });
    throw E(500, '집행 실패: ' + e.message);
  }
}

// ── 환급·반환·분배 공통 ─────────────────────────────────────────────────────
function queueBatch(ventureId, kind, items, basisOf, batch) {
  for (const it of items) {
    if (!(it.amount > 0)) continue;
    q.run(`INSERT INTO payouts(id,venture_id,kind,member_id,wallet,amount,basis,status,batch_id,created_at)
      VALUES(?,?,?,?,?,?,?,'pending',?,?)`, uid('o_'), ventureId, kind, it.memberId, it.wallet, it.amount, J(basisOf(it)), batch, now());
  }
}
async function completeBatch(batch) {
  const list = () => q.all('SELECT * FROM payouts WHERE batch_id=?', batch);
  await Promise.all(list().filter(p => p.status !== 'paid').map(p => settlePayout(p.id)));
  return { batch, payouts:list() };
}
export async function settlePayout(id) {
  const p = q.get('SELECT * FROM payouts WHERE id=?', id);
  if (!p || p.status === 'paid') return p;
  try {
    const r = await chain.payOut(p.venture_id, p.wallet, p.amount, p.kind, id);
    tx(() => {
      q.run("UPDATE payouts SET status='paid', signature=?, paid_at=?, error=NULL WHERE id=? AND status<>'paid'", r.signature, now(), id);
      const dep = P(p.basis)?.depositId;
      if (dep && ['refund','withdrawal'].includes(p.kind))
        q.run('UPDATE deposits SET status=? WHERE id=? AND venture_id=?', p.kind === 'refund' ? 'refunded' : 'withdrawn', dep, p.venture_id);
    });
  } catch (e) { q.run("UPDATE payouts SET status='failed', error=? WHERE id=? AND status<>'paid'", e.message, id); }
  emit('funding', { ventureId:p.venture_id });
  return q.get('SELECT * FROM payouts WHERE id=?', id);
}
export const listPayouts = (ventureId) => q.all('SELECT p.*, m.nickname FROM payouts p LEFT JOIN members m ON m.id=p.member_id WHERE p.venture_id=? ORDER BY p.created_at DESC', ventureId).map((p) => ({ ...p, basis: P(p.basis), explorer: p.signature ? chain.explorerUrl(p.signature) : null }));

/** 현장 전제 실패 등으로 사업 중단 → 미집행이면 전액, 일부 집행했으면 남은 금액을 비율대로 반환 */
export async function haltAndRefund(ventureId, { reason, evidence = [] }) {
  const previous = haltInfo(ventureId);
  if (previous) {
    const batch = previous.batch || q.get("SELECT batch_id FROM payouts WHERE venture_id=? AND kind='refund' LIMIT 1", ventureId)?.batch_id;
    return { ...previous, payouts:batch ? (await completeBatch(batch)).payouts : [] };
  }
  const st = await fundingState(ventureId, {withChain:false});
  let vault = null;
  if (q.get("SELECT 1 FROM spends WHERE venture_id=? AND status='requested'",ventureId))
    throw E(409,'처리 중인 지출의 거래를 확인한 후 환급액을 정합니다.');
  if (st.spent || st.committed) {
    vault = (await fundingState(ventureId)).vault;
    if (vault == null) throw E(503, '금고 잔액 확인 후 환급액을 계산할 수 있습니다.');
  }
  const halt = tx(() => {
    const existing = haltInfo(ventureId);
    if (existing) return existing;
    const obligations = sum("SELECT sum(amount) s FROM spends WHERE venture_id=? AND status IN ('approved','requested')", ventureId);
    const spent = sum("SELECT sum(amount) s FROM spends WHERE venture_id=? AND status='confirmed'", ventureId);
    if (spent !== st.spent || obligations !== st.committed) throw E(409, '집행 내역이 바뀌었습니다. 환급액을 다시 확인하세요.');
    const deps = q.all("SELECT * FROM deposits WHERE venture_id=? AND status='confirmed' ORDER BY rowid", ventureId);
    const total = deps.reduce((s,d) => s+d.amount, 0), full = !spent && !obligations;
    const pool = full ? total : Math.min(total, Math.max(0, vault-obligations-owedPayouts(ventureId)));
    let left = pool;
    const items = deps.map((d,i) => {
      const amount = full ? d.amount : i === deps.length-1 ? left : Math.floor(pool*d.amount/total);
      left -= amount;
      return {memberId:d.member_id,wallet:d.wallet,amount,deposit:d};
    });
    const batch = uid('b_');
    const info = {at:now(), reason, evidence, spent, obligations, fullRefund:full, refundTotal:pool, batch,
      note:full ? '미집행 예치금 전액을 반환합니다.' : '집행액과 지급 의무를 제외한 원금을 참여 비율대로 반환합니다.'};
    kvSet('halt.'+ventureId,info);
    setStatus(ventureId,'halted',reason);
    q.run("UPDATE rounds SET status='cancelled',closed_at=? WHERE venture_id=? AND status IN ('open','closing')", now(),ventureId);
    q.run("UPDATE spends SET status='rejected',error='사업 중단' WHERE venture_id=? AND status='conditions_pending'",ventureId);
    queueBatch(ventureId,'refund',items,it=>({reason,depositId:it.deposit.id,deposited:it.deposit.amount,full}),batch);
    post({ventureId,authorName:'AI',kind:'halt',body:'사업 중단 · '+reason+'. '+info.note});
    notify(ventureId,'participants','사업 중단 및 환급',reason+' · '+manwon(pool),'halt');
    return info;
  });
  const result = await completeBatch(halt.batch);
  emit('venture', {ventureId});
  return {...halt,payouts:result.payouts};
}

// Stop new signatures, then reconcile previously issued requests before deciding the round.
export async function sweepFundingDeadlines() {
  const rounds = q.all("SELECT * FROM rounds WHERE kind='initial' AND status IN ('open','closing')");
  // 한 사업의 오류가 다른 사업의 마감 처리를 막지 않게 사업마다 따로 처리한다
  for (const round of rounds.filter(r => Date.parse(P(r.terms, {}).deadline) <= Date.now())) {
    try { await closeInitialRound(round); } catch (e) { console.error('[funding] 모집 마감 처리 실패', round.venture_id, e.message); }
  }
}
async function closeInitialRound(round) {
  q.run("UPDATE rounds SET status='closing' WHERE id=? AND status='open'", round.id);
  let pending = false;
  for (const d of q.all("SELECT * FROM deposits WHERE venture_id=? AND (round_id=? OR round_id IS NULL) AND status='requested'",round.venture_id, round.id)) {
    if (!d.tx_message && !d.prepared_tx && !d.signature) {
      q.run("UPDATE deposits SET status='failed',error='모집 마감' WHERE id=? AND status='requested'",d.id);
      continue;
    }
    try {
      const seen = await chain.inspectDepositRequest(d);
      if (seen.state === 'confirmed') await saveConfirmedDeposit(d,seen.receipt);
      else if (seen.state === 'expired') q.run("UPDATE deposits SET status='failed',error='서명 기한 만료' WHERE id=? AND status='requested'",d.id);
      else pending = true;
    } catch { pending = true; }
  }
  if (pending || q.get('SELECT status FROM rounds WHERE id=?',round.id)?.status !== 'closing') return;
  const st = await fundingState(round.venture_id,{withChain:false});
  if (!st) throw new Error('사업계획이 없어 모집 결과를 정할 수 없습니다');
  if (st.raised >= round.target) {
    if (q.run("UPDATE rounds SET status='filled',closed_at=? WHERE id=? AND status='closing'",now(),round.id).changes) {
      notify(round.venture_id,'participants','모집 목표 달성',manwon(st.raised),'funding');
      for (const fn of filledHooks) await fn(round.venture_id,round);
    }
  } else await haltAndRefund(round.venture_id,{reason:'최초 모집 기한 내 목표 금액 미달'});
}
export async function resumeRefunds() {
  for (const s of q.all("SELECT id FROM spends WHERE status='requested' OR (status='failed' AND id IN (SELECT spend_id FROM payment_proofs))")) {
    try { await executeSpend(s.id); } catch { /* the spend retains its receipt or reason */ }
  }
  for (const p of q.all("SELECT id FROM payouts WHERE status IN ('pending','failed') AND kind IN ('refund','withdrawal','surplus_return')"))
    await settlePayout(p.id);
  for (const row of q.all("SELECT key,value FROM kv WHERE key LIKE 'openingPending.%'")) {
    const id=row.key.slice('openingPending.'.length);
    if (!openingInfo(id)) await finishOpening(id, P(row.value));
  }
}
export const haltInfo = (ventureId) => kvGet(`halt.${ventureId}`, null);

/** 개업 정산: 실제 설립비 확정 → 필요 이상으로 남은 자본을 참여 비율대로 반환(영업 수익과 구분) */
export async function openingSettlement(ventureId, { execute = false } = {}) {
  const v = ventureView(ventureId);
  const st = await fundingState(ventureId);
  const b = budgetOf(v);
  const paidBy = (codes) => sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND status='confirmed' AND budget_code IN (${codes.map(() => '?').join(',')})`, ventureId, ...codes);
  const actualSetup = paidBy(SETUP_CODES);
  const paidOpex = paidBy(OPEX_CODES);
  const paidTotal = st.spent;
  // 조건(의결·검수)을 기다리는 설립비·예비비 지출도 개업 뒤에 나갈 돈이므로 반환액에서 뺀다
  const awaitingSetup = sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND status='conditions_pending' AND budget_code IN (${[...SETUP_CODES, 'reserve'].map(() => '?').join(',')})`, ventureId, ...SETUP_CODES, 'reserve');
  const unpaidCommitted = st.committed + awaitingSetup + owedPayouts(ventureId);
  // 초기 운영자금은 계획 금액에서 이미 지급한 운영비를 뺀 만큼만 남긴다(같은 돈을 두 번 빼지 않는다)
  const opexStillNeeded = Math.max(0, b.opex - paidOpex);
  if (execute && openingInfo(ventureId)) return openingInfo(ventureId);
  const pending = kvGet('openingPending.'+ventureId);
  if (execute && pending) return finishOpening(ventureId,pending);
  if (st.vault == null) throw E(503, '금고 잔액을 확인한 뒤 개업 정산을 다시 시도하세요.');
  const vault = st.vault;
  const surplus = Math.max(0, vault - unpaidCommitted - opexStillNeeded);
  const pos = positions(ventureId);
  let left = surplus;
  const shares = pos.map((p, i) => { const amt = i === pos.length - 1 ? left : Math.floor(surplus * p.share); left -= amt; return { memberId: p.memberId, nickname: p.nickname, wallet: p.wallet, share: p.share, amount: amt }; });
  const calc = { at: now(), planned: { setup: b.setup, opex: b.opex, reserve: b.reserve, target: b.target }, raised: st.raised, actualSetup, paidOpex, paidTotal, unpaidCommitted, opexStillNeeded, vault, surplus,
    formula: '반환 가능 초과 자본 = 에스크로 잔액 − 지급 예정 비용(집행 중·조건 대기 설립비·미지급 반환) − 아직 필요한 초기 운영자금(계획 운영자금 − 이미 지급한 운영비)', shares };
  if (!execute) return calc;
  const staged = tx(() => {
    const prior = kvGet('openingPending.'+ventureId);
    if (prior) return prior;
    const batch = uid('b_');
    queueBatch(ventureId,'surplus_return',shares,it=>({share:it.share,surplus,reason:'개업 후 초과 자본 반환'}),batch);
    const saved = {calc,batch};
    kvSet('openingPending.'+ventureId,saved);
    return saved;
  });
  return finishOpening(ventureId,staged);
}
async function finishOpening(ventureId, {calc,batch}) {
  const {payouts} = await completeBatch(batch);
  if (payouts.some(p=>p.status!=='paid')) throw E(503,'초과 자본 반환 확인을 기다립니다. 같은 정산을 이어서 처리할 수 있습니다.');
  return tx(() => {
    const existing = openingInfo(ventureId);
    if (existing) return existing;
    kvSet('opening.'+ventureId,calc);
    q.run('DELETE FROM kv WHERE key=?','openingPending.'+ventureId);
    if (calc.surplus) {
      post({ventureId,authorName:'AI',kind:'settlement',body:'개업 정산 · 초과 자본 '+manwon(calc.surplus)+' 반환 완료'});
      notify(ventureId,'participants','초과 자본 반환',manwon(calc.surplus),'settlement');
    }
    return calc;
  });
}
export const openingInfo = (ventureId) => kvGet(`opening.${ventureId}`, null);

/** 분배 가능 현금: 확정 입금된 영업 현금에서만. 미입금 매출·지급 예정 비용·운영 여유자금은 뺀다 */
export async function distributable(ventureId) {
  const st = await fundingState(ventureId);
  const policy = kvGet(`distpolicy.${ventureId}`, { floatDays: 30, ratio: 1, note: '기본 정책(의결로 변경 가능): 30일치 고정비를 남기고 분배' });
  const l = (where) => sum(`SELECT sum(amount) s FROM ledger WHERE venture_id=? AND ${where}`, ventureId);
  const revenueSettled = l(`kind='revenue' AND cash_status='settled'`);
  const revenueReceivable = l(`kind='revenue' AND cash_status='receivable'`);
  const opCostsPaid = -sum("SELECT sum(amount) s FROM ledger WHERE venture_id=? AND kind IN ('cogs','rent','wage','utility','ad','other') AND cash_status='settled' AND date >= coalesce((SELECT min(date) FROM ledger WHERE venture_id=? AND kind='revenue'),'9999')",ventureId,ventureId);
  const payables = -l(`cash_status='payable'`) + st.committed;
  const v = ventureView(ventureId);
  const alt = v.plan.alternatives.find((a) => a.id === v.active.alternativeId);
  const float = Math.round((alt.calc.fixed / 30) * policy.floatDays);
  const cashProfit = revenueSettled - opCostsPaid;
  const cashFree = (st.vault ?? 0) - payables - float;
  const amount = Math.max(0, Math.floor(Math.min(cashFree, cashProfit - st.distributed) * policy.ratio));
  return { policy, vault: st.vault, revenueSettled, revenueReceivable, opCostsPaid, payables, float, cashProfit, alreadyDistributed: st.distributed, cashFree, amount,
    formula: '분배 가능 현금 = min(에스크로 잔액 − 지급 예정 비용 − 운영 여유자금, 확정 입금 매출 − 지급한 운영비 − 이미 분배한 금액)' };
}
export async function distribute(ventureId) {
  const key='distributionPending.'+ventureId;
  let pending=kvGet(key);
  if (!pending) {
    const d=await distributable(ventureId);
    pending=tx(()=>{
      const existing=kvGet(key);
      if (existing) return existing;
      const paid=sum("SELECT sum(amount) s FROM payouts WHERE venture_id=? AND kind='distribution' AND status='paid'",ventureId);
      if (paid!==d.alreadyDistributed || !d.amount) throw E(409,'분배 가능 금액을 다시 확인하세요.');
      const people=positions(ventureId);
      if (!people.length) throw E(409,'분배할 참여자가 없습니다.');
      let left=d.amount;
      const items=people.map((p,i)=>{
        const amount=i===people.length-1?left:Math.floor(d.amount*p.share);left-=amount;return {...p,amount};
      });
      const batch=uid('b_');
      queueBatch(ventureId,'distribution',items,it=>({share:it.share,pool:d.amount,basis:d.formula,date:now().slice(0,10)}),batch);
      const value={d,batch};kvSet(key,value);return value;
    });
  }
  const {payouts}=await completeBatch(pending.batch);
  if (payouts.some(p=>p.status!=='paid')) throw E(503,'지급을 확인하고 있습니다. 같은 분배를 다시 열 수 있습니다.');
  tx(()=>{
    if (kvGet(key)?.batch!==pending.batch) return;
    q.run('DELETE FROM kv WHERE key=?',key);
    post({ventureId,authorName:'AI',kind:'settlement',body:'분배 가능 현금 '+manwon(pending.d.amount)+'을 참여 비율대로 지급했습니다.'});
  });
  return {...pending.d,payouts};
}

// ── 계획 변경과 재동의·철회 ─────────────────────────────────────────────────
export function startPlanChange(ventureId, { reason, before, after, proposalId = null, hours = 72 }) {
  const id = uid('pc_');
  const deadline = new Date(Date.now() + hours * 3600e3).toISOString();
  q.run('INSERT INTO plan_changes(id,venture_id,reason,before,after,status,proposal_id,deadline,created_at) VALUES(?,?,?,?,?,?,?,?,?)', id, ventureId, reason, J(before), J(after), 'consent_open', proposalId, deadline, now());
  for (const p of positions(ventureId)) q.run('INSERT INTO consents(id,venture_id,change_id,member_id,decision,amount,created_at) VALUES(?,?,?,?,?,?,?)', uid('k_'), ventureId, id, p.memberId, 'pending', p.amount, now());
  post({ ventureId, authorName: 'AI', kind: 'change', body: `핵심 조건 변경: ${reason}. 모집 목표 ${manwon(before.target)} → ${manwon(after.target)}. 참여자는 ${new Date(deadline).toLocaleString('ko-KR')}까지 재동의하거나 철회할 수 있습니다.`, meta: { changeId: id } });
  notify(ventureId, 'participants', '사업 조건 변경 — 재동의 필요', reason, 'change');
  return id;
}
export const planChanges = (ventureId) => q.all('SELECT * FROM plan_changes WHERE venture_id=? ORDER BY created_at DESC', ventureId).map((c) => ({ ...c, before: P(c.before), after: P(c.after),
  consents: q.all('SELECT k.*, m.nickname FROM consents k JOIN members m ON m.id=k.member_id WHERE k.change_id=?', c.id) }));

export async function decideConsent(member, changeId, decision) {
  const c = q.get('SELECT * FROM plan_changes WHERE id=?', changeId);
  const k = q.get('SELECT * FROM consents WHERE change_id=? AND member_id=?', changeId, member.id);
  if (!c || !k) throw E(404, '재동의 대상이 아닙니다');
  if (c.status !== 'consent_open' || k.decision !== 'pending') throw E(409, '이미 결정했거나 기간이 끝났습니다');
  if (!['agree', 'withdraw'].includes(decision)) throw E(400, '결정 값이 올바르지 않습니다');
  const batch=tx(()=>{
    q.run('UPDATE consents SET decision=?, decided_at=? WHERE id=?',decision,now(),k.id);
    if (decision!=='withdraw') return null;
    const deps=q.all("SELECT * FROM deposits WHERE venture_id=? AND member_id=? AND status='confirmed'",c.venture_id,member.id);
    const batch=uid('b_');
    queueBatch(c.venture_id,'withdrawal',deps.map(d=>({memberId:member.id,wallet:d.wallet,amount:d.amount,deposit:d})),
      it=>({changeId,reason:c.reason,depositId:it.deposit.id}),batch);
    for(const d of deps) q.run("UPDATE deposits SET status='withdraw_pending' WHERE id=?",d.id);
    post({ventureId:c.venture_id,authorName:'AI',kind:'change',body:member.nickname+' 님의 철회를 접수했습니다.'});
    return batch;
  });
  const payouts=batch?(await completeBatch(batch)).payouts:null;
  await finishPlanChangeIfDone(changeId);
  emit('funding', { ventureId: c.venture_id }); emit('venture', { ventureId: c.venture_id });
  return { decision, payouts };
}

async function finishPlanChangeIfDone(changeId) {
  const c = q.get('SELECT * FROM plan_changes WHERE id=?', changeId);
  const pend = q.get(`SELECT count(*) n FROM consents WHERE change_id=? AND decision='pending'`, changeId).n;
  if (c.status !== 'consent_open' || (pend > 0 && new Date(c.deadline) > new Date())) return;
  // 기한까지 응답하지 않은 참여자는 동의하지 않은 것으로 보지 않고 "미응답"으로 남긴다 → 운영자가 연락·연장
  q.run(`UPDATE plan_changes SET status=? WHERE id=?`, pend > 0 ? 'consent_expired' : 'applied', changeId);
  const st = await fundingState(c.venture_id, { withChain: false });
  const after = P(c.after);
  // 새 목표에 못 미치면 부족분만큼 모집을 다시 연다(철회 금액은 이미 raised 에서 빠져 있다)
  const v = getVentureRaw(c.venture_id);
  if (st.raised < after.target && !openRound(c.venture_id)) {
    q.run('INSERT INTO rounds(id,venture_id,kind,target,status,terms,proposal_id,created_at) VALUES(?,?,?,?,?,?,?,?)', uid('r_'), c.venture_id, 'top_up', after.target, 'open', J({ unitPrice: 1, minContribution: v.funding?.minContribution || 0, deadline: new Date(Date.now() + 14 * 86400e3).toISOString(), planVersion: v.planVersion, reason: c.reason }), c.proposal_id, now());
    post({ ventureId: c.venture_id, authorName: 'AI', kind: 'funding', body: `변경된 목표 ${manwon(after.target)} 대비 ${manwon(after.target - st.raised)}이 부족해 추가 참여를 받습니다.` });
  }
}
export async function sweepPlanChanges() { for (const c of q.all(`SELECT id FROM plan_changes WHERE status='consent_open' AND deadline < ?`, now())) await finishPlanChangeIfDone(c.id); }

/** 운영 중 추가 모집(기존 참여자 의결로 조건이 승인된 뒤 연다) */
export function openAdditionalRound(ventureId, { amount, unitPrice, purpose, minContribution, deadlineDays = 21, proposalId }) {
  if (openRound(ventureId)) throw E(409, '이미 열린 모집이 있습니다');
  const st = { raised: sum(`SELECT sum(amount) s FROM deposits WHERE venture_id=? AND status='confirmed'`, ventureId) };
  const id = uid('r_');
  q.run('INSERT INTO rounds(id,venture_id,kind,target,status,terms,proposal_id,created_at) VALUES(?,?,?,?,?,?,?,?)', id, ventureId, 'additional', st.raised + amount, 'open',
    J({ unitPrice, minContribution: minContribution || 0, deadline: new Date(Date.now() + deadlineDays * 86400e3).toISOString(), purpose, amount, unitsBefore: unitsTotal(ventureId) }), proposalId, now());
  return id;
}
/** 추가 모집이 기존 참여자 비율에 주는 영향(의결 전에 보여준다) */
export function dilutionPreview(ventureId, amount, unitPrice) {
  const before = positions(ventureId); const total = unitsTotal(ventureId); const newUnits = amount / unitPrice;
  return { amount, unitPrice, newUnits, totalBefore: total, totalAfter: total + newUnits, newHoldersShare: newUnits / (total + newUnits),
    members: before.map((p) => ({ nickname: p.nickname, memberId: p.memberId, before: p.share, after: p.units / (total + newUnits) })) };
}
