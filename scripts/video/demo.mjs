// 데모 영상: 실행 중인 Devnet 시연 앱을 실제로 조작하며 녹화한다. 제목·자막·맺음 화면 없이 제품 화면만으로 설명한다.
//   1) 대표 사업(모집 중): 3D 지도와 매물 → 상권 분석·사업안 비교·리스크 → 매장 3D → AI 투자설명회·질문 → 지갑 서명 예치(Devnet 실제 거래)
//   2) 진행 시연 사업(demo-stage.mjs 가 데모 환경에서 개업·운영까지 진행시켜 둔 복제 사업): 현장 확인 → 투표 → 시공 입찰제 → 조건부 지출
//      → 운영 보고와 분배 → Solana 금고 프로그램
//   준비: demo-prep.mjs → demo-seed.mjs(선택) → demo-stage.mjs
//   실행: node --env-file-if-exists=.env scripts/video/demo.mjs      (--dry: 예치를 보내지 않고 흐름만 확인)
//   결과: data/submission/gachi-demo.mp4 · .ko.srt
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { launch, sleep, screenRecorder, mux, probe, srt, chromePath } from './recorder.mjs';
import { narrateEdge } from './edge-voice.mjs';
import { openStage, W, H, SCALE } from './stage.mjs';

const BASE = process.env.DEMO_BASE || 'http://127.0.0.1:8788';
const V = 'v_66e3ea029a43';
const OUT = path.resolve('data/submission'); const TMP = path.resolve('data/gen/_demo'); fs.mkdirSync(TMP, { recursive: true });
const state = JSON.parse(fs.readFileSync(path.join(OUT, 'demo-state.json'), 'utf8'));
const staged = JSON.parse(fs.readFileSync(path.join(OUT, 'demo-stage.json'), 'utf8'));
const S = staged.ventureId;
const DRY = process.argv.includes('--dry');
const api = async (url, token) => (await fetch(BASE + url, { headers: token ? { authorization: 'Bearer ' + token } : {} })).json();
const man = (n) => (n / 10000).toLocaleString('ko-KR') + '만 원'; // 23760000 → 2,376만 원

// ── 화면에 나올 숫자를 앱에서 읽어 대본에 그대로 쓴다 ──────────
const board = await api(`/api/ventures/${S}/bids`, state.token);
const estimate = board.reference?.estimate, awarded = board.awarded?.amount;
if (!estimate || !awarded || (board.offers || []).length < 2) throw new Error('시연 사업의 입찰 자료를 읽지 못했습니다 — demo-stage.mjs 를 다시 실행하세요.');
if (awarded >= estimate) throw new Error('선정 금액이 기획 견적보다 낮지 않습니다 — 대본을 확인하세요.');

