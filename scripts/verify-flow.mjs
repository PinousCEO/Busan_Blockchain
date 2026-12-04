// 2~4단계 통합 검증: 실제 서버 API + 실제 로컬 Solana 체인 + 실제 AI 호출로 전 과정을 돌린다.
// 검증용 사업(실제 사업계획 복제, 공개 목록에 나오지 않음)과 검증용 회원을 쓴다.
//   node scripts/verify-flow.mjs <원본 venture id> [halt|full|all]
import fs from 'node:fs';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const BASE = 'http://127.0.0.1:' + (process.env.PORT || 8787);
const SRC = process.argv[2];
const MODE = process.argv[3] || 'all';
const stamp = Date.now().toString(36).slice(-5);
const results = [];
let failures = 0;
const ok = (name, cond, detail = '') => { results.push({ name, ok: !!cond, detail }); if (!cond) failures++; console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`); };
const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';

async function call(method, path, body, token) {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { raw: t }; }
  return { ...((j && typeof j === 'object' && !Array.isArray(j)) ? j : { data: j }), code: r.status };
}
const must = async (method, path, body, token) => { const r = await call(method, path, body, token); if (r.code >= 400) throw new Error(`${method} ${path} → ${r.code} ${r.error || ''}`); return r; };

async function member(name, role) {
  const m = await must('POST', '/api/auth/join', { nickname: `${name}${stamp}`, passcode: 'test-1234' });
  const kp = nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const sig = nacl.sign.detached(new TextEncoder().encode(`부산 트윈 지갑 연결: ${m.id}`), kp.secretKey);
  await must('POST', '/api/wallets/link', { address, signature: Buffer.from(sig).toString('base64'), kind: 'test' }, m.token);
  return { ...m, kp, address, role };
}
const bal = async (m) => (await must('GET', `/api/wallets/${m.address}/balance`)).balance;
async function deposit(m, vid, amount) {
  const d = await call('POST', `/api/ventures/${vid}/deposits`, { wallet: m.address, amount }, m.token);
  if (d.code >= 400) return d;
  const sig = nacl.sign.detached(Buffer.from(d.message, 'base64'), m.kp.secretKey);
  return call('POST', `/api/deposits/${d.depositId}/submit`, { txBase64: d.tx, signatureBase64: Buffer.from(sig).toString('base64') }, m.token);
}
async function voteAll(members, pid, optionId) { let last; for (const m of members) last = await call('POST', `/api/proposals/${pid}/vote`, { optionId }, m.token); return last; }
const latestProposal = async (vid, m, kind) => (await must('GET', `/api/ventures/${vid}/community`, null, m.token)).proposals.find((p) => p.kind === kind && p.status === 'voting');
const photo = [{ url: '/media/uploads/' + (fs.readdirSync('data/uploads').find((f) => f.startsWith('sample-floorplan')) || 'none.png'), kind: 'site', source: '검증용 사진(실제 현장 사진 아님)' }];

async function setup(label) {
  const admin = await member('운영자', 'admin');
  const code = fs.readFileSync('data/keys/admin-code.txt', 'utf8').trim();
  await must('POST', '/api/auth/admin', { code }, admin.token);
  const { ventureId: vid } = await must('POST', '/api/admin/test-venture', { from: SRC, label }, admin.token);
  const ps = [await member('참여자가', 'p'), await member('참여자나', 'p'), await member('참여자다', 'p')];
  const field = await member('현장담당', 'field'), vendor = await member('시공업체', 'vendor'), manager = await member('매니저', 'manager'), recruiter = await member('채용담당', 'recruiter');
  for (const [m, role] of [[field, 'field'], [vendor, 'vendor'], [manager, 'manager'], [recruiter, 'recruiter']]) await must('POST', `/api/ventures/${vid}/staff`, { nickname: m.nickname, role }, admin.token);
  await Promise.all(ps.map((p) => must('POST', '/api/wallets/faucet', { address: p.address, amount: 150_000_000 }, p.token)));
  return { admin, vid, ps, field, vendor, manager, recruiter };
}

async function fund(ctx, amounts) {
  const { admin, vid, ps } = ctx;
  const f0 = await must('GET', `/api/ventures/${vid}/funding`);
  ok('모집 목표 = (설립비 + 초기 운영자금) × 1.30', f0.breakdown.target === Math.round((f0.breakdown.setup + f0.breakdown.opex) * 1.3), `${won(f0.breakdown.setup)} + ${won(f0.breakdown.opex)} → ${won(f0.breakdown.target)}`);
  const early = await deposit(ps[0], vid, 1_000_000);
  ok('모집 조건(최소 참여금·기한)을 정하기 전에는 예치 불가', early.code === 409, early.error);
  const noMin = await call('POST', `/api/ventures/${vid}/funding/open`, { deadline: new Date(Date.now() + 30 * 86400e3).toISOString() }, admin.token);
  ok('최소 참여금 없이 모집을 열 수 없음', noMin.code === 400, noMin.error);
  await must('POST', `/api/ventures/${vid}/funding/open`, { minContribution: 100_000, deadline: new Date(Date.now() + 30 * 86400e3).toISOString() }, admin.token);
  const small = await deposit(ps[0], vid, 50_000);
  ok('최소 참여금 미만 예치 거부', small.code === 400, small.error);
  const target = f0.breakdown.target;
  const amts = amounts(target);
  const b0s = await Promise.all(ps.map(bal)); const rs = await Promise.all(ps.map((p, i) => deposit(p, vid, amts[i]))); const b1s = await Promise.all(ps.map(bal));
  for (let i = 0; i < ps.length; i++) ok(`예치 ${i + 1}: 체인 확인`, rs[i].code === 200 && rs[i].status === 'confirmed' && b0s[i] - b1s[i] === amts[i], `${won(amts[i])} · 지갑 ${won(b0s[i])} → ${won(b1s[i])} · ${rs[i].signature?.slice(0, 16)}…`);
  const f1 = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  ok('모집액 = 에스크로 온체인 잔액', f1.raised === target && f1.vault === target, `모집 ${won(f1.raised)}, 금고 ${won(f1.vault)}`);
  ok('경제적 참여 비율 합계 100%', Math.abs(f1.positions.reduce((s, p) => s + p.share, 0) - 1) < 1e-9, f1.positions.map((p) => (p.share * 100).toFixed(1) + '%').join(' / '));
  ok('모집 완료 → 현장 확인 단계', f1.status === 'field_check');
  return { target, amts };
}

async function haltFlow() {
  console.log('\n[A] 현장 전제 실패 → 전액 환급');
  const ctx = await setup('검증A');
  const { vid, ps, field } = ctx;
  const { amts } = await fund(ctx, (t) => [Math.floor(t * 0.5), Math.floor(t * 0.3), t - Math.floor(t * 0.5) - Math.floor(t * 0.3)]);
  const outsider = await call('GET', `/api/ventures/${vid}/community`, null, field.token);
  ok('커뮤니티: 담당자는 열람 가능, 비참여 회원은 불가', outsider.code === 200 && (await call('GET', `/api/ventures/${vid}/community`, null, (await member('외부인', 'x')).token)).code === 403);
  const prog = await must('GET', `/api/ventures/${vid}/progress`, null, field.token);
  const fc = prog.work.find((w) => w.kind === 'field_check');
  ok('현장 담당자에게 확인 업무 배정', !!fc && fc.assigneeRole === 'field', fc?.title);
  const sp0 = await must('GET', `/api/ventures/${vid}/spends`);
  ok('현장 확인 전 집행된 지출 없음', sp0.spends.every((s) => s.status !== 'confirmed'));
  const before = await Promise.all(ps.map(bal));
  const r = await must('POST', `/api/work/${fc.id}/field-check`, { results: { exists: true, vacant: false, leasable: false, feasible: true }, photos: photo, takenAt: new Date().toISOString(), notes: '검증: 1층에 다른 업소가 영업 중' }, field.token);
  ok('핵심 전제 실패 → 사업 중단', r.passed === false && r.halt?.fullRefund === true, r.halt?.reason);
  const after = await Promise.all(ps.map(bal));
  ok('예치금 전액이 각 지갑으로 반환(온체인)', after.every((b, i) => b - before[i] === amts[i]), after.map((b, i) => won(b - before[i])).join(' / '));
  const f = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  ok('에스크로 잔액 0, 상태 중단, 환급 내역 기록', f.vault === 0 && f.status === 'halted' && f.halt && f.mine.payouts.some((p) => p.kind === 'refund' && p.status === 'paid'), `반환 ${won(f.refunded)}`);
  const again = await deposit(ps[0], vid, 1_000_000);
  ok('중단된 사업에는 예치 불가(다른 부지로 자동 이동 없음)', again.code === 409, again.error);
  return ctx;
}

async function fullFlow() {
  console.log('\n[B] 모집 → 현장 확인 → 재동의 → 부지·인테리어 의결 → 공사 → 채용 → 광고 → 개업 정산 → 운영 → 분배 → 추가 모집 → 종료');
  const ctx = await setup('검증B');
  const { admin, vid, ps, field, vendor, manager, recruiter } = ctx;
  const { target } = await fund(ctx, (t) => [Math.floor(t * 0.4), Math.floor(t * 0.35), t - Math.floor(t * 0.4) - Math.floor(t * 0.35)]);

  // 현장 확인: 실제 임대료가 가정보다 높음 → 예산 재계산 → 재동의
  const prog = await must('GET', `/api/ventures/${vid}/progress`, null, field.token);
  const fc = prog.work.find((w) => w.kind === 'field_check');
  const f0 = await must('GET', `/api/ventures/${vid}/funding`);
  const r = await must('POST', `/api/work/${fc.id}/field-check`, { results: { exists: true, vacant: true, leasable: true, feasible: true, areaM2: 30, floor: 1, monthlyRent: 1_500_000, deposit: 15_000_000, condition: '철거 완료, 급배수 있음' }, photos: photo, takenAt: new Date().toISOString(), notes: '검증: 공실 확인, 임대료 150만원' }, field.token);
  const f1 = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  ok('현장 조건 반영 → 모집 목표 재계산 → 재동의 절차', r.passed && !!r.changeId && f1.breakdown.target > f0.breakdown.target, `${won(f0.breakdown.target)} → ${won(f1.breakdown.target)}`);
  // 재동의: 2명 동의, 1명 철회
  await must('POST', `/api/consents/${r.changeId}`, { decision: 'agree' }, ps[0].token);
  await must('POST', `/api/consents/${r.changeId}`, { decision: 'agree' }, ps[1].token);
  const b0 = await bal(ps[2]);
  const wd = await must('POST', `/api/consents/${r.changeId}`, { decision: 'withdraw' }, ps[2].token);
  const b1 = await bal(ps[2]);
  const f2 = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  const p2amt = f1.positions.find((p) => !p.me && p.nickname === ps[2].nickname)?.amount ?? (target - Math.floor(target * 0.4) - Math.floor(target * 0.35));
  ok('철회 금액은 체인에서 반환되고 모집액에서 빠짐(중복 계산 없음)', b1 - b0 === p2amt && f2.raised === target - p2amt && f2.vault === f2.raised, `반환 ${won(b1 - b0)}, 모집 ${won(f2.raised)}, 금고 ${won(f2.vault)}`);
  ok('부족분만큼 추가 참여 모집이 열림', f2.round?.kind === 'top_up' && f2.remaining === f1.breakdown.target - f2.raised, `부족 ${won(f2.remaining)}`);
  const late = await member('참여자라', 'p'); await must('POST', '/api/wallets/faucet', { address: late.address, amount: 150_000_000 }, late.token);
  const dl = await deposit(late, vid, f2.remaining);
  ok('신규 참여자 예치로 변경된 목표 달성', dl.code === 200, won(f2.remaining));
  const voters = [ps[0], ps[1], late];

  // 부지 확정 의결 (1인 1표)
  const site = await latestProposal(vid, ps[0], 'site_confirm');
  const notMember = await call('POST', `/api/proposals/${site.id}/vote`, { optionId: 'yes' }, ps[2].token);
  ok('철회한 회원은 투표 불가', notMember.code === 403, notMember.error);
  await call('POST', `/api/proposals/${site.id}/vote`, { optionId: 'no' }, ps[0].token);
  await call('POST', `/api/proposals/${site.id}/vote`, { optionId: 'yes' }, ps[0].token); // 같은 회원이 다시 눌러도 한 표
  const mid = (await must('GET', `/api/ventures/${vid}/community`, null, ps[0].token)).proposals.find((p) => p.id === site.id);
  ok('같은 회원은 한 표(선택 변경만 가능)', mid.tally.voted === 1 && mid.tally.counts.yes === 1 && mid.tally.counts.no === 0, `투표 ${mid.tally.voted}/${mid.tally.eligible}`);
  const siteRes = await voteAll([ps[1], late], site.id, 'yes');
  ok('부지 확정 가결 → 실행', siteRes.status === 'passed' && siteRes.execution?.status === 'done', siteRes.execution?.summary);

  // 지출 조건: 수취인 미승인 상태에서는 집행 불가
  let sp = await must('GET', `/api/ventures/${vid}/spends`);
  const dep = sp.spends.find((s) => s.budgetCode === 'deposit');
  const tryExec = await call('POST', `/api/spends/${dep.id}/execute`, {}, manager.token);
  ok('조건 미충족 지출은 집행 거부(승인된 수취인 없음)', tryExec.code === 409, tryExec.error);
  const landlord = (await must('GET', '/api/server-wallet/landlord' + stamp, null, admin.token)).address;
  await must('POST', `/api/ventures/${vid}/payees`, { name: '임대인(검증)', wallet: landlord, role: 'landlord' }, admin.token);
  const ex = await must('POST', `/api/spends/${dep.id}/execute`, {}, manager.token);
  ok('조건 충족 후 보증금 집행(온체인)', ex.status === 'confirmed' && (await must('GET', `/api/wallets/${landlord}/balance`)).balance === dep.amount, `${won(dep.amount)} · ${ex.signature?.slice(0, 16)}…`);

  // 인테리어 가안 의결
  const interior = await latestProposal(vid, ps[0], 'interior');
  const pick = interior.options[0];
  const intRes = await voteAll(voters, interior.id, pick.id);
  ok('인테리어 가안 의결 → 예산에 반영', intRes.status === 'passed' && intRes.execution?.status === 'done', intRes.execution?.summary);

  // 공사: AI 일정 → 견적 → 업체 선정 → 진행 보고 → 검수 → 공정별 지급
  let work = [];
  for (let i = 0; i < 40 && !work.length; i++) { await new Promise((r2) => setTimeout(r2, 5000)); work = (await must('GET', `/api/ventures/${vid}/progress`, null, ps[0].token)).work.filter((w) => w.kind === 'construction'); }
  ok('AI가 공사 일정을 공정으로 작성', work.length >= 3, work.map((w) => w.title).join(' → '));
  const vw = (await must('GET', '/api/server-wallet/vendor' + stamp, null, admin.token)).address;
  sp = await must('GET', `/api/ventures/${vid}/spends`);
  const planned = sp.spends.filter((s) => s.budgetCode === 'interior').reduce((t, s) => t + s.amount, 0);
  await must('POST', `/api/ventures/${vid}/quotes`, { amount: Math.round(planned * 0.92), days: 18, scope: '검증 견적 A — 전 공정', wallet: vw, company: '가나시공(검증)' }, vendor.token);
  await must('POST', `/api/ventures/${vid}/quotes`, { amount: Math.round(planned * 1.05), days: 14, scope: '검증 견적 B — 전 공정', wallet: landlord, company: '다라시공(검증)' }, vendor.token);
  const vp = await must('POST', `/api/ventures/${vid}/vendor-proposal`, {}, ps[0].token);
  const vRes = await voteAll(voters, vp.id, vp.options.find((o) => o.label.startsWith('가나')).id);
  ok('업체 견적 비교 의결 → 수취인 승인', vRes.status === 'passed', vRes.execution?.summary);
  const first = work[0];
  await must('POST', `/api/work/${first.id}/report`, { body: '검증: 철거 진행', photos: photo, takenAt: new Date().toISOString() }, vendor.token);
  const noInsp = await must('GET', `/api/ventures/${vid}/spends`);
  ok('검수 전에는 공정 대금 미지급', noInsp.spends.filter((s) => s.budgetCode === 'interior').every((s) => s.status !== 'confirmed'));
  await must('POST', `/api/work/${first.id}/report`, { body: '검증: 배관 위치 변경으로 2일 지연', photos: photo, daysDelta: 2, kind: 'change' }, vendor.token);
  const vb0 = (await must('GET', `/api/wallets/${vw}/balance`)).balance;
  for (const w of work) await must('POST', `/api/work/${w.id}/inspection-request`, { note: '검수 요청' }, vendor.token);
  await Promise.all(work.map((w) => must('POST', `/api/work/${w.id}/inspection`, { passed: true, note: '검증: 검수 통과', photos: photo }, field.token)));
  await must('POST', `/api/ventures/${vid}/auto-execute`, {}, ps[0].token);
  sp = await must('GET', `/api/ventures/${vid}/spends`);
  const paidInt = sp.spends.filter((s) => s.budgetCode === 'interior' && s.status === 'confirmed').reduce((t, s) => t + s.amount, 0);
  const vb1 = (await must('GET', `/api/wallets/${vw}/balance`)).balance;
  ok('검수 통과한 공정만 조건부 지급(온체인)', paidInt > 0 && vb1 - vb0 === paidInt, `${won(paidInt)} 지급`);
  const p3 = await must('GET', `/api/ventures/${vid}/progress`, null, ps[0].token);
  ok('공사 완료 알림과 개업 준비 현황', !!p3.construction?.completedAt && p3.readiness?.find((x) => x.key === 'facility')?.ok, p3.readiness.map((x) => `${x.label}:${x.ok ? '완료' : '대기'}`).join(' '));
  for (const w of p3.work.filter((x) => x.kind === 'pre_opening')) await must('POST', `/api/work/${w.id}/done`, { note: '검증 완료' }, manager.token);

  // 채용
  const hp = await must('POST', `/api/ventures/${vid}/hiring/plan`, {}, ps[0].token);
  ok('AI 채용 계획(직무·급여안·공고·면접 질문)', hp.hiring.length > 0 && hp.hiring[0].plan.interview_questions?.length > 0, hp.hiring.map((h) => `${h.role} ${won(h.plan.wage_monthly)}`).join(', '));
  const h = hp.hiring[0];
  await must('POST', `/api/hiring/${h.id}/wage-opinion`, { value: h.plan.wage_monthly + 200_000, body: '검증 의견' }, ps[0].token);
  const ws = await must('POST', `/api/hiring/${h.id}/wage-opinion`, { value: h.plan.wage_monthly - 100_000, body: '검증 의견' }, ps[1].token);
  ok('급여 의견 분포와 평균', ws.count === 2 && ws.avg === h.plan.wage_monthly + 50_000, `평균 ${won(ws.avg)}`);
  const tp = await must('POST', `/api/hiring/${h.id}/propose-terms`, {}, ps[0].token);
  const tRes = await voteAll(voters, tp.id, 'ai');
  ok('채용 조건 의결 → 공고(외부 서비스 미연결은 샌드박스로 표시)', tRes.status === 'passed' && /샌드박스/.test(tRes.execution?.summary || ''), tRes.execution?.summary);
  const a1 = await must('POST', `/api/hiring/${h.id}/applicants`, { profile: { alias: '지원자 A', experience: '카페 매니저 3년', skills: ['발주', '위생 관리'], desiredWage: h.plan.wage_monthly, summary: '검증용 지원자' }, priv: { name: '검증용 이름', phone: '010-0000-0000', memberNickname: manager.nickname } }, recruiter.token);
  await must('POST', `/api/hiring/${h.id}/applicants`, { profile: { alias: '지원자 B', experience: '편의점 점장 2년', skills: ['재고'], desiredWage: h.plan.wage_monthly + 300_000, summary: '검증용 지원자' }, priv: { name: '검증용 이름2', phone: '010-0000-0001' } }, recruiter.token);
  const pubView = await must('GET', `/api/ventures/${vid}/progress`, null, ps[0].token);
  const recView = await must('GET', `/api/ventures/${vid}/progress`, null, recruiter.token);
  ok('지원자 연락처는 채용 담당만, 참여자에게는 평가 자료만', pubView.applicants.length === 2 && pubView.applicants.every((a) => !a.private) && recView.applicants.every((a) => a.private?.phone));
  for (const a of recView.applicants) await must('POST', `/api/applicants/${a.id}/interview`, { score: a.profile.alias.endsWith('A') ? 88 : 74, summary: '검증 면접 결과' }, recruiter.token);
  await must('POST', `/api/applicants/${a1.id}/opinion`, { kind: 'rating', value: 5 }, ps[0].token);
  await must('POST', `/api/applicants/${a1.id}/opinion`, { kind: 'question', body: '바쁜 점심 시간 운영 경험이 있습니까?' }, ps[1].token);
  const hpz = await must('POST', `/api/hiring/${h.id}/propose-hire`, {}, ps[0].token);
  const hRes = await voteAll(voters, hpz.id, a1.id);
  const staff = (await must('GET', `/api/ventures/${vid}/staff`)).staff;
  ok('매니저 채용 의결 → 운영 담당자로 연결', hRes.status === 'passed' && staff.some((s) => s.nickname === manager.nickname && s.role === 'manager'), hRes.execution?.summary);

  // 광고
  const media = (await must('GET', '/api/server-wallet/media' + stamp, null, admin.token)).address;
  await must('POST', `/api/ventures/${vid}/payees`, { name: '지역 광고 매체(검증)', wallet: media, role: 'media' }, admin.token);
  const ads = await must('POST', `/api/ventures/${vid}/ads/plan`, { phase: '개업' }, ps[0].token);
  ok('AI 광고안 여러 개(목적·대상·채널·문구·예산·성과 확인)', ads.campaigns.length >= 2 && ads.campaigns.every((c) => c.plan.copy && c.plan.measure && c.plan.budget > 0), ads.campaigns.map((c) => `${c.plan.name} ${won(c.plan.budget)}`).join(' | '));
  const adP = await latestProposal(vid, ps[0], 'ad_plan');
  const adRes = await voteAll(voters, adP.id, ads.campaigns[0].id);
  ok('광고안 의결 → 승인', adRes.status === 'passed', adRes.execution?.summary);
  const cid = ads.campaigns[0].id;
  const run = await must('POST', `/api/campaigns/${cid}/status`, { status: 'running' }, manager.token);
  ok('광고 집행 중(광고비 온체인 지급)', run.status === 'running' && run.spent === ads.campaigns[0].plan.budget && (await must('GET', `/api/wallets/${media}/balance`)).balance === run.spent, won(run.spent));
  const chg = await must('POST', `/api/campaigns/${cid}/change`, { copy: '검증: 문구 변경' }, manager.token);
  ok('승인 후 광고 문구 변경은 기록되고 알림', chg.changes.length === 1 && chg.changes[0].major && chg.changes[0].afterApproval);
  const skip = await call('POST', `/api/campaigns/${cid}/status`, { status: 'reported' }, manager.token);
  ok('광고 상태는 준비→승인→집행 중→종료→성과 보고 순서만', skip.code === 409, skip.error);
  await must('POST', `/api/campaigns/${cid}/status`, { status: 'ended' }, manager.token);
  const rep = await must('POST', `/api/campaigns/${cid}/report`, { reach: 4200, couponsRedeemed: 61, visitsDuringPeriod: 880, note: '검증용 성과 입력' }, manager.token);
  ok('광고 성과 보고와 AI 분석·다음 제안', rep.status === 'reported' && rep.results.analysis.next?.length > 0, rep.results.analysis.summary?.slice(0, 70));

  // 장비·초도 재고 지출(조건 충족 → 집행)
  const supplier = (await must('GET', '/api/server-wallet/supplier' + stamp, null, admin.token)).address;
  await must('POST', `/api/ventures/${vid}/payees`, { name: '식자재 공급업체(검증)', wallet: supplier, role: 'supplier' }, admin.token);
  const big0 = (await must('GET', `/api/ventures/${vid}/spends`)).spends.find((s) => s.budgetCode === 'equipment');
  ok('큰 지출(장비)은 의결 전 집행 불가', big0 && !big0.executable && big0.conditions.some((c) => c.type === 'proposal' && !c.met), big0?.conditions.filter((c) => !c.met).map((c) => c.label).join(', '));
  for (const p of (await must('GET', `/api/ventures/${vid}/community`, null, ps[0].token)).proposals.filter((x) => x.kind === 'spend' && x.status === 'voting')) await voteAll(voters, p.id, 'yes');
  await must('POST', `/api/ventures/${vid}/auto-execute`, {}, ps[0].token);
  const sp2 = await must('GET', `/api/ventures/${vid}/spends`);
  ok('장비·초도 재고·개업 준비비: 의결·수취인 승인 후 집행(온체인)', ['equipment', 'inventory', 'opening'].every((c) => sp2.spends.find((s) => s.budgetCode === c)?.status === 'confirmed'), ['equipment', 'inventory', 'opening'].map((c) => `${c}:${sp2.spends.find((s) => s.budgetCode === c)?.status}`).join(' '));

  // 개업 정산: 초과 자본 반환
  const prev = await must('GET', `/api/ventures/${vid}/opening-preview`);
  ok('개업 정산 미리보기: 같은 비용을 두 번 빼지 않음', prev.surplus === Math.max(0, prev.vault - prev.unpaidCommitted - prev.opexStillNeeded) && prev.opexStillNeeded === Math.max(0, prev.planned.opex - prev.paidOpex), `금고 ${won(prev.vault)} − 미지급 ${won(prev.unpaidCommitted)} − 운영자금 ${won(prev.opexStillNeeded)} = ${won(prev.surplus)}`);
  const wb = await Promise.all(voters.map(bal));
  const fb = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  const open = await must('POST', `/api/ventures/${vid}/open`, {}, manager.token);
  const wa = await Promise.all(voters.map(bal));
  const fa = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
  const returned = wa.reduce((s, b, i) => s + b - wb[i], 0);
  ok('초과 자본을 참여 비율대로 반환(온체인, 영업 수익과 구분)', returned === open.settlement.surplus && open.settlement.surplus > 0 && fa.surplusReturned === returned && fa.distributed === 0, `${won(returned)} 반환: ${wa.map((b, i) => won(b - wb[i])).join(' / ')}`);
  ok('반환 후에도 참여 비율 유지', fb.positions.every((p) => Math.abs(p.share - fa.positions.find((x) => x.nickname === p.nickname).share) < 1e-12));
  ok('30% 예비비를 계속 보관하지 않음', fa.vault === open.settlement.unpaidCommitted + open.settlement.opexStillNeeded, `금고 ${won(fa.vault)}`);

  // 운영: 판매 → 입금 확인 → 비용 → 일일 보고 → 분배
  let ops = await must('GET', `/api/ventures/${vid}/operations`, null, manager.token);
  ok('AI 품목표·초도 재고', ops.inventory.length >= 5, ops.inventory.slice(0, 4).map((i) => `${i.name} ${i.qty}`).join(', '));
  const dates = [-2, -1, 0].map((d) => new Date(Date.now() + d * 86400e3).toISOString().slice(0, 10));
  const sold = [];
  for (const [di, date] of dates.entries()) { const lines = ops.inventory.map((i) => ({ sku: i.sku, qty: Math.min(i.qty, Math.max(1, Math.floor((i.qty - i.reorder_point) / 2) + (di === 2 ? 8 : 3))) })); const s = await must('POST', `/api/ventures/${vid}/sales`, { date, lines }, manager.token); sold.push(s); ops = await must('GET', `/api/ventures/${vid}/operations`, null, manager.token); }
  const d0 = await must('GET', `/api/ventures/${vid}/operations`, null, ps[0].token);
  ok('미입금 매출은 분배 대상이 아님', d0.cash.receivable === sold.reduce((s, x) => s + x.revenue, 0) && d0.distributable.amount === 0, `미입금 ${won(d0.cash.receivable)}, 분배 가능 ${won(d0.distributable.amount)}`);
  await Promise.all(sold.slice(0, 2).map((s) => must('POST', `/api/ventures/${vid}/revenue/${s.ledgerId}/settle`, {}, manager.token)));
  const bill = await must('POST', `/api/ventures/${vid}/bills`, { kind: 'utility', memo: '검증: 전기 요금', amount: 180_000, payeeName: '지역 광고 매체(검증)', payeeWallet: media }, manager.token);
  ok('월 운영 범위 안 반복 지출은 의결 없이 준비', bill.routine === true && !bill.proposalId);
  const big = await must('POST', `/api/ventures/${vid}/bills`, { kind: 'other', memo: '검증: 냉장고 수리', amount: 3_000_000, payeeName: '식자재 공급업체(검증)', payeeWallet: supplier }, manager.token);
  ok('운영 범위를 넘는 지출은 의결 필요', big.routine === false && !!big.proposalId);
  await must('POST', `/api/ventures/${vid}/auto-execute`, {}, ps[0].token);
  await must('POST', `/api/ventures/${vid}/issues`, { kind: 'facility', body: '검증: 냉장 쇼케이스 온도 경고 1회' }, manager.token);
  const day = await must('POST', `/api/ventures/${vid}/close-day`, { date: dates[2] }, manager.token);
  ok('AI 일일 운영 보고(매출·비용·재고·문제·다음 할 일)', !!day.report.headline && Array.isArray(day.report.next), day.report.headline);
  ok('재고 부족 → 필요한 수량·비용의 발주안', !!day.order && day.order.lines.length > 0 && day.order.total > 0, `${day.order?.lines.length}개 품목 ${won(day.order?.total || 0)} · ${day.order?.routine ? '반복 발주 범위' : '의결 필요'}`);
  const d1 = await must('GET', `/api/ventures/${vid}/operations`, null, ps[0].token);
  ok('회계상 손익과 사용 가능 현금, 내 분배 대상 금액을 따로 표시', d1.totals.profit !== undefined && d1.cash.vault != null && d1.mine && d1.distributable.amount >= 0, `손익 ${won(d1.totals.profit)}, 금고 ${won(d1.cash.vault)}, 분배 가능 ${won(d1.distributable.amount)}, 내 몫 ${won(d1.mine.accrued)}`);
  ok('매출 전액을 곧바로 나누지 않음', d1.distributable.amount < d1.totals.revenue, `매출 ${won(d1.totals.revenue)} > 분배 가능 ${won(d1.distributable.amount)}`);
  if (d1.distributable.amount > 0) {
    const db = await Promise.all(voters.map(bal)); const dist = await must('POST', `/api/ventures/${vid}/distribute`, {}, manager.token); const da = await Promise.all(voters.map(bal));
    ok('확정된 분배 가능 현금만 비율대로 지급(온체인)', da.reduce((s, b, i) => s + b - db[i], 0) === dist.amount, `${won(dist.amount)}: ${da.map((b, i) => won(b - db[i])).join(' / ')}`);
  } else ok('분배 가능 현금이 없으면 분배하지 않음', (await call('POST', `/api/ventures/${vid}/distribute`, {}, manager.token)).code === 409, '운영 여유자금·지급 예정 비용 차감 후 0원');

  // 추가 모집(운영 중): 기존 참여자 의결 → 신규 참여
  const xf = await must('POST', `/api/ventures/${vid}/extra-funding`, { amount: 10_000_000, purpose: '검증: 배달 설비 추가' }, ps[0].token);
  ok('추가 모집안: 목적·금액·신규 조건·기존 비율 영향', xf.dilution.members.length === voters.length && xf.dilution.newHoldersShare > 0, `신규 단가 ${xf.dilution.unitPrice}, 신규 몫 ${(xf.dilution.newHoldersShare * 100).toFixed(1)}%`);
  const newbie = await member('신규참여', 'p'); await must('POST', '/api/wallets/faucet', { address: newbie.address, amount: 150_000_000 }, newbie.token);
  const pre = await deposit(newbie, vid, 10_000_000);
  ok('기존 참여자 의결 전에는 신규 참여 불가', pre.code === 409, pre.error);
  const xRes = await voteAll(voters, xf.proposal.id, 'yes');
  ok('추가 모집 가결 → 라운드 개시', xRes.status === 'passed', xRes.execution?.summary);
  const nd = await deposit(newbie, vid, 10_000_000);
  const fx = await must('GET', `/api/ventures/${vid}/funding`, null, newbie.token);
  const expected = xf.dilution.newHoldersShare;
  ok('승인된 조건대로 신규 참여자의 비율 반영', nd.code === 200 && Math.abs(fx.mine.share - expected) < 1e-9, `${(fx.mine.share * 100).toFixed(2)}% (예상 ${(expected * 100).toFixed(2)}%)`);
  const all4 = [...voters, newbie];

  // 개선·매각·종료
  const ex2 = await must('POST', `/api/ventures/${vid}/exit-options`, {}, ps[0].token);
  ok('AI 개선·매각·종료 대안(비용·자산·채무·절차)', ex2.proposal.options.length >= 3 && ex2.proposal.options.every((o) => o.steps?.length), ex2.proposal.options.map((o) => o.label).join(' | '));
  const closeOpt = ex2.proposal.options.find((o) => ['close', 'sell'].includes(o.type)) || ex2.proposal.options.at(-1);
  const eRes = await voteAll(all4, ex2.proposal.id, closeOpt.id);
  ok('방향 의결 → 담당자 업무 배정', eRes.status === 'passed' && eRes.execution?.status === 'done', eRes.execution?.summary);
  if (['close', 'sell'].includes(closeOpt.type)) {
    const lb = await Promise.all(all4.map(bal)); const fl = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
    const liq = await must('POST', `/api/ventures/${vid}/liquidate`, { assetProceeds: 6_000_000, proceedsNote: '검증: 집기 매각', liabilities: [{ name: '식자재 공급업체(검증)', wallet: supplier, amount: 400_000 }] }, admin.token);
    const la = await Promise.all(all4.map(bal)); const fz = await must('GET', `/api/ventures/${vid}/funding`, null, ps[0].token);
    ok('종료 정산: 자산·채무 정리 후 잔여 자금을 비율대로 반환', la.reduce((s, b, i) => s + b - lb[i], 0) === liq.residual && liq.residual === fl.vault + 6_000_000 - 400_000 && fz.vault === 0 && fz.status === 'closed', `잔여 ${won(liq.residual)}: ${la.map((b, i) => won(b - lb[i])).join(' / ')}`);
  }
  const chainTx = await must('GET', `/api/ventures/${vid}/chain`);
  ok('모든 자금 이동이 온체인 기록으로 남음', chainTx.txs.length > 15 && chainTx.txs.every((t) => t.status === 'confirmed'), `${chainTx.txs.length}건`);
  return ctx;
}

console.log('검증 시작', new Date().toISOString(), '원본', SRC);
const t0 = Date.now();
const out = {};
try { if (MODE !== 'full') out.A = (await haltFlow()).vid; if (MODE !== 'halt') out.B = (await fullFlow()).vid; } catch (e) { failures++; console.error('\n중단:', e.message); results.push({ name: '실행 중단', ok: false, detail: e.message }); }
console.log(`\n결과: ${results.filter((r) => r.ok).length}/${results.length} 통과 · ${Math.round((Date.now() - t0) / 1000)}초 · 검증용 사업 ${JSON.stringify(out)}`);
fs.writeFileSync('data/verify-flow-result.json', JSON.stringify({ at: new Date().toISOString(), mode: MODE, ventures: out, passed: results.filter((r) => r.ok).length, total: results.length, results }, null, 1));
process.exit(failures ? 1 : 0);
