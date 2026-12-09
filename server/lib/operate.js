// 개업 후 운영: 판매·재고·회계 원장·일일 보고·발주·정산, 추가 모집, 개선·매각·종료
import { q, now, J, P, uid, kvGet, kvSet, tx } from '../db.js';
import { koreaToday, validDay } from '../../shared/pilot.js';
import { emit, runTask } from '../tasks.js';
import { ask } from '../ai/provider.js';
import { HOUSE_RULES } from '../ai/rules.js';
import { ventureView, setStatus } from './ventures.js';
import * as F from './funding.js';
import * as G from './gov.js';
import * as chain from '../chain/solana.js';
import { createWork } from './work.js';
import { manwon } from '../../shared/model.js';

const E = (status, message) => Object.assign(new Error(message), { status });
const sum = (sql, ...a) => q.get(sql, ...a).s || 0;
const today = () => now().slice(0, 10);
const led = (ventureId, date, kind, category, memo, amount, cash, ref = null) => q.run('INSERT INTO ledger(id,venture_id,date,kind,category,memo,amount,cash_status,ref,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', uid('l_'), ventureId, date, kind, category, memo, Math.round(amount), cash, ref, now());

async function aiJson(spec, system, prompt) { return runTask(spec, async () => { const r = await ask({ system: system + HOUSE_RULES, prompt, json: true, effort: 'medium' }); return { result: { summary: spec.summary?.(r.data) || '작성 완료', model: r.model }, data: r.data, model: r.model }; }); }
const activeAlt = (v) => v.plan.alternatives.find((a) => a.id === v.active.alternativeId);

// ── 개업 ────────────────────────────────────────────────────────────────────
export async function setupCatalog(ventureId) {
  if (q.get('SELECT 1 FROM inventory WHERE venture_id=?', ventureId)) return inventory(ventureId);
  const v = ventureView(ventureId); const alt = activeAlt(v);
  const { data } = await aiJson({ kind: 'ops', title: '판매 품목과 초도 재고 구성', purpose: '사업안의 객단가·원가율·초도 재고 예산에 맞는 품목표를 만든다', ventureId, summary: (d) => `품목 ${d.items?.length || 0}개` },
    '당신은 소규모 매장의 상품 구성을 짜는 AI 창업 기획자입니다.',
    `사업안: ${alt.name} (${alt.typeName}). 객단가 가정 ${alt.assumptions.ticket}원, 원가율 가정 ${alt.assumptions.cogsRate}, 초도 재고 예산 ${alt.assumptions.initialInventory}원, 하루 결제 가정 ${alt.assumptions.dailyVisitors}건.
판매 품목 6~10개를 만드십시오. 판매가와 단위 원가는 원가율 가정에 맞추고, 초도 수량 × 단위 원가의 합이 초도 재고 예산을 넘지 않게 합니다. 재주문 기준 수량과 1회 발주 수량도 정합니다.
JSON만: {"items":[{"sku":"A01","name":"품목명","price":7500,"unit_cost":3000,"qty":80,"reorder_point":25,"reorder_qty":60}]}`);
  for (const it of data.items || []) q.run('INSERT INTO inventory(id,venture_id,sku,name,unit_cost,price,qty,reorder_point,reorder_qty,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)', uid('i_'), ventureId, it.sku, it.name, Math.round(it.unit_cost), Math.round(it.price), Math.round(it.qty), Math.round(it.reorder_point), Math.round(it.reorder_qty), now());
  return inventory(ventureId);
}
export function inventory(ventureId) {
  const pending = q.all(`SELECT kv.value FROM spends s JOIN kv ON kv.key='reorder.' || s.id
    LEFT JOIN proposals p ON p.id=s.proposal_id
    WHERE s.venture_id=? AND s.budget_code='restock' AND s.status NOT IN ('confirmed','rejected','cancelled')
      AND (p.status IS NULL OR p.status IN ('voting','passed'))`, ventureId);
  const ordered = new Set(pending.flatMap(row => P(row.value, []).map(line => line.sku)));
  return q.all('SELECT * FROM inventory WHERE venture_id=? ORDER BY sku', ventureId)
    .map(i => ({ ...i, low: i.qty <= i.reorder_point, orderPending: ordered.has(i.sku) }));
}