// ── 대본(장면마다 한 번에 낭독한다). 데모 환경에서 미리 진행한 결과는 그렇게 밝힌다 ──
const L = {
  intro: 'Gachi는 AI가 기획한 동네 가게에, 여러 사람이 처음부터 같이 투자하는 서비스입니다. 지금 보시는 화면은 부산 3D 지도입니다. 실제 임대 매물과 빈 점포 후보 384곳이 올라와 있습니다.',
  // 상권 분석의 실제 범위(server/mcp/planning-servers.js): 부산 전체 상가정보 15만 7천여 곳 · 행정동 주민등록 인구 · 150/300/500m 경쟁 점포 · 업종별 수요·포화·적합 지수 · 검증 AI의 반박
  analysis: '매물 하나를 열어 보겠습니다. AI가 부산 전체 업소 15만 7천여 곳의 자료와 인구 통계로 이 주변 상권을 분석했습니다. 업종별 수요와 경쟁 점포를 따져서 사업안 세 가지를 비교하고, 검증 AI가 위험 요인을 한 번 더 짚어 줍니다.',
  space: '인테리어 시안별로 빈 가게가 어떻게 바뀌는지 3D로 볼 수 있고, 예상 비용도 같이 나옵니다.',
  ir: '투자설명회는 AI가 음성으로 진행합니다. 질문을 하면 근거를 들어서 답해 줍니다.',
  sign: '투자할 때는 본인 지갑으로 직접 서명합니다. 데모에서는 Devnet 테스트 토큰을 씁니다.',
  vault: '투자금은 사업별 Solana 금고에 보관되고, 거래는 전부 Explorer에서 확인할 수 있습니다.',
  after: '이제 모집이 끝난 뒤를 보여 드리겠습니다. 데모 환경에서 개업과 운영 단계까지 미리 진행해 둔 사업입니다.',
  field: '먼저 현장 담당자가 공실 여부와 임대 조건을 확인합니다. 조건이 계획과 다르면, 바뀐 예산으로 다시 동의를 받습니다.',
  votes: '부지 확정, 인테리어, 채용, 광고 같은 중요한 일은 투자자들이 투표로 정합니다.',
  bids: '시공 업체는 입찰제로 정합니다. AI가 만든 기획 견적을 여러 업체가 보고 각자 금액을 써 냅니다. 그래서 공사비를 더 합리적으로 맞출 수 있습니다.',
  bidsDemo: `데모 환경에서는 기획 견적 ${man(estimate)}보다 낮은 ${man(awarded)}을 써 낸 업체가 투표로 선정됐습니다.`,
  spends: '금고의 돈은 정해진 조건을 모두 채워야 나갑니다. 공사 대금도 공정마다 현장 검수를 통과한 뒤에 지급됩니다.',
  ops: '개업한 뒤에는 AI가 매일 매출과 재고를 정리해서 보고합니다. 이익이 확정되면 투자 비율대로 각자의 지갑에 분배됩니다.',
  program: '지출 승인 규칙은 Solana 프로그램으로 만들어서 Devnet에 배포했습니다. 조건을 채우지 못한 지출은 전부 거부되는 것도 확인했습니다.',
  end: 'AI가 기획하고, 투자자가 결정하고, 돈의 흐름은 모두 Solana에 기록됩니다. 지금까지 솔라나 프로젝트 ‘가치’를 소개해 드렸습니다.',
};

// ── 준비: 음성(받아쓰기로 검증), Explorer 화면 ────────────────
const keys = Object.keys(L);
const made = await narrateEdge(keys.map((k) => L[k]), { voice: process.env.DEMO_VOICE || 'ko-KR-HyunsuMultilingualNeural', rate: process.env.DEMO_RATE || '+0%' }); // 목소리: Edge 한국어 음성 Hyunsu · 보통 속도(사용자가 말투 비교를 듣고 고른 6번)
if (made.some((c) => !c.ok)) throw new Error('글자를 정확히 읽지 못한 문장이 있습니다 — 위의 ✗ 표시를 확인하세요.');
const clips = Object.fromEntries(made.map((c, i) => [keys[i], c]));
console.log(made.map((c, i) => (c.durationMs / 1000).toFixed(1).padStart(5) + '  ' + keys[i]).join('\n'));
console.log('나레이션 합계', (made.reduce((n, c) => n + c.durationMs, 0) / 1000).toFixed(1) + '초');
if (process.argv.includes('--voice')) process.exit(0); // 음성만 만들고 끝낸다

