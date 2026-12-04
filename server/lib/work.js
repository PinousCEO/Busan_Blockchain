// 현실 실행 업무: 현장 확인 · 부지 확정 · 공사 · 채용 · 광고
// AI가 업무를 만들고 담당자(현장 담당·업체·매니저·채용 담당)에게 배정한다. 사람이 올린 확인 결과가 다음 단계의 조건이 된다.
import { q, now, J, P, uid, kvGet, kvSet } from '../db.js';
import { emit, runTask } from '../tasks.js';
import { ask } from '../ai/provider.js';
import { HOUSE_RULES } from '../ai/rules.js';
import { ventureView, getVentureRaw, setStatus, patchPlan } from './ventures.js';
import { getListing, applyFieldData } from './listings.js';
import * as F from './funding.js';
import * as G from './gov.js';
import { assignStaff } from '../auth.js';
import { interiorQuote } from './planning.js';
import { manwon } from '../../shared/model.js';
import { archetype } from '../../shared/catalog.js';

const E = (status, message) => Object.assign(new Error(message), { status });
const wRow = (r) => r && ({ id: r.id, ventureId: r.venture_id, kind: r.kind, title: r.title, detail: r.detail, assigneeRole: r.assignee_role, assignee: r.assignee, status: r.status, dueAt: r.due_at, checklist: P(r.checklist, []), result: P(r.result), proposalId: r.proposal_id, phase: r.phase, sort: r.sort, createdAt: r.created_at, updatedAt: r.updated_at });
const rRow = (r) => ({ id: r.id, ventureId: r.venture_id, workItemId: r.work_item_id, kind: r.kind, author: r.author, authorRole: r.author_role, body: r.body, data: P(r.data), photos: P(r.photos, []), takenAt: r.taken_at, createdAt: r.created_at });

