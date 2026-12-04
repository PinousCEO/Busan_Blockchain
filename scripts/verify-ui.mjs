// 화면 조작 검증: 실제 브라우저에서 가입 → 테스트 지갑 → 테스트 자산 → 예치 → 투표를 버튼으로 수행한다.
//   node scripts/verify-ui.mjs <원본 venture id>
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { config } from '../server/config.js';

const BASE = 'http://127.0.0.1:' + config.port;
const SRC = process.argv[2];
const phantomAdapter = process.argv.includes('--phantom-adapter');
const stamp = Date.now().toString(36).slice(-5);
let fails = 0;
const ok = (name, cond, detail = '') => { if (!cond) fails++; console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`); };
const api = async (method, path, body, token) => { const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${j.error || ''}`); return j; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 준비(운영자·현장 담당·검증용 사업·모집 개시)는 API로
const admin = await api('POST', '/api/auth/join', { nickname: '운영자' + stamp, passcode: 'test-1234' });
await api('POST', '/api/auth/admin', { code: process.env.ADMIN_CODE || fs.readFileSync(path.join(config.keysDir, 'admin-code.txt'), 'utf8').trim() }, admin.token);
const { ventureId: vid } = await api('POST', '/api/admin/test-venture', { from: SRC, label: '화면검증' }, admin.token);
const field = await api('POST', '/api/auth/join', { nickname: '현장' + stamp, passcode: 'test-1234' });
await api('POST', `/api/ventures/${vid}/staff`, { nickname: field.nickname, role: 'field' }, admin.token);
await api('POST', `/api/ventures/${vid}/funding/open`, { minContribution: 100000, deadline: new Date(Date.now() + 30 * 86400e3).toISOString() }, admin.token);
const target = (await api('GET', `/api/ventures/${vid}/funding`)).target;

const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', protocolTimeout: 0, args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--window-size=1600,1000'] });
const page = await browser.newPage();
if (phantomAdapter) {
  // 확장 서명 창 대신 이 검증 실행에서만 만든 키로 공급자의 응답 형식을 재현한다.
  const kp = nacl.sign.keyPair();
  await page.exposeFunction('signFixtureMessage', (bytes) => [...nacl.sign.detached(Uint8Array.from(bytes), kp.secretKey)]);
  await page.evaluateOnNewDocument((address) => {
    window.phantom = { solana: {
      isPhantom: true,
      connect: async () => ({ publicKey: { toBase58: () => address } }),
      signMessage: async (message) => ({ signature: Uint8Array.from(await window.signFixtureMessage([...message])) }),
      signTransaction: async (tx) => {
        const owner = tx.signatures.find((s) => s.publicKey.toBase58() === address).publicKey;
        tx.addSignature(owner, Uint8Array.from(await window.signFixtureMessage([...tx.serializeMessage()])));
        return tx;
      }
    } };
  }, bs58.encode(kp.publicKey));
}
await page.setViewport({ width: 1600, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const clickText = (text, scope = 'button') => page.evaluate((t, sc) => { const el = [...document.querySelectorAll(sc)].find((b) => b.innerText.includes(t) && !b.disabled); if (!el) return false; el.click(); return true; }, text, scope);
const waitFor = async (fn, ms, label) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('시간 초과: ' + label); await sleep(700); } };
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.innerText || '', sel);

