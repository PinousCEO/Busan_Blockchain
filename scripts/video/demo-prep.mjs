// 데모 영상 준비: 시연 회원을 만들고, 브라우저 테스트 지갑을 연결하고, 테스트 KRWT를 받아 둔다.
//   node --env-file-if-exists=.env scripts/video/demo-prep.mjs        → data/submission/demo-state.json
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep } from './recorder.mjs';

const BASE = process.env.DEMO_BASE || 'http://127.0.0.1:8788';
const VENTURE = process.env.DEMO_VENTURE || 'v_66e3ea029a43';
const OUT = path.resolve('data/submission'); fs.mkdirSync(OUT, { recursive: true });
const stateFile = path.join(OUT, 'demo-state.json');
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
const post = async (url, body) => { const r = await fetch(BASE + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

if (!state.token) {
  const nickname = process.env.DEMO_NICK || '부산시민', passcode = 'demo-' + Math.random().toString(36).slice(2, 10);
  const r = await post('/api/auth/join', { nickname, passcode });
  if (r.status !== 200) throw new Error('회원 가입 실패: ' + JSON.stringify(r.body));
  Object.assign(state, { nickname, passcode, token: r.body.token, memberId: r.body.id || r.body.member?.id });
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
}
const { browser, page } = await launch(1440, 810, 1);
try {
  await page.goto(BASE + '/?venture=' + VENTURE + '&tab=invest', { waitUntil: 'domcontentloaded' });
  await page.evaluate((s) => { localStorage.setItem('bt.token', s.token); if (s.testWallet) localStorage.setItem('bt.testWallet', s.testWallet); for (const [k, v] of Object.entries(s.prefs || {})) localStorage.setItem(k, v); }, state);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.topbar .ava.me', { timeout: 30000 });
  await page.waitForSelector('.wallet-box', { timeout: 30000 });
  const click = async (text) => { const b = await page.waitForFunction((t) => [...document.querySelectorAll('.wallet-box button')].find((x) => !x.disabled && x.innerText.includes(t)), { timeout: 20000 }, text); await b.asElement().click(); };
  if (!await page.$('.wallet-line')) { await click('테스트 지갑'); await page.waitForSelector('.wallet-line', { timeout: 30000 }); }
  const balance = async () => Number((await page.$eval('.wallet-bal b', (b) => b.innerText)).replace(/[^0-9]/g, '') || 0);
  await sleep(1500);
  if (await balance() < 5_000_000) {
    await click('테스트 자산 받기');
    await page.waitForFunction(() => Number(document.querySelector('.wallet-bal b')?.innerText.replace(/[^0-9]/g, '') || 0) >= 5000000, { timeout: 150000 });
  }
  const stored = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
  state.testWallet = stored['bt.testWallet'];
  state.prefs = Object.fromEntries(Object.entries(stored).filter(([k]) => k.startsWith('bt.wallet.')));
  state.address = await page.$eval('.wallet-line span', (s) => s.innerText);
  state.balance = await balance();
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 1));
  await page.screenshot({ path: path.join(OUT, 'prep.png') });
  console.log('준비 완료:', state.nickname, state.address, state.balance.toLocaleString('ko-KR') + ' KRWT');
} finally { await browser.close(); }
process.exit(0);