export function createWork({ ventureId, kind, title, detail = '', assigneeRole, dueAt = null, checklist = [], phase = null, proposalId = null, sort = 0 }) {
  const id = uid('w_');
  q.run(`INSERT INTO work_items(id,venture_id,kind,title,detail,assignee_role,status,due_at,checklist,proposal_id,phase,sort,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ventureId, kind, title, detail, assigneeRole, 'assigned', dueAt, J(checklist), proposalId, phase, sort, now(), now());
  emit('work', { ventureId });
  return getWork(id);
}
export const getWork = (id) => wRow(q.get('SELECT * FROM work_items WHERE id=?', id));
export const listWork = (ventureId, kind = null) => q.all(`SELECT * FROM work_items WHERE venture_id=? ${kind ? 'AND kind=?' : ''} ORDER BY sort, created_at`, ...(kind ? [ventureId, kind] : [ventureId])).map(wRow);
export function updateWork(id, patch) {
  const w = getWork(id); if (!w) throw E(404, '업무 없음');
  const n = { ...w, ...patch };
  q.run('UPDATE work_items SET status=?, assignee=?, due_at=?, result=?, detail=?, updated_at=? WHERE id=?', n.status, n.assignee || null, n.dueAt || null, J(n.result ?? null), n.detail, now(), id);
  emit('work', { ventureId: w.ventureId });
  return getWork(id);
}
export function addReport({ ventureId, workItemId = null, kind, author, authorRole, body = '', data = null, photos = [], takenAt = null }) {
  const id = uid('rp_');
  q.run('INSERT INTO reports(id,venture_id,work_item_id,kind,author,author_role,body,data,photos,taken_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, ventureId, workItemId, kind, author, authorRole, body, J(data), J(photos), takenAt || now(), now());
  emit('work', { ventureId });
  return id;
}
export const listReports = (ventureId, kind = null) => q.all(`SELECT * FROM reports WHERE venture_id=? ${kind ? 'AND kind=?' : ''} ORDER BY coalesce(taken_at, created_at) DESC`, ...(kind ? [ventureId, kind] : [ventureId])).map(rRow);

async function aiJson(spec, system, prompt, effort = 'medium') {
  return runTask(spec, async () => { const r = await ask({ system: system + HOUSE_RULES, prompt, json: true, effort }); return { result: { summary: spec.summary?.(r.data) || '작성 완료', model: r.model }, data: r.data, model: r.model }; });
}
const ctx = (v) => { const alt = v.plan.alternatives.find((a) => a.id === v.active.alternativeId); const concept = alt.concepts.find((c) => c.id === alt.conceptId);
  return { alt, concept, brief: { 사업: v.name, 위치: v.listing.address, 사업유형: alt.typeName, 사업안: alt.name, 운영: alt.operations, 고객: alt.targetCustomers, 시간대: alt.timeBands, 면적: `${alt.assumptions.areaM2}㎡`, 인력계획: alt.assumptions.staff, 예산: F.budgetOf(v).codes, 인테리어가안: concept ? { 이름: concept.name, 분위기: concept.mood, 자재: concept.materials, 간판: concept.signage } : null } }; };

// ── 현장 확인 ───────────────────────────────────────────────────────────────
export const FIELD_ITEMS = [
  { key: 'exists', label: '해당 상가가 실제로 존재하는가', core: true }, { key: 'vacant', label: '현재 비어 있거나 사용 가능한가', core: true }, { key: 'leasable', label: '계약 가능한 상태인가', core: true },
  { key: 'area', label: '면적과 시설 상태가 계획과 맞는가' }, { key: 'terms', label: '임대료·보증금·계약 조건이 예상과 맞는가' }, { key: 'feasible', label: '사업에 필요한 설비와 공사가 가능한가', core: true },
];

export function assignFieldCheck(ventureId) {
  const v = getVentureRaw(ventureId);
  if (v.plan.fieldCheck) return getWork(v.plan.fieldCheck.workItemId);
  const w = createWork({ ventureId, kind: 'field_check', title: '후보 부지 현장 확인', assigneeRole: 'field', dueAt: new Date(Date.now() + 5 * 86400e3).toISOString(),
    detail: `${getListing(v.plan.listingId).address} — 공실·임대 가능·면적·임대 조건·시설을 확인하고 사진을 올립니다. 핵심 전제가 틀리면 사업을 중지하고 환급합니다.`, checklist: FIELD_ITEMS });
  patchPlan(ventureId, (p) => { p.fieldCheck = { status: 'assigned', workItemId: w.id, assignedAt: now() }; }, '현장 확인 배정');
  setStatus(ventureId, 'field_check', '모집 완료 → 현장 확인');
  G.post({ ventureId, authorName: 'AI', kind: 'work', body: '모집이 완료되어 현장 담당자에게 부지 확인을 배정했습니다. 확인 전에는 자금을 집행하지 않습니다.' });
  return w;
}
F.onRoundFilled(async (ventureId, round) => { if (round.kind === 'initial') assignFieldCheck(ventureId); });

export async function submitFieldCheck(member, workItemId, { results, photos = [], takenAt, notes = '' }) {
  const w = getWork(workItemId);
  if (!w || w.kind !== 'field_check') throw E(404, '현장 확인 업무가 아닙니다');
  if (w.status === 'done') throw E(409, '이미 제출된 현장 확인입니다');
  for (const k of ['exists', 'vacant', 'leasable', 'feasible']) if (typeof results?.[k] !== 'boolean') throw E(400, `확인 결과가 빠졌습니다: ${FIELD_ITEMS.find((i) => i.key === k).label}`);
  if (!photos.length) throw E(400, '현장 사진을 한 장 이상 올려야 합니다');
  if (results.areaM2 != null && (!Number.isFinite(results.areaM2) || results.areaM2 <= 0)) throw E(400, '면적은 0보다 큰 수로 입력해 주세요');
  if (results.floor != null && !Number.isSafeInteger(results.floor)) throw E(400, '층은 정수로 입력해 주세요');
  for (const amount of [results.monthlyRent, results.deposit]) {
    if (amount != null && (!Number.isSafeInteger(amount) || amount < 0)) throw E(400, '임대료와 보증금은 0원 이상의 정수로 입력해 주세요');
  }
  const v0 = ventureView(w.ventureId);
  const before = { target: v0.active.target, setup: v0.active.setup, opex: v0.active.opex, alt: v0.plan.alternatives.find((a) => a.id === v0.active.alternativeId).assumptions };
  const failed = FIELD_ITEMS.filter((i) => i.core && results[i.key] === false);
  addReport({ ventureId: w.ventureId, workItemId, kind: 'field_check', author: member.nickname, authorRole: 'field', body: notes, data: results, photos, takenAt });
  applyFieldData(v0.plan.listingId, { vacant: results.vacant, leasable: results.leasable, areaM2: results.areaM2, floor: results.floor, monthlyRent: results.monthlyRent, deposit: results.deposit, condition: results.condition || undefined,
    photos: photos.map((p) => ({ ...p, kind: p.kind || 'site', takenAt })), note: `현장 확인 제출: ${failed.length ? '핵심 전제 불일치 — ' + failed.map((f) => f.label).join(', ') : '핵심 전제 확인됨'}` }, member.nickname);
  updateWork(workItemId, { status: 'done', assignee: member.nickname, result: { ...results, passed: !failed.length, notes } });
  if (failed.length) {
    const reason = `현장 확인 결과 핵심 전제가 틀렸습니다 — ${failed.map((f) => f.label + ': 아니오').join(' / ')}`;
    patchPlan(w.ventureId, (p) => { p.fieldCheck = { ...p.fieldCheck, status: 'failed', at: now(), reason, by: member.nickname }; }, '현장 확인 실패', v0.listing);
    const halt = await F.haltAndRefund(w.ventureId, { reason, evidence: [{ text: notes || '현장 담당 보고', by: member.nickname, at: now(), photos: photos.map((p) => p.url) }] });
    return { passed: false, halt };
  }
  patchPlan(w.ventureId, (p) => { p.fieldCheck = { ...p.fieldCheck, status: 'passed', at: now(), by: member.nickname, results }; }, '현장 확인 통과', v0.listing);
  // 실제 조건이 들어오면 예산이 다시 계산된다 → 목표가 달라졌으면 재동의 절차
  const v1 = ventureView(w.ventureId);
  const after = { target: v1.active.target, setup: v1.active.setup, opex: v1.active.opex, alt: v1.plan.alternatives.find((a) => a.id === v1.active.alternativeId).assumptions };
  let changeId = null;
  if (after.target !== before.target) {
    const diffs = ['areaM2', 'monthlyRent', 'deposit'].filter((k) => before.alt[k] !== after.alt[k]).map((k) => `${({ areaM2: '면적', monthlyRent: '월 임대료', deposit: '보증금' })[k]} ${k === 'areaM2' ? before.alt[k] + '㎡' : manwon(before.alt[k])} → ${k === 'areaM2' ? after.alt[k] + '㎡' : manwon(after.alt[k])}`);
    changeId = F.startPlanChange(w.ventureId, { reason: `현장 확인으로 실제 조건이 확정되었습니다(${diffs.join(', ')})`, before: { target: before.target, setup: before.setup, opex: before.opex }, after: { target: after.target, setup: after.setup, opex: after.opex } });
  }
  const l = getListing(v1.plan.listingId);
  const prop = G.createProposal({ ventureId: w.ventureId, kind: 'site_confirm', title: '이 부지로 확정할까요?', author: 'AI',
    body: `현장 담당 ${member.nickname} 님이 확인했습니다. 공실: 확인, 계약 가능: 확인, 면적 ${l.areaM2?.value ?? '미확인'}㎡, 월 임대료 ${l.monthlyRent?.value != null ? manwon(l.monthlyRent.value) : '미확인'}, 보증금 ${l.deposit?.value != null ? manwon(l.deposit.value) : '미확인'}.\n현장 메모: ${notes || '없음'}\n확정하면 임대 계약과 공사 준비를 시작합니다. 현재 조건의 모집 목표는 ${manwon(after.target)}입니다.`,
    options: [{ id: 'yes', label: '이 부지로 확정', detail: '임대 계약·공사 준비 시작', cost: after.setup, impact: '보증금과 공사 대금 집행 조건이 열립니다' }, { id: 'no', label: '확정하지 않음', detail: '집행하지 않고 대안 검토', cost: 0, impact: '자금은 에스크로에 그대로 둡니다' }], meta: { workItemId } });
  return { passed: true, changeId, proposalId: prop.id };
}

G.onDecided('site_confirm', async (p) => {
  const v = ventureView(p.ventureId);
  patchPlan(p.ventureId, (pl) => { pl.siteConfirmed = { at: now(), proposalId: p.id }; }, '부지 확정 의결');
  setStatus(p.ventureId, 'construction', '부지 확정');
  const alt = v.plan.alternatives.find((a) => a.id === v.active.alternativeId);
  // 인테리어 가안 투표
  const ip = G.createProposal({ ventureId: p.ventureId, kind: 'interior', title: '인테리어 가안을 선택해 주세요', author: 'AI', body: `${alt.name}의 인테리어 가안 ${alt.concepts.length}개 가운데 하나를 고릅니다. 가안에 따라 인테리어 비용과 총 필요자금이 달라집니다. AI 추천은 "${alt.concepts.find((c) => c.id === alt.recommendedConceptId)?.name}"입니다.`,
    options: alt.concepts.map((c) => ({ id: c.id, label: c.name, detail: c.mood, cost: c.interior, impact: c.deltaTarget === 0 ? '현재 모집 목표와 같음' : `총 필요자금 ${c.deltaTarget > 0 ? '+' : '−'}${manwon(Math.abs(c.deltaTarget))}` })) });
  // 임대 보증금 지출(조건: 수취인 승인 + 이 의결)
  const l = v.listing;
  const s = F.createSpend({ ventureId: p.ventureId, title: '임대 보증금 지급', budgetCode: 'deposit', payeeName: '임대인(계약 상대)', payeeWallet: null, amount: alt.assumptions.deposit, proposalId: p.id, evidence: [{ text: `부지 확정 의결 ${p.id}` }, { text: `현장 확인 임대 조건: 보증금 ${l.deposit?.value != null ? manwon(l.deposit.value) : '미확인'}` }] });
  return { summary: `부지를 확정했습니다. 인테리어 가안 투표를 열고 보증금 지출(${manwon(s.amount)})을 준비했습니다 — 수취인 지갑 승인 후 집행됩니다.`, interiorProposalId: ip.id, spendId: s.id };
});

G.onDecided('interior', async (p, chosen) => {
  const v0 = ventureView(p.ventureId);
  const before = { target: v0.active.target, setup: v0.active.setup, opex: v0.active.opex };
  patchPlan(p.ventureId, (pl) => { const alt = pl.alternatives.find((a) => a.id === (pl.selectedAlternativeId || pl.recommendedId)); alt.selectedConceptId = chosen.id; pl.interiorDecided = { at: now(), proposalId: p.id, conceptId: chosen.id }; }, `인테리어 가안 의결: ${chosen.label}`);
  const v1 = ventureView(p.ventureId);
  const after = { target: v1.active.target, setup: v1.active.setup, opex: v1.active.opex };
  let changeId = null;
  if (after.target > before.target) changeId = F.startPlanChange(p.ventureId, { reason: `인테리어 가안 "${chosen.label}" 선택으로 필요 자금이 늘었습니다`, before, after, proposalId: p.id });
  planConstruction(p.ventureId).catch(() => {});
  return { summary: `인테리어 가안 "${chosen.label}"으로 확정. 모집 목표 ${manwon(before.target)} → ${manwon(after.target)}${changeId ? ' (재동의 절차 시작)' : after.target < before.target ? ' (남는 자본은 개업 정산에서 반환)' : ''}. AI가 공사 일정을 작성합니다.`, changeId };
});

// ── 공사 ────────────────────────────────────────────────────────────────────
export async function planConstruction(ventureId) {
  const v = ventureView(ventureId); const { alt, concept, brief } = ctx(v);
  if (listWork(ventureId, 'construction').length) return listWork(ventureId, 'construction');
  const quote = interiorQuote(alt.typeId, alt.assumptions.areaM2, concept.costMultiplier, concept.tierId);
  const { data } = await aiJson({ kind: 'construction', title: '공사·개업 준비 일정 작성', purpose: '선택된 인테리어 가안으로 공정을 나누고 검수와 지급 조건을 붙인다', ventureId, summary: (d) => `공정 ${d.phases?.length || 0}단계` },
    '당신은 소규모 상가 공사와 개업 준비를 관리하는 AI 창업 기획자입니다.',
    `아래 사업의 인테리어 공사를 4~6개 공정으로 나누십시오. 공정마다 작업 내용, 소요 일수, 검수 항목을 적고, 공사 대금을 공정에 나눠 지급 비율(합계 1.0)을 정합니다. 첫 공정에 선급을 몰아주지 않습니다.
사업: ${JSON.stringify(brief)}
공종별 견적(기획 가정): ${JSON.stringify(quote.items)}
JSON만: {"phases":[{"name":"철거·기초 정비","days":3,"tasks":["..."],"inspection":["검수 항목"],"payment_share":0.15}],"pre_opening":["개업 전 준비 항목(장비 설치, 초도 재고 입고, 인허가, 직원 교육 등)"]}`);
  let day = Date.now() + 3 * 86400e3; let i = 0; let allocated = 0;
  const share = data.phases.reduce((s, x) => s + (x.payment_share || 0), 0) || 1;
  for (const ph of data.phases) {
    day += (ph.days || 3) * 86400e3;
    const w = createWork({ ventureId, kind: 'construction', title: ph.name, detail: (ph.tasks || []).join(' · '), assigneeRole: 'vendor', dueAt: new Date(day).toISOString(), checklist: (ph.inspection || []).map((x) => ({ label: x })), phase: ph.name, sort: i++ });
    F.createSpend({ ventureId, title: `공사 대금 — ${ph.name}`, budgetCode: 'interior', payeeName: '시공 업체(선정 전)', payeeWallet: null, amount: (() => { const last = ph === data.phases.at(-1); const amt = last ? quote.total - allocated : Math.round((quote.total * (ph.payment_share || 0)) / share / 10000) * 10000; allocated += amt; return amt; })(), workItemId: w.id, needsVote: false, evidence: [{ text: `공정 "${ph.name}" 검수 통과 후 지급` }] });
  }
  // 장비·초도 재고·개업 준비비: 사업계획 예산대로 지출을 준비한다(큰 금액은 의결, 수취인 승인 후 집행)
  const mk = (title, code, amount) => { if (!(amount > 0)) return; const s = F.createSpend({ ventureId, title, budgetCode: code, payeeName: '공급업체(승인 전)', payeeWallet: null, amount, evidence: [{ text: `사업계획 v${v.planVersion} 예산 항목` }] });
    if (s.conditions.some((c) => c.type === 'proposal')) { const p = G.createProposal({ ventureId, kind: 'spend', title: `${title} 승인 — ${manwon(amount)}`, author: 'AI', body: `사업계획의 ${F.CODE_LABEL[code]} 예산 ${manwon(amount)}을 집행합니다. 수취인 지갑 승인, 현장 확인, 부지 확정 조건이 함께 확인되어야 지급됩니다.`, options: [{ id: 'yes', label: '집행 승인', cost: amount, impact: '조건 충족 시 지급' }, { id: 'no', label: '보류', cost: 0, impact: '개업 준비 지연' }], meta: { spendId: s.id } }); F.linkSpendProposal(s.id, p.id); } };
  mk('장비·설비 구매', 'equipment', alt.assumptions.equipment); mk('초도 재고 매입', 'inventory', alt.assumptions.initialInventory); mk('인허가·개업 준비', 'opening', alt.assumptions.openingMisc);
  (data.pre_opening || []).forEach((t, j) => createWork({ ventureId, kind: 'pre_opening', title: t, assigneeRole: 'manager', sort: 100 + j }));
  kvSet(`construction.${ventureId}`, { plannedAt: now(), quoteTotal: quote.total, conceptId: concept.id, phases: data.phases });
  G.post({ ventureId, authorName: 'AI', kind: 'work', body: `공사 일정을 ${data.phases.length}개 공정으로 정리했습니다. 시공 업체 견적을 받아 비교한 뒤 업체 선정 안건을 올립니다. 공정별 검수가 통과해야 대금이 지급됩니다.` });
  return listWork(ventureId, 'construction');
}

export function submitQuote(member, ventureId, { amount, days, scope, wallet, company }) {
  if (!(amount > 0) || !wallet) throw E(400, '견적 금액과 수취 지갑이 필요합니다');
  return addReport({ ventureId, kind: 'quote', author: member.nickname, authorRole: 'vendor', body: scope || '', data: { amount: Math.round(amount), days, wallet, company: company || member.nickname, memberId: member.id } });
}
export function proposeVendor(ventureId) {
  const quotes = listReports(ventureId, 'quote');
  if (!quotes.length) throw E(409, '받은 견적이 없습니다');
  const plan = kvGet(`construction.${ventureId}`);
  return G.createProposal({ ventureId, kind: 'vendor_select', title: '시공 업체를 선정해 주세요', author: 'AI', body: `견적 ${quotes.length}건을 받았습니다. 기획 견적은 ${manwon(plan?.quoteTotal)}입니다. 견적이 인테리어 예산을 넘으면 예비비 사용 안건이 따로 필요합니다.`,
    options: quotes.map((r) => ({ id: r.id, label: r.data.company, detail: `${r.data.days || '?'}일 · ${r.body}`.slice(0, 160), cost: r.data.amount, impact: plan ? `기획 견적 대비 ${r.data.amount - plan.quoteTotal >= 0 ? '+' : '−'}${manwon(Math.abs(r.data.amount - plan.quoteTotal))}` : '' })) });
}
G.onDecided('vendor_select', async (p, chosen) => {
  const r = listReports(p.ventureId, 'quote').find((x) => x.id === chosen.id);
  F.approvePayee(p.ventureId, { name: r.data.company, wallet: r.data.wallet, role: 'vendor' }, `의결 ${p.id}`);
  if (r.data.memberId) assignStaff(p.ventureId, r.data.memberId, 'vendor', r.data.company, 'AI');
  const plan = kvGet(`construction.${p.ventureId}`);
  const spends = F.listSpends(p.ventureId).filter((s) => s.budgetCode === 'interior' && s.status === 'conditions_pending');
  const ratio = plan?.quoteTotal ? r.data.amount / plan.quoteTotal : 1;
  for (const s of spends) q.run('UPDATE spends SET payee_name=?, payee_wallet=?, amount=? WHERE id=?', r.data.company, r.data.wallet, Math.round((s.amount * ratio) / 10000) * 10000, s.id);
  kvSet(`construction.${p.ventureId}`, { ...plan, vendor: r.data, contractTotal: r.data.amount });
  return { summary: `시공 업체로 ${r.data.company}(${manwon(r.data.amount)}, ${r.data.days || '?'}일)를 선정하고 공정별 지급 계획에 반영했습니다.` };
});

export function progressReport(member, role, workItemId, { body, photos = [], takenAt, costDelta = 0, daysDelta = 0, kind = 'progress' }) {
  const w = getWork(workItemId); if (!w) throw E(404, '업무 없음');
  const id = addReport({ ventureId: w.ventureId, workItemId, kind, author: member.nickname, authorRole: role, body, photos: photos.map((p) => ({ ...p, phase: w.phase, takenAt: takenAt || now() })), takenAt, data: { phase: w.phase, costDelta, daysDelta } });
  if (w.status === 'assigned') updateWork(workItemId, { status: 'in_progress', assignee: member.nickname });
  if (kind === 'change' || costDelta || daysDelta) {
    if (daysDelta) updateWork(workItemId, { dueAt: new Date(new Date(w.dueAt).getTime() + daysDelta * 86400e3).toISOString() });
    G.notify(w.ventureId, 'participants', `공사 변경 — ${w.title}`, `${body} (비용 ${costDelta >= 0 ? '+' : '−'}${manwon(Math.abs(costDelta))}, 일정 ${daysDelta >= 0 ? '+' : ''}${daysDelta}일)`, 'delay');
    G.post({ ventureId: w.ventureId, authorName: 'AI', kind: 'work', body: `공사 변경 보고(${w.title}): ${body} — 비용 ${costDelta >= 0 ? '+' : '−'}${manwon(Math.abs(costDelta))}, 일정 ${daysDelta >= 0 ? '+' : ''}${daysDelta}일` });
    if (costDelta > 0) G.createProposal({ ventureId: w.ventureId, kind: 'budget_change', title: `공사비 증액 승인 — ${w.title}`, author: 'AI', body: `${body}\n증액 ${manwon(costDelta)}은 예비비에서 씁니다.`, options: [{ id: 'yes', label: '증액 승인', cost: costDelta, impact: '예비비 사용' }, { id: 'no', label: '승인하지 않음', cost: 0, impact: '범위 조정 필요' }], meta: { workItemId, costDelta } });
  }
  return id;
}
G.onDecided('budget_change', async (p) => {
  const { workItemId, costDelta } = p.rule.meta || {};
  if (!workItemId) return { summary: '예산 변경을 승인했습니다.' };
  const w = getWork(workItemId); const plan = kvGet(`construction.${p.ventureId}`);
  const s = F.createSpend({ ventureId: p.ventureId, title: `공사비 증액 — ${w.title}`, budgetCode: 'reserve', payeeName: plan?.vendor?.company || '시공 업체', payeeWallet: plan?.vendor?.wallet || null, amount: costDelta, proposalId: p.id, workItemId, evidence: [{ text: `증액 의결 ${p.id}` }] });
  return { summary: `증액 ${manwon(costDelta)}을 예비비에서 지급하도록 준비했습니다(검수 통과 후 집행).`, spendId: s.id };
});

export function requestInspection(member, workItemId, note = '') {
  const w = getWork(workItemId); if (!w) throw E(404, '업무 없음');
  addReport({ ventureId: w.ventureId, workItemId, kind: 'inspection_request', author: member.nickname, authorRole: 'vendor', body: note });
  return updateWork(workItemId, { status: 'inspection', result: { ...(w.result || {}), inspection: 'requested' } });
}
export async function recordInspection(member, workItemId, { passed, note = '', photos = [] }) {
  const w = getWork(workItemId); if (!w) throw E(404, '업무 없음');
  addReport({ ventureId: w.ventureId, workItemId, kind: 'inspection_result', author: member.nickname, authorRole: 'field', body: note, data: { passed }, photos });
  updateWork(workItemId, { status: passed ? 'done' : 'in_progress', result: { ...(w.result || {}), inspection: passed ? 'passed' : 'failed', inspectedBy: member.nickname, inspectedAt: now() } });
  const executed = await autoExecute(w.ventureId);
  const all = listWork(w.ventureId, 'construction');
  if (passed && all.every((x) => x.result?.inspection === 'passed') && !kvGet(`construction.${w.ventureId}`)?.completedAt) {
    kvSet(`construction.${w.ventureId}`, { ...kvGet(`construction.${w.ventureId}`), completedAt: now() });
    G.notify(w.ventureId, 'participants', '공사 완료 — 공동 창업 준비 완료', '모든 공정의 검수가 끝났습니다. 계획한 모습과 실제 완공 모습을 비교해 보세요.', 'milestone');
    G.post({ ventureId: w.ventureId, authorName: 'AI', kind: 'milestone', body: '모든 공정 검수를 마쳤습니다. 공동 창업 준비가 완료되었습니다. 개업 전 준비 상태를 확인해 주세요.' });
  }
  return { work: getWork(workItemId), executed };
}

/** 조건이 모두 충족된 지출을 찾아 집행한다(AI의 설명만으로 돈을 보내지 않는다 — 조건은 기록으로 확인) */
export async function autoExecute(ventureId) {
  const done = [];
  for (const s of F.listSpends(ventureId)) if (s.executable && s.status === 'conditions_pending') { try { await F.executeSpend(s.id); done.push(s.id); } catch { /* 기록됨 */ } }
  return done;
}

export function readiness(ventureId) {
  const con = listWork(ventureId, 'construction'); const pre = listWork(ventureId, 'pre_opening'); const spends = F.listSpends(ventureId);
  const paid = (code) => spends.filter((s) => s.budgetCode === code && s.status === 'confirmed').reduce((t, s) => t + s.amount, 0);
  const staffN = q.get(`SELECT count(*) n FROM applicants WHERE venture_id=? AND status='hired'`, ventureId).n;
  const inv = q.get('SELECT count(*) n, coalesce(sum(qty),0) s FROM inventory WHERE venture_id=?', ventureId);
  const item = (key, label, ok, detail) => ({ key, label, ok, detail });
  return [
    item('facility', '시설', con.length > 0 && con.every((w) => w.result?.inspection === 'passed'), con.length ? `공정 ${con.filter((w) => w.result?.inspection === 'passed').length}/${con.length} 검수 통과` : '공사 일정 작성 전'),
    item('equipment', '장비', paid('equipment') > 0, paid('equipment') ? `장비 대금 ${manwon(paid('equipment'))} 집행` : '장비 발주 전'),
    item('inventory', '재고', inv.n > 0 && inv.s > 0, inv.n ? `${inv.n}개 품목 입고` : '초도 재고 입고 전'),
    item('staff', '직원', staffN > 0 || !!archetype(ventureView(ventureId).plan.alternatives.find((a) => a.id === ventureView(ventureId).active.alternativeId).typeId)?.unmanned && staffN >= 0 && q.get(`SELECT count(*) n FROM hiring WHERE venture_id=? AND status='closed'`, ventureId).n > 0, staffN ? `${staffN}명 채용 완료` : '채용 진행 중'),
    item('ops', '운영 준비', pre.length > 0 && pre.every((w) => w.status === 'done'), pre.length ? `준비 항목 ${pre.filter((w) => w.status === 'done').length}/${pre.length}` : '준비 항목 작성 전'),
  ];
}

// ── 채용 ────────────────────────────────────────────────────────────────────
const hRow = (r) => r && ({ id: r.id, ventureId: r.venture_id, role: r.role, plan: P(r.plan), status: r.status, posting: P(r.posting), createdAt: r.created_at });
export const listHiring = (ventureId) => q.all('SELECT * FROM hiring WHERE venture_id=? ORDER BY created_at', ventureId).map((r) => { const h = hRow(r); h.wageOpinions = wageStats(h.id); return h; });

export async function planHiring(ventureId) {
  if (q.get('SELECT 1 FROM hiring WHERE venture_id=?', ventureId)) return listHiring(ventureId);
  const v = ventureView(ventureId); const { alt, brief } = ctx(v);
  const { data } = await aiJson({ kind: 'hiring', title: '채용 계획 작성', purpose: '필요 직무·근무 시간·급여안·공고·평가 기준·면접 질문을 만든다', ventureId, summary: (d) => `직무 ${d.roles?.length || 0}개` },
    '당신은 소규모 매장의 인력을 계획하는 AI 창업 기획자입니다.',
    `아래 사업의 인력 계획을 세우십시오. 급여안은 예산의 인건비 가정(${JSON.stringify(alt.assumptions.staff)})을 출발점으로 하고, 바꾸면 이유를 적습니다. 법정 최저임금 수치를 단정해 쓰지 않습니다.
사업: ${JSON.stringify(brief)}
JSON만: {"roles":[{"role":"매니저","count":1,"hours":"주 5일 10:00~19:00","duties":["..."],"wage_monthly":2500000,"wage_reason":"...","posting":"채용 공고 본문(5~8문장)","criteria":["지원자 비교 기준"],"interview_questions":["면접 질문"],"evaluation_items":["평가 항목"]}],"total_monthly":3600000,"note":"운영 방식 메모"}`);
  for (const r of data.roles || []) q.run('INSERT INTO hiring(id,venture_id,role,plan,status,created_at) VALUES(?,?,?,?,?,?)', uid('h_'), ventureId, r.role, J({ ...r, totalMonthly: data.total_monthly, note: data.note }), 'planning', now());
  G.post({ ventureId, authorName: 'AI', kind: 'work', body: `채용 계획을 작성했습니다(직무 ${data.roles?.length || 0}개, 월 인건비 ${manwon(data.total_monthly)}). 급여안에 의견을 남겨 주세요. 의견을 모아 채용 조건 안건을 올립니다.` });
  return listHiring(ventureId);
}
export function wageStats(hiringId) {
  const xs = q.all(`SELECT o.value, o.body, m.nickname FROM opinions o JOIN members m ON m.id=o.member_id WHERE o.subject_kind='wage' AND o.subject_id=? ORDER BY o.created_at`, hiringId);
  if (!xs.length) return { count: 0, avg: null, list: [], buckets: [] };
  const vals = xs.map((x) => x.value); const min = Math.min(...vals), max = Math.max(...vals); const step = Math.max(100000, Math.ceil((max - min) / 5 / 100000) * 100000);
  const buckets = []; for (let a = Math.floor(min / step) * step; a <= max; a += step) buckets.push({ from: a, to: a + step, n: vals.filter((v) => v >= a && v < a + step).length });
  return { count: xs.length, avg: Math.round(vals.reduce((s, v) => s + v, 0) / vals.length), min, max, list: xs, buckets };
}
export function addOpinion(member, ventureId, kind, subjectId, value, body = '') {
  q.run(`DELETE FROM opinions WHERE subject_kind=? AND subject_id=? AND member_id=? AND ?<>'question'`, kind, subjectId, member.id, kind);
  q.run('INSERT INTO opinions(id,venture_id,subject_kind,subject_id,member_id,value,body,created_at) VALUES(?,?,?,?,?,?,?,?)', uid('op_'), ventureId, kind, subjectId, member.id, value ?? null, String(body).slice(0, 500), now());
  emit('work', { ventureId });
}
export function proposeHiringTerms(hiringId) {
  const h = hRow(q.get('SELECT * FROM hiring WHERE id=?', hiringId)); const st = wageStats(hiringId);
  const opts = [{ id: 'ai', label: `AI 급여안 ${manwon(h.plan.wage_monthly)}`, detail: h.plan.wage_reason, cost: h.plan.wage_monthly * h.plan.count, impact: '계획 인건비와 같음', wage: h.plan.wage_monthly }];
  if (st.count && st.avg !== h.plan.wage_monthly) opts.push({ id: 'avg', label: `참여자 의견 평균 ${manwon(st.avg)}`, detail: `의견 ${st.count}건의 평균`, cost: st.avg * h.plan.count, impact: `월 인건비 ${st.avg - h.plan.wage_monthly >= 0 ? '+' : '−'}${manwon(Math.abs(st.avg - h.plan.wage_monthly) * h.plan.count)}`, wage: st.avg });
  if (opts.length === 1) opts.push({ id: 'no', label: '다시 검토', detail: '급여안을 다시 만든다', cost: 0, impact: '채용 지연', wage: null });
  return G.createProposal({ ventureId: h.ventureId, kind: 'hiring_terms', title: `${h.role} 채용 조건 확정`, author: 'AI', body: `${h.role} ${h.plan.count}명 · ${h.plan.hours}\n담당: ${(h.plan.duties || []).join(', ')}`, options: opts, meta: { hiringId } });
}
G.onDecided('hiring_terms', async (p, chosen) => {
  const h = hRow(q.get('SELECT * FROM hiring WHERE id=?', p.rule.meta.hiringId));
  if (!chosen.wage) return { summary: '급여안을 다시 검토합니다.' };
  // 외부 채용 서비스는 연결 전 → 샌드박스에 게시 기록만 남긴다(실제 게시로 표시하지 않는다)
  const posting = { text: h.plan.posting, wage: chosen.wage, channel: 'sandbox', external: false, note: '외부 채용 서비스 미연결 — 샌드박스 게시. 실제 게시는 JOB_BOARD_ENDPOINT 연결 후', at: now() };
  q.run('UPDATE hiring SET status=?, posting=?, plan=? WHERE id=?', 'posting', J(posting), J({ ...h.plan, wage_final: chosen.wage }), h.id);
  createWork({ ventureId: p.ventureId, kind: 'hiring', title: `${h.role} 지원자 접수·면접`, assigneeRole: 'recruiter', detail: `확정 급여 ${manwon(chosen.wage)} · 지원자 정보를 등록하고 면접 결과를 올립니다. 연락처 등 개인정보는 채용 담당만 봅니다.` });
  return { summary: `${h.role} 급여를 ${manwon(chosen.wage)}으로 확정하고 공고를 샌드박스에 게시했습니다(외부 채용 서비스 미연결).` };
});
const aPub = (r, includePrivate) => ({ id: r.id, hiringId: r.hiring_id, status: r.status, profile: P(r.public_profile), interview: P(r.interview), ...(includePrivate ? { private: P(r.private_profile) } : {}),
  rating: q.get(`SELECT avg(value) a, count(*) n FROM opinions WHERE subject_kind='rating' AND subject_id=?`, r.id), questions: q.all(`SELECT o.body, m.nickname FROM opinions o JOIN members m ON m.id=o.member_id WHERE o.subject_kind='question' AND o.subject_id=?`, r.id) });
export const listApplicants = (ventureId, includePrivate = false) => q.all('SELECT * FROM applicants WHERE venture_id=? ORDER BY created_at', ventureId).map((r) => aPub(r, includePrivate));
export function addApplicant(member, hiringId, { profile, priv }) {
  const h = hRow(q.get('SELECT * FROM hiring WHERE id=?', hiringId)); if (!h) throw E(404, '채용 건 없음');
  const id = uid('ap_');
  q.run('INSERT INTO applicants(id,hiring_id,venture_id,public_profile,private_profile,status,created_at) VALUES(?,?,?,?,?,?,?)', id, hiringId, h.ventureId, J(profile), J(priv || {}), 'applied', now());
  emit('work', { ventureId: h.ventureId });
  return id;
}
export function recordInterview(member, applicantId, interview) { const a = q.get('SELECT * FROM applicants WHERE id=?', applicantId); if (!a) throw E(404, '지원자 없음'); q.run('UPDATE applicants SET interview=?, status=? WHERE id=?', J({ ...interview, by: member.nickname, at: now() }), 'interviewed', applicantId); emit('work', { ventureId: a.venture_id }); }
export function proposeHire(hiringId) {
  const h = hRow(q.get('SELECT * FROM hiring WHERE id=?', hiringId));
  const cands = q.all(`SELECT * FROM applicants WHERE hiring_id=? AND status='interviewed'`, hiringId).map((r) => aPub(r, false));
  if (!cands.length) throw E(409, '면접을 마친 지원자가 없습니다');
  return G.createProposal({ ventureId: h.ventureId, kind: 'manager_hire', title: `${h.role} 채용 후보 선택`, author: 'AI', body: `면접을 마친 후보 ${cands.length}명입니다. 경력·역량·희망 급여·면접 결과를 비교해 주세요.`,
    options: [...cands.map((c) => ({ id: c.id, label: c.profile.alias, detail: `${c.profile.experience} · 희망 ${manwon(c.profile.desiredWage)} · 면접 ${c.interview?.score ?? '—'}점 · 참여자 평가 ${c.rating.a ? c.rating.a.toFixed(1) : '—'}`, cost: c.profile.desiredWage, impact: c.interview?.summary || '' })), { id: 'none', label: '채용하지 않음', detail: '다시 모집', cost: 0, impact: '개업 지연 가능' }], meta: { hiringId } });
}
G.onDecided('manager_hire', async (p, chosen) => {
  if (chosen.id === 'none') return { summary: '채용하지 않고 다시 모집합니다.' };
  const a = q.get('SELECT * FROM applicants WHERE id=?', chosen.id);
  q.run(`UPDATE applicants SET status='hired' WHERE id=?`, chosen.id);
  q.run(`UPDATE hiring SET status='closed' WHERE id=?`, p.rule.meta.hiringId);
  const priv = P(a.private_profile, {});
  const m = priv.memberNickname && q.get('SELECT id FROM members WHERE nickname=?', priv.memberNickname);
  const h = hRow(q.get('SELECT * FROM hiring WHERE id=?', p.rule.meta.hiringId));
  if (m) assignStaff(p.ventureId, m.id, /매니저|점장/.test(h.role) ? 'manager' : 'staff', h.role, 'AI');
  return { summary: `${chosen.label} 님을 ${h.role}(으)로 채용했습니다${m ? ' — 운영 담당자로 연결했습니다' : ' — 회원 계정 연결 후 운영 담당자로 지정됩니다'}.` };
});

// ── 광고 ────────────────────────────────────────────────────────────────────
const cRow = (r) => r && ({ id: r.id, ventureId: r.venture_id, plan: P(r.plan), status: r.status, proposalId: r.proposal_id, approvedPlan: P(r.approved_plan), spent: r.spent, results: P(r.results), changes: P(r.changes, []), createdAt: r.created_at, updatedAt: r.updated_at });
export const AD_STATUS = { draft: '준비', approved: '승인', running: '집행 중', ended: '종료', reported: '성과 보고' };
export const listCampaigns = (ventureId) => q.all('SELECT * FROM campaigns WHERE venture_id=? ORDER BY created_at DESC', ventureId).map(cRow);

export async function planAds(ventureId, phase = '개업') {
  const v = ventureView(ventureId); const { brief } = ctx(v);
  const prev = listCampaigns(ventureId).filter((c) => c.results).map((c) => ({ 광고: c.approvedPlan?.name, 성과: c.results }));
  const adBudget = F.budgetOf(v).codes.ad;
  const { data } = await aiJson({ kind: 'ads', title: `${phase} 광고안 작성`, purpose: '상권과 사업 방향에 맞는 광고안 여러 개를 만들어 투표에 올린다', ventureId, summary: (d) => `광고안 ${d.plans?.length || 0}개` },
    '당신은 동네 상권의 소규모 매장 광고를 기획하는 AI 창업 기획자입니다. 효과를 보장하는 표현을 쓰지 않습니다.',
    `아래 사업의 ${phase} 광고안을 서로 성격이 다르게 3개 만드십시오(예: 개업 이벤트, 지역 주민 대상, 주변 방문객 대상). 예산은 승인된 광고 예산 ${manwon(adBudget)} 안에서 정합니다.
사업: ${JSON.stringify(brief)}
이전 광고 성과: ${JSON.stringify(prev)}
JSON만: {"plans":[{"name":"...","objective":"광고 목적","target":"대상 고객","area":"대상 지역","channels":["홍보 채널"],"copy":"광고 문구","visual":"이미지 구성 설명","promo":"행사·할인 내용","period_days":14,"budget":300000,"kpi":"성과 지표","measure":"성과 확인 방법"}]}`);
  const ids = [];
  for (const pl of data.plans || []) { const id = uid('ad_'); q.run('INSERT INTO campaigns(id,venture_id,plan,status,spent,changes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)', id, ventureId, J({ ...pl, phase }), 'draft', 0, '[]', now(), now()); ids.push(id); }
  const cs = listCampaigns(ventureId).filter((c) => ids.includes(c.id));
  const prop = G.createProposal({ ventureId, kind: 'ad_plan', title: `${phase} 광고안과 예산을 골라 주세요`, author: 'AI', body: `광고안 ${cs.length}개를 만들었습니다. 승인된 광고 예산은 ${manwon(adBudget)}입니다.`,
    options: [...cs.map((c) => ({ id: c.id, label: c.plan.name, detail: `${c.plan.objective} · ${c.plan.channels.join(', ')} · ${c.plan.period_days}일 · "${c.plan.copy}"`.slice(0, 220), cost: c.plan.budget, impact: `성과 확인: ${c.plan.measure}` })), { id: 'none', label: '이번에는 광고하지 않음', detail: '', cost: 0, impact: '광고비 미사용' }] });
  for (const id of ids) q.run('UPDATE campaigns SET proposal_id=? WHERE id=?', prop.id, id);
  return { campaigns: cs, proposalId: prop.id };
}
G.onDecided('ad_plan', async (p, chosen) => {
  if (chosen.id === 'none') return { summary: '이번에는 광고를 집행하지 않습니다.' };
  const c = cRow(q.get('SELECT * FROM campaigns WHERE id=?', chosen.id));
  q.run(`UPDATE campaigns SET status='approved', approved_plan=?, updated_at=? WHERE id=?`, J(c.plan), now(), c.id);
  const media = F.payees(p.ventureId).find((x) => x.role === 'media');
  const s = F.createSpend({ ventureId: p.ventureId, title: `광고 집행 — ${c.plan.name}`, budgetCode: 'ad', payeeName: media?.name || '광고 매체(승인 전)', payeeWallet: media?.wallet || null, amount: c.plan.budget, proposalId: p.id, needsVote: true, evidence: [{ text: `광고안 의결 ${p.id}` }] });
  kvSet(`adspend.${c.id}`, s.id);
  createWork({ ventureId: p.ventureId, kind: 'ad', title: `광고 집행 — ${c.plan.name}`, assigneeRole: 'manager', detail: `${c.plan.channels.join(', ')} · ${c.plan.period_days}일 · 종료 후 성과 자료(${c.plan.measure})를 올립니다.` });
  return { summary: `광고안 "${c.plan.name}"(${manwon(c.plan.budget)})을 승인하고 집행 업무와 지출을 만들었습니다.`, spendId: s.id };
});
export async function setCampaignStatus(member, id, status) {
  const c = cRow(q.get('SELECT * FROM campaigns WHERE id=?', id)); if (!c) throw E(404, '광고 없음');
  const order = ['draft', 'approved', 'running', 'ended', 'reported'];
  if (order.indexOf(status) !== order.indexOf(c.status) + 1) throw E(409, `${AD_STATUS[c.status]} 다음 단계는 ${AD_STATUS[order[order.indexOf(c.status) + 1]] || '없음'}입니다`);
  if (status === 'running') { const sid = kvGet(`adspend.${id}`); const s = sid && F.getSpend(sid); if (s && s.status !== 'confirmed') { if (!s.executable) throw E(409, '광고비 지출 조건이 충족되지 않았습니다: ' + s.conditions.filter((x) => !x.met).map((x) => x.label).join(', ')); await F.executeSpend(sid); } q.run('UPDATE campaigns SET spent=? WHERE id=?', s ? s.amount : 0, id); }
  q.run('UPDATE campaigns SET status=?, updated_at=? WHERE id=?', status, now(), id);
  emit('work', { ventureId: c.ventureId });
  return cRow(q.get('SELECT * FROM campaigns WHERE id=?', id));
}
export function changeCampaign(member, id, patch) {
  const c = cRow(q.get('SELECT * FROM campaigns WHERE id=?', id)); if (!c) throw E(404, '광고 없음');
  const base = c.approvedPlan || c.plan; const diffs = [];
  for (const k of ['copy', 'budget', 'channels', 'promo', 'period_days']) if (patch[k] != null && JSON.stringify(patch[k]) !== JSON.stringify(c.plan[k])) diffs.push({ field: k, from: c.plan[k], to: patch[k] });
  if (!diffs.length) return c;
  const major = diffs.some((d) => d.field === 'copy' || (d.field === 'budget' && Math.abs(d.to - base.budget) / base.budget > 0.2));
  const changes = [...c.changes, { at: now(), by: member.nickname, diffs, major, afterApproval: c.status !== 'draft' }];
  q.run('UPDATE campaigns SET plan=?, changes=?, updated_at=? WHERE id=?', J({ ...c.plan, ...patch }), J(changes), now(), id);
  if (c.status !== 'draft' && major) { G.notify(c.ventureId, 'participants', `승인된 광고가 크게 바뀌었습니다 — ${c.plan.name}`, diffs.map((d) => `${d.field}: ${JSON.stringify(d.from)} → ${JSON.stringify(d.to)}`).join(' / '), 'change'); G.post({ ventureId: c.ventureId, authorName: 'AI', kind: 'change', body: `승인 후 광고 변경(${c.plan.name}): ${diffs.map((d) => `${d.field} ${JSON.stringify(d.from)} → ${JSON.stringify(d.to)}`).join(', ')}` }); }
  return cRow(q.get('SELECT * FROM campaigns WHERE id=?', id));
}
export async function reportCampaign(member, id, results) {
  const c = cRow(q.get('SELECT * FROM campaigns WHERE id=?', id)); if (!c) throw E(404, '광고 없음');
  if (c.status !== 'ended') throw E(409, '종료된 광고만 성과를 보고할 수 있습니다');
  const { data } = await aiJson({ kind: 'ads', title: '광고 성과 분석', purpose: '집행 결과를 분석하고 다음 광고 방향을 제안한다', ventureId: c.ventureId, summary: (d) => d.summary?.slice(0, 100) },
    '당신은 광고 성과를 분석하는 AI 창업 기획자입니다. 입력된 성과 자료에 없는 수치는 쓰지 않습니다.',
    `광고안: ${JSON.stringify(c.approvedPlan)}\n집행 비용: ${c.spent}원\n입력된 성과 자료: ${JSON.stringify(results)}\nJSON만: {"summary":"성과 요약 2~3문장","what_worked":["..."],"what_did_not":["..."],"next":["다음 광고 제안"],"data_gaps":["확인하지 못한 성과 자료"]}`);
  q.run(`UPDATE campaigns SET status='reported', results=?, updated_at=? WHERE id=?`, J({ input: results, analysis: data, by: member.nickname, at: now() }), now(), id);
  G.post({ ventureId: c.ventureId, authorName: 'AI', kind: 'report', body: `광고 성과 보고(${c.approvedPlan.name}): ${data.summary}` });
  return cRow(q.get('SELECT * FROM campaigns WHERE id=?', id));
}