try {
  await page.goto(`${BASE}/?venture=${vid}&tab=invest`, { waitUntil: 'domcontentloaded' });
  // 1) 가입: 참여 탭의 로그인 버튼 → 가운데 창에서 별명 → 계속 → 비밀번호·확인·동의 → 가입
  await waitFor(() => clickText('로그인 또는 회원 가입', '.auth-cta button'), 30000, '로그인 버튼');
  await waitFor(() => page.$('.modal input'), 10000, '로그인 창');
  await page.type('.modal input', '화면참여' + stamp);
  await clickText('계속', '.modal button');
  await waitFor(() => page.$('.modal input[autocomplete="new-password"]'), 15000, '가입 마무리 화면');
  const pw = await page.$$('.modal input[type="password"]');
  await pw[0].type('test-1234'); await pw[1].type('test-1234');
  for (const c of await page.$$('.modal .check')) await c.click();
  await clickText('동의하고 가입하기', '.modal button');
  await waitFor(() => clickText(phantomAdapter ? 'Solana 지갑 연결' : '테스트 지갑 만들기'), 20000, '지갑 연결 버튼');
  if (phantomAdapter) await page.locator('button[aria-label="Phantom 지갑 연결"]').click();
  ok('화면에서 회원 가입', true, '화면참여' + stamp);
  // 2) 테스트 지갑 연결(브라우저에서 서명)
  await waitFor(async () => (await text('.wallet-line')).includes(phantomAdapter ? 'Phantom' : '테스트 지갑'), 20000, '지갑 연결');
  const me = await page.evaluate(() => localStorage.getItem('bt.token'));
  const wallets = (await api('GET', '/api/me', null, me)).wallets;
  ok(phantomAdapter ? 'Phantom 어댑터의 지갑 서명·연결(테스트 공급자)' : '화면에서 테스트 지갑 생성·서명·연결', wallets.length === 1, wallets[0]?.address.slice(0, 12) + '…');
  // 3) 테스트 자산 받기(체인)
  await clickText('테스트 자산 받기');
  await waitFor(async () => (await text('.wallet-bal b')).includes('30,000,000'), 120000, '테스트 자산 잔액 표시');
  ok('화면에서 테스트 자산 받기 → 잔액 표시(온체인)', true, await text('.wallet-bal b'));
  await api('POST', '/api/wallets/faucet', { address: wallets[0].address, amount: 150_000_000 }, me); // 목표 전액 예치용 추가 충전
  // 4) 예치: 남은 금액 전부
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitFor(() => clickText('남은 금액 전부', '.chip'), 40000, '예치 금액 버튼');
  await sleep(400);
  await clickText('이 사업에 예치');
  await waitFor(async () => (await api('GET', `/api/ventures/${vid}/funding`)).raised === target, 150000, '예치 체인 확인');
  await sleep(2500);
  const shown = await text('.raise-nums');
  const f = await api('GET', `/api/ventures/${vid}/funding`, null, me);
  ok('화면에서 예치(지갑 서명 → 체인 확인) → 모집 현황 갱신', f.raised === target && f.vault === target && f.mine.share === 1, shown.replace(/\n/g, ' '));
  ok('화면에 내 예치 상태 "체인 확인" 표시', (await text('.rows')).includes('체인 확인'));
  // 5) 현장 확인(담당자, API) → 부지 확정 안건
  const prog = await api('GET', `/api/ventures/${vid}/progress`, null, field.token);
  const fc = prog.work.find((w) => w.kind === 'field_check');
  const photo = [{ url: '/media/uploads/' + fs.readdirSync('data/uploads').find((x) => x.startsWith('sample-floorplan')), kind: 'site', source: '검증용 사진' }];
  await api('POST', `/api/work/${fc.id}/field-check`, { results: { exists: true, vacant: true, leasable: true, feasible: true }, photos: photo, takenAt: new Date().toISOString(), notes: '화면 검증' }, field.token);
  // 6) 커뮤니티 탭에서 투표
  await clickText('커뮤니티', '.tabs button');
  await waitFor(() => page.$('.prop.voting .opts button'), 30000, '투표 안건 표시');
  ok('참여자에게 커뮤니티 안건 표시', true, await text('.prop.voting h5'));
  await page.evaluate(() => document.querySelector('.prop.voting .opts button').click());
  const passed = await waitFor(async () => { const c = await api('GET', `/api/ventures/${vid}/community`, null, me); const p = c.proposals.find((x) => x.kind === 'site_confirm'); return p.status === 'passed' ? p : null; }, 30000, '투표 결과');
  ok('화면에서 투표 → 가결 → 실행', passed.tally.counts.yes === 1 && passed.execution?.status === 'done', passed.execution?.summary?.slice(0, 60));
  await sleep(1500);
  await page.screenshot({ path: path.join(process.env.VERIFY_SHOTS_DIR || 'data/shots', '19-ui-vote.png') });
  ok('화면 오류 없음', errors.length === 0, errors.join(' | '));
} catch (e) { fails++; console.log('  ✗ 중단:', e.message); await page.screenshot({ path: path.join(process.env.VERIFY_SHOTS_DIR || 'data/shots', '19-ui-fail.png') }).catch(() => {}); console.log(errors.join(' | ')); }
await browser.close();
console.log(fails ? `실패 ${fails}건` : '화면 조작 검증 통과', '· 검증용 사업', vid);
process.exit(fails ? 1 : 0);
