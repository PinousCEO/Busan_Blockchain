import { useMemo, useState } from 'react';
import { useStore, set } from '../store.js';
import { Icon, fmtDate } from '../ui.jsx';
import { GROUPS, archetype } from '@shared/catalog.js';
import { manwon } from '@shared/model.js';
import { selectDistrict, selectVenture, selectListing, requestPlan } from '../actions.js';
import { twinRef, showCue } from '../ir/player.js';
import { FundLine } from './next.jsx';

const thumb = (id) => ({ backgroundImage: `url(/media/gen/${id}/cue-site.png)` });

function VentureCard({ v, on, i }) {
  const held = v.status === 'shelved';
  return (
    <li style={{ '--i': i }}><button className={'vcard' + (on ? ' on' : '') + (held ? ' held' : '')} onClick={() => selectVenture(v.id)}>
      <span className="th" style={thumb(v.id)} />
      <span className="tx">
        <span className="st" style={{ '--c': v.statusColor }}><i />{v.statusLabel}{v.conditional ? ' · 조건부' : ''}</span>
        <b>{v.name}</b>
        <span className="sub">{v.recommended ? v.recommended.replace(/\(가제\)/g, '').trim() : v.address}</span>
        {!held && v.target && <strong>모집 목표 {manwon(v.target)}</strong>}
        <FundLine v={v} />
      </span>
    </button></li>
  );
}

function Regions() {
  const admin=useStore(s=>s.me?.role==='admin');
  const city = useStore((s) => s.city); const ventures = useStore((s) => s.ventures); const listings = useStore((s) => s.listings);
  const district = useStore((s) => s.district); const ventureId = useStore((s) => s.ventureId); const listingId = useStore((s) => s.listingId);
  const [view, setView] = useState('districts');
  const stats = city?.stats || [];
  const maxStores = Math.max(1, ...stats.map((d) => d.stores));
  if (district) {
    const vs = ventures.filter((v) => v.sigungu === district);
    const ls = listings.filter((l) => l.sigungu === district && !ventures.some((v) => v.listingId === l.id));
    const st = stats.find((d) => d.name === district);
    const priced = ls.filter((l) => l.monthlyRent?.value != null);
    return (
      <div className="rail-body">
        <button className="link-back" onClick={() => { set({ district: null }); twinRef.current?.selectDistrict(null); twinRef.current?.flyHome(); }}><Icon n="back" s={14} />부산 전체</button>
        <h2 className="rail-title">{district}</h2>
        {st && <p className="rail-meta">등록 업소 {st.stores.toLocaleString()}곳 · 음식 {st.food.toLocaleString()} · 카페 {st.cafes.toLocaleString()}</p>}
        <h4>투자 기회 {vs.length}</h4>
        {vs.length === 0 && <p className="empty">아직 이 지역의 투자 기회가 없습니다.</p>}
        <ul className="v-list">{vs.map((v, i) => <VentureCard key={v.id} v={v} on={v.id === ventureId} i={i} />)}</ul>
        <h4>AI가 찾은 후보 공간 {ls.length}{priced.length > 0 && <em className="cap-key"><i className="dot-l listed" />임대 조건 있음 {priced.length}</em>}</h4>
        <ul className="l-list">{ls.map((l, i) => (
          <li key={l.id} style={{ '--i': i }}><button className={l.id === listingId ? 'on' : ''} onClick={() => selectListing(l.id)}>
            <i className={'dot-l' + (l.monthlyRent?.value != null ? ' listed' : '')} /><b>{l.title}</b>
            <span>{l.monthlyRent?.value != null ? `보증금 ${manwon(l.deposit?.value || 0)} · 월 ${manwon(l.monthlyRent.value)}` : l.status?.vacancy?.label}</span></button></li>))}</ul>
        {admin && <button className="btn wide" onClick={() => requestPlan(district)}><Icon n="spark" s={15} />AI에게 이 지역 조사 맡기기</button>}
        <p className="hint">사업은 AI가 발굴하고 기획합니다. 조사가 진행되는 동안 화면 위쪽에 지금 하는 일이 표시됩니다.</p>
      </div>
    );
  }
  const pub = ventures.filter((v) => v.status !== 'shelved'); const held = ventures.filter((v) => v.status === 'shelved');
  const free = listings.filter((l) => !ventures.some((v) => v.listingId === l.id));
  return (
    <div className="rail-body">
      <h2 className="rail-title">부산 16개 구·군</h2>
      <p className="rail-meta">등록 업소 {(city?.source?.rows || 0).toLocaleString()}곳 · {fmtDate(city?.source?.baseDate)} 기준</p>
      <div className="chips">
        <button className={'chip' + (view === 'districts' ? ' on' : '')} onClick={() => setView('districts')}>구·군</button>
        <button className={'chip' + (view === 'ventures' ? ' on' : '')} onClick={() => setView('ventures')}>투자 기회 {ventures.length}</button>
        <button className={'chip' + (view === 'listings' ? ' on' : '')} onClick={() => setView('listings')}>후보 공간 {free.length}</button>
      </div>
      {view === 'districts' && <ul className="d-list">{stats.map((d, i) => {
        const mine = ventures.filter((v) => v.sigungu === d.name), open = mine.filter((v) => v.status !== 'shelved').length;
        const n = mine.length, c = listings.filter((l) => l.sigungu === d.name).length;
        return (<li key={d.name} style={{ '--i': i }}><button onClick={() => selectDistrict(d.name)}>
          <b>{d.name}</b><span className="d-bar"><i style={{ '--w': `${(d.stores / maxStores) * 100}%` }} /></span><span className="d-n">{d.stores.toLocaleString()}</span>
          {(n > 0 || c > 0) && <span className="d-tags">{n > 0 && <em className="has">투자 기회 {n}{open && open !== n ? ` · 공개 ${open}` : ''}</em>}{c > 0 && <em>후보 공간 {c}</em>}</span>}
        </button></li>);
      })}</ul>}
      {view === 'ventures' && <>
        <ul className="v-list">{pub.map((v, i) => <VentureCard key={v.id} v={v} i={i} />)}</ul>
        {held.length > 0 && <><h4>투자 의향 접수 중 {held.length}</h4><ul className="v-list">{held.map((v, i) => <VentureCard key={v.id} v={v} i={i} />)}</ul></>}
      </>}
      {view === 'listings' && <ul className="l-list">{free.map((l, i) => (
        <li key={l.id} style={{ '--i': Math.min(i, 20) }}><button onClick={() => selectListing(l.id)}>
          <i className={'dot-l' + (l.monthlyRent?.value != null ? ' listed' : '')} /><b>{l.title}</b>
          <span>{l.sigungu} · {l.monthlyRent?.value != null ? `보증금 ${manwon(l.deposit?.value || 0)} · 월 ${manwon(l.monthlyRent.value)}` : l.status?.vacancy?.label}</span></button></li>))}</ul>}
    </div>
  );
}

