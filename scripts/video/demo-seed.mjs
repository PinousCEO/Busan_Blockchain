// 데모 영상 준비(선택): 모의 투자에 함께 참여한 시연 회원을 더 만든다 — 각자 테스트 지갑을 만들고, 테스트 KRWT를 받아, 지갑 서명으로 예치한다(Devnet 실제 거래).
//   node --env-file-if-exists=.env scripts/video/demo-seed.mjs 대연주민:3000000 남구직장인:2000000
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { chromePath, sleep } from './recorder.mjs';

const BASE = process.env.DEMO_BASE || 'http://127.0.0.1:8788';
const VENTURE = process.env.DEMO_VENTURE || 'v_66e3ea029a43';
const OUT = path.resolve('data/submission'); fs.mkdirSync(OUT, { recursive: true });
const file = path.join(OUT, 'demo-members.json');
const members = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const save = () => fs.writeFileSync(file, JSON.stringify(members, null, 1));
const post = async (url, body) => { const r = await fetch(BASE + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

const browser = await puppeteer.launch({ executablePath: chromePath(), headless: 'new', args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--window-size=1440,900'] });
try {
  for (const arg of process.argv.slice(2)) {
    const [nickname, amountText] = arg.split(':'); const amount = Number(amountText);
    const m = members[nickname] ||= {};
    if (m.deposited) { console.log(nickname, '이미 예치함'); continue; }
    if (!m.token) {
      m.passcode = 'demo-' + Math.random().toString(36).slice(2, 10);
      const r = await post('/api/auth/join', { nickname, passcode: m.passcode });
      if (r.status !== 200) throw new Error(nickname + ' 가입 실패: ' + JSON.stringify(r.body));
      m.token = r.body.token; save();
    }
    const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport({ width: 1440, height: 900 });
    try {
      await page.goto(BASE + '/?render=none', { waitUntil: 'domcontentloaded' });
      await page.evaluate((s) => { localStorage.setItem('bt.token', s.token); if (s.testWallet) localStorage.setItem('bt.testWallet', s.testWallet); for (const [k, v] of Object.entries(s.prefs || {})) localStorage.setItem(k, v); }, m);
      await page.goto(BASE + '/?venture=' + VENTURE + '&tab=invest', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.wallet-box', { timeout: 60000 });
      const click = async (scope, text) => { const b = await page.waitForFunction(({ scope, text }) => [...document.querySelectorAll(scope + ' button')].find((x) => !x.disabled && x.innerText.includes(text)), { timeout: 30000 }, { scope, text }); await b.asElement().click(); };
      if (!await page.$('.wallet-line')) { await click('.wallet-box', '테스트 지갑'); await page.waitForSelector('.wallet-line', { timeout: 30000 }); }
      const stored = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
      m.testWallet = stored['bt.testWallet']; m.prefs = Object.fromEntries(Object.entries(stored).filter(([k]) => k.startsWith('bt.wallet.'))); save();
      const balance = async () => Number((await page.$eval('.wallet-bal b', (b) => b.innerText)).replace(/[^0-9]/g, '') || 0);
      await sleep(1500);
      if (await balance() < amount) { await click('.wallet-box', '테스트 자산 받기'); await page.waitForFunction((n) => Number(document.querySelector('.wallet-bal b')?.innerText.replace(/[^0-9]/g, '') || 0) >= n, { timeout: 180000 }, amount); }
      await page.waitForSelector('.deposit input', { timeout: 30000 });
      await page.type('.deposit input', String(amount)); await sleep(400);
      await click('.deposit', '이 사업에 예치');
      const result = await page.waitForFunction(() => { const t = document.querySelector('.toast'); return t && (t.textContent.includes('체인에서 확인') ? 'ok' : t.classList.contains('error') ? 'error: ' + t.textContent : null); }, { timeout: 180000, polling: 150 }).then((h) => h.jsonValue());
      if (result !== 'ok') throw new Error(nickname + ' 예치 실패 — ' + result);
      m.deposited = amount; save();
      console.log(nickname, '예치 완료', amount.toLocaleString('ko-KR'), 'KRWT');
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); }
process.exit(0);