export async function openForBusiness(ventureId, by) {
  const v = ventureView(ventureId);
  if (v.status === 'operating') throw E(409, '이미 운영 중입니다');
  await setupCatalog(ventureId);
  const settlement = await F.openingSettlement(ventureId, { execute: true });
  setStatus(ventureId, 'operating', '개업');
  kvSet(`opened.${ventureId}`, { at: now(), by });
  G.post({ ventureId, authorName: 'AI', kind: 'milestone', body: `개업했습니다. 오늘부터 매일 매출·비용·재고와 정산 내역을 갱신합니다.` });
  return { settlement };
}

// ── 판매·비용 입력(매니저) ──────────────────────────────────────────────────
export function recordSales(member, ventureId, { date, lines, source = 'manual', requestId }) {
  if (!Array.isArray(lines) || !lines.length) throw E(400, '판매 내역이 없습니다');
  const day = date ?? koreaToday();
  if (!validDay(day)) throw E(400, '판매 날짜를 확인하세요');
  if (requestId != null && (typeof requestId !== 'string' || !requestId.length || requestId.length > 100))
    throw E(400, '판매 요청 번호가 올바르지 않습니다');
  const quantities = new Map();
  for (const line of lines) {
    const qty = Number(line?.qty);
    if (typeof line?.sku !== 'string' || !line.sku || !['string', 'number'].includes(typeof line.qty) || !Number.isSafeInteger(qty) || qty < 1)
      throw E(400, '품목과 판매 수량을 확인하세요. 수량은 1 이상의 정수입니다.');
    quantities.set(line.sku, (quantities.get(line.sku) || 0) + qty);
  }
  const payload = J([date ?? null, source, [...quantities].sort(([a], [b]) => a.localeCompare(b))]);
  const key = [ventureId, member.id, requestId];
  let inserted = false;
  const result = tx(() => {
    const old = requestId && q.get('SELECT payload, result FROM sales_submissions WHERE venture_id=? AND member_id=? AND request_id=?', ...key);
    if (old) {
      if (old.payload !== payload) throw E(409, '같은 요청 번호로 다른 판매 내역이 이미 기록되었습니다');
      return JSON.parse(old.result);
    }
    let total = 0, cogs = 0;
    const stamp = now();
    for (const [sku, qty] of quantities) {
      const it = q.get('SELECT * FROM inventory WHERE venture_id=? AND sku=?', ventureId, sku);
      if (!it) throw E(400, `없는 품목: ${sku}`);
      if (qty > it.qty) throw E(400, `${it.name} 재고(${it.qty})보다 많이 팔 수 없습니다`);
      const amount = qty * it.price;
      total += amount; cogs += qty * it.unit_cost;
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(cogs)) throw E(400, '판매 금액을 확인하세요');
      q.run('INSERT INTO sales(id,venture_id,date,sku,qty,amount,source,created_at) VALUES(?,?,?,?,?,?,?,?)', uid('sl_'), ventureId, day, sku, qty, amount, source, stamp);
      q.run('UPDATE inventory SET qty=qty-?, updated_at=? WHERE id=?', qty, stamp, it.id);
    }
    const id = uid('l_');
    q.run('INSERT INTO ledger(id,venture_id,date,kind,category,memo,amount,cash_status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      id, ventureId, day, 'revenue', 'sales', `${day} 판매 ${quantities.size}개 품목 (${member.nickname} 입력)`, total, 'receivable', stamp);
    led(ventureId, day, 'cogs_accrual', 'cogs', `${day} 판매 원가(재고 차감)`, -cogs, 'noncash');
    const receipt = { date: day, revenue: total, cogs, ledgerId: id };
    if (requestId) q.run('INSERT INTO sales_submissions VALUES(?,?,?,?,?)', ...key, payload, J(receipt));
    inserted = true;
    return receipt;
  });
  if (inserted) emit('ops', { ventureId });
  return result;
}
/** 테스트 정산: 장부의 매출에서 수수료를 차감한 금액만큼 KRWT를 금고에 발행한다. */
export async function settleRevenue(member, ventureId, ledgerId) {
  const r = q.get(`SELECT * FROM ledger WHERE id=? AND venture_id=? AND kind='revenue'`, ledgerId, ventureId);
  if (!r) throw E(404, '매출 기록 없음');
  if (r.cash_status === 'settled') throw E(409, '이미 입금 확인된 매출입니다');
  const v = ventureView(ventureId); const fee = Math.round(r.amount * activeAlt(v).assumptions.cardFeeRate);
  const receipt = await chain.payIn(ventureId, r.amount - fee, 'revenue_in', ledgerId);
  tx(()=>{
    const saved=q.run("UPDATE ledger SET cash_status='settled', ref=? WHERE id=? AND cash_status<>'settled'",receipt.signature,ledgerId);
    if (saved.changes) led(ventureId,r.date,'other','card_fee','카드 수수료(정산 시 차감)',-fee,'settled',receipt.signature);
  });
  emit('ops', { ventureId }); emit('funding', { ventureId });
  return { settled: r.amount - fee, fee, signature: receipt.signature, note: '매출 장부의 정산액만큼 테스트 KRWT를 사업 금고에 발행했습니다.' };
}
/** 비용 청구서 등록 → 미지급 비용. 승인된 운영 범위(월 예산 내 반복 지출)는 의결 없이, 그 밖은 의결 후 집행 */
export function recordBill(member, ventureId, { kind, memo, amount, payeeName, payeeWallet, date = today() }) {
  const map = { rent: 'rent', wage: 'wage', utility: 'utility', ad: 'ad', restock: 'restock', other: 'misc' };
  if (!map[kind]) throw E(400, '비용 종류가 올바르지 않습니다');
  const v = ventureView(ventureId); const alt = activeAlt(v);
  const monthly = { rent: alt.assumptions.monthlyRent, wage: alt.calc.wages, utility: alt.assumptions.utilities, ad: alt.assumptions.adsMonthly, restock: Math.round(alt.calc.cogs), other: alt.assumptions.miscMonthly }[kind];
  const month = date.slice(0, 7);
  const used = -sum(`SELECT sum(amount) s FROM ledger WHERE venture_id=? AND kind=? AND substr(date,1,7)=? AND cash_status IN ('payable','settled')`, ventureId, kind === 'restock' ? 'cogs' : kind === 'other' ? 'other' : kind, month);
  const routine = used + amount <= monthly * 1.1; // 승인된 월 운영 범위(10% 여유)
  if (kind === 'restock' && !routine) throw E(409, '승인된 월 재고 예산을 초과합니다');
  const lid = uid('l_');
  q.run('INSERT INTO ledger(id,venture_id,date,kind,category,memo,amount,cash_status,ref,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', lid, ventureId, date, kind === 'restock' ? 'cogs' : kind === 'other' ? 'other' : kind, map[kind], memo, -Math.round(amount), 'payable', null, now());
  const s = F.createSpend({ ventureId, title: memo, budgetCode: map[kind], payeeName, payeeWallet, amount, needsVote: !routine, evidence: [{ text: routine ? `승인된 월 운영 범위 내 반복 지출(${month} 누계 ${manwon(used + amount)} / 월 기준 ${manwon(monthly)})` : `월 운영 범위 초과(${month} 누계 ${manwon(used + amount)} > 월 기준 ${manwon(monthly)}) — 의결 필요` }] });
  q.run('UPDATE ledger SET ref=? WHERE id=?', s.id, lid);
  let proposalId = null;
  if (!routine) { const p = G.createProposal({ ventureId, kind: 'spend', title: `운영 범위를 넘는 지출 승인 — ${memo}`, author: 'AI', body: `${memo} ${manwon(amount)}. 이번 달 ${({ rent: '임대료', wage: '인건비', utility: '관리비', ad: '광고', restock: '재고 매입', other: '기타' })[kind]} 누계가 승인된 월 기준(${manwon(monthly)})을 넘습니다.`, options: [{ id: 'yes', label: '승인', cost: amount, impact: '지출 집행' }, { id: 'no', label: '승인하지 않음', cost: 0, impact: '지출 보류' }], meta: { spendId: s.id } }); F.linkSpendProposal(s.id, p.id); proposalId = p.id; }
  emit('ops', { ventureId });
  return { ledgerId: lid, spendId: s.id, routine, proposalId };
}
G.onDecided('spend', async (p) => { const id = p.rule.meta?.spendId; if (!id) return { summary: '지출을 승인했습니다.' }; const s = F.getSpend(id); if (s.executable) { await F.executeSpend(id); return { summary: `지출을 승인하고 집행했습니다: ${s.title}` }; } return { summary: `지출을 승인했습니다. 남은 조건: ${s.conditions.filter((c) => !c.met).map((c) => c.label).join(', ') || '없음'}` }; });
// 지출이 집행되면 미지급 비용을 지급 완료로 바꾼다
export function syncPayables(ventureId) { for (const r of q.all(`SELECT l.id, l.ref FROM ledger l WHERE l.venture_id=? AND l.cash_status='payable' AND l.ref IS NOT NULL`, ventureId)) { const s = q.get('SELECT status FROM spends WHERE id=?', r.ref); if (s?.status === 'confirmed') { q.run(`UPDATE ledger SET cash_status='paid_via_spend' WHERE id=?`, r.id); } } }

