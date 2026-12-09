// 데모 영상 준비: 대표 사업을 복제한 ‘진행 시연’ 사업을 Devnet에서 모집부터 운영·분배까지 실제 API와 실제 거래로 진행시킨다.
//   (현장 보고·매출 입력은 시연용 값이다. 예치·지출·분배는 모두 Devnet의 실제 SPL 거래다)
//   PORT=8788 node scripts/video/demo-stage.mjs            → data/submission/demo-stage.json
import fs from 'node:fs';
import path from 'node:path';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const BASE = process.env.DEMO_BASE || 'http://127.0.0.1:8788';
const SRC = process.env.DEMO_VENTURE || 'v_66e3ea029a43';
const OUT = path.resolve('data/submission');
const stamp = Date.now().toString(36).slice(-4);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
const t0 = Date.now(); const log = (...a) => console.log(String(Math.round((Date.now() - t0) / 1000)).padStart(4) + 's', ...a);

async function call(method, url, body, token) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
      return { ...((j && typeof j === 'object' && !Array.isArray(j)) ? j : { data: j }), code: r.status };
    } catch (e) { if (attempt >= 3) throw e; await sleep(2000); }
  }
}
const must = async (method, url, body, token) => { const r = await call(method, url, body, token); if (r.code >= 400) throw new Error(`${method} ${url} → ${r.code} ${r.error || ''}`); return r; };
const keyOf = (secretBase64) => nacl.sign.keyPair.fromSecretKey(Uint8Array.from(Buffer.from(secretBase64, 'base64')));

// 참여자: 데모에 이미 쓰는 시연 회원 세 명(브라우저 테스트 지갑의 키를 그대로 쓴다)
const main = JSON.parse(fs.readFileSync(path.join(OUT, 'demo-state.json'), 'utf8'));
const others = JSON.parse(fs.readFileSync(path.join(OUT, 'demo-members.json'), 'utf8'));
const participant = (nickname, s) => { const kp = keyOf(s.testWallet); return { nickname, token: s.token, kp, address: bs58.encode(kp.publicKey) }; };
const ps = [participant(main.nickname, main), ...Object.entries(others).map(([n, s]) => participant(n, s))];

async function member(name) { // 담당자·업체 계정(지갑 포함). 이름이 이미 있으면 뒤에 구분 글자를 붙인다
  const passcode = 'stage-' + stamp + Math.random().toString(36).slice(2, 8);
  let m = await call('POST', '/api/auth/join', { nickname: name, passcode });
  if (m.code === 409) m = await call('POST', '/api/auth/join', { nickname: name + ' ' + stamp, passcode });
  if (m.code >= 400) throw new Error('가입 실패 ' + name + ' ' + (m.error || m.code));
  const kp = nacl.sign.keyPair(); const address = bs58.encode(kp.publicKey);
  const sig = nacl.sign.detached(new TextEncoder().encode(`Gachi 지갑 연결: ${m.id}`), kp.secretKey);
  await must('POST', '/api/wallets/link', { address, signature: Buffer.from(sig).toString('base64'), kind: 'test' }, m.token);
  return { ...m, kp, address };
}
const bal = async (m) => (await must('GET', `/api/wallets/${m.address}/balance`)).balance;
async function deposit(m, vid, amount) {
  const d = await must('POST', `/api/ventures/${vid}/deposits`, { wallet: m.address, amount }, m.token);
  const sig = nacl.sign.detached(Buffer.from(d.message, 'base64'), m.kp.secretKey);
  return must('POST', `/api/deposits/${d.depositId}/submit`, { txBase64: d.tx, signatureBase64: Buffer.from(sig).toString('base64') }, m.token);
}
// 체인 확인이 늦으면 서버가 503으로 '이어서 처리'를 알려 준다 — 같은 요청을 다시 보낸다
const settle = (what, method, url, body, token) => waitFor(what, async () => { const r = await call(method, url, body, token); if (r.code === 503) return null; if (r.code >= 400) throw new Error(`${method} ${url} → ${r.code} ${r.error || ''}`); return r; }, 40, 4000);
const voteAll = async (members, pid, optionId) => { let last; for (const m of members) last = await must('POST', `/api/proposals/${pid}/vote`, { optionId }, m.token); return last; };
const proposals = async (vid, kind) => (await must('GET', `/api/ventures/${vid}/community`, null, ps[0].token)).proposals.filter((p) => (!kind || p.kind === kind) && p.status === 'voting');
const waitFor = async (what, fn, tries = 60, gap = 5000) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(gap); } throw new Error('기다리다 끝남: ' + what); };
const sample = fs.readdirSync('data/uploads').find((f) => f.startsWith('sample-floorplan'));
const photo = [{ url: '/media/uploads/' + sample, kind: 'site', source: '시연용 자료(실제 현장 사진 아님)' }];
const spendsOf = async (vid) => (await must('GET', `/api/ventures/${vid}/spends`)).spends;
async function payAll(vid, codes, who) { // 조건을 채운 지출을 집행하고 체인 확인까지 기다린다
  return waitFor(codes.join('·') + ' 지급', async () => {
    await call('POST', `/api/ventures/${vid}/auto-execute`, {}, who.token);
    const list = (await spendsOf(vid)).filter((s) => codes.includes(s.budgetCode) && s.status !== 'cancelled');
    return list.length && list.every((s) => s.status === 'confirmed') ? list : null;
  }, 30, 4000);
}

