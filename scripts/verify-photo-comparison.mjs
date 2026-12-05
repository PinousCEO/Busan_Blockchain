import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import puppeteer from 'puppeteer-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

process.env.DB_FILE = ':memory:';
const { config, ROOT } = await import('../server/config.js');
const { q } = await import('../server/db.js');
const { saveListing } = await import('../server/lib/listings.js');
const { buildMcpServer } = await import('../server/mcp/registry.js');
const { default: mountIR } = await import('../server/routes/ir.js');
const { default: mountApi } = await import('../server/routes/api.js');

test('사진 비교 MCP와 공간 탭에서 같은 가안으로 배치 비교', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-photo-comparison-'));
  config.uploadDir = dir; config.dataDir = dir;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const listing = saveListing({ id: 'L-photo', title: '시험 점포', provider: 'test', lat: 35.13, lng: 129.09,
    sigungu: '남구', areaM2: { value: 40 }, monthlyRent: { value: 400000 }, deposit: { value: 5000000 },
    status: {}, roadview: {}, evidence: [], photos: [{ kind: 'floorplan', url: '/media/uploads/plan.png' }] });
  const concepts = ['essential', 'signature'].map(id => ({ id, name: id, tierId: id, features: [], costMultiplier: 1,
    palette: { wall: '#eeeedd', floor: '#aaaaaa', counter: '#224433', accent: '#55aa88', sign: '#225544' } }));
  const plan = { listingId: listing.id, recommendedId: 'a', isTest: true, alternatives: [{ id: 'a', typeId: 'banchan',
    name: '시험 반찬 가게', recommendedConceptId: 'essential', concepts }] };
  q.run("INSERT INTO ventures(id,name,sigungu,lat,lng,plan,plan_version,status) VALUES('v_photo','사진 비교','남구',35.13,129.09,?,1,'ir_open')", JSON.stringify(plan));
  const client = new Client({ name: 'photo-test', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  const mcp = buildMcpServer('digital-twin');
  await mcp.connect(right); await client.connect(left);
  t.after(() => client.close());
  const run = async (args = {}) => client.callTool({ name: 'compare_listing_photo', arguments: { venture_id: 'v_photo', ...args } });
  const unpack = res => { assert.ok(!res.isError, res.content[0].text); return JSON.parse(res.content[0].text); };
  assert.equal(unpack(await run()).available, false);
  const example = unpack(await run({ photo_url: '/space-demo.jpg' }));
  assert.equal(example.example, true);
  assert.equal(example.before_url, '/space-demo.jpg');

  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-first-run', '--disable-webgl'] });
  t.after(() => browser.close());
  const page = await browser.newPage(); page.setDefaultTimeout(10000);
  await page.setViewport({ width: 640, height: 400 });
  await page.setContent('<body style="background:#dbdee6">');
  await page.screenshot({ path: path.join(dir, 'room.png') });
  listing.photos.push({ url: '/media/uploads/room.png', kind: 'interior' }); saveListing(listing);
  const a = unpack(await run());
  const b = unpack(await run({ concept_id: 'signature' }));
  assert.notEqual(a.overlay_url, b.overlay_url);
  assert.ok(b.fixture_count > a.fixture_count);
  assert.equal(a.aspect_ratio, 1.6);
  assert.equal((await run({ photo_url: '/media/uploads/unrelated.jpg' })).isError, true);
  assert.match(fs.readFileSync(path.join(dir, a.after_url.replace('/media/', '')), 'utf8'), /data:image\/png;base64,/);
  const app = express(); app.use(express.json());
  app.use('/media/uploads', express.static(dir));
  app.use('/media/gen', express.static(path.join(dir, 'gen')));
  app.get('/api/city', (req, res) => res.json({ districts: { type: 'FeatureCollection', features: [] }, stats: [], grid: [] }));
  app.get('/api/mcp', (req, res) => res.json([]));
  app.get('/api/ventures/:id/progress', (req, res) => res.json({ reports: [] }));
  app.get('/api/ventures/:id/scenes', (req, res) => res.json({ cues: {}, slides: {} }));
  mountIR(app); mountApi(app); app.use(express.static(path.join(ROOT, 'web/dist')));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await page.setViewport({ width: 1200, height: 840 });
  await page.goto('http://127.0.0.1:' + server.address().port + '/?venture=v_photo&tab=space');
  await page.waitForSelector('.photo-overlay');
  await page.select('.photo-compare select', 'signature');
  await page.waitForFunction(url => document.querySelector('.photo-overlay')?.getAttribute('src') === url, {}, b.overlay_url);
  const range = await page.$('.photo-wipe input');
  await page.$eval('.photo-overlay', image => image.decode());
  await range.focus(); await page.keyboard.press('Home');
  const wipe = await page.$('.photo-wipe');
  const furnished = await wipe.screenshot();
  await page.keyboard.press('End');
  assert.notDeepEqual(furnished, await wipe.screenshot());
  assert.equal(await range.evaluate(node => node.value), '100');
  await page.click('.photo-compare button.btn');
  await page.waitForFunction(() => document.querySelector('.stage-space h4')?.textContent.includes('signature'));
  const facade = { kind: 'exterior', url: 'https://example.org/shop-front.jpg' };
  listing.photos.push(facade); saveListing(listing);
  const outside = unpack(await run({ photo_url: facade.url }));
  assert.match(outside.after_url, /\.html$/);
  const front = fs.readFileSync(path.join(dir, outside.overlay_url.replace('/media/', '')), 'utf8');
  assert.match(front, /<path /);
  assert.notEqual(outside.overlay_url, a.overlay_url);
});