// ── 회계 보기 ───────────────────────────────────────────────────────────────
export async function accounting(ventureId, memberId = null) {
  syncPayables(ventureId);
  const rows = q.all('SELECT * FROM ledger WHERE venture_id=? ORDER BY date DESC, created_at DESC', ventureId);
  const byDate = {};
  for (const r of rows) { const d = (byDate[r.date] ||= { date: r.date, revenue: 0, cogs: 0, rent: 0, wage: 0, utility: 0, ad: 0, other: 0, capex: 0 });
    if (r.kind === 'revenue') d.revenue += r.amount; else if (r.kind === 'cogs_accrual') d.cogs += -r.amount; else if (['rent', 'wage', 'utility', 'ad', 'other'].includes(r.kind) && r.cash_status !== 'paid_via_spend') d[r.kind] += -r.amount; else if (r.kind === 'capex') d.capex += -r.amount; }
  const daily = Object.values(byDate).sort((a, b) => (a.date < b.date ? 1 : -1)).map((d) => ({ ...d, profit: d.revenue - d.cogs - d.rent - d.wage - d.utility - d.ad - d.other }));
  const roll = (keyFn) => { const m = {}; for (const d of daily) { const k = keyFn(d.date); const x = (m[k] ||= { period: k, revenue: 0, cogs: 0, opex: 0, profit: 0 }); x.revenue += d.revenue; x.cogs += d.cogs; x.opex += d.rent + d.wage + d.utility + d.ad + d.other; x.profit += d.profit; } return Object.values(m).sort((a, b) => (a.period < b.period ? 1 : -1)); };
  const week = (s) => { const d = new Date(s); const on = new Date(d.getFullYear(), 0, 1); return `${d.getFullYear()}-W${String(Math.ceil(((d - on) / 86400e3 + on.getDay() + 1) / 7)).padStart(2, '0')}`; };
  const bySku = q.all(`SELECT s.sku, i.name, sum(s.qty) qty, sum(s.amount) amount, i.qty stock, i.reorder_point FROM sales s JOIN inventory i ON i.venture_id=s.venture_id AND i.sku=s.sku WHERE s.venture_id=? GROUP BY s.sku ORDER BY amount DESC`, ventureId);
  const st = await F.fundingState(ventureId);
  const dist = await F.distributable(ventureId).catch(() => null);
  const payable = -sum(`SELECT sum(amount) s FROM ledger WHERE venture_id=? AND cash_status='payable'`, ventureId);
  const receivable = sum(`SELECT sum(amount) s FROM ledger WHERE venture_id=? AND kind='revenue' AND cash_status='receivable'`, ventureId);
  const v = ventureView(ventureId); const b = F.budgetOf(v);
  const paidOpex = sum(`SELECT sum(amount) s FROM spends WHERE venture_id=? AND status='confirmed' AND budget_code IN ('rent','wage','utility','ad','misc','restock')`, ventureId);
  const pos = F.positions(ventureId);
  const mine = memberId ? pos.find((p) => p.memberId === memberId) : null;
  const myPayouts = memberId ? q.all('SELECT * FROM payouts WHERE venture_id=? AND member_id=? ORDER BY created_at DESC', ventureId, memberId) : [];
  return {
    daily: daily.slice(0, 60), weekly: roll(week).slice(0, 12), monthly: roll((d) => d.slice(0, 7)).slice(0, 12), bySku, inventory: inventory(ventureId),
    totals: { revenue: daily.reduce((s, d) => s + d.revenue, 0), cogs: daily.reduce((s, d) => s + d.cogs, 0), opex: daily.reduce((s, d) => s + d.rent + d.wage + d.utility + d.ad + d.other, 0), profit: daily.reduce((s, d) => s + d.profit, 0) },
    cash: { vault: st.vault, receivable, payable, committed: st.committed, opexBudgetLeft: Math.max(0, b.opex - paidOpex) },
    distributable: dist, positions: pos,
    mine: mine && { share: mine.share, amount: mine.amount, accrued: dist ? Math.floor(dist.amount * mine.share) : 0,
      pending: myPayouts.filter((p) => p.status !== 'paid').reduce((s, p) => s + p.amount, 0), paid: myPayouts.filter((p) => p.status === 'paid'), byKind: { distribution: myPayouts.filter((p) => p.kind === 'distribution' && p.status === 'paid').reduce((s, p) => s + p.amount, 0), surplus_return: myPayouts.filter((p) => p.kind === 'surplus_return' && p.status === 'paid').reduce((s, p) => s + p.amount, 0) } },
    note: '회계상 손익(발생 기준)과 실제 사용 가능한 현금은 다릅니다. 분배는 확정된 분배 가능 현금에서만 합니다.',
  };
}