const state = { at: new Date().toISOString(), source: SRC, members: {} };
const save = () => fs.writeFileSync(path.join(OUT, 'demo-stage.json'), JSON.stringify(state, null, 1));

// ── 1. 사업 복제와 담당자 ─────────────────────────────────────
const admin = await member('Gachi 운영팀');
await must('POST', '/api/auth/admin', { code: fs.readFileSync('data/keys/admin-code.txt', 'utf8').trim() }, admin.token);
const { ventureId: vid } = await must('POST', '/api/admin/test-venture', { from: SRC, label: '진행 시연' }, admin.token);
const field = await member('현장 확인 담당'), vendor = await member('해온공간'), vendor2 = await member('바름시공 부산'), manager = await member('찬방 매니저'), recruiter = await member('채용 담당');
for (const [m, role] of [[field, 'field'], [vendor, 'vendor'], [manager, 'manager'], [recruiter, 'recruiter']]) await must('POST', `/api/ventures/${vid}/staff`, { nickname: m.nickname, role }, admin.token);
Object.assign(state, { ventureId: vid, members: Object.fromEntries([['admin', admin], ['field', field], ['vendor', vendor], ['vendor2', vendor2], ['manager', manager], ['recruiter', recruiter]].map(([k, m]) => [k, { nickname: m.nickname, token: m.token, address: m.address }])) }); save();
{ const from = path.resolve('data/gen', SRC), to = path.resolve('data/gen', vid); fs.mkdirSync(to, { recursive: true }); for (const name of fs.readdirSync(from).filter((n) => /^(space-(concept|current)-.*|cue-site)[.]png$/.test(n))) fs.copyFileSync(path.join(from, name), path.join(to, name)); }
log('사업', vid);

// ── 2. 모집 ─────────────────────────────────────────────────
const f0 = await must('GET', `/api/ventures/${vid}/funding`);
const target = f0.breakdown.target;
const amounts = [Math.floor(target * 0.4), Math.floor(target * 0.35)]; amounts.push(target - amounts[0] - amounts[1]);
for (const [i, p] of ps.entries()) { const need = amounts[i] - await bal(p); if (need > 0) await must('POST', '/api/wallets/faucet', { address: p.address, amount: Math.ceil(need / 1e7) * 1e7 }, p.token); }
await must('POST', `/api/ventures/${vid}/funding/open`, { minContribution: 10_000, deadline: new Date(Date.now() + 30 * 86400e3).toISOString() }, admin.token);
for (const [i, p] of ps.entries()) { const r = await deposit(p, vid, amounts[i]); log('예치', p.nickname, won(amounts[i]), r.status); }
const f1 = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
if (f1.raised !== target) throw new Error('모집액 불일치 ' + f1.raised);
log('모집 완료', won(f1.raised), f1.status);

// ── 3. 현장 확인(매물에 올라온 조건 그대로) ────────────────────
const listing = (await must('GET', `/api/ventures/${vid}`)).listing || {};
const fc = (await must('GET', `/api/ventures/${vid}/progress`, null, field.token)).work.find((w) => w.kind === 'field_check');
const fr = await must('POST', `/api/work/${fc.id}/field-check`, { results: { exists: true, vacant: true, leasable: true, feasible: true, areaM2: listing.areaM2?.value ?? 39.6, floor: listing.floor?.value ?? 1, monthlyRent: listing.monthlyRent?.value ?? 400_000, deposit: listing.deposit?.value ?? 5_000_000, condition: '공실, 급배수와 전기 인입 확인' }, photos: photo, takenAt: new Date().toISOString(), notes: '공실과 임대 가능 여부를 확인했습니다. 임대 조건은 매물에 올라온 내용과 같습니다.' }, field.token);
if (fr.changeId) { for (const p of ps) await must('POST', `/api/consents/${fr.changeId}`, { decision: 'agree' }, p.token); log('조건 변경 재동의 3/3'); }
log('현장 확인', fr.passed);

