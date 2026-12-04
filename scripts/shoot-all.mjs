// 기능별 화면을 한 번에 캡처한다 — node scripts/shoot-all.mjs [출력폴더] [이름…]
// 로그인이 필요한 화면은 검증용 회원의 토큰으로 연다(로그인만 하고 아무것도 바꾸지 않는다).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const out = path.resolve(process.argv[2] || 'data/shots/all');
const only = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
const BASE = 'http://127.0.0.1:8787';
const PUB = 'v_66e3ea029a43';         // 공개 사업(IR 공개)
const OPS = 'v_7d3d438805a7';         // 검증용: 운영 중
const BUILD = 'v_5f04a925d493';       // 검증용: 공사 중
const login = async (nickname) => (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname, passcode: 'test-1234' }) })).json()).token;
const tokens = { member: await login('참여자나brijd'), manager: await login('매니저brijd'), builder: await login('화면참여dkbsn') };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (sel) => `(()=>{const el=document.querySelector(${JSON.stringify(sel)});el?.click();return !!el})()`;
const clickText = (sel, text) => `(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.textContent.includes(${JSON.stringify(text)}));el?.click();return !!el})()`;
const scrollTo = (sel) => `(()=>{const el=document.querySelector(${JSON.stringify(sel)});const b=document.querySelector('.panel-body');if(el&&b)b.scrollTop=el.offsetTop-12;return !!el})()`;

const SHOTS = [
  ['01-home', '/', null, []],
  ['02-menu', '/', null, [click('.pill.acct')]],
  ['03-login', '/', null, [click('.pill.acct'), clickText('.menu button', '로그인 또는')]],
  ['04-join', '/', null, [click('.pill.acct'), clickText('.menu button', '로그인 또는'), `(()=>{const i=document.querySelector('.modal input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'처음온사람'+Date.now()%1000);i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`, click('.modal .cta')]],
  ['05-guide', '/', null, [click('.pill.txt')]],
  ['06-search-region', '/', null, [click('.s-seg')]],
  ['07-search-group', '/', null, [`document.querySelectorAll('.s-seg')[1].click()`]],
  ['08-menu-member', '/', 'member', [click('.pill.acct')]],
  ['09-mypage', '/', 'member', [click('.pill.acct'), clickText('.menu button', '내 페이지')]],
  ['10-district', '/', null, [clickText('.d-list button', '남구')]],
  ['11-overview', `/?venture=${PUB}`, null, []],
  ['12-overview-2', `/?venture=${PUB}`, null, [scrollTo('.sheet-sec')]],
  ['13-analysis', `/?venture=${PUB}&tab=analysis`, null, []],
  ['14-analysis-review', `/?venture=${PUB}&tab=analysis`, null, [scrollTo('.rv-sheet')]],
  ['15-space', `/?venture=${PUB}&tab=space`, null, []],
  ['16-store3d', `/?venture=${PUB}`, null, [clickText('.hero-acts button', '매장 3D')]],
  ['17-slide', `/?venture=${PUB}`, null, [clickText('.pc-sub button', '내역')]],
  ['18-irqa', `/?venture=${PUB}&tab=qa`, null, []],
  ['19-ir-play', `/?venture=${PUB}`, null, [click('.price-card .cta'), 'new Promise(r=>setTimeout(r,16000)).then(()=>1)']],
  ['20-invest-guest', `/?venture=${PUB}&tab=invest`, null, []],
  ['21-invest-member', `/?venture=${OPS}&tab=invest`, 'member', []],
  ['22-community', `/?venture=${OPS}&tab=community`, 'member', []],
  ['23-progress', `/?venture=${BUILD}&tab=progress`, 'builder', []],
  ['24-progress-ops', `/?venture=${OPS}&tab=progress`, 'member', []],
  ['25-ops', `/?venture=${OPS}&tab=ops`, 'manager', []],
  ['26-listing', '/', null, [clickText('.d-list button', '남구'), 'new Promise(r=>setTimeout(r,2500)).then(()=>1)', `(()=>{const b=[...document.querySelectorAll('.l-list button')].find(x=>x.querySelector('.dot-l.listed'));b?.click();return !!b})()`]],
].filter(([n]) => !only.length || only.some((o) => n.startsWith(o)));

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--window-size=1600,900'] });
for (const [name, url, who, steps] of SHOTS) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await page.setViewport({ width: 1600, height: 900 });
  const t = who ? tokens[who] : null;
  await page.evaluateOnNewDocument((tok) => { if (tok) localStorage.setItem('bt.token', tok); else localStorage.removeItem('bt.token'); }, t);
  await page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
  await wait(url.includes('venture=') ? 9000 : 7000);
  for (const s of steps) { try { await page.evaluate(s); } catch (e) { errs.push('step: ' + e.message.slice(0, 100)); } await wait(1400); }
  await wait(800);
  await page.screenshot({ path: path.join(out, name + '.png') });
  console.log(name, errs.length ? 'ERR ' + errs.slice(0, 3).join(' | ') : 'ok');
  await page.close();
}
await browser.close();