// ── 일일 마감: AI 운영 보고 + 발주안 ────────────────────────────────────────
export async function closeDay(ventureId, date = today()) {
  const acc = await accounting(ventureId);
  const d = acc.daily.find((x) => x.date === date) || { date, revenue: 0, cogs: 0, profit: 0 };
  const prev = acc.daily.filter((x) => x.date < date).slice(0, 7);
  const low = acc.inventory.filter((i) => i.low);
  const issues = q.all(`SELECT body, kind, author FROM reports WHERE venture_id=? AND kind IN ('issue','staff','facility') AND substr(created_at,1,10)=?`, ventureId, date);
  const { data, model } = await aiJson({ kind: 'daily', title: `${date} 일일 운영 보고`, purpose: '매출 변화·비용·재고·문제와 다음 할 일을 정리한다', ventureId, summary: (x) => x.headline },
    '당신은 매장 운영을 매일 점검하는 AI 창업 기획자입니다. 입력된 수치에 없는 것은 쓰지 않습니다.',
    `오늘(${date}) 실적: ${JSON.stringify(d)}\n최근 7일: ${JSON.stringify(prev)}\n품목별 누적 판매·재고: ${JSON.stringify(acc.bySku)}\n재주문 기준 이하 품목: ${JSON.stringify(low.map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, reorder_point: i.reorder_point })))}\n현금: ${JSON.stringify(acc.cash)}\n직원·시설 문제 보고: ${JSON.stringify(issues)}
JSON만: {"headline":"한 줄 요약","sales":"매출 변화와 이유(자료로 알 수 있는 범위)","costs":"비용 변화와 이유","inventory":"재고 상황","issues":"직원·시설 문제(보고가 없으면 '보고된 문제 없음')","next":["다음에 할 일"]}`);
  q.run('INSERT OR REPLACE INTO daily_reports(venture_id,date,body,data,model,created_at) VALUES(?,?,?,?,?,?)', ventureId, date, J(data), J({ day: d, low: low.map((i) => i.sku), cash: acc.cash }), model, now());
  const lines = low.map(i => ({ sku: i.sku, name: i.name, qty: i.reorder_qty, cost: i.reorder_qty * i.unit_cost }));
  const order = lines.length ? { lines, total: lines.reduce((n, line) => n + line.cost, 0) } : null;
  G.post({ ventureId, authorName: 'AI', kind: 'report', body: `${date} 운영 보고: ${data.headline}` });
  emit('ops', { ventureId });
  return { date, report: data, order };
}
export const dailyReports = (ventureId) => q.all('SELECT * FROM daily_reports WHERE venture_id=? ORDER BY date DESC LIMIT 60', ventureId).map((r) => ({ date: r.date, ...P(r.body), data: P(r.data), model: r.model, createdAt: r.created_at }));

