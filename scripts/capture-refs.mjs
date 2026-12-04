// 디자인 레퍼런스 수집: 실제 서비스의 공개 화면(로그인·가입·지도 상단)을 한 번씩 열어 캡처한다.
//   node scripts/capture-refs.mjs [id ...]      결과: docs/mockups/refs/<id>.png, refs.json
// 로그인 시도나 입력은 하지 않는다. 사이트당 한 번만 연다.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const REFS = [
  // 지도 서비스에서 계정이 어디에 있는가
  { id: 'kakaomap', name: '카카오맵', group: 'map', url: 'https://map.kakao.com/' },
  { id: 'navermap', name: '네이버 지도', group: 'map', url: 'https://map.naver.com/p/' },
  { id: 'airbnb', name: 'Airbnb', group: 'map', url: 'https://www.airbnb.co.kr/' },
  { id: 'felt', name: 'Felt (지도 제작 도구)', group: 'map', url: 'https://felt.com/login' },
  { id: 'mapbox', name: 'Mapbox', group: 'map', url: 'https://account.mapbox.com/auth/signin/' },
  // 펀딩·투자 서비스
  { id: 'wadiz', name: '와디즈', group: 'fund', url: 'https://www.wadiz.kr/web/waccount/wAccountLogin' },
  { id: 'tumblbug', name: '텀블벅', group: 'fund', url: 'https://tumblbug.com/login' },
  { id: 'kickstarter', name: 'Kickstarter', group: 'fund', url: 'https://www.kickstarter.com/login' },
  { id: 'wefunder', name: 'Wefunder', group: 'fund', url: 'https://wefunder.com/login' },
  { id: 'republic', name: 'Republic', group: 'fund', url: 'https://republic.com/login' },
  // 국내 서비스의 로그인·가입
  { id: 'kakao', name: '카카오 계정', group: 'kr', url: 'https://accounts.kakao.com/login/' },
  { id: 'naver', name: '네이버', group: 'kr', url: 'https://nid.naver.com/nidlogin.login' },
  { id: '29cm', name: '29CM', group: 'kr', url: 'https://www.29cm.co.kr/member/login' },
  { id: 'musinsa', name: '무신사', group: 'kr', url: 'https://www.musinsa.com/auth/login' },
  { id: 'ohou', name: '오늘의집', group: 'kr', url: 'https://ohou.se/users/sign_in' },
  { id: 'tossinvest', name: '토스증권', group: 'kr', url: 'https://www.tossinvest.com/signin' },
  // 해외 제품의 로그인·가입
  { id: 'linear', name: 'Linear', group: 'global', url: 'https://linear.app/login' },
  { id: 'stripe', name: 'Stripe', group: 'global', url: 'https://dashboard.stripe.com/login' },
  { id: 'notion', name: 'Notion', group: 'global', url: 'https://www.notion.so/login' },
  { id: 'vercel', name: 'Vercel', group: 'global', url: 'https://vercel.com/login' },
  { id: 'mailchimp', name: 'Mailchimp', group: 'global', url: 'https://login.mailchimp.com/' },
  // 테두리·평면색처럼 개성이 뚜렷한 톤
  { id: 'gumroad', name: 'Gumroad', group: 'tone', url: 'https://gumroad.com/login' },
  { id: 'gumroad-signup', name: 'Gumroad 가입', group: 'tone', url: 'https://gumroad.com/signup' },
  { id: 'arena', name: 'Are.na', group: 'tone', url: 'https://www.are.na/sign_up' },
  { id: 'posthog', name: 'PostHog', group: 'tone', url: 'https://us.posthog.com/login' },
  { id: 'readcv', name: 'Posts / Read.cv', group: 'tone', url: 'https://read.cv/login' },
];

const want = process.argv.slice(2);
const list = want.length ? REFS.filter((r) => want.includes(r.id)) : REFS;
const dir = path.resolve('docs/mockups/refs');
fs.mkdirSync(dir, { recursive: true });
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', args: ['--disable-blink-features=AutomationControlled', '--lang=ko-KR', '--window-size=1440,900'] });
const UA = (await browser.userAgent()).replace('HeadlessChrome', 'Chrome');
const metaFile = path.join(dir, 'refs.json');
const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};

async function one(r) {
  const page = await browser.newPage();
  try {
    await page.setUserAgent(UA);
    await page.setExtraHTTPHeaders({ 'accept-language': 'ko-KR,ko;q=0.9,en;q=0.7' });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
    const res = await page.goto(r.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch((e) => ({ err: e.message }));
    await new Promise((x) => setTimeout(x, 7000));
    const title = await page.title().catch(() => '');
    await page.screenshot({ path: path.join(dir, r.id + '.png') });
    meta[r.id] = { ...r, finalUrl: page.url(), title, status: res?.status?.() ?? null, note: res?.err || null, at: new Date().toISOString() };
    console.log('ok  ', r.id.padEnd(15), String(res?.status?.() ?? res?.err?.slice(0, 40)).padEnd(6), page.url().slice(0, 70), '|', title.slice(0, 40));
  } catch (e) { console.log('FAIL', r.id, e.message.slice(0, 80)); meta[r.id] = { ...r, failed: e.message.slice(0, 120) }; }
  await page.close().catch(() => {});
}
const guarded = (r) => Promise.race([one(r), new Promise((x) => setTimeout(() => { console.log('TIMEOUT', r.id); x(); }, 60000))]);
const todo = process.env.ONLY_MISSING ? list.filter((r) => !fs.existsSync(path.join(dir, r.id + '.png'))) : list;
for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(guarded));
fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1));
await Promise.race([browser.close(), new Promise((x) => setTimeout(x, 5000))]);
process.exit(0);