// ── 4. 부지 확정 의결 → 보증금 지급 ───────────────────────────
const site = await waitFor('부지 확정 안건', async () => (await proposals(vid, 'site_confirm'))[0], 12, 2500);
log('부지 확정', (await voteAll(ps, site.id, 'yes')).status);
const landlord = (await must('GET', '/api/server-wallet/landlord' + stamp, null, admin.token)).address;
await must('POST', `/api/ventures/${vid}/payees`, { name: '임대인', wallet: landlord, role: 'landlord' }, admin.token);
const depSpend = (await spendsOf(vid)).find((s) => s.budgetCode === 'deposit');
log('보증금 지급', won(depSpend.amount), (await must('POST', `/api/spends/${depSpend.id}/execute`, {}, manager.token)).status);

// ── 5. 인테리어 가안 의결 → AI 공사 일정 ───────────────────────
const interior = await waitFor('인테리어 안건', async () => (await proposals(vid, 'interior'))[0], 12, 2500);
log('인테리어', (await voteAll(ps, interior.id, interior.options[0].id)).execution?.summary);
const work = await waitFor('AI 공사 일정', async () => { const w = (await must('GET', `/api/ventures/${vid}/progress`, null, ps[0].token)).work.filter((x) => x.kind === 'construction'); return w.length ? w : null; }, 60, 5000);
log('공정', work.map((w) => w.title).join(' → '));

// ── 6. 시공 입찰 → 업체 선정 의결 → 공정별 검수 지급 ───────────
const planned = (await spendsOf(vid)).filter((s) => s.budgetCode === 'interior').reduce((t, s) => t + s.amount, 0);
const round = (n) => Math.round(n / 10000) * 10000;
await must('POST', `/api/ventures/${vid}/quotes`, { amount: round(planned * 0.92), days: 21, scope: 'AI 가안 그대로 시공합니다. 철거, 내부 마감, 전기, 간판 포함. 공정별 사진 보고, 준공 후 1년 하자 보수.', wallet: vendor.address, company: '해온공간' }, vendor.token);
await must('POST', `/api/ventures/${vid}/quotes`, { amount: round(planned * 1.05), days: 16, scope: 'AI 가안 그대로 시공합니다. 야간·주말 공정으로 공사 기간을 줄입니다.', wallet: vendor2.address, company: '바름시공 부산' }, vendor2.token);
const vp = await must('POST', `/api/ventures/${vid}/vendor-proposal`, {}, ps[0].token);
const vRes = await voteAll(ps, vp.id, vp.options.find((o) => o.label.startsWith('해온공간')).id);
log('업체 선정', vRes.status, vRes.execution?.summary);
await must('POST', `/api/work/${work[0].id}/report`, { body: '철거를 마쳤습니다. 폐기물 반출 완료.', photos: photo, takenAt: new Date().toISOString() }, vendor.token);
for (const w of work) { await must('POST', `/api/work/${w.id}/inspection-request`, { note: '공정을 마쳐 검수를 요청합니다.' }, vendor.token); await must('POST', `/api/work/${w.id}/inspection`, { passed: true, note: '현장에서 확인했습니다. 계획대로 시공됨.', photos: photo }, field.token); }
const paid = await payAll(vid, ['interior'], ps[0]);
log('공정별 지급', paid.length + '건', won(paid.reduce((t, s) => t + s.amount, 0)));
for (const w of (await must('GET', `/api/ventures/${vid}/progress`, null, ps[0].token)).work.filter((x) => x.kind === 'pre_opening')) await must('POST', `/api/work/${w.id}/done`, { note: '완료' }, manager.token);