/** 매니저가 확인한 품목만 승인 예산 안에서 발주한다. */
export function orderStock(member, ventureId, { sku, updatedAt }) {
  return tx(() => {
    const v = ventureView(ventureId);
    if (v.status !== 'operating') throw E(409, '운영 중인 사업에서 발주할 수 있습니다');
    const item = inventory(ventureId).find(i => i.sku === sku);
    if (!item || !updatedAt || updatedAt !== item.updated_at || item.qty > item.reorder_point)
      throw E(409, '현재 재고를 다시 확인하세요');
    if (item.orderPending) throw E(409, '이미 발주한 품목입니다');
    const qty = item.reorder_qty;
    const amount = qty * item.unit_cost;
    if (!Number.isSafeInteger(qty) || qty < 1 || !Number.isSafeInteger(amount) || amount < 1)
      throw E(400, '품목의 발주 수량과 원가를 확인하세요');
    const supplier = F.payees(ventureId).find(p => p.role === 'supplier' && p.wallet);
    if (!supplier) throw E(409, '승인된 공급업체가 필요합니다');
    const used = sum("SELECT sum(amount) s FROM spends WHERE venture_id=? AND budget_code='restock' AND status NOT IN ('rejected','cancelled')", ventureId);
    if (used + amount > F.budgetOf(v).codes.restock) throw E(409, '남은 재고 예산을 초과합니다');
    const bill = recordBill(member, ventureId, { kind: 'restock', memo: `${item.name} ${qty}개 발주`, amount, payeeName: supplier.name, payeeWallet: supplier.wallet });
    kvSet(`reorder.${bill.spendId}`, [{ sku, qty }]);
    return bill;
  });
}

