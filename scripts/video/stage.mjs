// 데모 영상의 무대: 앱을 담은 틀(iframe) + 아래 자막 띠 + 커서 + 제목 화면 + 외부 페이지 창
import { sleep } from './recorder.mjs';

export const W = 1440, H = 810, BAND = 84, SCALE = 4 / 3; // 1440×810 화면을 1920×1080으로 받는다

const html = (src) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
html,body{height:100%;overflow:hidden;background:#15181B;font-family:'Noto Sans KR','Malgun Gothic',sans-serif;-webkit-font-smoothing:antialiased;word-break:keep-all}
#app{position:absolute;left:0;top:0;width:${W}px;height:${H - BAND}px;border:0;background:#fff}
#cap{position:absolute;left:0;right:0;bottom:0;height:${BAND}px;background:#15181B;display:grid;grid-template-columns:186px 1fr auto;align-items:center;column-gap:26px;padding:0 34px;color:#fff}
#cap .ch{display:grid;gap:5px;border-right:1px solid rgba(255,255,255,.14);height:44px;align-content:center}
#cap .ch b{font-size:12px;font-weight:700;letter-spacing:.08em;color:#FF6A45}
#cap .ch span{font-size:15px;font-weight:700;letter-spacing:-.02em;white-space:nowrap}
#cap .tx{display:grid;gap:4px;min-width:0;transition:opacity .22s}
#cap .ko{font-size:21px;font-weight:600;letter-spacing:-.025em;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#cap .en{font-size:13.5px;font-weight:400;color:#9BA3AA;letter-spacing:0;line-height:1.32;max-height:36px;overflow:hidden}
#cap .ko em{font-style:normal;color:#FF6A45;font-weight:700;margin-right:10px;font-size:14px;letter-spacing:.02em;vertical-align:2px}
#cap .mk{font-size:12px;font-weight:600;color:#7C858D;letter-spacing:.02em;text-align:right;line-height:1.5}
#cap .mk b{display:block;color:#fff;font-size:14px;font-weight:800;letter-spacing:-.02em}
#cur{position:absolute;left:0;top:0;width:26px;height:26px;z-index:30;pointer-events:none;transform:translate(720px,420px);transition:transform .62s cubic-bezier(.3,.1,.2,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
#ring{position:absolute;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #F0441F;z-index:29;pointer-events:none;opacity:0}
#ring.go{animation:ring .5s ease-out}
@keyframes ring{from{opacity:.95;scale:.35}to{opacity:0;scale:1.25}}
#title{position:absolute;inset:0;z-index:40;background:#fff;display:grid;align-content:center;padding:0 120px;transition:opacity .6s;color:#1B1E21}
#title.off{opacity:0;pointer-events:none}
#title .k{font-size:15px;font-weight:700;letter-spacing:.1em;color:#F0441F;margin-bottom:26px;display:flex;align-items:center;gap:12px}
#title .k i{width:34px;height:3px;background:#F0441F}
#title h1{font-size:84px;font-weight:900;letter-spacing:-.05em;line-height:1.08}
#title h1 em{font-style:normal;color:#F0441F}
#title h1.wm{display:flex;align-items:center;gap:22px;font-size:104px}
#title h1.wm svg{width:104px;height:104px;flex:none}
#title p{margin-top:28px;font-size:25px;font-weight:500;letter-spacing:-.03em;color:#555C63;line-height:1.5;max-width:980px}
#title ul{margin-top:44px;display:grid;gap:14px;list-style:none;padding:0;font-size:19px;font-weight:500;color:#3A4046;letter-spacing:-.02em}
#title ul b{display:inline-block;min-width:170px;font-weight:800;color:#1B1E21}
#title ul code{font-family:Consolas,monospace;font-size:17px;color:#1B1E21;background:#F3F4F5;padding:3px 9px;border-radius:6px;letter-spacing:0}
#title .ft{position:absolute;left:120px;right:120px;bottom:56px;display:flex;justify-content:space-between;font-size:14px;font-weight:600;color:#8A9198;letter-spacing:.01em}
#win{position:absolute;left:150px;right:150px;top:34px;height:${H - BAND - 34}px;z-index:20;background:#fff;border-radius:14px 14px 0 0;box-shadow:0 30px 80px rgba(0,0,0,.42);overflow:hidden;transform:translateY(${H}px);transition:transform .55s cubic-bezier(.2,.8,.2,1)}
#win.on{transform:none}
#win header{height:44px;background:#EDEFF1;display:flex;align-items:center;gap:8px;padding:0 16px;border-bottom:1px solid #D9DDE0}
#win header i{width:11px;height:11px;border-radius:50%;background:#C9CED3}
#win header span{margin-left:12px;flex:1;height:28px;border-radius:14px;background:#fff;display:flex;align-items:center;padding:0 14px;font-size:12.5px;color:#4B5259;font-family:Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#win .pg{height:calc(100% - 44px);overflow:hidden;background:#fff}
#win img{display:block;width:100%;transition:transform 5s cubic-bezier(.3,.1,.3,1)}
#shade{position:absolute;left:0;top:0;width:${W}px;height:${H - BAND}px;background:rgba(21,24,27,.5);z-index:19;opacity:0;transition:opacity .4s;pointer-events:none}
#shade.on{opacity:1}
</style></head><body>
<iframe id="app" src="${src}" allow="autoplay; clipboard-write"></iframe>
<div id="shade"></div>
<div id="win"><header><i></i><i></i><i></i><span></span></header><div class="pg"><img alt=""></div></div>
<div id="cap"><div class="ch"><b></b><span></span></div><div class="tx"><div class="ko"></div><div class="en"></div></div><div class="mk"><b>Gachi</b>Solana Devnet 시연</div></div>
<div id="ring"></div>
<svg id="cur" viewBox="0 0 26 26"><path d="M4 2l17 9.5-7.4 1.9L10 21z" fill="#fff" stroke="#15181B" stroke-width="1.6" stroke-linejoin="round"/></svg>
<div id="title" class="off"></div>
</body></html>`;

export async function openStage(page, src, { captions = true } = {}) {
  // 틀을 앱과 같은 출처로 연다(저장소·로그인 상태를 그대로 쓰기 위해): /__stage 요청만 가로채 무대 HTML을 준다
  const origin = new URL(src).origin;
  await page.setRequestInterception(true);
  page.on('request', (r) => { if (r.isInterceptResolutionHandled()) return; if (r.url() === origin + '/__stage') r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: captions ? html(src) : html(src).replace('</style>', `#cap{display:none}#app{height:${H}px}#shade{height:${H}px}#win{height:${H - 34}px}</style>`) }); else r.continue(); });
  await page.goto(origin + '/__stage', { waitUntil: 'domcontentloaded' });
  let pos = { x: 720, y: 420 };
  const app = () => page.frames().find((f) => f.parentFrame() === page.mainFrame());
  const api = {
    get frame() { return app(); },
    async caption(chapter, ko = '', en = '', tag = '') {
      await page.evaluate(({ chapter, ko, en, tag }) => {
        const c = document.getElementById('cap');
        if (chapter) { c.querySelector('.ch b').textContent = chapter[0]; c.querySelector('.ch span').textContent = chapter[1]; }
        c.querySelector('.ko').innerHTML = (tag ? '<em>' + tag + '</em>' : '') + ko.replace(/</g, '&lt;');
        c.querySelector('.en').textContent = en;
      }, { chapter, ko, en, tag });
    },
    async title(inner) { await page.evaluate((inner) => { const t = document.getElementById('title'); if (inner != null) t.innerHTML = inner; t.classList.toggle('off', inner == null); }, inner); },
    async move(x, y, ms = 620) {
      await page.evaluate(({ x, y, ms }) => { const c = document.getElementById('cur'); c.style.transitionDuration = ms + 'ms'; c.style.transform = `translate(${x - 4}px,${y - 2}px)`; }, { x, y, ms });
      await page.mouse.move(x, y, { steps: 8 }); await sleep(ms + 60); pos = { x, y };
    },
    async ring() { await page.evaluate(({ x, y }) => { const r = document.getElementById('ring'); r.style.transform = `translate(${x}px,${y}px)`; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go'); }, pos); },
    /** 틀 안의 요소로 커서를 옮긴다. target: 선택자 또는 (문서) => 요소 를 고르는 함수 문자열 */
    async locate(target, arg) {
      const f = app();
      const handle = typeof target === 'string' ? await f.waitForSelector(target, { visible: true, timeout: 20000 }) : (await f.waitForFunction(target, { timeout: 20000 }, arg)).asElement();
      await handle.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      const box = await handle.boundingBox();
      if (!box) throw new Error('화면에 없는 요소: ' + target);
      return { handle, x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 40), box };
    },
    async hover(target, arg) { const p = await api.locate(target, arg); await api.move(p.x, p.y); return p; },
    async click(target, arg, { pause = 180 } = {}) {
      const p = await api.hover(target, arg); await sleep(pause);
      await api.ring(); await page.mouse.down(); await sleep(60); await page.mouse.up();
      return p;
    },
    async byText(selector, text, opts) { return api.click(({ s, t }) => [...document.querySelectorAll(s)].find((b) => !b.disabled && b.offsetParent && b.innerText.replace(/\s+/g, ' ').includes(t)), { s: selector, t: text }, opts); },
    async byExact(selector, text, opts) { return api.click(({ s, t }) => [...document.querySelectorAll(s)].find((b) => !b.disabled && b.offsetParent && b.innerText.trim() === t), { s: selector, t: text }, opts); },
    /** 틀 안의 스크롤 영역을 부드럽게 내린다 */
    async scrollTo(container, target, offset = 0) {
      await app().evaluate(({ container, target, offset }) => {
        const c = document.querySelector(container); const el = typeof target === 'number' ? null : document.querySelector(target);
        const top = el ? el.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop - offset : target;
        c.scrollTo({ top, behavior: 'smooth' });
      }, { container, target, offset });
      await sleep(900);
    },
    async window(url, image) {
      await page.evaluate(({ url, image }) => {
        const w = document.getElementById('win');
        if (!url) { w.classList.remove('on'); document.getElementById('shade').classList.remove('on'); return; }
        w.querySelector('span').textContent = url; const img = w.querySelector('img'); img.style.transitionDuration = '0s'; img.style.transform = 'none'; img.src = image;
        w.classList.add('on'); document.getElementById('shade').classList.add('on');
      }, { url, image });
    },
    async windowPan(px, ms = 5000) { await page.evaluate(({ px, ms }) => { const img = document.querySelector('#win img'); img.style.transitionDuration = ms + 'ms'; img.style.transform = `translateY(${-px}px)`; }, { px, ms }); },
  };
  return api;
}
