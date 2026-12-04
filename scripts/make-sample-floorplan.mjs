// 샘플 도면 이미지를 만들어 매물에 붙인다(도면 이미지 → AI 비전 → 2D 구조 → 3D 트윈 경로 검증용).
// 실제 매물의 실측 도면이 아니다. 화면에는 "샘플 도면(실측 아님)"으로 표시된다.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { config } from '../server/config.js';
import { getListing, saveListing } from '../server/lib/listings.js';

const listingId = process.argv[2];
const l = getListing(listingId);
if (!l) { console.error('매물 없음:', listingId); process.exit(1); }

const S = 80; // px per m
const X = (m) => 120 + m * S, Y = (m) => 620 - m * S; // 전면이 아래
const wall = (pts) => `<polygon points="${pts.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')}" fill="#fff" stroke="#111" stroke-width="6"/>`;
const dim = (x1, y1, x2, y2, label, off) => { const horiz = y1 === y2; const ox = horiz ? 0 : off, oy = horiz ? off : 0;
  return `<line x1="${X(x1) + ox}" y1="${Y(y1) + oy}" x2="${X(x2) + ox}" y2="${Y(y2) + oy}" stroke="#444" stroke-width="1.5" marker-start="url(#a)" marker-end="url(#a)"/><text x="${(X(x1) + X(x2)) / 2 + ox * 1.6}" y="${(Y(y1) + Y(y2)) / 2 + oy * 1.6 + 5}" font-size="17" text-anchor="middle" fill="#111">${label}</text>`; };
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="760" style="background:#fff;font-family:'Malgun Gothic',sans-serif">
<defs><marker id="a" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><circle cx="4" cy="4" r="2.5" fill="#444"/></marker></defs>
<text x="40" y="44" font-size="22" font-weight="700">1층 점포 평면도 (샘플 도면 — 실측 아님)</text>
<text x="40" y="70" font-size="14" fill="#666">단위 mm · 전면 도로는 아래쪽</text>
${wall([[0, 0], [4.8, 0], [4.8, 6.4], [0, 6.4]])}
${wall([[0, 4.6], [2.2, 4.6], [2.2, 6.4], [0, 6.4]])}
${wall([[3.4, 5.0], [4.8, 5.0], [4.8, 6.4], [3.4, 6.4]])}
<line x1="${X(1.9)}" y1="${Y(0)}" x2="${X(3.1)}" y2="${Y(0)}" stroke="#fff" stroke-width="10"/><path d="M ${X(1.9)} ${Y(0)} A ${1.2 * S} ${1.2 * S} 0 0 1 ${X(3.1)} ${Y(1.2)}" fill="none" stroke="#888" stroke-dasharray="5 4"/>
<line x1="${X(0.3)}" y1="${Y(0)}" x2="${X(1.6)}" y2="${Y(0)}" stroke="#3b82c4" stroke-width="10"/><line x1="${X(3.4)}" y1="${Y(0)}" x2="${X(4.5)}" y2="${Y(0)}" stroke="#3b82c4" stroke-width="10"/>
<line x1="${X(1.1)}" y1="${Y(4.6)}" x2="${X(1.9)}" y2="${Y(4.6)}" stroke="#fff" stroke-width="10"/><line x1="${X(3.7)}" y1="${Y(5.0)}" x2="${X(4.4)}" y2="${Y(5.0)}" stroke="#fff" stroke-width="10"/>
<text x="${X(2.4)}" y="${Y(2.4)}" font-size="20" text-anchor="middle">매장</text><text x="${X(1.1)}" y="${Y(5.45)}" font-size="16" text-anchor="middle">창고</text><text x="${X(4.1)}" y="${Y(5.65)}" font-size="16" text-anchor="middle">화장실</text>
<text x="${X(2.5)}" y="${Y(-0.28)}" font-size="13" text-anchor="middle" fill="#555">출입문 1200</text><text x="${X(0.95)}" y="${Y(-0.28)}" font-size="13" text-anchor="middle" fill="#3b82c4">창</text><text x="${X(3.95)}" y="${Y(-0.28)}" font-size="13" text-anchor="middle" fill="#3b82c4">창</text>
${dim(0, 0, 4.8, 0, '4,800', 62)}${dim(0, 0, 0, 6.4, '6,400', -52)}${dim(0, 6.4, 2.2, 6.4, '2,200', -26)}${dim(3.4, 6.4, 4.8, 6.4, '1,400', -26)}${dim(4.8, 5.0, 4.8, 6.4, '1,400', 44)}${dim(2.2, 4.6, 2.2, 6.4, '1,800', 30)}
</svg>`;

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
const page = await browser.newPage();
await page.setViewport({ width: 820, height: 760 });
await page.setContent(`<body style="margin:0">${svg}</body>`);
const name = `sample-floorplan-${listingId.replace(/[^A-Za-z0-9]/g, '')}.png`;
await page.screenshot({ path: path.join(config.uploadDir, name) });
await browser.close();

l.photos = [...(l.photos || []).filter((p) => p.kind !== 'floorplan'), { url: `/media/uploads/${name}`, kind: 'floorplan', source: '샘플 도면(실측 아님)', addedAt: new Date().toISOString() }];
l.evidence = [...l.evidence.filter((e) => e.kind !== 'sample'), { kind: 'sample', text: '도면 인식 기능 확인용 샘플 도면 이미지를 붙임 — 이 매물의 실제 도면이 아니며 현장 실측으로 교체해야 함', source: '샘플 자료', date: new Date().toISOString().slice(0, 10), fetchedAt: new Date().toISOString() }];
saveListing(l);
console.log('샘플 도면 이미지 등록:', name);
process.exit(0);