// ── 추가 모집(운영 중) ──────────────────────────────────────────────────────
export async function proposeExtraFunding(ventureId, { amount, purpose }) {
  const v = ventureView(ventureId);
  const acc = await accounting(ventureId);
  const paidIn = F.unitsTotal(ventureId);
  const { data } = await aiJson({ kind: 'funding', title: '추가 모집안 작성', purpose: '자금이 필요한 이유와 신규 참여 조건, 기존 참여자에게 미치는 영향을 정리한다', ventureId, summary: (d) => d.reason?.slice(0, 100) },
    '당신은 운영 중인 공동 창업 사업의 자금 계획을 세우는 AI 창업 기획자입니다. 현장 전제가 틀린 사업에는 추가 모집을 쓰지 않습니다(그 경우는 중단·환급).',
    `사업: ${v.name}. 요청 금액 ${amount}원, 목적: ${purpose}.\n누적 실적: ${JSON.stringify(acc.totals)}, 현금: ${JSON.stringify(acc.cash)}, 기존 납입 단위 합계 ${paidIn}.
신규 참여 단가(unit_price, 기존 참여자는 1.0에 들어옴)를 제안하고 근거를 적으십시오. 실적이 계획보다 나쁘면 1.0 이하, 좋으면 1.0 이상이 될 수 있습니다.
JSON만: {"reason":"추가 자금이 필요한 이유","use_of_funds":["사용처와 금액"],"unit_price":1.0,"unit_price_reason":"...","risks":["..."],"alternative":"모집하지 않을 때의 대안"}`);
  const price = Math.max(0.2, Math.min(3, Number(data.unit_price) || 1));
  const dil = F.dilutionPreview(ventureId, amount, price);
  const p = G.createProposal({ ventureId, kind: 'extra_funding', title: `추가 모집 ${manwon(amount)} — ${purpose}`, author: 'AI',
    body: `${data.reason}\n\n사용처: ${(data.use_of_funds || []).join(' / ')}\n신규 참여 단가 ${price} (${data.unit_price_reason})\n신규 참여자 몫 ${(dil.newHoldersShare * 100).toFixed(1)}% — 기존 참여자 비율은 그만큼 줄어듭니다.\n모집하지 않을 때: ${data.alternative}`,
    options: [{ id: 'yes', label: '이 조건으로 추가 모집', cost: amount, impact: `기존 참여자 합계 비율 100% → ${((1 - dil.newHoldersShare) * 100).toFixed(1)}%` }, { id: 'no', label: '추가 모집하지 않음', cost: 0, impact: data.alternative }], meta: { amount, unitPrice: price, purpose, dilution: dil } });
  return { proposal: p, dilution: dil, plan: data };
}
G.onDecided('extra_funding', async (p) => {
  const m = p.rule.meta; const v = ventureView(p.ventureId);
  const id = F.openAdditionalRound(p.ventureId, { amount: m.amount, unitPrice: m.unitPrice, purpose: m.purpose, minContribution: v.funding?.minContribution || 0, proposalId: p.id });
  return { summary: `추가 모집을 열었습니다: ${manwon(m.amount)}, 신규 참여 단가 ${m.unitPrice}. 승인된 조건대로 신규 참여자의 비율이 계산됩니다.`, roundId: id };
});

