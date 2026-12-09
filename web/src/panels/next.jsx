// 확정된 화면 구성(2026-12-08 기본값): 첫 화면 소개 카드 · Solana 연결 표시 · 모집 진행률 · 투자 요약. 주소에 ?design=off 를 붙이면 이전 화면으로 본다.
//   첫 화면 소개 카드 · 상단 Solana 연결 표시 · 사업 카드의 모집 진행률 · 개요 맨 위 투자 요약
import { useEffect, useRef, useState } from 'react';
import { useStore, set, get } from '../store.js';
import { api } from '../api.js';
import { Icon, useCountUp } from '../ui.jsx';
import { manwon } from '@shared/model.js';
import { selectVenture } from '../actions.js';
import * as player from '../ir/player.js';
import { ReserveHelp } from '../BudgetBreakdown.jsx';

const params = new URLSearchParams(location.search);
if (params.get('design')) { try { sessionStorage.setItem('bt.design', params.get('design')); } catch { /* 저장소를 쓸 수 없는 브라우저 */ } }
export const NEXT = !params.get('render') && (() => { try { return sessionStorage.getItem('bt.design') !== 'off'; } catch { return true; } })();

const pctOf = (raised, target) => (target > 0 ? Math.min(100, Math.round((raised / target) * 100)) : 0);
const eok = (n) => (n >= 1e8 ? `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}억원` : manwon(n));


// ── 첫 화면 소개(홍보 카드) ───────────────────────────────────
// 지금 볼 수 있는 가장 좋은 IR: AI가 전체 발표를 쓴 사업(판수가 높을수록 여러 번 다듬은 것) → 모집이 더 모인 사업 순
const bestIr = (ventures) => [...ventures].filter((v) => v.status === 'funding' || v.irVersion > 0)
  .sort((a, b) => (b.irVersion || 0) - (a.irVersion || 0) || (b.raised?.amount || 0) - (a.raised?.amount || 0))[0] || ventures[0];
const art = (v) => `${v.conceptId ? `url(/media/gen/${v.id}/space-concept-${v.conceptId}-iso.png), ` : ''}url(/media/gen/${v.id}/cue-site.png)`;
const shortName = (v) => (v.recommended || v.idea || v.name).replace(/\([^)]*\)/g, '').trim();
const Count = ({ to }) => useCountUp(to, 1400).toLocaleString('ko-KR');

