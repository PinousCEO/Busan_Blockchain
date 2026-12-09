// IR PowerPoint 생성(MCP10의 구현부) — 화면 슬라이드와 같은 자료·같은 숫자를 쓴다
import fs from 'node:fs';
import path from 'node:path';
import pptxgenMod from 'pptxgenjs';
import { config } from '../config.js';
import { kvSet, now, q } from '../db.js';
import { buildBrief, getIr } from './ir.js';
import { captureCue, captureSpace } from './render.js';
import { manwon, profitLabel, won } from '../../shared/model.js';

const Pptx = pptxgenMod.default || pptxgenMod;
const INK = '12171C', PAPER = 'F1EEE8', ACCENT = 'F0441F', GREY = '6B757C', TEAL = '0B7A75', FONT = 'Malgun Gothic';
const W = 13.33;

export async function buildDeck(ventureId) {
  const { slides, view: v, cues } = await buildBrief(ventureId);
  const ir = getIr(ventureId);
  const S = ir?.planVersion === v.planVersion ? { ...slides, ...ir.slides } : slides;
  const l = v.listing;
  const rec = v.plan.alternatives.find((a) => a.id === v.plan.recommendedId);
  const notesFor = (key) => ir?.scenes.find((s) => s.chapter === key)?.beats.map((b) => b.text).join(' ') || '';

  // 트윈 캡처(실패하면 그림 없이 만든다)
  const shots = {};
  const tryShot = async (k, fn) => { try { shots[k] = (await fn()).file; } catch { shots[k] = null; } };
  await tryShot('site', () => captureCue(ventureId, 'site'));
  await tryShot('cur', () => captureSpace(ventureId, { altId: rec.id, mode: 'current' }));
  for (const c of rec.concepts) await tryShot('c_' + c.id, () => captureSpace(ventureId, { altId: rec.id, conceptId: c.id, mode: 'concept' }));

  const pptx = new Pptx();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = v.name; pptx.author = 'Gachi AI';
  let n = 0;
  const slide = (title, key, kicker) => {
    const s = pptx.addSlide();
    s.background = { color: PAPER };
    n++;
    s.addShape(pptx.ShapeType.rect, { x: 0.45, y: 0.42, w: 0.16, h: 0.62, fill: { color: ACCENT }, line: { color: ACCENT } });
    s.addText(kicker || `IR ${String(n).padStart(2, '0')}`, { x: 0.75, y: 0.36, w: 6, h: 0.3, fontFace: 'Consolas', fontSize: 10, color: GREY, charSpacing: 2 });
    s.addText(title, { x: 0.75, y: 0.6, w: 11.5, h: 0.55, fontFace: FONT, fontSize: 26, bold: true, color: INK });
    s.addShape(pptx.ShapeType.line, { x: 0.45, y: 1.22, w: W - 0.9, h: 0, line: { color: INK, width: 1.5 } });
    s.addText(`${v.name} · 사업계획 v${v.planVersion}${ir ? ` · IR v${ir.version}` : ''}`, { x: 0.45, y: 7.08, w: 8, h: 0.25, fontFace: FONT, fontSize: 8.5, color: GREY });
    s.addText(String(n).padStart(2, '0'), { x: W - 1.2, y: 7.08, w: 0.75, h: 0.25, fontFace: 'Consolas', fontSize: 9, color: GREY, align: 'right' });
    if (key && notesFor(key)) s.addNotes(notesFor(key));
    return s;
  };
  const img = (s, k, x, y, w, h) => { if (shots[k] && fs.existsSync(shots[k])) { s.addImage({ path: shots[k], x, y, w, h }); s.addShape(pptx.ShapeType.rect, { x, y, w, h, fill: { type: 'none' }, line: { color: INK, width: 0.75 } }); return true; } return false; };
  const cell = (text, o = {}) => ({ text: String(text ?? ''), options: { fontFace: FONT, fontSize: 11, color: INK, valign: 'middle', ...o } });
  const head = (t, o = {}) => cell(t, { bold: true, fontSize: 10, color: 'FFFFFF', fill: { color: INK }, ...o });
  const bullets = (s, items, x, y, w, h, o = {}) => s.addText(items.map((t) => ({ text: t, options: { bullet: { code: '25AA' }, breakLine: true } })), { x, y, w, h, fontFace: FONT, fontSize: 11.5, color: INK, valign: 'top', paraSpaceAfter: 6, ...o });

  // 표지
  const t = pptx.addSlide(); n++;
  t.background = { color: INK };
  t.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.6, w: 0.22, h: 1.5, fill: { color: ACCENT }, line: { color: ACCENT } });
  t.addText('부산 AI 공동창업 · 공개 투자설명회', { x: 1.05, y: 0.55, w: 9, h: 0.35, fontFace: FONT, fontSize: 13, color: 'F2B705' });
  t.addText(v.name, { x: 1.05, y: 0.95, w: 11.5, h: 1.2, fontFace: FONT, fontSize: 40, bold: true, color: 'FFFFFF' });
  t.addText(v.plan.tagline || '', { x: 1.05, y: 2.25, w: 11, h: 0.6, fontFace: FONT, fontSize: 16, color: 'D9D5CC' });
  t.addText([`위치  ${l.address}`, `추천안  ${rec.name}`, `모집 목표  ${manwon(rec.calc.target)}  (설립비 + 초기 운영자금) × 1.30`].join('\n'), { x: 1.05, y: 3.3, w: 11, h: 1.4, fontFace: FONT, fontSize: 14, color: 'FFFFFF', lineSpacingMultiple: 1.4 });
  t.addText(`Gachi에서 공개한 공동창업 제안\n작성 ${now().slice(0, 10)} · 사업계획 v${v.planVersion}${ir ? ` · IR v${ir.version}` : ''}`, { x: 1.05, y: 6.2, w: 11.5, h: 0.8, fontFace: FONT, fontSize: 10, color: 'A9B1B8' });

  // AI의 추천과 근거(결론 먼저)
  const P = S.pitch;
  if (P) {
    const p = slide('AI의 추천과 근거', null);
    p.addText(P.headline, { x: 0.45, y: 1.3, w: 12.4, h: 0.8, fontFace: FONT, fontSize: 22, bold: true, color: INK });
    p.addText(P.oneLine, { x: 0.45, y: 2.05, w: 12.4, h: 0.6, fontFace: FONT, fontSize: 13, color: GREY });
    const rw = 12.43 / P.reasons.length;
    P.reasons.forEach((r, i) => { const x = 0.45 + i * rw;
      p.addShape(pptx.ShapeType.roundRect, { x, y: 2.85, w: rw - 0.2, h: 3.55, fill: { color: 'F4F2EE' }, line: { color: 'F4F2EE' }, rectRadius: 0.12 });
      p.addText(String(r.no), { x: x + 0.2, y: 3.0, w: 0.45, h: 0.45, fontFace: FONT, fontSize: 14, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', shape: pptx.ShapeType.ellipse, fill: { color: INK } });
      p.addText(r.title, { x: x + 0.2, y: 3.55, w: rw - 0.6, h: 0.5, fontFace: FONT, fontSize: 14, bold: true, color: INK });
      p.addText(r.claim, { x: x + 0.2, y: 4.05, w: rw - 0.6, h: 0.9, fontFace: FONT, fontSize: 10.5, color: INK, valign: 'top' });
      p.addText(r.evidence[0], { x: x + 0.2, y: 5.03, w: rw - 0.6, h: 0.82, fontFace: FONT, fontSize: 10.5, color: INK, valign: 'top', fit: 'shrink' });
      p.addText(r.strength, { x: x + 0.2, y: 5.93, w: rw - 0.6, h: 0.29, fontFace: FONT, fontSize: 10, bold: true, color: TEAL });
    });
    p.addText(`모집 목표 ${manwon(P.target)}${P.condition ? '  ·  ' + P.condition : ''}`, { x: 0.45, y: 6.55, w: 12.4, h: 0.4, fontFace: FONT, fontSize: 11, color: INK });
    p.addNotes([notesFor('recommend'), notesFor('reasons'), ...P.reasons.map(r => [r.title, ...r.evidence].join('\n'))].filter(Boolean).join('\n\n'));
  }

  const demand = S.decision;
  const ds = slide(demand.title, null);
  const low = demand.scenarios[0];
  for (const [i, label, count, amount] of [[0, '기본 가정', demand.daily, demand.profit], [1, '수요 하락 가정', low.dailyVisitors, low.monthlyProfit]]) {
    const x = 0.5 + i * 6.3;
    ds.addShape(pptx.ShapeType.roundRect, { x, y: 1.55, w: 6.03, h: 1.8, fill: { color: i ? 'F3EEEA' : 'E5EFEB' }, line: { transparency: 100 } });
    ds.addText(label + ' · 하루 ' + count + '건', { x: x + 0.25, y: 1.8, w: 5.55, h: 0.36, fontFace: FONT, fontSize: 14, color: GREY });
    ds.addText('월 ' + profitLabel(amount), { x: x + 0.25, y: 2.25, w: 5.55, h: 0.7, fontFace: FONT, bold: true, fontSize: 28, color: amount < 0 ? '983D2D' : INK });
  }
  const bep = demand.breakEven == null ? '도달 불가' : '하루 ' + demand.breakEven + '건';
  ds.addText('손익분기 ' + bep + '   ·   객단가 ' + won(demand.ticket) + '   ·   월 ' + demand.openDays + '일 영업', { x: 0.55, y: 3.55, w: 12.2, h: 0.5, fontFace: FONT, fontSize: 16, color: INK });
  ds.addText('발표 시점의 시범 판매', { x: 0.55, y: 4.55, w: 12.2, h: 0.42, fontFace: FONT, bold: true, fontSize: 17, color: INK });
  ds.addText(demand.days ? `${demand.firstDay} ~ ${demand.lastDay} 중 기록 ${demand.days}일 · 실제 결제 ${demand.paid}건 · 미결제 예약 ${demand.reserved}건` : '등록된 시범 판매 기록이 없습니다.', { x: 0.55, y: 5.13, w: 12.2, h: 0.58, fontFace: FONT, fontSize: 16, color: INK });
  ds.addText('현장 확인 담당 · ' + (demand.staff.join(', ') || '미배정'), { x: 0.55, y: 5.93, w: 12.2, h: 0.55, fontFace: FONT, fontSize: 14, color: GREY });

  // 대안 비교
  let s = slide(S.alternatives.title, 'alternatives');
  const rows = S.alternatives.rows;
  s.addTable([[head('대안'), head('유형'), head('설립비', { align: 'right' }), head('초기 운영자금', { align: 'right' }), head('모집 목표', { align: 'right' }), head('월 매출(가정)', { align: 'right' }), head('월 손익(가정)', { align: 'right' }), head('손익분기', { align: 'right' })],
    ...rows.map((r) => { const b = r.id === S.alternatives.recommendedId; const o = b ? { bold: true, fill: { color: 'FBE3DB' } } : {};
      return [cell((b ? '★ ' : '') + r.name.replace(/\(가제\)/g, ''), o), cell(r.type, { ...o, fontSize: 10 }), cell(manwon(r.setup), { ...o, align: 'right' }), cell(manwon(r.opex), { ...o, align: 'right' }), cell(manwon(r.target), { ...o, align: 'right' }), cell(manwon(r.revenue), { ...o, align: 'right' }), cell(manwon(r.profit), { ...o, align: 'right', color: r.profit < 0 ? 'B42318' : INK }), cell(r.bep == null ? '도달 불가' : `하루 ${r.bep}건`, { ...o, align: 'right' })]; })],
    { x: 0.45, y: 3.55, w: 12.43, colW: [3.0, 1.9, 1.3, 1.45, 1.3, 1.3, 1.3, 0.88], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.42 });
  rows.forEach((r, i) => {
    const width = 12.43 / rows.length;
    const x = 0.45 + i * width;
    s.addText(r.name.replace(/\(가제\)/g, ''), { x, y: 1.52, w: width - 0.18, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, color: TEAL });
    s.addText(r.tagline, { x, y: 2.05, w: width - 0.2, h: 1.55, fontFace: FONT, fontSize: 14, color: INK, valign: 'top' });
  });

  if (S.counter?.counter) {
    const comparison = slide(S.counter.title, 'counter');
    comparison.addText(S.counter.counter.text, { x: 0.5, y: 1.6, w: 12.1, h: 1.55, fontFace: FONT, fontSize: 23, bold: true, color: INK, valign: 'middle' });
    comparison.addText(S.counter.counter.response || S.counter.counter.howToCheck || '', { x: 0.5, y: 3.6, w: 12.1, h: 2.3, fontFace: FONT, fontSize: 19, color: TEAL, valign: 'top' });
    const sources = S.counter.counter.sources || [];
    if (sources.length) {
      comparison.addText(sources.map((source, i) => ({ text: (i ? '   ·   ' : '') + source.title,
        options: { hyperlink: { url: source.url }, color: GREY } })), { x: 0.5, y: 6.32, w: 12.1, h: 0.5, fontFace: FONT, fontSize: 10 });
    }
  }

  // 공간
  s = slide(`${S.interior.title} — ${S.interior.altName.replace(/\(가제\)/g, '')}`, 'space');
  const cs = [{ k: 'cur', name: '현재 공간', sub: l.floorplan ? `도면(${l.floorplan.source})` : '도면 미확보 · 면적 가정', cost: null }, ...S.interior.concepts.map((c) => ({ k: 'c_' + c.id, name: c.name + (c.recommended ? ' ★' : ''), sub: c.mood, cost: c }))];
  const cw = 12.43 / cs.length;
  cs.forEach((c, i) => { const x = 0.45 + i * cw;
    if (!img(s, c.k, x, 1.45, cw - 0.15, (cw - 0.15) * 0.625)) s.addShape(pptx.ShapeType.rect, { x, y: 1.45, w: cw - 0.15, h: (cw - 0.15) * 0.625, fill: { color: 'E3DED4' }, line: { color: INK, width: 0.75 } });
    const y = 1.55 + (cw - 0.15) * 0.625;
    s.addText(c.name, { x, y, w: cw - 0.15, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: INK });
    s.addText(c.sub, { x, y: y + 0.35, w: cw - 0.15, h: 0.75, fontFace: FONT, fontSize: 9.5, color: GREY, valign: 'top' });
    if (c.cost) s.addText(`인테리어 ${manwon(c.cost.interior)}\n모집 목표 ${manwon(c.cost.target)}${c.cost.deltaTarget ? ` (${c.cost.deltaTarget > 0 ? '+' : '−'}${manwon(Math.abs(c.cost.deltaTarget))})` : ' (기준)'}`, { x, y: y + 1.15, w: cw - 0.15, h: 0.7, fontFace: FONT, fontSize: 11, bold: true, color: INK }); });
  s.addText('가안 그림은 3D 트윈에서 렌더한 예상 모습(콘셉트)이며 실제 시공과 다를 수 있습니다. 단가는 업체 견적 전 기획 가정입니다.', { x: 0.45, y: 6.6, w: 12.4, h: 0.3, fontFace: FONT, fontSize: 9.5, color: GREY });

  // 예산
  s = slide(S.budget.title, 'budget');
  const B = S.budget;
  const money = (items, total, label) => [[head(label), head('금액', { align: 'right' })], ...items.filter((x) => x.amount > 0).map((x) => [cell(x.label + (B.flags?.[x.code] === 'assumed' ? '  (가정)' : '')), cell(manwon(x.amount), { align: 'right' })]), [cell('합계', { bold: true }), cell(manwon(total), { bold: true, align: 'right' })]];
  s.addTable(money(B.setupItems, B.setup, '예상 설립비'), { x: 0.45, y: 1.45, w: 6.0, colW: [4.1, 1.9], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.34 });
  s.addTable(money(B.opexItems, B.opex, '초기 운영자금'), { x: 6.88, y: 1.45, w: 6.0, colW: [4.1, 1.9], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.34 });
  let bx = 0.45; const by = 5.3, bw = 12.43;
  for (const [label, val, color] of [['예상 설립비', B.setup, INK], ['초기 운영자금', B.opex, TEAL], ['예비비 30%', B.reserve, ACCENT]]) { const w = (val / B.target) * bw; s.addShape(pptx.ShapeType.rect, { x: bx, y: by, w, h: 0.7, fill: { color }, line: { color } }); s.addText(`${label}\n${manwon(val)}`, { x: bx + 0.08, y: by, w: w - 0.1, h: 0.7, fontFace: FONT, fontSize: 10.5, bold: true, color: 'FFFFFF', valign: 'middle' }); bx += w; }
  s.addText(B.formula, { x: 0.45, y: 6.15, w: 7, h: 0.4, fontFace: 'Consolas', fontSize: 11, color: GREY });
  s.addText(manwon(B.target), { x: 8.3, y: 6.05, w: 4.58, h: 0.6, fontFace: FONT, fontSize: 30, bold: true, color: INK, align: 'right' });
  if (B.rentNote) s.addText('임대 조건: ' + B.rentNote, { x: 0.45, y: 6.62, w: 12.4, h: 0.35, fontFace: FONT, fontSize: 9, color: 'A8650B' });

  // 월 손익
  s = slide(S.monthly.title, 'budget');
  const Mo = S.monthly;
  s.addTable([[head('항목'), head('월 금액', { align: 'right' })], [cell('월 매출', { bold: true }), cell(manwon(Mo.revenue), { bold: true, align: 'right' })], [cell('재료·상품 원가'), cell('−' + manwon(Mo.cogs), { align: 'right' })], [cell('카드 수수료'), cell('−' + manwon(Mo.fee), { align: 'right' })],
    ...Mo.fixedItems.map((x) => [cell(x.label), cell('−' + manwon(x.amount), { align: 'right' })]), [cell('월 손익', { bold: true, fill: { color: 'FBE3DB' } }), cell(manwon(Mo.profit), { bold: true, align: 'right', fill: { color: 'FBE3DB' }, color: Mo.profit < 0 ? 'B42318' : INK })]],
    { x: 0.45, y: 1.45, w: 6.0, colW: [3.9, 2.1], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.36 });
  s.addText(`하루 결제 ${Mo.visitors}건 × 객단가 ${Mo.ticket.toLocaleString('ko-KR')}원 × 월 ${Mo.openDays}일 영업 가정`, { x: 6.88, y: 1.45, w: 6, h: 0.35, fontFace: FONT, fontSize: 11, color: GREY });
  s.addTable([[head('손익분기 결제 건수'), head('손익분기 매출'), head('투입 자금 회수')], [cell(`하루 ${Mo.bepVisitors}건`, { bold: true, fontSize: 16 }), cell(manwon(Mo.bepRevenue), { bold: true, fontSize: 16 }), cell(Mo.payback ? `${Mo.payback}개월` : '흑자 아님', { bold: true, fontSize: 16 })]], { x: 6.88, y: 1.95, w: 6.0, border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.5 });
  s.addTable([[head('하루 결제 건수'), ...Mo.sens.map((x) => head(x.dailyVisitors + '건', { align: 'right' }))], [cell('월 손익'), ...Mo.sens.map((x) => cell(manwon(x.monthlyProfit), { align: 'right', bold: true, color: x.monthlyProfit < 0 ? 'B42318' : INK }))], [cell('손익분기'), ...Mo.sens.map((x) => cell(`${x.bepDailyVisitors}건`, { align: 'right', color: GREY }))]], { x: 6.88, y: 3.4, w: 6.0, border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.4 });
  s.addText('수익은 가정에 따른 계산값이며 실적이 아닙니다.', { x: 6.88, y: 4.8, w: 6, h: 0.3, fontFace: FONT, fontSize: 10, color: GREY });

  // 모집·의결
  s = slide(v.funding?.simulation ? '모의 투자 조건과 공동 의결 항목' : '모집 조건과 공동 의결 항목', 'funding');
  const F = S.funding;
  s.addTable([[head('항목'), head('내용')], [cell('총 모집 목표'), cell(manwon(F.target), { bold: true })], [cell('구성'), cell(`설립비 ${manwon(F.setup)} + 초기 운영자금 ${manwon(F.opex)} + 예비비 30% ${manwon(F.reserve)}`)], [cell('개인 최소 참여금'), cell(F.minContribution ? manwon(F.minContribution) : '미정')], [cell('모집 기한'), cell(v.funding?.simulation ? '참여 탭에서 현재 기한 확인' : F.deadline || '미정')], [cell('플랫폼 수수료'), cell(F.feeRate != null ? `${F.feeRate * 100}%` : '미정')], [cell('자금 보관'), cell('사업별 Solana 에스크로(사업 간 자금 분리)')]],
    { x: 0.45, y: 1.45, w: 6.3, colW: [1.9, 4.4], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.42 });
  s.addText('공동 의결 항목', { x: 7.1, y: 1.4, w: 5.8, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: INK });
  bullets(s, S.governance.items, 7.1, 1.8, 5.8, 3.6, { fontSize: 12 });
  s.addText(S.governance.footer, { x: 7.1, y: 5.5, w: 5.8, h: 0.8, fontFace: FONT, fontSize: 10, color: GREY, valign: 'top' });

  // 위험
  s = slide(S.risks.title, 'risks');
  s.addText('주요 불확실성', { x: 0.45, y: 1.4, w: 4, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: 'A8650B' });
  bullets(s, S.risks.uncertainties, 0.45, 1.8, 4.0, 5.1, { fontSize: 10.5 });
  s.addText('중단 조건', { x: 4.7, y: 1.4, w: 4, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: 'B42318' });
  bullets(s, S.risks.stops, 4.7, 1.8, 4.0, 5.1, { fontSize: 10.5 });
  s.addText('환급 원칙', { x: 8.95, y: 1.4, w: 4, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: INK });
  bullets(s, S.risks.refund, 8.95, 1.8, 3.93, 5.1, { fontSize: 10.5 });

  // 후보 위치
  s = slide(S.site.title, null, '부록');
  const hasSite = img(s, 'site', 7.0, 1.45, 5.88, 3.31);
  s.addText(S.site.name, { x: 0.45, y: 1.4, w: 6.3, h: 0.45, fontFace: FONT, fontSize: 18, bold: true, color: INK });
  s.addText(`${S.site.address} (${S.site.addressBasis})`, { x: 0.45, y: 1.82, w: 6.3, h: 0.3, fontFace: FONT, fontSize: 10, color: GREY });
  s.addTable([[head('항목'), head('상태'), head('근거')], ...S.site.status.map((x) => [cell(x.label, { color: GREY }), cell(x.value, { bold: true, color: ['confirmed_vacant', 'confirmed', 'field', 'listed'].includes(x.state) ? TEAL : 'A8650B' }), cell(x.basis || '', { fontSize: 9.5, color: GREY })])], { x: 0.45, y: 2.25, w: 6.3, colW: [1.4, 2.1, 2.8], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.36 });
  bullets(s, S.site.evidence.map((e) => `${e.text}  [${e.source}${e.date ? ' · ' + e.date : ''}]`), hasSite ? 7.0 : 0.45, hasSite ? 4.95 : 4.9, hasSite ? 5.88 : 12.4, 2.0, { fontSize: 10 });

  // 절차
  s = slide(S.process.title, null, '부록');
  S.process.steps.forEach((st, i) => { const col = i % 4, row = Math.floor(i / 4); const x = 0.45 + col * 3.12, y = 1.55 + row * 2.6;
    s.addShape(pptx.ShapeType.rect, { x, y, w: 2.95, h: 0.07, fill: { color: INK }, line: { color: INK } });
    s.addText(String(i + 1).padStart(2, '0'), { x, y: y + 0.12, w: 1, h: 0.3, fontFace: 'Consolas', fontSize: 11, color: ACCENT });
    s.addText(st.label, { x, y: y + 0.4, w: 2.95, h: 0.45, fontFace: FONT, fontSize: 17, bold: true, color: INK });
    s.addText(st.detail, { x, y: y + 0.9, w: 2.95, h: 1.3, fontFace: FONT, fontSize: 10.5, color: GREY, valign: 'top' }); });

  // 출처·검증
  s = slide('자료 출처와 검증', null, 'APPENDIX');
  const datasets = q.all('SELECT * FROM datasets');
  s.addTable([[head('자료'), head('제공'), head('기준일'), head('수집일'), head('비고')], ...datasets.map((d) => [cell(d.title, { fontSize: 10 }), cell(d.provider, { fontSize: 9.5 }), cell(String(d.base_date || '').slice(0, 10), { fontSize: 9.5 }), cell(String(d.fetched_at || '').slice(0, 10), { fontSize: 9.5 }), cell(d.note || '', { fontSize: 9, color: GREY })])],
    { x: 0.45, y: 1.45, w: 12.43, colW: [3.2, 2.6, 1.2, 1.2, 4.23], border: { type: 'solid', color: 'D0CBC0', pt: 0.5 }, rowH: 0.4 });
  if (ir?.verification) s.addText(`검증 AI 점검(${ir.verification.passed ? '통과' : '지적 남음'}${ir.verification.revised ? ' · 지적 반영 후 재검증' : ''}): ${ir.verification.summary}`, { x: 0.45, y: 3.6, w: 12.43, h: 1.6, fontFace: FONT, fontSize: 11, color: INK, valign: 'top' });
  s.addText('지도 © OpenFreeMap · OpenMapTiles · OpenStreetMap contributors   |   지형 Mapzen Terrarium', { x: 0.45, y: 6.5, w: 12.43, h: 0.4, fontFace: FONT, fontSize: 9.5, color: GREY });

  const dir = path.join(config.dataDir, 'gen', ventureId);
  fs.mkdirSync(dir, { recursive: true });
  const name = `IR-${ventureId}-v${ir?.version || 0}.pptx`;
  await pptx.writeFile({ fileName: path.join(dir, name) });
  const deck = { url: `/media/gen/${ventureId}/${name}`, slides: n, images: Object.values(shots).filter(Boolean).length, irVersion: ir?.version || null, at: now() };
  if (ir) kvSet(`deck.${ventureId}.v${ir.version}`, deck);
  if ((getIr(ventureId)?.version || null) === deck.irVersion) kvSet(`deck.${ventureId}`, deck);
  return deck;
}
