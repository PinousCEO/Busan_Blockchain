// 지도 위 가운데 검색 막대: 지역(구·군) · 업종(지도에 띄울 점포 업종)
import { useEffect, useRef, useState } from 'react';
import { useStore, set } from '../store.js';
import { GROUPS } from '@shared/catalog.js';
import { selectDistrict } from '../actions.js';
import { twinRef } from '../ir/player.js';
import { Icon } from '../ui.jsx';

export default function SearchBar() {
  const city = useStore((s) => s.city); const district = useStore((s) => s.district); const groupsOn = useStore((s) => s.groupsOn); const ventures = useStore((s) => s.ventures);
  const [open, setOpen] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(null); };
    const key = (e) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  const on = Object.entries(groupsOn).filter(([, v]) => v).map(([k]) => k);
  const groupLabel = on.length === Object.keys(GROUPS).length ? '모든 업종' : on.length === 0 ? '업종 없음' : on.length <= 2 ? on.map((g) => GROUPS[g].label).join(' · ') : `${GROUPS[on[0]].label} 외 ${on.length - 1}`;
  const tg = (g) => { const next = { ...groupsOn, [g]: !groupsOn[g] }; set({ groupsOn: next }); twinRef.current?.setGroups(next); };
  const all = (v) => { const next = Object.fromEntries(Object.keys(GROUPS).map((g) => [g, v])); set({ groupsOn: next }); twinRef.current?.setGroups(next); };
  const counts = {}; for (const v of ventures) if (v.status !== 'shelved') counts[v.sigungu] = (counts[v.sigungu] || 0) + 1;
  return (
    <div className={'search' + (open ? ' active' : '')} ref={ref}>
      <button className={'s-seg' + (open === 'region' ? ' on' : '')} onClick={() => setOpen(open === 'region' ? null : 'region')}><b>지역</b><span>{district || '부산 전체'}</span></button>
      <span className="s-sep" />
      <button className={'s-seg' + (open === 'group' ? ' on' : '')} onClick={() => setOpen(open === 'group' ? null : 'group')}><b>업종</b><span>{groupLabel}</span></button>
      <button className="s-go" aria-label="지역 보기" onClick={() => { setOpen(null); if (district) selectDistrict(district); }}><Icon n="pin" s={18} /></button>
      {open === 'region' && (
        <div className="s-pop region">
          <h5>구·군</h5>
          <div className="s-grid">
            <button className={!district ? 'on' : ''} onClick={() => { setOpen(null); set({ district: null }); twinRef.current?.selectDistrict(null); twinRef.current?.flyHome(); }}>부산 전체</button>
            {(city?.stats || []).map((d) => <button key={d.name} className={district === d.name ? 'on' : ''} onClick={() => { setOpen(null); selectDistrict(d.name); }}>{d.name}{counts[d.name] ? <em>{counts[d.name]}</em> : null}</button>)}
          </div>
        </div>
      )}
      {open === 'group' && (
        <div className="s-pop group">
          <h5>지도에 띄울 업종<span><button onClick={() => all(true)}>모두</button><button onClick={() => all(false)}>지우기</button></span></h5>
          <div className="s-chips">{Object.entries(GROUPS).map(([g, v]) => <button key={g} className={groupsOn[g] ? 'on' : ''} onClick={() => tg(g)}><i style={{ background: v.color }} />{v.label}</button>)}</div>
        </div>
      )}
    </div>
  );
}
