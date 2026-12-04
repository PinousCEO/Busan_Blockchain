// 시안(docs/mockups/<이름>/index.html)을 PNG로 저장한다.
//   node scripts/render-mockups.mjs auth-v2 p1 p2 ...   → <id>.png(시안만), pair-<id>.png(레퍼런스와 나란히)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [name = 'auth-v2', ...ids] = process.argv.slice(2);
const dir = path.resolve('docs/mockups', name);
const url = pathToFileURL(path.join(dir, 'index.html')).href;
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--allow-file-access-from-files'] });
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
for (const id of ids) {
  await page.goto(`${url}?solo=${id}`, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(dir, `${id}.png`), clip: { x: 0, y: 0, width: 1600, height: 900 } });
  console.log('saved', `${id}.png`);
}
await page.setViewport({ width: 2440, height: 1000, deviceScaleFactor: 1 });
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
for (const id of ids) {
  const el = await page.$('#' + id); if (!el) continue;
  if (el) { await el.screenshot({ path: path.join(dir, `pair-${id}.png`) }); console.log('saved', `pair-${id}.png`); }
}
await browser.close();