export function HomeIntro() {
  const ventures = useStore((s) => s.ventures); const listings = useStore((s) => s.listings);
  const idle = useStore((s) => !s.district && !s.ventureId && !s.listingId && !s.acct && !s.stage && !s.player.open && s.leftTab !== 'layers');
  const [closed, setClosed] = useState(() => { try { return sessionStorage.getItem('bt.intro') === 'x'; } catch { return false; } });
  if (!NEXT || closed || !idle || !ventures.length) return null;
  const best = bestIr(ventures);
  // 그림: 가장 좋은 IR의 매장 가안을 앞에, 다른 구·군의 사업 두 곳을 뒤에 겹친다
  const others = ventures.filter((v) => v.id !== best.id && v.conceptId && v.sigungu !== best.sigungu).slice(0, 2);
  const total = ventures.reduce((s, v) => s + (v.target || 0), 0);
  const districts = new Set(ventures.map((v) => v.sigungu)).size;
  const free = listings.filter((l) => !ventures.some((v) => v.listingId === l.id)).length;
  const close = () => { try { sessionStorage.setItem('bt.intro', 'x'); } catch { /* 무시 */ } setClosed(true); };
  const watch = async () => { await selectVenture(best.id); if (get().ir) player.openIr(0, 0); };
  const ticker = ventures.filter((v) => v.target).map((v) => [v.id, v.sigungu, shortName(v), manwon(v.target)]);
  return (
    <section className="intro" aria-label="Gachi 소개">
      <i className="intro-glow" aria-hidden="true" />
      <button className="intro-x" onClick={close} aria-label="소개 닫기"><Icon n="close" s={14} /></button>
      <div className="intro-copy">
        <span className="intro-cap"><i />AI 공동창업 · Solana Devnet에서 시연 중</span>
        <h2><span>AI가 찾은 부산의 빈 가게,</span>{' '}<span><em>시작부터</em> 함께 창업합니다</span></h2>
        <p>AI가 상권을 분석해 사업을 기획합니다. 모인 돈은 사업별 Solana 금고에 보관하고, 쓰는 곳은 참여자 투표로 정하며, 쓰인 내역은 모두 공개합니다.</p>
        <div className="intro-cta">
          <button className="intro-play" onClick={watch}><span className="ip-ic"><Icon n="play" s={16} fill /></span><span className="ip-tx"><b>지금 최적의 IR 보기</b><small>{best.sigungu} · {shortName(best)}</small></span></button>
          <button className="intro-ghost" onClick={() => selectVenture(best.id, { tab: 'invest' })}><Icon n="wallet" s={15} />모의 투자 해보기</button>
        </div>
      </div>
      <div className="intro-art" aria-hidden="true">
        {others.map((v, i) => <figure key={v.id} className={'ia ia-' + (i + 2)} style={{ backgroundImage: art(v) }}><figcaption>{v.sigungu}</figcaption></figure>)}
        <figure className="ia ia-1" style={{ backgroundImage: art(best) }}><figcaption>{best.sigungu} · {shortName(best)}</figcaption></figure>
        <span className="ia-chip c1">모집 목표<b className="num">{manwon(best.target)}</b></span>
        <span className="ia-chip c2"><i />Solana 금고 예치</span>
        <span className="ia-chip c3"><Icon n="sound" s={13} />AI 나레이션 IR</span>
      </div>
      <dl className="intro-nums">
        <div><dt>투자 기회</dt><dd className="num"><Count to={ventures.length} /><small>건</small></dd></div>
        <div><dt>부산 구·군</dt><dd className="num"><Count to={districts} /><small>곳 전체</small></dd></div>
        <div><dt>AI가 찾은 후보 공간</dt><dd className="num"><Count to={free} /><small>곳</small></dd></div>
        <div><dt>모집 목표 합계</dt><dd className="num"><Count to={Math.round(total / 1e8)} /><small>억원</small></dd></div>
      </dl>
      <div className="intro-ticker" aria-hidden="true"><div>{[0, 1].map((k) => <span key={k}>{ticker.map(([id, g, n, t]) => <em key={id}><i />{g} {n}<b className="num">{t}</b></em>)}</span>)}</div></div>
    </section>
  );
}

