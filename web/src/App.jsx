import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStore, get, set, toast } from './store.js';
import { subscribe } from './api.js';
import * as player from './ir/player.js';
import { bootstrap, onServerEvent, selectDistrict, selectVenture, selectListing, goHome } from './actions.js';
import LeftRail from './panels/LeftRail.jsx';
import VenturePanel from './panels/VenturePanel.jsx';
import PlayerBar from './ir/PlayerBar.jsx';
import Stage from './ir/Stage.jsx';
import { Icon } from './ui.jsx';
import { refreshMe, AccountDock, AuthModal, GuideModal, MyPage, Logo } from './panels/account.jsx';
import SearchBar from './panels/SearchBar.jsx';
const renderMode = new URLSearchParams(location.search).get('render');
if (renderMode) window.__render = renderMode;
const SpaceRender = lazy(()=>import('./render.jsx').then(m=>({default:m.SpaceRender})));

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

  useEffect(() => {
    const handlers = {
      onMove: (view) => set({ view }),
      onUserMove: () => { if (get().player.playing) player.pause('map'); },
      onDistrictClick: (name) => selectDistrict(name),
      onVentureClick: (id) => selectVenture(id),
      onListingClick: (id) => selectListing(id),
      onStoreClick: (p) => set({ storeCard: p }),
      padding: () => (renderMode ? { top: 40, bottom: renderMode === 'ir' ? 150 : 40, left: 40, right: 40 } : { top: 70, bottom: get().player.open ? 190 : 50, left: window.innerWidth > 900 ? 330 : 20, right: (get().ventureId || get().listingId) && window.innerWidth > 900 ? 470 : 20 }),
      __r: renderMode,
    };
    const url = new URL(location.href), q = url.searchParams;
    const spaceLink = q.get('tab') === 'space' && url.hash === '#compare-3d' && !!q.get('venture');
    const directPanel = !renderMode && !!q.get('venture');
    let d = null, closed = false, timer;
    let off = () => {};
    const showError = e => { if (!closed) toast('자료를 불러오지 못했습니다. ' + e.message, 'error'); };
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
        const background=()=>{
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
        await Promise.all([bootstrap(),mapLoaded]).catch(showError);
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
    return () => { closed = true; deferredMap.current=null; clearTimeout(timer); off(); d?.destroy(); player.twinRef.current=null; };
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
    const counts = {}; for (const v of ventures) if (v.status !== 'shelved') counts[v.sigungu] = (counts[v.sigungu] || 0) + 1;
    d.setDistrictCounts(counts);
  }, [ready, mapReady, ventures, listings, ventureId]);

  return (
    <div className={'app' + (playerOpen ? ' ir-on' : '') + (hasPanel ? ' has-panel' : '') + (stageOn ? ' stage-on' : '') + (renderMode ? ' render render-' + renderMode : '')}>
      <div className="map" ref={mapEl} />
            <header className="topbar">
        <button className="brand" title="처음 화면으로" onClick={goHome}><Logo s={26} /><b>부산 트윈</b></button>
        <SearchBar />
        <AccountDock />
      </header>
      <LeftRail />
      <VenturePanel />
      <AuthModal />
      <GuideModal />
      <MyPage />
      <Hud />
      <StoreCard />
      <Stage />
      <Scan />
      <PlayerBar />
      <Readout />
      {renderMode === 'space' && <Suspense fallback={null}><SpaceRender /></Suspense>}
      {!ready && !renderMode && <div className="boot" aria-busy="true"><div className="boot-logo"><Logo s={56} /></div></div>}
      {toastMsg && <div className={'toast ' + toastMsg.kind} key={toastMsg.at}>{toastMsg.msg}</div>}
    </div>
  );
}
