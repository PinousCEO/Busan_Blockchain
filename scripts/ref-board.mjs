// docs/mockups/refs/*.png → 한 장의 레퍼런스 보드(refs/board.html, board.png)
import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core'; import { pathToFileURL } from 'node:url';
const dir = path.resolve('docs/mockups/refs');
const saved = JSON.parse(fs.readFileSync(path.join(dir, 'refs.json'), 'utf8'));
const src = fs.readFileSync('scripts/capture-refs.mjs', 'utf8');
const meta = {};
for (const m of src.matchAll(/[{] id: '([^']+)', name: '([^']+)', group: '([a-z]+)', url: '([^']+)' [}]/g)) meta[m[1]] = { id: m[1], name: m[2], group: m[3], url: m[4], ...(saved[m[1]] || {}) };
const G = { map: '지도 서비스 — 계정이 놓인 자리', fund: '펀딩·투자 서비스', kr: '국내 서비스 로그인', global: '해외 제품 로그인', tone: '개성이 뚜렷한 톤' };
const skip = new Set((process.env.SKIP || '').split(',').filter(Boolean));
const items = Object.values(meta).filter((m) => !m.failed && !skip.has(m.id) && fs.existsSync(path.join(dir, m.id + '.png')));
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px;background:#E9E6DF;font-family:'Malgun Gothic',sans-serif;color:#12171C}h2{font-size:22px;margin:26px 0 10px;border-top:3px solid #12171C;padding-top:8px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}figure{margin:0;background:#fff;border:1px solid #12171C}figure img{width:100%;display:block;border-bottom:1px solid #12171C}figcaption{padding:6px 9px;font-size:14px;font-weight:700;display:flex;justify-content:space-between}figcaption span{font-weight:400;color:#7B858C;font-size:12px}</style>
${Object.entries(G).map(([g, t]) => { const l = items.filter((m) => m.group === g); return l.length ? `<h2>${t}</h2><div class="g">${l.map((m) => `<figure><img src="${m.id}.png"><figcaption>${m.name}<span>${new URL(m.finalUrl || m.url).host}</span></figcaption></figure>`).join('')}</div>` : ''; }).join('')}`;
fs.writeFileSync(path.join(dir, 'board.html'), html);
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const b = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--allow-file-access-from-files'] });
const p = await b.newPage(); await p.setViewport({ width: 2000, height: 1000 });
await p.goto(pathToFileURL(path.join(dir, 'board.html')).href, { waitUntil: 'load' });
await p.screenshot({ path: path.join(dir, 'board.png'), fullPage: true }); await b.close(); console.log(items.length, 'refs');
