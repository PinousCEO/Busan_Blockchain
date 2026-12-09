import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore, get, set, toast } from './store.js';
import { subscribe } from './api.js';
import * as player from './ir/player.js';
import { bootstrap, onServerEvent, selectDistrict, selectVenture, selectListing, goHome } from './actions.js';
import LeftRail from './panels/LeftRail.jsx';
import VenturePanel from './panels/VenturePanel.jsx';
import PlayerBar from './ir/PlayerBar.jsx';
import AnswerCard from './ir/AnswerCard.jsx';
import Stage from './ir/Stage.jsx';
import { dockedStage } from './ir/player.js';
import { Icon } from './ui.jsx';
import { refreshMe, AccountDock, AuthModal, GuideModal, MyPage, Logo } from './panels/account.jsx';
import SearchBar from './panels/SearchBar.jsx';
import { NEXT, HomeIntro } from './panels/next.jsx';
const renderMode = new URLSearchParams(location.search).get('render');
if (renderMode) window.__render = renderMode;
const SpaceRender = lazy(()=>import('./render.jsx').then(m=>({default:m.SpaceRender})));

// 한 부분의 표시 오류가 지도와 앱 전체를 하얗게 만들지 않게 막는다. resetKey 가 바뀌면(다른 사업·탭·장면) 다시 그린다.
class Guard extends Component {
  state = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error) { return { error }; }
  static getDerivedStateFromProps(props, state) { return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null; }
  componentDidCatch(error) { console.error('[화면 오류]', error); }
  render() { return this.state.error ? (this.props.fallback ?? null) : this.props.children; }
}
// 휴대폰 화면에서 아래쪽 시트(지역 목록·사업 패널)가 가리는 높이. 지도가 구역·후보지를 시트 위쪽 빈 곳에 맞춘다.
function sheetCover() {
  if (window.innerWidth > 900) return 0;
  const covered = [...document.querySelectorAll('.rail, aside.panel')].map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.bottom >= window.innerHeight - 40 && r.top > 80).map((r) => window.innerHeight - r.top);
  return Math.min(window.innerHeight * 0.6, Math.max(0, ...covered));
}
// 발표 슬라이드를 지도 위쪽에 띄운 동안: 매물이 슬라이드와 재생 막대 사이 빈 곳 가운데 오도록 지도 여백을 잡는다(polish.css 의 --ir-card-h 와 같은 높이)
function dockedPadding() {
  const s = get();
  if (!dockedStage(s.stage, s.player.open)) return null;
  const css = getComputedStyle(document.documentElement), px = (name) => parseFloat(css.getPropertyValue(name)) || 0;
  const card = NEXT ? Math.min(window.innerHeight * 0.56, 560) : Math.min(window.innerHeight * 0.5, 460), gap = px('--gap');
  return { top: px('--top') + card + 36, bottom: 200, left: NEXT ? gap : px('--rail') + gap * 2, right: s.ventureId || s.listingId ? px('--panel') + gap * 2 : gap };
}
const PanelError = () => <aside className="panel"><div className="pad"><p role="alert">이 화면을 표시하지 못했습니다. 다른 탭을 누르거나 처음 화면에서 다시 열어 주세요.</p>
  <button className="btn" onClick={goHome}>처음 화면으로</button></div></aside>;

function Hud() {
  const hud = useStore((s) => s.hud);
  if (!hud) return null;
  return (
    <div className="hud" key={hud.label + hud.value}>
      <span className="hud-label">{hud.label}</span>
      <b className="hud-value num"><span>{hud.value}</span></b>
      {hud.extra?.map((e) => <span key={e.label} className="hud-extra">{e.label}<b className="num">{e.value}</b></span>)}
      <small className="mono">{hud.note}</small>
    </div>
  );
}

function StoreCard() {
  const s = useStore((x) => x.storeCard);
  if (!s) return null;
  return <div className="store-card"><button className="icon-btn" onClick={() => set({ storeCard: null })}><Icon n="close" s={13} /></button><b>{s.n}</b><span>{s.s}{s.f ? ` · ${s.f}층` : ''} · 후보지에서 {s.d}m</span><small className="mono">{s.a}</small></div>;
}

