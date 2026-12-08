// 빌드한 앱과 실제 회원 API를 사용한다. 지갑 승인 창과 체인 제출만 검증용 공급자로 대체한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import puppeteer from 'puppeteer-core';
import nacl from 'tweetnacl';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';

process.env.DB_FILE = ':memory:';
process.env.SOLANA_CLUSTER = 'offline-test';
const { ROOT } = await import('../server/config.js');
const { join, walletsOf } = await import('../server/auth.js');
const { seedSolanaDemo } = await import('./seed-solana-demo.mjs');
const { default: api } = await import('../server/routes/api.js');
const { default: ops } = await import('../server/routes/ops.js');

test('브라우저의 지갑 로그인·계정 연결·예치 서명', async (t) => {
  const originalMember = join('기존참여자', 'wallet-ui-test');
  seedSolanaDemo();
  const payer = Keypair.generate(), keys = { metamask: Keypair.generate(), phantom: Keypair.generate() };
  const app = express();
  app.use(express.json());
  app.get('/api/events', (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': ready\n\n'); });
  app.get('/api/city', (req, res) => res.json({ districts: { type: 'FeatureCollection', features: [] }, stats: [], grid: [] }));
  app.get('/api/zone', (req, res) => res.json({ stores: [], facilities: [], hours: [] }));
  app.get(['/api/mcp','/api/ventures/:id/qa'], (req, res) => res.json([]));
  app.get('/api/ventures/:id/ir', (req, res) => res.json({ ir: null }));
  app.get('/api/ventures/:id/scenes', (req, res) => res.json({ cues: {}, slides: {} }));
  app.get('/api/chain', (req, res) => res.json({ cluster: 'devnet', ready: true }));
  app.get('/api/wallets/:address/balance', (req, res) => res.json({ balance: 50000 }));
  app.get('/api/ventures/:id/funding', (req, res) => res.json({ target: 104000, raised: 0, members: 0, remaining: 104000,
    breakdown: { setup: 60000, opex: 20000, reserve: 24000, target: 104000 }, round: { kind: 'initial', status: 'open', terms: { minContribution: 10000 } },
    rounds: [], changes: [], positions: [] }));
  let pendingTx, submitted = 0;
  app.post('/api/ventures/:id/deposits', (req, res) => {
    const owner = keys.metamask.publicKey;
    assert.equal(req.body.wallet, owner.toBase58());
    pendingTx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: Keypair.generate().publicKey.toBase58() })
      .add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: Keypair.generate().publicKey, lamports: req.body.amount }));
    pendingTx.partialSign(payer);
    res.json({ depositId: 'fixture-deposit', cluster: 'devnet', tx: pendingTx.serialize({ requireAllSignatures: false }).toString('base64'), message: pendingTx.serializeMessage().toString('base64') });
  });
  app.post('/api/deposits/fixture-deposit/submit', (req, res) => {
    const signed = Transaction.from(Buffer.from(req.body.signedTxBase64, 'base64'));
    assert.ok(signed.verifySignatures());
    assert.ok(signed.serializeMessage().equals(pendingTx.serializeMessage()));
    submitted++; res.json({ status: 'confirmed' });
  });
  app.get(/^\/media\//, (req, res) => res.status(204).end());
  api(app); ops(app);
  app.use(express.static(path.join(ROOT, 'web', 'dist')));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const executablePath = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => p && fs.existsSync(p));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-webgl', '--no-first-run'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(9000);
  await page.setViewport({ width: 1280, height: 850 });
  await page.exposeFunction('fixtureSign', (kind, msg) => [...nacl.sign.detached(Uint8Array.from(msg), keys[kind].secretKey)]);
  await page.exposeFunction('fixtureTx', (kind, bytes) => {
    const tx = Transaction.from(Buffer.from(bytes));
    tx.partialSign(keys[kind]);
    return [...tx.serialize()];
  });
  const definitions = Object.entries(keys).map(([kind, kp]) => ({ kind, name: kind === 'metamask' ? 'MetaMask' : 'Phantom', address: kp.publicKey.toBase58(), pub: [...kp.publicKey.toBytes()] }));
  await page.evaluateOnNewDocument((defs) => {
    const chains = ['solana:devnet'];
    const features = ['solana:signMessage', 'solana:signTransaction'];
    window.fixtureInstall = () => {
      for (const { kind, name, address, pub } of defs) {
        const account = { address, publicKey: Uint8Array.from(pub), chains, features };
        const w = { name, chains, accounts: [account], features: {
          'standard:connect': { connect: async () => ({ accounts: [account] }) },
          'solana:signMessage': { signMessage: async ({ message }) => {
            if (window.fixtureReject) throw Object.assign(new Error('User rejected'), { code: 4001 });
            return [{ signature: Uint8Array.from(await window.fixtureSign(kind, [...message])) }];
          } },
          'solana:signTransaction': { signTransaction: async ({ transaction, chain }) => {
            if (chain !== 'solana:devnet') throw new Error('잘못된 테스트 네트워크');
            return [{ signedTransaction: Uint8Array.from(await window.fixtureTx(kind, [...transaction])) }];
          } },
        } };
        const announce = ({ register }) => register(w);
        window.addEventListener('wallet-standard:app-ready', (event) => announce(event.detail));
        window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: announce }));
      }
      sessionStorage.setItem('fixtures', 'installed');
    };
    if (sessionStorage.getItem('fixtures')) window.fixtureInstall();
  }, definitions);
  const byText = async (selector, text) => {
    const button = await page.waitForFunction((s, value) => [...document.querySelectorAll(s)].find((b) => !b.disabled && b.innerText.includes(value)), {}, selector, text);
    await button.asElement().click();
  };
  const choose = (name) => page.locator('.wallet-choices button[aria-label="' + name + ' 지갑 연결"]').click();
  const logged = () => page.waitForSelector('.topbar .ava.me');
  const signedIn = async () => page.evaluate(async () => {
    const me = await fetch('/api/me', { headers: { authorization: 'Bearer ' + localStorage.getItem('bt.token') } });
    return (await me.json()).member?.id;
  });
  const openLogin = async () => { await byText('.auth-cta button', '로그인'); await page.locator('.wallet-login').click(); };
  const logout = async () => { await page.locator('.topbar .acct').click(); await byText('.topbar .menu button', '로그아웃'); await page.waitForSelector('.auth-cta'); };
  await page.goto('http://127.0.0.1:' + server.address().port + '/?venture=v_solana_demo&tab=invest&login=wallet', { waitUntil: 'domcontentloaded' });
  let firstId;
  await t.test('지갑이 없을 때 설치 경로, 늦게 등록된 지갑 감지, 승인 취소', async () => {
    await page.waitForSelector('.wallet-installs a');
    assert.equal(new URL(page.url()).searchParams.get('login'), null);
    const link = await page.$eval('.wallet-installs a[aria-label="MetaMask 공식 설치 페이지"]', (a) => a.href);
    assert.ok(link.startsWith('https://metamask.io/'));
    await page.setViewport({ width: 390, height: 844 });
    assert.ok(await page.$eval('.modal', (el) => el.scrollWidth <= el.clientWidth + 1));
    await page.evaluate(() => { window.fixtureInstall(); window.fixtureReject = true; });
    await choose('MetaMask');
    await page.waitForFunction(() => document.querySelector('.modal [role=alert]')?.textContent.includes('취소'));
    assert.equal(await page.evaluate(() => localStorage.getItem('bt.token')), null);
    await page.evaluate(() => { window.fixtureReject = false; });
    await page.setViewport({ width: 1280, height: 850 });
  });
  await t.test('MetaMask 형식 서명으로 신규 가입, 새로고침, 예치 공동 서명', async () => {
    await choose('MetaMask');
    await page.locator('.modal input[autocomplete=username]').fill('지갑참여자');
    for (const el of await page.$$('.modal .check')) await el.click();
    await byText('.modal button', '동의하고 가입하기'); await logged();
    firstId = await signedIn();
    assert.ok(firstId && firstId !== originalMember.id);
    await page.reload({ waitUntil: 'domcontentloaded' }); await logged();
    await page.waitForFunction(() => document.querySelector('.wallet-line em')?.textContent === 'MetaMask');
    await page.locator('.deposit input').fill('10000');
    const submittedOk = page.waitForResponse((r) => r.url().endsWith('/fixture-deposit/submit') && r.ok(), { timeout: 12000 });
    await byText('.deposit button', '이 사업에 예치');
    await submittedOk; assert.equal(submitted, 1);
  });
  await t.test('지갑 재로그인과 별명 회원의 기존 기록 보존', async () => {
    await logout(); await openLogin(); await choose('MetaMask'); await logged(); assert.equal(await signedIn(), firstId);
    await logout(); await openLogin(); await choose('Phantom');
    await byText('.modal button', '이미 가입했어요');
    await page.locator('.modal input[autocomplete=username]').fill('기존참여자');
    await page.locator('.modal input[type=password]').fill('wallet-ui-test');
    await byText('.modal button', '로그인하고 지갑 연결'); await logged();
    assert.equal(await signedIn(), originalMember.id);
    assert.equal(walletsOf(originalMember.id)[0].address, keys.phantom.publicKey.toBase58());
    await byText('.wallet-box button', '사용할 지갑 변경');
    await choose('MetaMask');
    await page.waitForFunction(() => document.querySelector('.wallet-box [role=alert]')?.textContent.includes('다른 회원'));
    assert.equal(await signedIn(), originalMember.id);
    await byText('.wallet-box button', '테스트 지갑 만들기');
    await page.waitForFunction(() => document.querySelector('.wallet-line em')?.textContent === '테스트 지갑');
    await page.reload({ waitUntil: 'domcontentloaded' }); await logged();
    await page.waitForFunction(() => document.querySelector('.wallet-line em')?.textContent === '테스트 지갑');
    assert.equal(walletsOf(originalMember.id).length, 2);
    await logout(); await openLogin(); await choose('Phantom'); await logged(); assert.equal(await signedIn(), originalMember.id);
  });
  await t.test('휴대폰에서 투자 의향을 남기고 수정·철회하면 같은 사업안의 집계가 바뀐다', async () => {
    await page.setViewport({ width: 390, height: 844 });
    const section = '.investment-interest', buttons = section + ' button';
    await byText(buttons, '내 의향 남기기');
    await page.waitForFunction(() => document.activeElement?.name === 'interest');
    await page.keyboard.press('ArrowDown');
    await page.select(section+' select', 'escrow');
    await byText(buttons, '의향 저장');
    await page.waitForFunction(() => document.querySelector('.investment-interest [role=status]')?.textContent.includes('저장했습니다'));
    assert.deepEqual(await page.$$eval(section+' .interest-counts b', els=>els.map(el=>el.innerText)), ['0명','1명','0명']);
    await page.reload({waitUntil:'domcontentloaded'}); await logged();
    await byText(buttons, '응답 수정');
    assert.equal(await page.$eval(section+' input:checked',el=>el.value),'conditional');
    await page.locator(section+' input[value=declined]').click(); await byText(buttons, '의향 저장');
    await page.waitForFunction(()=>document.querySelector('.interest-counts li:last-child b')?.innerText==='1명');
    await byText(buttons, '응답 철회'); await page.waitForSelector(section+' .interest-empty');
    assert.ok(await page.$eval(section, el=>el.scrollWidth <= el.clientWidth));
  });
  await t.test('예비비 버튼으로 해당 사업의 금액을 읽고 키보드로 본문에 돌아간다', async () => {
    const trigger = '.budget-breakdown button[aria-haspopup=dialog]';
    const modal = '.reserve-dialog[open]';
    await page.setViewport({ width: 390, height: 844 });
    await page.locator(trigger).click();
    await page.waitForSelector(modal, { visible: true });
    assert.deepEqual(await page.$$eval(modal + ' dd', els => els.map(el => el.innerText)), ['60,000원', '20,000원', '24,000원']);
    assert.match(await page.$eval(modal + ' .reserve-formula', el => el.innerText), /80,000원 × 30%/);
    assert.ok(await page.$eval(modal, el => el.matches(':modal') && el.scrollWidth <= el.clientWidth));
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await page.waitForSelector(modal, { hidden: true });
      assert.equal(await page.evaluate(selector => document.activeElement.matches(selector), trigger), true);
      await page.keyboard.press('Enter');
      await page.waitForSelector(modal, { visible: true });
    }
    await page.locator(modal + ' button[aria-label="예비비 설명 닫기"]').click();
    await page.waitForSelector(modal, { hidden: true });
  });
  await t.test('같은 페이지에서 금고 링크와 브라우저 뒤로·앞으로 가기가 연결된다', async () => {
    const dialog = '.escrow-dialog[open]';
    await page.evaluate(() => { location.hash = 'escrow'; });
    await page.waitForSelector(dialog, { visible: true });
    await page.goBack(); await page.waitForSelector(dialog, { hidden: true });
    await page.goForward(); await page.waitForSelector(dialog, { visible: true });
    await page.locator('.ed-close').click(); await page.waitForSelector(dialog, { hidden: true });
    await page.waitForFunction(() => location.hash === '');
    await byText('.tabs button', '개요');
    await page.evaluate(() => { location.hash = 'escrow'; });
    await page.waitForSelector(dialog, { visible: true });
    assert.equal(await page.$eval('.tabs button.on', el => el.innerText), '참여');
  });
  assert.deepEqual(errors, []);
});
