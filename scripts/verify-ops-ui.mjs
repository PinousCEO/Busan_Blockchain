// 빌드한 앱과 실제 운영 API를 구동한다. 검증 계정과 거래는 메모리 DB에만 남는다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import puppeteer from 'puppeteer-core';
import { POS_COLUMNS } from '../shared/pilot.js';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
process.env.SOLANA_RPC_URL = 'http://127.0.0.1:1';
const { ROOT, config } = await import('../server/config.js');
const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-ops-photos-'));
config.uploadDir = uploadDir;
const { q, now, kvSet } = await import('../server/db.js');
const { join } = await import('../server/auth.js');
const { assignFieldCheck, createWork } = await import('../server/lib/work.js');
const { saveListing } = await import('../server/lib/listings.js');
const { default: mountApi } = await import('../server/routes/api.js');
const { default: mountOps } = await import('../server/routes/ops.js');
const { bus } = await import('../server/tasks.js');

test('운영 담당자와 참여자가 사용하는 화면', async (t) => {
  t.after(() => {
    for (const file of fs.readdirSync(uploadDir)) fs.unlinkSync(path.join(uploadDir, file));
    fs.rmdirSync(uploadDir);
  });
  const id = 'ui-shop', day = '2024-02-26';
  const listing = saveListing({ id: 'ui-site', title: '검증용 매장', provider: 'test', sigungu: '남구', address: '검증용 주소',
    lat: 35.13, lng: 129.09, monthlyRent: { value: 400000 }, deposit: { value: 5000000 }, areaM2: { value: 39.6 },
    floor: { value: 1 }, status: {}, evidence: [], photos: [], roadview: {} });
  const plan = { listingId: listing.id, recommendedId: 'a', isTest: true, alternatives: [{ id: 'a', name: '검증 매장', typeId: 'banchan', recommendedConceptId:'basic', concepts: [{id:'basic',name:'검증 가안',tierId:'standard',costMultiplier:1,palette:{},features:[]}] }] };
  q.run('INSERT INTO ventures(id,name,sigungu,lat,lng,plan,plan_version,status,created_at) VALUES(?,?,?,?,?,?,1,?,?)',
    id, '화면 검증 사업', '남구', 35.13, 129.09, JSON.stringify(plan), 'ir_open', now());
  const admin = join('운영검증', 'test-local'), field = join('현장검증', 'test-local'), member = join('참여검증', 'test-local');
  q.run("UPDATE members SET role='admin' WHERE id=?", admin.id);
  q.run("INSERT INTO deposits(id,venture_id,member_id,amount,status) VALUES('ui-deposit',?,?,10000,'confirmed')", id, member.id);
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.get('/api/events', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(': ready\n\n');
    const on = (event) => res.write('data: ' + JSON.stringify(event) + '\n\n');
    bus.on('event', on); req.on('close', () => bus.off('event', on));
  });
  // 지도·IR·지갑의 외부 자료는 이 검증의 입력이 아니다.
  app.get(['/api/mcp', '/api/ventures/:id/qa'], (req, res) => res.json([]));
  app.get('/api/city', (req, res) => res.json({ districts: { type: 'FeatureCollection', features: [] }, stats: [], grid: [], source: null }));
  app.get('/api/zone', (req, res) => res.json({ stores: [], facilities: [], hours: [] }));
  app.get('/api/ventures/:id/ir', (req, res) => res.json({ ir: null }));
  app.get('/api/ventures/:id/scenes', (req, res) => res.json({ cues: {}, slides: {} }));
  app.get('/api/wallets/:address/balance', (req, res) => res.json({ balance: 0 }));
  app.use('/media/uploads', express.static(uploadDir));
  app.get(/^\/media\//, (req, res) => res.status(204).end());
  mountApi(app); mountOps(app);
  app.use(express.static(path.join(ROOT, 'web', 'dist')));
  app.use((error, req, res, next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const url = (tab) => origin + '/?venture=' + id + '&tab=' + tab;
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-webgl', '--no-first-run'] });
  t.after(() => browser.close());
  const errors = [];
  const pageFor = async (m, tab = 'pilot') => {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.setViewport({ width: 1440, height: 960 });
    if (m) await page.evaluateOnNewDocument((token) => localStorage.setItem('bt.token', token), m.token);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url(tab), { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(m ? '.ava.me' : '.venture-panel');
    return page;
  };
  const click = (page, label) => page.locator('::-p-aria(' + label + ')').click();
  const fill = (page, label, value) => page.locator('::-p-aria(' + label + ')').fill(String(value));
  const has = (page, selector, contains) => page.waitForFunction((s, text) =>
    [...document.querySelectorAll(s)].some((node) => node.textContent.includes(text)), {}, selector, contains);
  const guest = await pageFor(null);
  const operator = await pageFor(admin);
  let clerk, participant;

  await t.test('공개 빈 화면과 담당자 배정', async () => {
    await has(guest, '.pw-empty', '아직 등록된 일정이 없습니다');
    assert.equal(await guest.$('.pilot-work input'), null);
    await click(operator, '담당자 배정'); await fill(operator, '현장 담당자 회원 별명', field.nickname);
    await click(operator, '현장 담당자로 배정'); await has(operator, '.pw-sub', field.nickname);
    clerk = await pageFor(field);
    await clerk.waitForSelector('.pw-closures');
  });
  await t.test('28일 달력과 휴무 지정', async () => {
    await clerk.$eval('.pw-form input[type=date]', (input, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, day);
    await has(clerk, '.pw-date-grid span', '02/26');
    const labels = await clerk.$$('.pw-date-grid label');
    for (const label of labels.slice(1)) await label.click();
    await click(clerk, '일정 저장');
    await clerk.waitForSelector('.pw-cell.missing');
    assert.equal((await clerk.$$('.pw-cell')).length, 28);
    assert.equal((await clerk.$$('.pw-cell.closed')).length, 27);
    await has(clerk, '.pw-stats', '0 / 1일');
  });
  await t.test('실제 CSV 업로드, 불일치 확인과 정정', async () => {
    await click(clerk, '담당자 집계 입력·수정');
    const count = (name, value) => clerk.locator('.pilot-form input[name=' + name + ']').fill(value);
    await count('paid', '1'); await count('reserved', '2');
    await count('grossAmount', '18000'); await count('cancelledAmount', '5000');
    await fill(clerk, '집계 출처', '검증용 마감표'); await click(clerk, '일별 기록 저장');
    await clerk.waitForSelector('.pw-cell.needs_pos');
    await click(clerk, 'POS 마감 등록·교체');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-pilot-'));
    const csvPath = path.join(dir, '검증.csv');
    fs.writeFileSync(csvPath, [POS_COLUMNS.join(','), day + ',A,X,12000,2000', day + ',B,Y,6000,6000'].join('\r\n'));
    try { await (await clerk.$('.pw-day input[type=file]')).uploadFile(csvPath);
      await fill(clerk, '마감 자료 이름', '검증용 단말기'); await click(clerk, 'POS 마감 저장');
      await clerk.waitForSelector('.pw-cell.mismatch');
    } finally { fs.unlinkSync(csvPath); fs.rmdirSync(dir); }
    await has(clerk, '.pw-ledger', '3,000원');
    if (!(await clerk.$('.pilot-form[open]'))) await click(clerk, '담당자 집계 입력·수정');
    await count('cancelledAmount', '8000'); await click(clerk, '일별 기록 저장');
    await clerk.waitForSelector('.pw-cell.matched');
    await has(clerk, '.pilot-work section > p', '취소 반영 매출 10,000원');
    await has(clerk, '.pw-table', '대상 없음');
  });
  await t.test('공개 결과, 참여자 내 페이지와 휴대폰 화면 폭', async () => {
    participant = await pageFor(member);
    await click(participant, '계정 메뉴'); await click(participant, '내 페이지');
    await participant.waitForSelector('.mypage');
    await clerk.select('.pilot-work form select', 'revise');
    await fill(clerk, '판단 근거', '검증용 오후 예약 시간 조정'); await click(clerk, '결과 공개 및 참여자 알림');
    await has(clerk, '.pw-history', '조건 조정 제안');
    await has(participant, '.mypage .mp-list', '검증용 오후 예약 시간 조정');
    await click(participant, '기록 보기'); await has(participant, '.pw-history', '1차 공개');
    await participant.setViewport({ width: 390, height: 844 });
    const box = await participant.$eval('.pilot-work', (el) => ({ width: el.clientWidth, scroll: el.scrollWidth,
      left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
    assert.ok(box.width >= 285 && box.scroll <= box.width + 1 && box.right <= 391 && box.left >= -1, JSON.stringify(box));
    assert.equal(await participant.$('.pilot-work input[type=file]'), null);
  });
  await t.test('현장 사진·명시적 확인과 임대료 변경 알림', async () => {
    assignFieldCheck(id);
    await clerk.goto(url('progress'));
    await clerk.waitForSelector('.yn button');
    assert.equal(await clerk.$eval('.role-form button.wide', (b) => b.disabled), true);
    assert.equal((await clerk.$$('.yn [aria-pressed=true]')).length, 0);
    for (const yes of await clerk.$$('.yn button:first-child')) await yes.click();
    await fill(clerk, '월 임대료(원)', 600000); await fill(clerk, '보증금(원)', 0);
    await fill(clerk, '시설 상태', '검증용 설비 확인');
    const sample = path.join(uploadDir, 'fixture.png');
    await clerk.screenshot({ path: sample, clip: { x: 0, y: 0, width: 50, height: 50 } });
    await (await clerk.$('.photo-in input')).uploadFile(sample);
    await clerk.waitForSelector('.photo-in img');
    const [response] = await Promise.all([clerk.waitForResponse((r) => r.url().endsWith('/field-check')), click(clerk, '확인 결과 제출')]);
    assert.equal(response.status(), 200, await response.text());
    await has(clerk, '.sheet-sec h3', '현장 확인 통과');
    const details = await (await fetch(origin + '/api/ventures/' + id)).json();
    assert.equal(details.listing.monthlyRent.value, 600000);
    assert.equal(details.listing.deposit.value, 0);
    assert.ok(details.listing.photos[0].url.startsWith('/media/uploads/'));
    const pilot = await (await fetch(origin + '/api/ventures/' + id + '/pilot')).json();
    assert.match(pilot.planUpdates[0].body, /월 임대료 400,000원 → 600,000원/);
    assert.match(pilot.planUpdates[0].body, /예상 월 손익/);
  });
  await t.test('공사 견적·진행 보고·지원자 등록과 열람 권한', async () => {
    q.run("UPDATE ventures SET status='construction' WHERE id=?", id);
    q.run("INSERT INTO wallets(address,member_id,kind,linked_at) VALUES(?,?,'test',?)", '11111111111111111111111111111111', admin.id, now());
    createWork({ ventureId: id, kind: 'construction', title: '검증 공정', assigneeRole: 'vendor', phase: '벽체' });
    q.run("INSERT INTO hiring(id,venture_id,role,plan,status,created_at) VALUES('ui-hiring',?,?,?,'posting',?)",
      id, '매장 직원', JSON.stringify({ count: 1, hours: '오전', wage_monthly: 2200000 }), now());
    await operator.goto(url('progress'));
    await click(operator,'시공 입찰 열기');await operator.waitForSelector('.bid-form');
    await operator.locator('.bid-form [name=amount]').fill('1200000');await operator.locator('.bid-form [name=days]').fill('2');
    await operator.locator('.bid-form [name=company]').fill('검증 시공');await operator.locator('.bid-form [name=scope]').fill('벽체 마감');
    await operator.locator('.bid-form button').click();await has(operator,'.bid-list','검증 시공');
    await operator.goto(url('progress'));
    await click(operator, '진행 보고'); await fill(operator, '작업 내용', '검증 벽체 마감 완료'); await click(operator, '보고 올리기');
    await has(operator, '.day-item', '검증 벽체 마감 완료');
    await fill(operator, '표시 이름', '검증 지원자'); await fill(operator, '희망 급여', 2200000);
    await fill(operator, '경력', '조리 경력'); await fill(operator, '실명(비공개)', '검증비공개');
    await fill(operator, '연락처(비공개)', '연락처 검증값'); await operator.locator('.hire .role-form button').click();
    await has(operator, '.applicant .private', '연락처 검증값');
    await participant.goto(url('progress')); await has(participant, '.applicant', '검증 지원자');
    assert.equal(await participant.$('.applicant .private'), null);
    await guest.goto(url('progress')); await has(guest, '.phases', '검증 공정'); assert.equal(await guest.$('.applicant'), null);
  });
  await t.test('판매 입력·재고 차감과 종료 정산의 회계 분류', async () => {
    q.run("UPDATE ventures SET status='operating' WHERE id=?", id);
    kvSet('opened.' + id, { at: now(), by: '검증' });
    q.run("INSERT INTO inventory(id,venture_id,sku,name,unit_cost,price,qty) VALUES('item',?,'S1','검증 상품',4000,10000,4)", id);
    q.run("INSERT INTO inventory(id,venture_id,sku,name,unit_cost,price,qty) VALUES('empty',?,'S2','품절 상품',3000,5000,0)", id);
    for (const [key, amount] of [['asset_sale', 800000], ['liability', -100000]]) {
      q.run("INSERT INTO ledger(id,venture_id,date,kind,category,amount,cash_status,created_at) VALUES(?,?,?,'liquidation',?,?,'settled',?)",
        key, id, day, key, amount, now());
    }
    await operator.goto(url('ops'));
    await operator.waitForSelector('.role-form input[inputmode=numeric]');
    const units = await operator.$$('.role-form input[inputmode=numeric]');
    await units[0].asLocator().fill('2'); await units[1].asLocator().fill('1');
    await click(operator, '판매 기록'); await has(operator, '.toast', '재고');
    assert.equal(await units[0].evaluate((el) => el.value), '2');
    assert.equal(q.get("SELECT qty FROM inventory WHERE id='item'").qty, 4);
    assert.equal(q.get('SELECT count(*) n FROM sales').n, 0);
    await units[1].asLocator().fill('0');
    const [saved] = await Promise.all([operator.waitForResponse((r) => r.url().endsWith('/sales')), click(operator, '판매 기록')]);
    assert.equal(saved.status(), 200, await saved.text());
    await has(operator, '.acct', '2만원');
    assert.equal(q.get("SELECT qty FROM inventory WHERE id='item'").qty, 2);
    const { request_id: requestId } = q.get('SELECT request_id FROM sales_submissions');
    const retry = (qty) => fetch(origin + '/api/ventures/' + id + '/sales', { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + admin.token },
      body: JSON.stringify({ lines: [{ sku: 'S1', qty }], requestId }) });
    assert.equal((await retry(2)).status, 200); assert.equal((await retry(3)).status, 409);
    assert.equal(q.get('SELECT count(*) n FROM sales').n, 1);
    assert.equal(q.get("SELECT qty FROM inventory WHERE id='item'").qty, 2);
    const accounting = await (await fetch(origin + '/api/ventures/' + id + '/operations')).json();
    assert.deepEqual([accounting.totals.revenue, accounting.totals.cogs, accounting.totals.profit], [20000, 8000, 12000]);
    assert.equal(accounting.distributable.revenueSettled, 0);
    assert.equal(accounting.cash.receivable, 20000);
  });
  assert.deepEqual(errors, []);
});