// ── 개선·매각·종료 ──────────────────────────────────────────────────────────
export async function proposeExit(ventureId) {
  const v = ventureView(ventureId); const alt = activeAlt(v);
  const acc = await accounting(ventureId);
  const { data } = await aiJson({ kind: 'exit', title: '사업 방향 대안 분석', purpose: '실적을 분석해 개선·매각·종료 대안과 비용, 남는 자산·채무, 실행 절차를 제시한다', ventureId, summary: (d) => `대안 ${d.options?.length || 0}개` },
    '당신은 실적이 계획과 달라진 공동 창업 사업의 다음 방향을 분석하는 AI 창업 기획자입니다. 입력된 수치에 없는 것은 쓰지 않습니다.',
    `사업: ${v.name} (${alt.typeName}). 계획 월 손익 ${alt.calc.profit}원, 손익분기 하루 ${alt.calc.bepDailyVisitors}건.\n실적: 월별 ${JSON.stringify(acc.monthly)}, 누계 ${JSON.stringify(acc.totals)}\n현금·채무: ${JSON.stringify(acc.cash)}\n재고: ${JSON.stringify(acc.inventory.map((i) => ({ name: i.name, qty: i.qty, cost: i.unit_cost })))}\n임대 보증금 ${alt.assumptions.deposit}원(종료 시 회수 대상, 원상복구비 차감 가능).
가능한 대안을 4~6개 제시하십시오: 운영 방식 변경, 상품·가격·영업시간 조정, 추가 홍보나 비용 절감, 인수자 탐색, 매각, 영업 종료와 철거.
JSON만: {"diagnosis":"실적 진단 2~3문장","options":[{"type":"operate|adjust|promo_cut|find_buyer|sell|close","title":"...","detail":"...","expected_cost":0,"assets_after":"남는 자산","liabilities_after":"남는 채무","steps":["실행 절차"],"owner_role":"manager|field|vendor"}]}`);
  const p = G.createProposal({ ventureId, kind: 'exit', title: '사업의 다음 방향을 정해 주세요', author: 'AI', body: data.diagnosis, closesInHours: 120,
    options: (data.options || []).map((o, i) => ({ id: `x${i + 1}`, label: o.title, detail: `${o.detail}\n남는 자산: ${o.assets_after} · 채무: ${o.liabilities_after}`, cost: o.expected_cost || 0, impact: (o.steps || []).slice(0, 3).join(' → '), type: o.type, steps: o.steps, ownerRole: o.owner_role })) });
  return { proposal: p, analysis: data };
}
G.onDecided('exit', async (p, chosen) => {
  (chosen.steps || []).forEach((s, i) => createWork({ ventureId: p.ventureId, kind: 'exit', title: s, assigneeRole: ['manager', 'field', 'vendor'].includes(chosen.ownerRole) ? chosen.ownerRole : 'manager', sort: 200 + i, proposalId: p.id }));
  kvSet(`exit.${p.ventureId}`, { type: chosen.type, title: chosen.label, at: now(), proposalId: p.id });
  return { summary: `"${chosen.label}"(으)로 결정했습니다. 실행 절차 ${chosen.steps?.length || 0}건을 담당자에게 배정했습니다.${['sell', 'close'].includes(chosen.type) ? ' 자산·채무 정리가 끝나면 잔여 자금을 참여 비율대로 정산합니다.' : ''}` };
});