function Readout() {
  const v = useStore((s) => s.view); const city = useStore((s) => s.city);
  return (
    <div className="readout mono">
      <span>{v ? `${v.lat.toFixed(4)}°N ${v.lng.toFixed(4)}°E` : ''}</span><span>Z {v ? v.zoom.toFixed(1) : ''}</span><span>{v ? `${Math.round(v.pitch)}° / ${Math.round(((v.bearing % 360) + 360) % 360)}°` : ''}</span>
      <span className="ro-src">상가정보 {city?.source?.baseDate} · © OpenStreetMap · Mapzen Terrarium</span>
    </div>
  );
}

function Scan() {
  const live = useStore((s) => s.tasks.find((t) => t.status === 'running' && t.kind === 'tool'));
  const run = useStore((s) => s.tasks.find((t) => t.status === 'running' && !t.parent_id));
  if (!run) return null;
  return <div className="scan"><i /><div className="scan-chip"><span className="live-dot" /><b>{run.title}</b><span>{live ? live.title : 'AI가 다음 단계를 판단하는 중'}</span></div></div>;
}

export default function App() {
  const mapEl = useRef(null);
  const deferredMap = useRef(null);
  const [ready, setReady] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const ventures = useStore((s) => s.ventures); const listings = useStore((s) => s.listings); const city = useStore((s) => s.city);
  const ventureId = useStore((s) => s.ventureId); const playerOpen = useStore((s) => s.player.open); const hasPanel = useStore((s) => !!(s.ventureId || s.listingId));
  const stageOn = useStore((s) => !!s.stage); const toastMsg = useStore((s) => s.toast);
  const panelKey = useStore((s) => [s.ventureId, s.listingId, s.tab, s.acct].join('|'));
  const stageKey = useStore((s) => s.stage); const playerKey = useStore((s) => `${s.player.open}|${s.player.scene}|${s.ir?.version}`);

  useEffect(() => {
    const handlers = {
      onMove: (view) => set({ view }),
      onUserMove: () => { if (get().player.playing) player.pause('map'); },
      onDistrictClick: (name) => selectDistrict(name),
      onVentureClick: (id) => selectVenture(id),
      onListingClick: (id) => selectListing(id),
      onStoreClick: (p) => set({ storeCard: p }),
      padding: () => (renderMode ? { top: 40, bottom: renderMode === 'ir' ? 150 : 40, left: 40, right: 40 } : dockedPadding() || { top: 70, bottom: get().player.open ? 190 : Math.max(50, sheetCover() + 20), left: window.innerWidth > 900 ? 330 : 20, right: (get().ventureId || get().listingId) && window.innerWidth > 900 ? 470 : 20 }),
      __r: renderMode,
    };
    const url = new URL(location.href), q = url.searchParams;
    const spaceLink = q.get('tab') === 'space' && url.hash === '#compare-3d' && !!q.get('venture');
    const directPanel = !renderMode && !!q.get('venture');
    let d = null, closed = false, timer;
    let off = () => {};
    const showError = e => { if (!closed) toast('자료를 불러오지 못했습니다. ' + e.message, 'error'); };
    const followEscrowLink = () => {
      const link = new URL(location.href), id = link.searchParams.get('venture');
      if (renderMode || link.hash !== '#escrow' || link.searchParams.get('tab') !== 'invest' || !id) return;
      if (get().ventureId !== id) selectVenture(id, { tab: 'invest' }).catch(showError);
      else if (get().tab !== 'invest' || get().stage) set({ tab: 'invest', stage: null });
    };
    window.addEventListener('hashchange', followEscrowLink);
    async function startMap() {
      if (closed || renderMode === 'space') return;
      try {
        const {Director} = await import('./map/director.js');
        if (closed) return;
        d = new Director(mapEl.current, handlers);
        window.__twin = d;
        await d.ready;
        if (closed) return;
        player.twinRef.current = d; setMapReady(true); set({ view:d.view() });
        const { venture, listing, zone } = get();
        const site = venture ? {...venture.listing,sigungu:venture.sigungu} : listing;
        if (site) { d.flySite(site,{zoom:16.4}); if (zone) d.setZone(zone,site); }
      } catch(error) {
        if (renderMode) throw error;
        if (!closed) toast('이 브라우저에서 3D 지도를 열 수 없습니다. 사업 자료와 영상은 열 수 있습니다.');
      }
    }
    (async()=>{
      if (directPanel) {
        setReady(true);
        let started=false; // IR·질문 조회가 나중에 실패해도 지도를 두 번 만들지 않는다
        const background=()=>{
          if (started) return;
          started=true;
          if (!closed) timer=setTimeout(()=>{
            if (get().stage) deferredMap.current=startMap;
            else startMap();
            bootstrap().catch(showError);
          },1000);
        };
        selectVenture(q.get('venture'), {tab:q.get('tab') || undefined,alternativeId:q.get('alt'),
          conceptId:q.get('concept'),spaceComparison:spaceLink,photoUrl:q.get('photo'),onPrimaryReady:background}).catch(e=>{showError(e);background();});
      } else {
        const mapLoaded=startMap();
        await bootstrap().catch(showError);
        if (renderMode) await mapLoaded;
        if (closed) return;
        setReady(true);
      }
      if (renderMode) {
        import('./render.jsx').then(m=>m.runRender()).catch(e=>{window.__renderError=String(e);window.__ready=true;}); return;
      }
      off = subscribe(onServerEvent);
      const walletLink = q.get('login') === 'wallet';
      if (walletLink) {
        q.delete('login');
        history.replaceState(history.state, '', url);
      }
      await refreshMe();
      if (walletLink && !get().acct) set(get().me ? { acct: 'me', meTab: 'wallet' } : { acct: 'wallet-login' });
    })();
    return () => { closed = true; window.removeEventListener('hashchange', followEscrowLink); deferredMap.current=null; clearTimeout(timer); off(); d?.destroy(); player.twinRef.current=null; };
  }, []);

  useEffect(() => {
    if (!stageOn && deferredMap.current) {
      const resume = deferredMap.current;
      deferredMap.current = null;
      resume();
    }
  }, [stageOn]);

  useEffect(() => { if (ready && mapReady && city) player.twinRef.current?.setCity(city); }, [ready, mapReady, city]);
  useEffect(() => {
    const d = player.twinRef.current;
    if (!ready || !mapReady || !d) return;
    d.setVentures(ventures, ventureId);
    d.setListings(listings, new Set(ventures.map((v) => v.listingId)));
    const counts = {}; for (const v of ventures) counts[v.sigungu] = (counts[v.sigungu] || 0) + 1; // 검증 보류 사업도 AI가 기획한 사업으로 센다
    d.setDistrictCounts(counts);
  }, [ready, mapReady, ventures, listings, ventureId]);

  return (
    <div className={'app' + (playerOpen ? ' ir-on' : '') + (hasPanel ? ' has-panel' : '') + (stageOn ? ' stage-on' : '') + (renderMode ? ' render render-' + renderMode : '') + (NEXT ? ' design-next' : '')}>
      <div className="map" ref={mapEl} />
            <header className="topbar">
        <button className="brand" title="처음 화면으로" onClick={goHome}><Logo s={24} /><b>Gachi</b></button>
        <SearchBar />
        <AccountDock />
      </header>
      <Guard resetKey={panelKey}><LeftRail /></Guard>
      <Guard resetKey={panelKey} fallback={<PanelError />}><VenturePanel /></Guard>
      <AuthModal />
      <GuideModal />
      <Guard resetKey={panelKey}><MyPage /></Guard>
      {ready && <Guard resetKey={panelKey}><HomeIntro /></Guard>}
      <Hud />
      <StoreCard />
      <Guard resetKey={stageKey}><Stage /></Guard>
      <Scan />
      <Guard resetKey={playerKey}><PlayerBar /></Guard>
      <Guard resetKey={panelKey}><AnswerCard /></Guard>
      <Readout />
      {renderMode === 'space' && <Suspense fallback={null}><SpaceRender /></Suspense>}
      {!ready && !renderMode && <div className="boot" aria-busy="true"><div className="boot-logo"><Logo s={56} /></div></div>}
      {toastMsg && <div className={'toast ' + toastMsg.kind} key={toastMsg.at}>{toastMsg.msg}</div>}
    </div>
  );
}