const side = await puppeteer.launch({ executablePath: chromePath(), headless: 'new', args: ['--window-size=1140,900', '--hide-scrollbars'] });
async function explorerShot(url, name) {
  const p = await side.newPage();
  try {
    await p.setViewport({ width: 1140, height: 900, deviceScaleFactor: 1.5 });
    await p.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
    await p.waitForFunction(() => /Signature/.test(document.body.innerText) && /Fee payer|Fee Payer/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
    await sleep(1500);
    const file = path.join(TMP, name);
    await p.screenshot({ path: file, type: 'jpeg', quality: 88, clip: { x: 0, y: 0, width: 1140, height: 1700 }, captureBeyondViewport: true });
    return '/media/gen/_demo/' + name + '?t=' + Date.now();
  } catch (e) { console.log('Explorer 화면을 받지 못했습니다:', e.message); return null; } finally { await p.close(); }
}

// ── 녹화 ─────────────────────────────────────────────────────
const { browser, page } = await launch(W, H, SCALE);
const marks = [], cues = [];
let failed = null;
try {
  const p0 = await browser.newPage(); await p0.goto(BASE + '/?render=none', { waitUntil: 'domcontentloaded' });
  await p0.evaluate((s) => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('bt.token', s.token); localStorage.setItem('bt.testWallet', s.testWallet); for (const [k, v] of Object.entries(s.prefs || {})) localStorage.setItem(k, v); }, state);
  await p0.close();
  const st = await openStage(page, BASE + '/', { captions: false });
  const f = () => st.frame;
  const press = async () => { await st.ring(); await page.mouse.down(); await sleep(60); await page.mouse.up(); };
  await f().waitForSelector('.intro', { timeout: 90000 });
  await f().waitForFunction(() => document.querySelectorAll('.mk-venture').length > 10, { timeout: 60000 });
  await sleep(6000); // 지도 타일과 3D 건물이 다 그려질 때까지
  await st.move(700, 300, 10);

  const rec = await screenRecorder(page, path.join(TMP, 'demo-silent.mp4'), { width: 1920, height: 1080 });
  await rec.started();
  /** 영상 시계로 tv(초)까지 기다린다. 잘라내는 동안에는 시계가 멈춘다 */
  const until = async (tv) => { while (rec.now() < tv) await sleep(Math.min(80, Math.max(8, (tv - rec.now()) * 1000))); };
  /** 한 장면: 원고를 말하는 동안 action 을 실행한다. 둘 다 끝나야 다음으로 넘어간다 */
  const say = async (key, action, { gap = 260 } = {}) => {
    const c = clips[key]; const t = rec.now();
    marks.push({ file: c.file, t, key });
    const parts = L[key].split(/(?<=[.])\s+/); const total = parts.reduce((n, p) => n + p.length, 0); let acc = 0;
    const starts = [];
    for (const p of parts) { starts.push([c.durationMs * acc / total, c.durationMs * p.length / total]); cues.push({ t: t + c.durationMs * acc / total / 1000, d: c.durationMs * p.length / total / 1000, text: p }); acc += p.length; }
    // at(ms): 이 장면이 시작된 뒤 영상 시간으로 ms 시점까지 기다린다 · sent(i, part): i번째 문장이 part(0~1)만큼 읽힌 시점까지 기다린다
    if (action) await action((ms) => until(t + ms / 1000), c.durationMs, (i, part = 0) => until(t + (starts[i][0] + starts[i][1] * part) / 1000));
    await until(t + (c.durationMs + gap) / 1000);
  };
  /** 기다리기만 하는 시간은 영상에서 잘라낸다 */
  const cut = async (work) => { await rec.pause(); try { return await work(); } finally { await sleep(250); await rec.resume(); } };
  const railTop = () => f().evaluate(() => { for (const el of document.querySelectorAll('.rail-body, .rail')) el.scrollTop = 0; });
  const panelTo = (sel, offset, text = '', nth = 0) => f().evaluate(({ sel, offset, text, nth }) => {
    const c = document.querySelector('.venture-panel'), el = [...c.querySelectorAll(sel)].filter((e) => !text || e.innerText.includes(text))[nth];
    if (el) c.scrollTo({ top: el.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - offset, behavior: 'smooth' });
    return !!el;
  }, { sel, offset, text, nth });
  const pick = (sel, text = '', nth = 0) => [({ sel, text, nth }) => [...document.querySelectorAll(sel)].filter((e) => !text || e.innerText.includes(text))[nth], { sel, text, nth }];
  const hoverPick = (sel, text, nth) => st.hover(...pick(sel, text, nth));
  const has = (sel, text = '') => f().evaluate(({ sel, text }) => [...document.querySelectorAll(sel)].some((e) => !text || e.innerText.includes(text)), { sel, text });
  const panelHas = (text) => f().waitForFunction((t) => (document.querySelector('.venture-panel')?.innerText || '').includes(t), { timeout: 60000 }, text);
  /** 탭을 바꾼다. 불러오는 동안의 빈 화면은 잘라낸다 */
  const tab = async (name, ready) => { await st.byText('.tabs button', name); await sleep(120); await cut(async () => { await (typeof ready === 'string' ? panelHas(ready) : f().waitForFunction(ready, { timeout: 60000 })); await sleep(350); }); };
  await sleep(600);

  // 1. 소개 + 3D 지도와 매물
  await say('intro', async (at, dur, sent) => {
    await at(2400); await st.hover('.intro h2');
    await sent(1, 0.1); await st.byText('.d-list button', '남구'); await sleep(450); await railTop();
    await sent(2, 0.35); await hoverPick('.vcard', '대연6동');
  });

  // 2. 상권 분석 · 사업안 비교 · 리스크
  await say('analysis', async (at, dur, sent) => {
    await st.click(() => [...document.querySelectorAll('.vcard')].find((b) => b.innerText.includes('대연6동')));
    await f().waitForSelector('.isum', { timeout: 30000 });
    await sent(1, 0.02); await tab('분석', '주변 상권'); await sleep(300);
    await hoverPick('.sheet-sec', '주변 상권'); await sent(2, 0.02);
    await panelTo('.sheet-sec', 70, '사업 대안'); await sleep(900); await hoverPick('.sheet-sec', '사업 대안'); await sent(2, 0.56);
    await panelTo('.sheet-sec', 70, 'AI 리스크 분석'); await sleep(900); await hoverPick('.sheet-sec', 'AI 리스크 분석');
  });

  // 3. 매장 3D 전후와 예상 비용
  await say('space', async (at, dur) => {
    await st.scrollTo('.venture-panel', 0); await sleep(150);
    await st.byText('.hero-acts button', '매장 3D'); await sleep(120);
    await cut(async () => { await f().waitForSelector('.stage.st-space canvas', { timeout: 40000 }); await sleep(1800); });
    await st.byExact('.stage.st-space button', '전'); await at(dur * 0.5);
    await st.byExact('.stage.st-space button', '후'); await at(dur * 0.8);
    await st.move(430, 640);
  });
  await st.click('.stage .stage-close'); await sleep(300);

  // 4. AI 투자설명회와 질문 답변
  await say('ir', async (at, dur, sent) => {
    await tab('IR·질문', () => [...document.querySelectorAll('.venture-panel button')].some((b) => b.innerText.includes('IR 발표 재생'))); await sleep(200);
    await st.byText('.venture-panel button', 'IR 발표 재생');
    await f().waitForSelector('.player-prog button:nth-child(3)', { timeout: 20000 });
    await f().evaluate(() => document.querySelector('.player-prog button:nth-child(3)').click());
    await sleep(900); await st.move(430, 330); await sent(1, 0);
    await st.click('.close-player'); await sleep(500);
    if (await has('.venture-panel .qa')) { await panelTo('.qa', 110); await sleep(900); await hoverPick('.qa'); }
  });

  // 5. 지갑 서명 예치 → 금고 → Explorer
  let depositUrl = null;
  await say('sign', async () => {
    await tab('참여', () => !!document.querySelector('.venture-panel .deposit')); await sleep(300);
    await st.scrollTo('.venture-panel', '.deposit', 150);
    await st.byText('.deposit .chip', '100만원'); await sleep(450);
    await st.hover('.deposit .btn.accent');
  }, { gap: 100 });
  const before = await api(`/api/ventures/${V}/chain`);
  if (!DRY) {
    await press(); await sleep(1300);
    await cut(async () => { // 체인 확인을 기다리는 시간은 잘라낸다
      const result = await f().waitForFunction(() => { const t = document.querySelector('.toast'); return t && (t.textContent.includes('체인에서 확인') ? 'ok' : t.classList.contains('error') ? 'error: ' + t.textContent : null); }, { timeout: 150000, polling: 150 }).then((h) => h.jsonValue());
      if (result !== 'ok') throw new Error('예치 실패 — ' + result);
      const after = await api(`/api/ventures/${V}/chain`);
      depositUrl = after.txs.find((t) => t.kind === 'deposit' && !before.txs.some((b) => b.signature === t.signature))?.explorer || null;
    });
  } else depositUrl = before.txs.find((t) => t.kind === 'deposit')?.explorer || null;
  const depositShot = depositUrl ? await cut(() => explorerShot(depositUrl, 'explorer-deposit.jpg')) : null;
  await say('vault', async (at, dur) => {
    await sleep(900); await st.scrollTo('.venture-panel', 0); await sleep(500);
    if (await has('.raise-nums')) await st.hover('.raise-nums'); await at(dur * 0.45);
    await panelTo('.txs', 150); await sleep(900);
    if (await has('.txs a.link')) await st.hover('.txs a.link');
    if (depositShot) { await st.ring(); await st.window(depositUrl, depositShot); await sleep(1100); await st.windowPan(260, 2600); await at(dur + 1300); }
  });
  await st.window(null); await sleep(350);

  // 6. 모집이 끝난 뒤: 데모 환경에서 개업·운영까지 진행한 사업
  await cut(async () => {
    await f().evaluate((u) => { location.href = u; }, `/?venture=${S}`);
    await sleep(1500);
    await f().waitForSelector('.venture-panel .isum', { timeout: 60000 });
    await f().waitForFunction(() => document.querySelectorAll('.mk-venture').length > 10, { timeout: 60000 }).catch(() => {});
    await sleep(3200); await st.move(1180, 330, 10);
  });
  await say('after', async (at, dur, sent) => { await st.hover('.venture-panel h1'); await sent(1, 0); await st.hover('.isum-t'); await sent(1, 0.5); await st.hover('.isum-nums'); });

  // 7. 현장 확인과 재동의
  await say('field', async (at) => {
    await tab('진행', () => !!document.querySelector('.venture-panel .stages')); await sleep(250);
    await st.hover('.stages li:nth-child(3)'); await at(2800);
    await panelTo('.sheet-sec', 70, '현장 확인 통과'); await sleep(900); await hoverPick('.sheet-sec', '현장 확인 통과');
  });

  // 8. 투표
  await say('votes', async (at, dur) => {
    await tab('커뮤니티', () => document.querySelectorAll('.venture-panel li.prop').length > 3); await sleep(250);
    await panelTo('li.prop', 90, '이 부지로 확정할까요?'); await sleep(900); await hoverPick('li.prop h5', '이 부지로 확정할까요?'); await at(dur * 0.3);
    await panelTo('li.prop', 90, '인테리어 가안을 선택해 주세요'); await sleep(850); await hoverPick('li.prop h5', '인테리어 가안을 선택해 주세요'); await at(dur * 0.55);
    await panelTo('li.prop', 90, '채용 후보 선택'); await sleep(850); await hoverPick('li.prop h5', '채용 후보 선택'); await at(dur * 0.8);
    await panelTo('li.prop', 90, '광고안과 예산'); await sleep(850); await hoverPick('li.prop h5', '광고안과 예산');
  });

  // 9. 시공 입찰제
  await say('bids', async (at, dur, sent) => {
    await tab('시공 입찰', () => document.querySelectorAll('.venture-panel .bid-numbers').length >= 2); await sleep(250);
    await panelTo('.bid-reference', 200); await sleep(800); await st.hover('.bid-reference > div:last-child'); await sent(1, 0.45);
    await panelTo('.bid-numbers', 260, '', 0); await sleep(850); await hoverPick('.bid-numbers', '', 0); await sent(2, 0);
    await panelTo('.bid-numbers', 260, '', 1); await sleep(800); await hoverPick('.bid-numbers', '', 1);
  });
  await say('bidsDemo', async (at, dur) => {
    await hoverPick('.bid-numbers', '', 1); await at(dur * 0.62);
    await st.scrollTo('.venture-panel', 0); await sleep(700);
    await hoverPick('.venture-panel .sheet-sec', '시공 계약');
  });

  // 10. 조건을 채운 지출만
  await say('spends', async (at, dur, sent) => {
    await tab('참여', () => document.querySelectorAll('.venture-panel .spends > li').length > 3); await sleep(250);
    await panelTo('.spends > li.confirmed', 130, '공사 대금'); await sleep(900);
    await hoverPick('.spends > li.confirmed', '공사 대금'); await sent(1, 0.1);
    await hoverPick('.spends > li.confirmed .conds li', '검수 통과');
  });

  // 12. 운영 보고와 분배
  await say('ops', async (at, dur, sent) => {
    await tab('운영', '손익과 현금'); await sleep(250);
    await panelTo('.sheet-sec', 70, 'AI 일일 운영 보고'); await sleep(900); await hoverPick('.sheet-sec', 'AI 일일 운영 보고'); await sent(1, 0);
    await panelTo('.sheet-sec', 70, '내 정산'); await sleep(900); await hoverPick('.sheet-sec', '내 정산');
  });

  // 13. Solana 금고 프로그램
  await say('program', async (at, dur, sent) => {
    await tab('참여', () => !!document.querySelector('.venture-panel .vp')); await sleep(250);
    await st.scrollTo('.venture-panel', '.vp', 70); await sleep(700); await st.hover('.vp-ids'); await sent(1, 0);
    await f().evaluate(() => { document.querySelector('.vp-run').open = true; });
    await st.scrollTo('.venture-panel', '.vp-run li:nth-child(6)', 110); await sleep(900);
    await st.hover('.vp-run li.no b'); await sent(1, 0.7);
    await st.scrollTo('.venture-panel', '.vp-run li:nth-child(11)', 110);
  });

  // 14. 맺음(첫 화면으로)
  await say('end', async () => { await st.click('.brand'); await sleep(1200); await st.move(760, 300); }, { gap: 900 });

  const done = await rec.stop();
  console.log('녹화', done.seconds.toFixed(1) + '초', '받은 화면', done.received, '장');
  const out = path.join(OUT, DRY ? 'gachi-demo-dry.mp4' : 'gachi-demo.mp4');
  const raw = path.join(TMP, 'demo-mixed.mp4');
  await mux(path.join(TMP, 'demo-silent.mp4'), marks, raw, { seconds: done.seconds });
  await mux.loud(raw, out);
  fs.writeFileSync(out.replace(/\.mp4$/, '.ko.srt'), srt(cues));
  const info = await probe(out);
  console.log(out, Number(info.format.duration).toFixed(1) + '초', info.streams.map((s) => s.codec_name + (s.width ? ` ${s.width}x${s.height}` : '')).join(' · '));
  console.log(marks.map((m) => m.t.toFixed(1).padStart(6) + '  ' + m.key + ' — ' + L[m.key].slice(0, 40)).join('\n'));
  if (depositUrl) console.log('예치 거래', depositUrl);
} catch (e) { failed = e; console.error(e); await page.screenshot({ path: path.join(TMP, 'demo-error.jpg'), type: 'jpeg', quality: 70 }).catch(() => {}); }
finally { await browser.close(); await side.close(); }
process.exit(failed ? 1 : 0);