/** 종료 정산: 자산 처분 대금 입금 → 채무 지급 → 잔여 자금을 참여 비율대로 반환 → 사업 종료 */
export async function liquidate(ventureId, { assetProceeds = 0, proceedsNote = '', liabilities = [] }) {
  const exit = kvGet(`exit.${ventureId}`);
  if (!exit || !['sell', 'close'].includes(exit.type)) throw E(409, '매각 또는 종료가 의결된 사업만 정산할 수 있습니다');
  const completed=kvGet('liquidation.'+ventureId);
  if (completed) return completed;
  if (!Number.isSafeInteger(assetProceeds) || assetProceeds<0 || !Array.isArray(liabilities) ||
    liabilities.some(l=>!Number.isSafeInteger(l.amount) || l.amount<=0 || !l.wallet || !l.name)) throw E(400,'처분 대금과 채무 명세를 확인하세요.');
  const terms={assetProceeds,proceedsNote,liabilities:liabilities.map(l=>({name:l.name,wallet:l.wallet,amount:l.amount}))};
  const key='liquidationPending.'+ventureId;
  let pending=kvGet(key);
  if (!pending) {pending={terms};kvSet(key,pending);}
  if (J(pending.terms)!==J(terms)) throw E(409,'이미 처리 중인 종료 명세와 다릅니다.');
  const noteReceipt=(category,memo,amount,receipt)=>tx(()=>{
    if (!q.get('SELECT 1 FROM ledger WHERE venture_id=? AND ref=? AND category=?',ventureId,receipt.signature,category))
      led(ventureId,today(),'liquidation',category,memo,amount,'settled',receipt.signature);
  });
  if (!pending.batch) {
    if (assetProceeds) {
      const receipt=await chain.payIn(ventureId,assetProceeds,'asset_proceeds',exit.proposalId);
      noteReceipt('asset_sale','자산 처분 대금 · '+proceedsNote,assetProceeds,receipt);
    }
    const paid=[];
    for (const [index,l] of terms.liabilities.entries()) {
      const receipt=await chain.payOut(ventureId,l.wallet,l.amount,'liability',exit.proposalId+'/'+index);
      noteReceipt('liability','채무 지급 · '+l.name,-l.amount,receipt);
      F.approvePayee(ventureId,{name:l.name,wallet:l.wallet,role:'creditor'},exit.proposalId);
      paid.push({...l,signature:receipt.signature});
    }
    const {vault}=await F.fundingState(ventureId);
    if (vault==null) throw E(503,'금고 잔액 확인 후 종료 정산을 이어갑니다.');
    pending=tx(()=>{
      const previous=kvGet(key);
      if (previous.batch) return previous;
      if (q.get("SELECT 1 FROM spends WHERE venture_id=? AND status='requested'",ventureId)) throw E(409,'진행 중인 지출을 먼저 확인하세요.');
      q.run("UPDATE spends SET status='rejected',error='사업 종료' WHERE venture_id=? AND status IN ('conditions_pending','approved')",ventureId);
      const people=F.positions(ventureId),batch=uid('b_');let left=vault;
      if (vault && !people.length) throw E(409,'잔여금의 수취 참여자를 확인하세요.');
      const shares=people.map((p,i)=>{
        const amount=i===people.length-1?left:Math.floor(vault*p.share);left-=amount;
        if(amount) q.run("INSERT INTO payouts(id,venture_id,kind,member_id,wallet,amount,basis,status,batch_id,created_at) VALUES(?,?,'liquidation',?,?,?,?,'pending',?,?)",
          uid('o_'),ventureId,p.memberId,p.wallet,amount,J({share:p.share,residual:vault,exit:exit.title}),batch,now());
        return {nickname:p.nickname,share:p.share,amount};
      });
      const next={terms,batch,result:{at:now(),exit,assetProceeds,liabilitiesPaid:paid,residual:vault,shares}};
      kvSet(key,next);return next;
    });
  }
  const rows=q.all("SELECT id FROM payouts WHERE batch_id=? AND status<>'paid'",pending.batch);
  const out=await Promise.all(rows.map(p=>F.settlePayout(p.id)));
  if (out.some(p=>p.status!=='paid')) throw E(503,'잔여금 지급을 확인하고 있습니다. 같은 명세로 계속할 수 있습니다.');
  return tx(()=>{
    const done=kvGet('liquidation.'+ventureId);if(done)return done;
    kvSet('liquidation.'+ventureId,pending.result);setStatus(ventureId,'closed',exit.title);
    G.post({ventureId,authorName:'AI',kind:'settlement',body:'종료 정산 · 잔여 '+manwon(pending.result.residual)+' 반환 완료'});
    return pending.result;
  });
}
export const exitInfo = (ventureId) => ({ decision: kvGet(`exit.${ventureId}`, null), liquidation: kvGet(`liquidation.${ventureId}`, null) });
