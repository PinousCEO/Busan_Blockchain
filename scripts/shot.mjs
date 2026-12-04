// dev helper: headless Chrome screenshot
// node scripts/shot.mjs <out.png> "<path>" [waitMs] [js-to-eval] [postWaitMs] [WxH]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const [out, path = '/', wait = '6000', js = '', post = '1500', size = '1600x900'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', `--window-size=${w},${h}`] });
const page = await browser.newPage();
await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
if (process.env.BT_TOKEN) await page.evaluateOnNewDocument((t) => localStorage.setItem('bt.token', t), process.env.BT_TOKEN);
const logs = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e).slice(0, 400)));
await page.goto('http://127.0.0.1:8787' + path, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, Number(wait)));
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log('eval:', typeof r === 'string' ? r : JSON.stringify(r)); await new Promise((r2) => setTimeout(r2, Number(post))); }
await page.screenshot({ path: out });
console.log(logs.slice(0, 12).join('\n') || 'no console errors');
await browser.close();