function Layers() {
  const groupsOn = useStore((s) => s.groupsOn); const layersOn = useStore((s) => s.layersOn); const zone = useStore((s) => s.zone); const city = useStore((s) => s.city);
  const counts = useMemo(() => { const c = {}; for (const s of zone?.stores || []) c[s.g] = (c[s.g] || 0) + 1; return c; }, [zone]);
  const tg = (g) => { const next = { ...groupsOn, [g]: !groupsOn[g] }; set({ groupsOn: next }); twinRef.current?.setGroups(next); };
  const tl = (k) => { const next = { ...layersOn, [k]: !layersOn[k] }; set({ layersOn: next }); twinRef.current?.setLayers(next); };
  const venture = useStore((s) => s.venture); const [compOn, setCompOn] = useState(false);
  const comp = () => { const alt = venture?.plan?.alternatives?.find((a) => a.id === (venture.plan.selectedAlternativeId || venture.plan.recommendedId)); if (!alt) return; const on = !compOn; setCompOn(on);
    if (on) showCue({ camera: { target: 'zone', zoom: 15.2 }, ring: 500, show: { type: 'competitors', subs: archetype(alt.typeId).competitorSubs, radius: 500, label: `${archetype(alt.typeId).competitorSubs.join('·')} 등록 위치` } }); else { twinRef.current?.clearCue(); set({ hud: null }); } };
  return (
    <div className="rail-body">
      <h2 className="rail-title">지도 레이어</h2>
      <p className="rail-meta">지도에 무엇을 띄울지 고릅니다.</p>
      <h4>점포 업종</h4>
      <ul className="toggles">{Object.entries(GROUPS).map(([g, v]) => <li key={g}><button className={groupsOn[g] ? 'on' : ''} onClick={() => tg(g)}><i className="sw" style={{ background: v.color }} />{v.label}<span>{counts[g] ?? ''}</span><i className="tg" /></button></li>)}</ul>
      <h4>지도 항목</h4>
      <ul className="toggles">{[['ventures', '사업 위치'], ['listings', '사업 후보지'], ['stores', '점포'], ['hours', '금요일 21시 영업 기록 점포'], ['facilities', '주변 시설'], ['buildings', '3D 건물'], ['grid', '상가 밀도'], ['districts', '구·군 경계']].map(([k, l]) => <li key={k}><button className={layersOn[k] ? 'on' : ''} onClick={() => tl(k)}>{l}<i className="tg" /></button></li>)}
        {venture?.plan?.alternatives && <li><button className={compOn ? 'on' : ''} onClick={comp}>추천안 관련 업종의 등록 위치 · 500m<i className="tg" /></button></li>}</ul>
      <h4>자료 범위</h4>
      <ul className="coverage">
        <li><b>부산 전체(개략)</b>지형·해안·도로·건물 윤곽, 구·군 경계, 상가 밀도</li>
        <li><b>선택한 구역(상세)</b>반경 500m 점포 전체, 영업시간·시설(OSM), 후보지 건물 윤곽</li>
        <li><b>점포</b>{city?.source?.title} · {fmtDate(city?.source?.baseDate)} 기준</li>
        <li><b>확보하지 못한 자료</b>유동인구, 매출, 개별 메뉴판, 상권별 임대 시세</li>
      </ul>
    </div>
  );
}

export default function LeftRail() {
  const tab = useStore((s) => s.leftTab);
  const cur = tab === 'layers' ? tab : 'regions';
  return (
    <aside className="rail">
      <nav className="rail-tabs">
        <button className={cur === 'regions' ? 'on' : ''} onClick={() => set({ leftTab: 'regions' })}>지역</button>
        <button className={cur === 'layers' ? 'on' : ''} onClick={() => set({ leftTab: 'layers' })}>레이어</button>
      </nav>
      {cur === 'regions' ? <Regions /> : <Layers />}
    </aside>
  );
}
