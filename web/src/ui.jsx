import { manwon } from '@shared/model.js';

// 선으로 그린 아이콘(이모지·아이콘 폰트 미사용)
const P = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z', prev: 'M6 5h2.4v14H6zM20 5v14L9.6 12z', next: 'M15.6 5H18v14h-2.4zM4 5l10.4 7L4 19z',
  close: 'M5 5l14 14M19 5L5 19', chevron: 'M9 5l7 7-7 7', back: 'M15 5l-7 7 7 7', layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  pin: 'M12 21s-7-6.2-7-11.5A7 7 0 0119 9.5C19 14.8 12 21 12 21zM12 7.2a2.6 2.6 0 100 5.2 2.6 2.6 0 000-5.2z', ask: 'M4 5h16v11H9l-5 4z',
  spark: 'M12 3v6M12 15v6M3 12h6M15 12h6M6 6l3.5 3.5M14.5 14.5L18 18M18 6l-3.5 3.5M9.5 14.5L6 18', doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  check: 'M5 12.5l4.5 4.5L19 7.5', warn: 'M12 4l9 16H3zM12 10v4.5M12 17.2v.3', wallet: 'M4 7h14a2 2 0 012 2v8a2 2 0 01-2 2H4zM4 7V6a2 2 0 012-2h10v3M16 13h2', vote: 'M5 4h14v5H5zM5 10h14v10H5zM9 14.5l2 2 4-4',
  tool: 'M14.5 6.5a4 4 0 00-5 5L4 17l3 3 5.5-5.5a4 4 0 005-5l-2.6 2.6-2.4-.6-.6-2.4z', chart: 'M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3', people: 'M8 11a3 3 0 100-6 3 3 0 000 6zM2.5 19a5.5 5.5 0 0111 0M16.5 11a2.5 2.5 0 100-5M15.5 14a5 5 0 016 5',
  ext: 'M14 4h6v6M20 4l-9 9M11 5H5v14h14v-6', sound: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11', mute: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9.5l5 5M21 9.5l-5 5',
  refresh: 'M19 12a7 7 0 11-2.2-5.1M19 4.5V8h-3.5', list: 'M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5', camera: 'M4 8h3.5L9 6h6l1.5 2H20v11H4zM12 11a3 3 0 100 6 3 3 0 000-6z', download: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
};
export function Icon({ n, s = 16, fill = false, className = '' }) {
  return <svg className={'ic ' + className} width={s} height={s} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true"><path d={P[n] || ''} /></svg>;
}

import { useEffect as _uE, useRef as _uR, useState as _uS } from 'react';

// 자료를 기다리는 동안 보여 주는 회색 자리(글자 대신)
export function Skeleton({ rows = 4, card = true }) {
  return <div className="skel" aria-busy="true" aria-label="자료를 받는 중">{card && <div className="skel-card"><i style={{ width: '42%' }} /><i style={{ width: '70%', height: 26 }} /><i /><i style={{ width: '86%' }} /></div>}{Array.from({ length: rows }, (_, k) => <div className="skel-row" key={k} style={{ '--k': k }}><i style={{ width: `${62 + ((k * 17) % 30)}%` }} /><i style={{ width: `${30 + ((k * 23) % 40)}%` }} /></div>)}</div>;
}

// 숫자가 0에서 목표까지 부드럽게 올라간다(접근성 설정에서 움직임을 줄였으면 바로 보여 준다)
export function useCountUp(target, ms = 900) {
  const [v, setV] = _uS(target); const from = _uR(0);
  _uE(() => {
    if (typeof target !== 'number' || !isFinite(target)) return setV(target);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return setV(target);
    const start = performance.now(); const a = from.current; let raf;
    const tick = (t) => { const p = Math.min(1, (t - start) / ms); const e = 1 - Math.pow(1 - p, 3); setV(Math.round(a + (target - a) * e)); if (p < 1) raf = requestAnimationFrame(tick); else from.current = target; };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [target]);
  return v;
}

export const M = ({ v, digits = 0 }) => <span className="num">{manwon(v, digits)}</span>;
export const Tag = ({ children, color, tone = '' }) => <span className={'tag ' + tone} style={color ? { '--c': color } : undefined}>{children}</span>;

export function Sheet({ no, label, title, right, children, className = '' }) {
  return (
    <section className={'sheet-sec ' + className}>
      <header><span className="cap">{label}</span>{right}</header>
      {title && <h3>{title}</h3>}
      {children}
    </section>
  );
}

// 가로 막대(애니메이션으로 늘어난다)
export function Bars({ rows, max, color }) {
  const m = max || Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars">
      {rows.map((r, i) => (
        <div className="bar-row" key={r.label} style={{ '--i': i }}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track"><i style={{ '--w': `${(r.value / m) * 100}%`, background: r.color || color }} /></span>
          <span className="bar-val num">{r.text ?? r.value}</span>
        </div>
      ))}
    </div>
  );
}

export const fmtDate = (s) => (s ? String(s).slice(0, 10) : '');
export const fmtTime = (s) => (s ? new Date(s).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const sourceLine = (src) => (src ? `${src.title || src.provider} · 기준 ${fmtDate(src.baseDate) || '—'} · 수집 ${fmtDate(src.fetchedAt)}` : '');