// ── 7. 채용 · 광고 ───────────────────────────────────────────
const hp = await must('POST', `/api/ventures/${vid}/hiring/plan`, {}, ps[0].token);
const h = hp.hiring[0];
const tp = await must('POST', `/api/hiring/${h.id}/propose-terms`, {}, ps[0].token);
log('채용 조건', (await voteAll(ps, tp.id, 'ai')).execution?.summary);
const a1 = await must('POST', `/api/hiring/${h.id}/applicants`, { profile: { alias: '지원자 A', experience: '반찬 전문점 조리 4년', skills: ['대량 조리', '위생 관리', '발주'], desiredWage: h.plan.wage_monthly, summary: '시연용 지원자' }, priv: { name: '시연용 지원자 A', phone: '010-0000-0000', memberNickname: manager.nickname } }, recruiter.token);
await must('POST', `/api/hiring/${h.id}/applicants`, { profile: { alias: '지원자 B', experience: '단체 급식 조리 2년', skills: ['재고 관리'], desiredWage: h.plan.wage_monthly + 300_000, summary: '시연용 지원자' }, priv: { name: '시연용 지원자 B', phone: '010-0000-0001' } }, recruiter.token);
for (const a of (await must('GET', `/api/ventures/${vid}/progress`, null, recruiter.token)).applicants) await must('POST', `/api/applicants/${a.id}/interview`, { score: a.profile.alias.endsWith('A') ? 88 : 74, summary: a.profile.alias.endsWith('A') ? '조리 경력과 위생 관리 경험이 직무와 맞습니다.' : '경력은 짧지만 재고 관리 경험이 있습니다.' }, recruiter.token);
const hire = await must('POST', `/api/hiring/${h.id}/propose-hire`, {}, ps[0].token);
log('채용', (await voteAll(ps, hire.id, a1.id)).execution?.summary);
const media = (await must('GET', '/api/server-wallet/media' + stamp, null, admin.token)).address;
await must('POST', `/api/ventures/${vid}/payees`, { name: '지역 광고 매체', wallet: media, role: 'media' }, admin.token);
const ads = await must('POST', `/api/ventures/${vid}/ads/plan`, { phase: '개업' }, ps[0].token);
const adP = await waitFor('광고 안건', async () => (await proposals(vid, 'ad_plan'))[0], 12, 2500);
log('광고', (await voteAll(ps, adP.id, ads.campaigns[0].id)).execution?.summary);
await must('POST', `/api/campaigns/${ads.campaigns[0].id}/status`, { status: 'running' }, manager.token);

// ── 8. 장비·초도 재고·개업 준비비 의결 → 지급 → 개업 정산 ─────
const supplier = (await must('GET', '/api/server-wallet/supplier' + stamp, null, admin.token)).address;
await must('POST', `/api/ventures/${vid}/payees`, { name: '식자재 공급업체', wallet: supplier, role: 'supplier' }, admin.token);
for (const p of await proposals(vid, 'spend')) await voteAll(ps, p.id, 'yes');
log('개업 준비 지급', (await payAll(vid, ['equipment', 'inventory', 'opening'], ps[0])).length + '건');
const open = await settle('개업 정산', 'POST', `/api/ventures/${vid}/open`, {}, manager.token);
log('개업 정산 — 남는 자본 반환', won(open.settlement.surplus));

// ── 9. 운영: 매출 → 입금 확인 → 비용 → 일일 보고 → 분배 ────────
let ops = await waitFor('AI 품목표', async () => { const o = await must('GET', `/api/ventures/${vid}/operations`, null, manager.token); return o.inventory?.length >= 3 ? o : null; }, 40, 5000);
const dates = [-2, -1, 0].map((d) => new Date(Date.now() + d * 86400e3).toISOString().slice(0, 10));
const sold = [];
for (const [di, date] of dates.entries()) { const lines = ops.inventory.map((i) => ({ sku: i.sku, qty: Math.min(i.qty, Math.max(1, Math.floor((i.qty - i.reorder_point) / 2) + (di === 2 ? 8 : 3))) })); sold.push(await must('POST', `/api/ventures/${vid}/sales`, { date, lines }, manager.token)); ops = await must('GET', `/api/ventures/${vid}/operations`, null, manager.token); }
for (const s of sold.slice(0, 2)) await must('POST', `/api/ventures/${vid}/revenue/${s.ledgerId}/settle`, {}, manager.token);
await must('POST', `/api/ventures/${vid}/bills`, { kind: 'utility', memo: '전기 요금', amount: 180_000, payeeName: '지역 광고 매체', payeeWallet: media }, manager.token);
await call('POST', `/api/ventures/${vid}/auto-execute`, {}, ps[0].token);
const day = await must('POST', `/api/ventures/${vid}/close-day`, { date: dates[2] }, manager.token);
log('일일 보고', day.report?.headline);
const d1 = await must('GET', `/api/ventures/${vid}/operations`, null, ps[0].token);
log('매출', won(d1.totals.revenue), '분배 가능', won(d1.distributable.amount));
if (d1.distributable.amount > 0) { const dist = await settle('분배', 'POST', `/api/ventures/${vid}/distribute`, {}, manager.token); log('분배', won(dist.amount)); state.distributed = dist.amount; }

const chain = await must('GET', `/api/ventures/${vid}/chain`);
Object.assign(state, { target, amounts, txs: chain.txs.length, status: (await must('GET', `/api/ventures/${vid}/funding`)).status, done: true }); save();
log('끝 — 거래', chain.txs.length + '건', '· 상태', state.status);
process.exit(0);