// ── 상단 Solana 연결 표시 ────────────────────────────────────
export function NetChip() {
  const [net, setNet] = useState(null); const [program, setProgram] = useState(null); const [open, setOpen] = useState(false); const ref = useRef(null);
  useEffect(() => {
    if (!NEXT) return undefined;
    let on = true; const load = () => api('/api/chain').then((n) => on && setNet(n)).catch(() => on && setNet({ ready: false }));
    load(); const t = setInterval(load, 30000);
    api('/api/chain/program').then((p) => on && setProgram(p?.deployed ? p : null)).catch(() => {});
    return () => { on = false; clearInterval(t); };
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open]);
  if (!NEXT || !net) return null;
  const name = net.cluster === 'devnet' ? 'Solana Devnet' : net.cluster === 'localnet' ? '로컬 테스트 원장' : 'Solana';
  const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-6)}` : '—');
  return (
    <div className="netchip" ref={ref}>
      <button className={'pill net' + (net.ready ? ' ok' : '')} onClick={() => setOpen(!open)} aria-expanded={open}><i />{name}</button>
      {open && <div className="net-pop" role="dialog" aria-label="Solana 연결 정보">
        <b>{net.ready ? '원장에 연결되어 있습니다' : net.reason || '원장 연결을 준비하고 있습니다'}</b>
        <dl>
          <div><dt>네트워크</dt><dd>{name}</dd></div>
          {net.slot != null && <div><dt>현재 슬롯</dt><dd className="num">{net.slot.toLocaleString('ko-KR')}</dd></div>}
          <div><dt>예치 자산</dt><dd>{net.token?.symbol} <small>테스트 SPL 토큰 · 1 KRWT = 1원 표시</small></dd></div>
          {net.mint && <div><dt>KRWT 발행 계정</dt><dd>{net.mintExplorer ? <a href={net.mintExplorer} target="_blank" rel="noreferrer">{short(net.mint)}<Icon n="ext" s={11} /></a> : short(net.mint)}</dd></div>}
          {program && <div><dt>금고 프로그램</dt><dd>{program.explorer ? <a href={program.explorer} target="_blank" rel="noreferrer">{short(program.programId)}<Icon n="ext" s={11} /></a> : short(program.programId)}<small>예치액 과반이 승인한 지출만 집행</small></dd></div>}
          {net.platform && <div><dt>수수료 지갑</dt><dd>{net.platformExplorer ? <a href={net.platformExplorer} target="_blank" rel="noreferrer">{short(net.platform)}<Icon n="ext" s={11} /></a> : short(net.platform)}</dd></div>}
        </dl>
        <p>예치·환급·지급은 SPL Token 이체로 기록됩니다. 사업별 영수증은 각 사업의 ‘참여’ 탭에서 Explorer로 열 수 있습니다.</p>
      </div>}
    </div>
  );
}

// ── 사업 카드: 모집 진행률 ───────────────────────────────────
export function FundLine({ v }) {
  if (!NEXT || !v.target || v.status !== 'funding') return null;
  const p = pctOf(v.raised?.amount || 0, v.target);
  return <span className="fundline"><span className="fl-bar"><i style={{ width: `${Math.max(p, 2)}%` }} /></span><em><b className="num">{p}%</b> · 참여 {v.raised?.members || 0}명</em></span>;
}

// ── 개요 맨 위: 투자 요약 ────────────────────────────────────
export function InvestSummary({ v, ir, minutes }) {
  const act = v.active; if (!act) return null;
  const raised = v.raised?.amount || 0; const p = pctOf(raised, act.target);
  const open = v.status === 'funding';
  const days = v.funding?.deadline ? Math.ceil((Date.parse(v.funding.deadline) - Date.now()) / 86400e3) : null;
  const d = v.demand;
  return (
    <section className="isum">
      <header><span>{v.funding?.simulation && open ? '모의 투자 모집 중' : v.statusLabel}</span>{days != null && days >= 0 && open && <em>마감까지 {days}일</em>}</header>
      <div className="isum-t"><b className="num">{manwon(act.target)}</b><span>모집 목표</span></div>
      <div className="isum-bar" role="img" aria-label={`모집률 ${p}%`}><i style={{ width: `${Math.max(p, 1.5)}%` }} /></div>
      <dl className="isum-nums">
        <div><dt>현재 모집</dt><dd className="num">{manwon(raised)}<small>{p}%</small></dd></div>
        <div><dt>참여 회원</dt><dd className="num">{v.raised?.members || 0}<small>명</small></dd></div>
        <div><dt>최소 참여</dt><dd className="num">{v.funding?.minContribution ? manwon(v.funding.minContribution) : '미정'}</dd></div>
        {d && <div><dt>손익분기</dt><dd className="num">{d.breakEven == null ? '—' : <>하루 {d.breakEven}<small>건</small></>}</dd></div>}
      </dl>
      <div className="isum-cta">
        {ir && <button className="btn dark" onClick={() => player.openIr(0, 0)}><Icon n="play" s={14} fill />IR 발표 듣기{minutes && <em>{minutes}분</em>}</button>}
        <button className="btn accent" onClick={() => set({ tab: 'invest' })}><Icon n="wallet" s={15} />{v.funding?.simulation && open ? '모의 투자하기' : open ? '참여하기' : '투자 의향 남기기'}</button>
      </div>
      <details className="isum-more"><summary>자금 구성 보기</summary>
        <div className="pc-lines"><div>설립비<b className="num">{manwon(act.setup)}</b></div><div>초기 운영자금<b className="num">{manwon(act.opex)}</b></div><div><ReserveHelp budget={act} /><b className="num">{manwon(act.reserve)}</b></div></div>
        <button className="link" onClick={() => set({ stage: { type: 'slide', slide: get().scenes?.slides?.budget } })}>항목별 내역 보기</button>
      </details>
    </section>
  );
}
