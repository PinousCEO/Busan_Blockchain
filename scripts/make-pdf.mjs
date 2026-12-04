// docs/handoff/index.html → PDF
import puppeteer from 'puppeteer-core'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const src = path.resolve('docs/handoff/index.html'); const out = path.resolve(process.argv[2] || 'docs/handoff/부산트윈_준비물과_현재상태.pdf');
const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--allow-file-access-from-files'] });
const p = await b.newPage(); await p.goto(pathToFileURL(src).href, { waitUntil: 'networkidle0' }); await p.evaluate(() => document.fonts.ready);
await p.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
  footerTemplate: '<div style="width:100%;font-size:8px;color:#888;text-align:center;font-family:sans-serif">부산 트윈 · 준비물과 현재 상태 · <span class="pageNumber"></span> / <span class="totalPages"></span></div>' });
await b.close(); console.log(out);
