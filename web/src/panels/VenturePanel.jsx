import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import DemandEvidence from './DemandEvidence.jsx';
import { ReviewBanner, CustomerLogic, ReviewDetail, Verdict, reviewOf } from './Review.jsx';
import { useStore, set, get, toast } from '../store.js';
import { post } from '../api.js';
import { Icon, Tag, Sheet, Bars, M, fmtDate, fmtTime, sourceLine, Skeleton, useCountUp } from '../ui.jsx';
import { GROUPS, archetype } from '@shared/catalog.js';
import { compute, withOverrides, manwon, profitLabel } from '@shared/model.js';
import { selectStores } from '@shared/twin.js';
import * as player from '../ir/player.js';
import { askQuestion, requestIr, clearSelection, requestPlan, selectVenture } from '../actions.js';
import { CalcCard, DemandNumbers } from '../ir/Slides.jsx';
import { ReserveHelp } from '../BudgetBreakdown.jsx';
import PilotEvidence from './PilotEvidence.jsx';
import PhotoComparison from '../space/PhotoComparison.jsx';
import PilotWorkspace from './PilotWorkspace.jsx';
import ListingInsight from './ListingInsight.jsx';
import { extraTabs } from './extra.jsx';
import { NEXT, InvestSummary } from './next.jsx';

const clean = (s) => (s || '').replace(/\(가제\)/g, '').trim();

const CountMan = ({ v }) => manwon(useCountUp(v));
function playbackMinutes(ir) {
  if (!ir?.media?.narration) return null;
  const total = ir.scenes.flatMap((s) => s.beats).reduce((ms, b) => ms + (b.common?.durationMs || b.audio?.durationMs || 0) + 420, 0);
  return Math.max(1, Math.round(total / 60000));
}

// AI의 추천: 결론 → 근거(지도에서 보기) → 다른 안이 아닌 이유 → 반론
function PitchSheet({ v }) {
  const p = v.plan?.pitch;
  const ir = useStore((s) => s.ir);
  const scenes = useStore((s) => s.scenes);
  const counter = ir?.scenes.findIndex((s) => s.chapter === 'counter') ?? -1;
  const money = ir?.scenes.findIndex((s) => s.chapter === 'budget') ?? -1;
  if (!p || p.planVersion !== v.planVersion) {
    const alt = v.plan?.alternatives?.find((a) => a.id === v.demand?.alternativeId);
    return alt ? <section className="pitch-sec"><span className="cap">AI가 설계한 대표 사업안</span><h3>{clean(alt.name)}</h3>
      {v.plan.recommendationReason && <p className="pt-line">{v.plan.recommendationReason}</p>}
      <DemandNumbers s={v.demand} /><PilotEvidence key={v.id + ':' + v.planVersion} v={v} /></section> : null;
  }
  const show = (cueId) => { const c = get().scenes?.cues?.[cueId]; if (c) player.showCue(c.cue); };
  const openCalculator = () => {
    flushSync(() => set({ tab: 'analysis', selectedAltId: v.demand.alternativeId }));
    const input = document.getElementById('daily-orders');
    input?.closest('section')?.scrollIntoView({ block: 'start' });
    input?.focus({ preventScroll: true });
  };
  return (
    <section className="pitch-sec">
      <span className="cap">AI가 제안한 사업 후보</span>
      <h3>{p.headline}</h3>
      <p className="pt-line">{p.oneLine}</p>
      {v.plan.recommendationReason && <div className="pt-counter"><h4>이 사업을 제안하는 이유</h4><p>{v.plan.recommendationReason}</p></div>}
      {v.demand && <div className="pitch-decision">
        <h4>하루 몇 건이 팔려야 할까</h4>
        <DemandNumbers s={v.demand} />
        <div className="decision-links">
          {money >= 0 && <button className="link" onClick={() => player.openIr(money, 0, { keepTab: true })}>자금과 손익부터 듣기</button>}
          <button className="link" onClick={openCalculator}>결제 건수를 바꿔 계산하기</button>
        </div>
        <PilotEvidence key={v.id + ':' + v.planVersion + ':' + v.demand.alternativeId} v={v} />
      </div>}
      <ol className="pt-reasons">{p.reasons.map((r, i) => (
        <li key={r.no} style={{ '--i': i }}><span className="pt-no">{r.no}</span><div>
          <b>{r.title}</b><span className="pt-meta"><em className={r.strength === '자료로 확인' ? 'ok' : 'est'}>{r.strength || '추정'}</em></span>
          {r.cueId === 'slide_counter' && p.counter?.response && <p>{p.counter.response}</p>}
          <details className="pt-proof"><summary>{r.no}번째 근거와 출처 보기</summary><p>{r.claim}</p><ul>{r.evidence.map((e, k) => <li key={k}>{e}</li>)}</ul>
          {scenes?.cues?.[r.cueId] && <button className="link" onClick={() => show(r.cueId)}>{scenes.cues[r.cueId].cue?.overlay ? '자료 화면 보기' : '지도에서 보기'}</button>}</details>
        </div></li>))}</ol>
      <details className="pt-more"><summary>세부 사업안과 고객 편의</summary>{v.plan.alternatives.map((a) => <p key={a.id}><b>{clean(a.name)}</b> · {a.tagline || a.pros?.[0]}</p>)}</details>
      {p.counter && <div className="pt-counter"><span className="cap">경쟁과 차별점</span><p>{p.counter.text}</p><small>{p.counter.response || p.counter.howToCheck}</small>{counter >= 0 && <button className="btn sm" onClick={() => player.openIr(counter, 0, { keepTab: true })}>경쟁 이야기 듣기</button>}</div>}
      {p.counter?.sources?.length > 0 && <details className="pt-more"><summary>경쟁 자료 출처</summary>{p.counter.sources.map((source) => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></p>)}</details>}
      {p.condition && <details className="pt-more"><summary>언제 중단하고 어떤 경우에 환급하나요?</summary><p>{p.condition}</p></details>}
    </section>
  );
}

function SiteStatus({ l }) {
  const rows = [['vacancy', '공실 여부'], ['leasable', '임대 가능 여부'], ['terms', '임대 조건'], ['condition', '현장 상태'], ['longUnused', '장기 미사용']];
  const cls = (st) => (['confirmed_vacant', 'confirmed', 'field', 'listed'].includes(st) ? 'ok' : ['occupied', 'unavailable'].includes(st) ? 'bad' : st === 'evidence' ? 'est' : 'need');
  return (
    <div className="status-list">
      {rows.map(([k, label], i) => <div key={k} className={cls(l.status[k]?.state)} style={{ '--i': i }}><span>{label}</span><b>{l.status[k]?.label}</b>{l.status[k]?.basis && <small>{l.status[k].basis}</small>}</div>)}
      {l.locationApprox && <p className="note warn">이 매물은 동까지만 공개돼 있어 지도의 위치는 대략입니다. 주변 상권 분석도 이 위치 주변 기준입니다.</p>}
      {l.externalPhotos && <p className="note">매물 사진 {l.externalPhotos.count}장은 <a href={l.externalPhotos.url} target="_blank" rel="noreferrer">원문 페이지</a>에서 볼 수 있습니다.</p>}
      <div className="terms-row" style={{ '--i': 5 }}>
        {[['면적', l.areaM2, (v) => `${v}㎡`], ['층', l.floor, (v) => (v < 0 ? `지하 ${-v}층` : `${v}층`)], ['보증금', l.deposit, manwon], ['월 임대료', l.monthlyRent, manwon]].map(([t, f, fmt]) => <span key={t}><em>{t}</em><b className={f?.value == null ? 'need' : ''}>{f?.value != null ? fmt(f.value) : '자료 없음'}</b></span>)}
      </div>
    </div>
  );
}

function Overview({ v }) {
  const l = v.listing; const act = v.active; const ir = useStore((s) => s.ir);
  const mins = playbackMinutes(ir);
  return (
    <>
      {NEXT && <InvestSummary v={v} ir={ir} minutes={mins} />}
      {!NEXT && ir && <button className="btn accent wide xl" onClick={() => player.openIr(0, 0)}><Icon n="play" s={16} fill />IR 발표 재생{mins && <em>약 {mins}분</em>}</button>}
      <PitchSheet v={v} />
      {!NEXT && act && <div className="price-card">
        <div className="pc-t"><b className="num"><CountMan v={act.target} /></b><span>모집 목표</span>{v.raised?.amount > 0 && <em>{Math.round((v.raised.amount / act.target) * 100)}% 모임</em>}</div>
        <div className="pc-lines"><div>설립비<b className="num">{manwon(act.setup)}</b></div><div>초기 운영자금<b className="num">{manwon(act.opex)}</b></div><div><ReserveHelp budget={act} /><b className="num">{manwon(act.reserve)}</b></div></div>
        {v.funding?.simulation && v.status === 'funding' ? <button className="cta" onClick={() => set({ tab: 'invest' })}><Icon n="wallet" s={15} />모의 투자하기</button> : v.status === 'shelved'
          ? <button className="cta" onClick={() => set({ tab: 'invest' })}><Icon n="chevron" s={15} />투자 의향 남기기</button>
          : null}
        <div className="pc-sub"><button onClick={() => set({ tab: 'qa' })}><Icon n="ask" s={14} />질문하기</button><button onClick={() => set({ tab: 'invest' })}><Icon n="wallet" s={14} />참여하기</button><button onClick={() => set({ stage: { type: 'slide', slide: get().scenes?.slides?.budget } })}><Icon n="list" s={14} />내역</button></div>
      </div>}
      <ReviewBanner v={v} />
      <Sheet no="01" label="후보 위치" title={l.title}>
        <p className="addr mono">{l.address}<em> · {l.addressBasis}</em></p>
        <SiteStatus l={l} />
        <div className="link-row">
          <a className="btn sm" href={l.roadview.kakao} target="_blank" rel="noreferrer"><Icon n="camera" s={13} />카카오 로드뷰</a>
          <a className="btn sm" href={l.roadview.naver} target="_blank" rel="noreferrer">네이버 지도</a>
          <a className="btn sm" href={l.roadview.google} target="_blank" rel="noreferrer">구글 스트리트뷰</a>
          {(l.photos?.length || l.areaPhotos?.length) ? <button className="btn sm" onClick={() => set({ stage: { type: 'photos' } })}>사진 {(l.photos?.length || 0) + (l.areaPhotos?.length || 0)}</button> : null}
        </div>
      </Sheet>
      <Sheet no="02" label="AI가 이 장소를 고른 이유"><p className="prose">{v.plan.siteRationale}</p></Sheet>
      <Sheet no="03" label="확보한 자료">
        <ul className="evidence">{l.evidence.map((e, i) => <li key={i}>{e.text}<small>{e.source} · {e.date ? `기준 ${e.date} · ` : ''}수집 {fmtDate(e.fetchedAt)}{e.url && <> · <a href={e.url} target="_blank" rel="noreferrer">원문 보기</a></>}</small></li>)}</ul>
        {l.building && <p className="note">건물 윤곽 {l.building.footprintM2}㎡ — {l.building.note} ({l.building.source})</p>}
      </Sheet>
      <Sheet no="04" label="아직 확인해야 할 사항"><ul className="todo">{v.plan.uncertainties.map((u, i) => <li key={i}>{u}</li>)}</ul></Sheet>
      <Sheet no="05" label="유휴 공간 활용이 지역에 주는 도움"><p className="prose">{v.plan.communityBenefit}</p></Sheet>
      <p className="foot mono">사업계획 v{v.planVersion} · IR {ir?.kind === 'plan' ? '사업계획 발표' : ir ? `v${ir.version}` : '—'} · 작성 {fmtDate(v.plan.savedAt)}</p>
    </>
  );
}

const SLIDERS = [['dailyVisitors', '하루 결제 건수', (a) => [0, Math.max(1, Math.round(a.dailyVisitors * 1.8)), 1], (x) => `${x}건`],
  ['ticket', '객단가', (a) => [Math.round(a.ticket * 0.5 / 100) * 100, Math.round(a.ticket * 1.6 / 100) * 100, 100], (x) => `${x.toLocaleString('ko-KR')}원`],
  ['monthlyRent', '월 임대료', (a) => [Math.round(a.monthlyRent * 0.4 / 50000) * 50000, Math.round(a.monthlyRent * 2.5 / 50000) * 50000, 50000], (x) => manwon(x)]];

function Analysis({ v }) {
  const zone = useStore((s) => s.zone); const selAlt = useStore((s) => s.selectedAltId); const overrides = useStore((s) => s.overrides);
  const alts = v.plan.alternatives;
  const alt = alts.find((a) => a.id === (selAlt || v.plan.recommendedId)) || alts[0];
  const o = overrides[alt.id] || {};
  const a2 = useMemo(() => withOverrides(alt.assumptions, o), [alt, o]);
  const calc = useMemo(() => compute(a2), [a2]);
  const changed = Object.keys(o).length > 0;
  const groups = useMemo(() => { if (!zone) return []; const st = selectStores(zone.stores, { radius: 300 }); return Object.entries(GROUPS).map(([g, x]) => ({ g, label: x.label, color: x.color, value: st.filter((s) => s.g === g).length })).filter((x) => x.value > 0); }, [zone]);
  const in300 = zone ? selectStores(zone.stores, { radius: 300 }) : [];
  const gf = selectStores(in300, { trait: 'grillfry' }).length, unk = selectStores(in300, { trait: 'menu_unknown' }).length, food = selectStores(in300, { foodOnly: true }).length;
  const cue = (c) => player.showCue(c);
  const comp = () => cue({ camera: { target: 'zone', zoom: 15.2 }, ring: 500, show: { type: 'competitors', subs: archetype(alt.typeId).competitorSubs, radius: 500, label: archetype(alt.typeId).competitorSubs.join('·') } });
  const setO = (k, val) => set((s) => ({ overrides: { ...s.overrides, [alt.id]: { ...(s.overrides[alt.id] || {}), [k]: val } } }));
  return (
    <>
      <Sheet no="01" label="주변 상권 — 반경 300m" right={<span className="mono src">{sourceLine(zone?.source)}</span>}>
        <div className="kpi-row"><div><span>등록 업소</span><b className="num">{in300.length}</b></div><div><span>음식 업종</span><b className="num">{food}</b></div><div><span>구이·튀김 업종</span><b className="num">{gf}</b></div><div><span>메뉴 미확인</span><b className="num">{unk}</b></div></div>
        <Bars rows={groups} />
        {v.population && <div className="pop-row"><span className="cap mono">{v.population.dong} 주민등록</span><b className="num">{v.population.population.toLocaleString('ko-KR')}명</b><b className="num">{v.population.households.toLocaleString('ko-KR')}세대</b>{v.population.onePersonShare != null && <b className="num">1인 세대 {v.population.onePersonShare}%</b>}<small>{v.population.source} · {v.population.baseMonth} · 동 전체 값(반경 300m 인구 아님)</small></div>}
        <div className="chip-row">
          <button className="chip" onClick={() => cue({ camera: { target: 'zone' }, ring: 300, show: { type: 'stores', sel: { groups: ['restaurant'], radius: 300 }, label: '음식점' } })}>음식점 띄워 보기</button>
          <button className="chip" onClick={() => cue({ camera: { target: 'zone' }, ring: 300, show: { type: 'stores', sel: { trait: 'grillfry', radius: 300 }, label: '구이·튀김 업종', split: { label: '메뉴 미확인', sel: { trait: 'menu_unknown', radius: 300 } } } })}>구이·튀김 업종</button>
          <button className="chip" onClick={() => cue({ camera: { target: 'zone' }, ring: 300, show: { type: 'hours', day: 4, hour: 21, radius: 300 } })}>금요일 21시 영업 기록</button>
          <button className="chip" onClick={() => cue({ camera: { target: 'zone', zoom: 15 }, show: { type: 'facilities', kinds: ['station', 'university', 'school'], label: '역·대학' } })}>역·대학</button>
          <button className="chip ghost" onClick={() => { player.twinRef.current?.clearCue(); set({ hud: null }); }}>강조 해제</button>
        </div>
        <p className="note">메뉴는 업종 소분류로만 판단했습니다(개별 메뉴판 미확보). 영업시간은 OSM에 기록된 점포만이며 유동인구 자료가 아닙니다.</p>
      </Sheet>

      <Sheet no="02" label="사업 대안" title="AI가 제시한 사업 방향">
        <div className="alt-tabs">{alts.map((a) => <button key={a.id} className={a.id === alt.id ? 'on' : ''} onClick={() => set({ selectedAltId: a.id })}>{a.id === v.plan.recommendedId && <Tag tone="accent">AI 추천</Tag>}<b>{clean(a.name)}</b><span>{a.typeName} <Verdict r={reviewOf(v, a.id)} /></span><em className="num">{manwon(a.calc.target)}</em></button>)}</div>
        <div className="alt-body" key={alt.id}>
          <p className="lead">{alt.tagline}</p>
          <h5>제안하는 이유</h5><p className="prose">{alt.whyHere}</p>
          <h5>누가, 왜 여기서 돈을 쓰는가</h5><CustomerLogic alt={alt} />
          <div className="two">
            <div><h5><i className="dot fact" />확인한 사실</h5><ul className="facts">{alt.observedFacts.map((f, i) => <li key={i}>{f}</li>)}</ul></div>
            <div><h5><i className="dot hyp" />AI의 가설</h5><ul className="facts hyp">{alt.hypotheses.map((h, i) => <li key={i}>{h.claim}<small>확인: {h.howToVerify}</small></li>)}</ul></div>
          </div>
          <dl className="defs">
            <div><dt>예상 고객</dt><dd>{alt.targetCustomers}</dd></div><div><dt>이용 시간대</dt><dd>{alt.timeBands.join(' · ')}</dd></div>
            <div><dt>주변 상권과의 관계</dt><dd>{alt.relationToArea}</dd></div>
            <div><dt>경쟁과 대체 상품</dt><dd>{alt.competition} <button className="link" onClick={comp}>같은 업종의 등록 위치</button></dd></div>
            <div><dt>공간과 설비</dt><dd>{alt.spaceAndEquipment}</dd></div><div><dt>직원과 운영</dt><dd>{alt.operations}</dd></div>
          </dl>
          <div className="two pc"><div><h5>장점</h5><ul className="pros">{alt.pros.map((x, i) => <li key={i}>{x}</li>)}</ul></div><div><h5>불리한 조건</h5><ul className="cons">{[...alt.cons, ...alt.risks].map((x, i) => <li key={i}>{x}</li>)}</ul></div></div>
          <h5>추가로 확인할 사항</h5><ul className="todo">{alt.toVerify.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      </Sheet>

      <section className="rv-sheet"><Sheet no="03" label="AI 리스크 분석" title={`“${clean(alt.name)}”의 수요와 리스크`}><ReviewDetail v={v} alt={alt} /><DemandEvidence key={v.id+alt.id} v={v} alt={alt} /></Sheet></section>

      <Sheet no="04" className="demand-calculator" label="수익 계산 — 가정을 바꿔 보기" right={changed && <button className="link" onClick={() => set((s) => ({ overrides: { ...s.overrides, [alt.id]: {} } }))}>계획값으로</button>}>
        <div className="sliders">{SLIDERS.map(([k, label, range, fmt]) => { const [mn, mx, st] = range(alt.assumptions); return (
          <label key={k}><span>{label}{alt.flags[k] && <em className="flag">{({ assumed: '기획 가정', ai: 'AI 조정', listing: '매물 자료' })[alt.flags[k]]}</em>}</span><input id={k === 'dailyVisitors' ? 'daily-orders' : undefined} type="range" aria-label={label} aria-valuetext={fmt(a2[k])} min={mn} max={mx} step={st} value={a2[k]} onChange={(e) => setO(k, Number(e.target.value))} /><b className="num">{fmt(a2[k])}</b></label>); })}</div>
        <div className={'calc-grid' + (changed ? ' changed' : '')}>
          <div><span>월 매출</span><b className="num">{manwon(calc.revenue)}</b></div>
          <div><span>월 고정비</span><b className="num">{manwon(calc.fixed)}</b></div>
          <div className={calc.profit < 0 ? 'neg' : 'pos'}><span>예상 월 손익</span><b className="num">{profitLabel(calc.profit)}</b>{changed && <em className="num">{calc.profit - alt.calc.profit >= 0 ? '+' : '−'}{manwon(Math.abs(calc.profit - alt.calc.profit))}</em>}</div>
          <div><span>손익분기</span><b className="num">{calc.bepDailyVisitors == null ? '도달 불가' : `하루 ${calc.bepDailyVisitors}건`}</b></div>
          <div><span>모집 목표</span><b className="num">{manwon(calc.target)}</b>{changed && calc.target !== alt.calc.target && <em className="num">{calc.target - alt.calc.target >= 0 ? '+' : '−'}{manwon(Math.abs(calc.target - alt.calc.target))}</em>}</div>
          <div><span>투입 자금 회수</span><b className="num">{calc.paybackMonths ? `${calc.paybackMonths}개월` : '흑자 아님'}</b></div>
        </div>
        <p className="note">계획은 하루 결제 {alt.assumptions.dailyVisitors}건을 가정합니다. 방문자 중 몇 명이 구매하는지는 별도 현장 자료가 필요합니다.</p>
        <p className="note mono">월 매출 = 하루 {a2.dailyVisitors}건 × {a2.ticket.toLocaleString('ko-KR')}원 × {a2.openDays}일 · 원가율 {Math.round(a2.cogsRate * 100)}% · 카드 수수료 {a2.cardFeeRate * 100}%</p>
        {alt.assumptionReasons?.length > 0 && <ul className="reasons">{alt.assumptionReasons.map((r, i) => <li key={i}><b>AI 조정 가정</b>{r.reason}</li>)}</ul>}
        {alt.flags.monthlyRent === 'assumed' && <p className="note warn">{alt.rentNote}</p>}
      </Sheet>
      <Sheet no="05" label="추천 이유"><p className="prose">{v.plan.recommendationReason}</p></Sheet>
    </>
  );
}

function Space({ v }) {
  const selAlt = useStore((s) => s.selectedAltId);
  const alt = v.plan.alternatives.find((a) => a.id === (selAlt || v.plan.recommendedId)) || v.plan.alternatives[0];
  const l = v.listing;
  const open = (mode, conceptId, photoUrl) => set({ stage: { type: 'space', mode, altId: alt.id, conceptId, photoUrl }, ...(conceptId ? { selectedConceptId: conceptId } : {}) });
  const base = alt.concepts.find((c) => c.id === alt.recommendedConceptId) || alt.concepts[0];
  return (
    <>
      <PhotoComparison key={v.id + '/' + alt.id} venture={v} alt={alt} base={base} onOpen={(id, photo) => open('concept', id, photo)} />
      <Sheet no="01" label="현재 모습">
        <div className="space-now">
          {l.floorplan?.rooms?.length ? <button className="twin-thumb" onClick={() => open('current')}><Icon n="cube" s={22} /><b>현재 공간 3D 구조 열기</b><span>등록 도면 · {l.floorplan.source}</span></button>
            : base && <button className="twin-thumb" onClick={() => open('concept', base.id)}><Icon n="cube" s={22} /><b>가구 배치 가안 3D 열기</b><span>현재 도면 미등록 · 면적 기준 배치 예시</span></button>}
          <ul className="space-data">
            <li><span>2D 도면</span><b className={l.floorplan ? '' : 'need'}>{l.floorplan ? `${l.floorplan.rooms.length}개 실 · ${l.floorplan.verified ? '실측 확인' : '실측 전'}` : '도면 미등록'}</b></li>
            <li><span>현장 사진</span><b className={l.photos?.length ? '' : 'need'}>{l.photos?.length ? `${l.photos.length}장` : '사진 미등록'}</b></li>
            <li><span>주변 사진</span><b>{l.areaPhotos?.length ? `${l.areaPhotos.length}장 (위키미디어 공용)` : '확보하지 못함'}</b></li>
          </ul>
        </div>
        <div className="link-row"><a className="btn sm" href={l.roadview.kakao} target="_blank" rel="noreferrer"><Icon n="camera" s={13} />로드뷰로 거리 보기</a></div>
      </Sheet>
      <Sheet no="02" label={`인테리어 가안 — ${clean(alt.name)}`} title="가안별 모습과 비용" right={<button className="link" onClick={() => set({ stage: { type: 'slide', slide: get().scenes?.slides?.interior } })}>한눈에 비교</button>}>
        <div className="concepts">{alt.concepts.map((c, i) => (
          <article key={c.id} className={c.id === base.id ? 'rec' : ''} style={{ '--i': i }}>
            <div className="swatches big">{Object.values(c.palette).map((h, j) => <i key={j} style={{ background: h }} />)}</div>
            <header><h5>{c.name}</h5>{c.id === base.id && <Tag tone="accent">AI 추천</Tag>}<span className="mono">{({ essential: '실속형', standard: '표준형', signature: '시그니처형' })[c.tierId]}</span></header>
            <p>{c.mood}</p>
            <dl><div><dt>인테리어</dt><dd className="num">{manwon(c.interior)}</dd></div><div><dt>총 필요자금 변화</dt><dd className="num">{c.deltaTarget === 0 ? '기준' : `${c.deltaTarget > 0 ? '+' : '−'}${manwon(Math.abs(c.deltaTarget))}`}</dd></div><div><dt>모집 목표</dt><dd className="num">{manwon(c.target)}</dd></div></dl>
            <ul className="feat">{c.features.slice(0, 4).map((f) => <li key={f}>{f}</li>)}</ul>
            <details><summary>공종별 견적</summary><table className="quote"><tbody>{c.quote?.items.map((q) => <tr key={q.code}><td>{q.label}{q.spec && <small>{q.spec}</small>}</td><td className="num">{manwon(q.amount)}</td></tr>)}</tbody></table><p className="note">{c.quote?.basis}</p></details>
            <div className="concept-actions">
              <button className="btn" onClick={() => open('concept', c.id)}><Icon n="cube" s={15} />3D로 보기</button>
              <button className="btn ink" onClick={() => set({ tab:'bids', selectedAltId:alt.id, selectedConceptId:c.id })}>이 가안에 입찰</button>
            </div>
          </article>))}</div>
        <p className="note">가안 이미지는 예상 모습을 설명하는 콘셉트입니다. 현장 사진·실측·업체 견적이 들어오면 계획과 나란히 비교합니다. 가안 선택은 참여자 투표로 정합니다.</p>
      </Sheet>
      <PlanVsActual v={v} alt={alt} base={base} />
    </>
  );
}

// 계획한 모습(가안 렌더)과 실제 현장·공사·완공 사진을 나란히 비교
function PlanVsActual({ v, alt, base }) {
  const [d, setD] = useState(null);
  useEffect(() => { let on = true; fetch(`/api/ventures/${v.id}/progress`).then((r) => r.json()).then((x) => on && setD(x)).catch(() => {}); return () => { on = false; }; }, [v.id, v.updatedAt]);
  const concept = alt.concepts.find((c) => c.id === (alt.selectedConceptId || base.id)) || base;
  const shots = (d?.reports || []).filter((r) => ['progress', 'inspection_result', 'field_check'].includes(r.kind) && r.photos?.length).flatMap((r) => r.photos.map((p) => ({ ...p, when: r.takenAt, label: r.kind === 'field_check' ? '현장 확인' : r.data?.phase || '공사', author: r.author })));
  const done = d?.construction?.completedAt;
  return (
    <Sheet no="03" label="계획과 실제 비교" title={done ? '완공 — 계획한 모습과 실제 모습' : shots.length ? '공사 진행 중' : '실제 사진 대기'}>
      {d?.construction?.bidId && <div className="role-form"><b>선정된 시공 제안 · {d.construction.vendor.company}</b><p>{d.construction.vendor.title} · {manwon(d.construction.contractTotal)} · {d.construction.vendor.days}일</p><p>{d.construction.vendor.scope}</p><button className="btn sm" onClick={()=>set({tab:'bids'})}>선정 업체의 설계와 IR 보기</button></div>}
      <div className="pva">
        <figure><img src={`/media/gen/${v.id}/space-concept-${concept.id}-iso.png`} alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} /><figcaption>계획: {concept.name} · 3D 트윈 렌더(콘셉트)</figcaption></figure>
        <figure>{shots[0] ? <img src={shots[0].url} alt="" /> : <div className="pva-empty">아직 올라온 현장·공사 사진이 없습니다</div>}<figcaption>{shots[0] ? `실제: ${shots[0].label} · ${fmtTime(shots[0].when)} · ${shots[0].author}` : '현장 확인과 공사가 시작되면 날짜별 사진이 여기에 붙습니다'}</figcaption></figure>
      </div>
      {shots.length > 1 && <div className="thumbs">{shots.slice(1, 9).map((p, i) => <a key={i} href={p.url} target="_blank" rel="noreferrer" title={`${p.label} · ${fmtTime(p.when)}`}><img src={p.url} alt="" /></a>)}</div>}
      {d?.construction?.vendor && <p className="note">업체 견적 {manwon(d.construction.contractTotal)} · 기획 견적 {manwon(d.construction.quoteTotal)} (차이 {d.construction.contractTotal - d.construction.quoteTotal >= 0 ? '+' : '−'}{manwon(Math.abs(d.construction.contractTotal - d.construction.quoteTotal))})</p>}
    </Sheet>
  );
}

const SAMPLE_Q = ['근처에 같은 업종 매장이 이미 있지 않아?', '밤에도 실제로 사람이 많이 다니는 지역이야?', '임대료가 50% 더 비싸지면 손익분기점이 어떻게 바뀌어?', '어떤 경우에 투자금이 반환돼?', '직원 없이 운영하면 비용이 얼마나 줄어?'];

function QaItem({ x }) {
  const ir = useStore((s) => s.ir);
  if (x.status === 'pending') return <li className="qa pending"><p className="q">{x.question}</p><div className="thinking"><i /><i /><i /><span>AI가 자료를 확인하고 있습니다</span></div></li>;
  const calc = x.calcs?.[x.calcs.length - 1];
  return (
    <li className={'qa ' + x.status}>
      <p className="q">{x.question}</p>
      <p className="a">{x.answer}</p>
      {calc && <CalcCard calc={calc} />}
      {x.evidence?.length > 0 && <ul className="qa-ev">{x.evidence.map((e, i) => <li key={i}>{e.text}<small>{e.source}</small></li>)}</ul>}
      {x.missing?.length > 0 && <p className="qa-missing"><b>부족한 자료</b>{x.missing.join(' · ')}</p>}
      <footer>
        <span className="mono">{x.asker} · {fmtTime(x.createdAt)} · 사업계획 v{x.planVersion} · IR v{x.irVersion || '—'}</span>
        {x.status === 'answered' && <button className="link" onClick={() => player.openAnswer(x)}><Icon n="sound" s={12} />답변 듣기</button>}
        {x.relatedSceneIndex != null && ir?.scenes[x.relatedSceneIndex] && <button className="link" onClick={() => player.openIr(x.relatedSceneIndex, 0)}>관련 설명 듣기 · {ir.scenes[x.relatedSceneIndex].title}</button>}
      </footer>
    </li>
  );
}

// 발표 중: 지금 말하는 문장이 어떤 자료에 근거하는지 오른쪽에서 확인
function NowBasis() {
  const p = useStore((s) => s.player); const ir = useStore((s) => s.ir); const scenes = useStore((s) => s.scenes); const zone = useStore((s) => s.zone);
  if (!p.open || !ir || p.answer) return null;
  const beat = ir.scenes[p.scene]?.beats[p.beat];
  if (!beat) return null;
  const nums = Object.entries(scenes?.cues?.[beat.cueId]?.numbers || {});
  return (
    <div className="now-basis" key={beat.id}>
      <h5 className="mono cap">지금 설명의 근거 — {ir.scenes[p.scene].no}장 {ir.scenes[p.scene].title}</h5>
      <p>{beat.cueLabel}</p>
      {nums.length > 0 && <dl>{nums.map(([k, val]) => <div key={k}><dt>{k}</dt><dd className="num">{String(val)}</dd></div>)}</dl>}
      <small>{sourceLine(zone?.source)} · 영업시간·시설은 OpenStreetMap · 금액은 사업계획 v{ir.planVersion} 계산</small>
    </div>
  );
}

function IrQa({ v }) {
  const ir = useStore((s) => s.ir); const meta = useStore((s) => s.irMeta); const qa = useStore((s) => s.qa); const askingId = useStore((s) => s.askingId);
  const [q, setQ] = useState('');
  const [ack, setAck] = useState(false);
  const [sending, setSending] = useState(false); // 두 번 눌러 같은 질문이 두 번 올라가지 않게
  const admin = useStore((s) => s.me?.role === 'admin');
  const submit = async (text) => {
    if (sending) return;
    if (!ack) return toast('질문이 공개된다는 점을 확인해 주세요', 'error');
    setSending(true);
    try { player.pause('question'); await askQuestion(text, get().player.open ? get().player.scene : null); setQ(''); }
    catch { /* askQuestion 이 오류를 알렸다 */ }
    finally { setSending(false); }
  };
  const busy = sending || !!askingId;
  const mins = playbackMinutes(ir);
  return (
    <>
      <Sheet no="01" label="공개 IR" title={ir ? ir.title : 'IR 준비 중'} right={ir && <span className="mono src">{ir.version && `v${ir.version} · `}사업계획 v{ir.planVersion}</span>}>
        <NowBasis />
        {ir ? (
          <>
            <button className="btn accent wide xl" onClick={() => player.openIr(0, 0)}><Icon n="play" s={16} fill />IR 발표 재생{mins && <em className="mono">약 {mins}분</em>}</button>
            <ol className="chapters">{ir.scenes.map((s, i) => <li key={s.id}><button onClick={() => player.openIr(i, 0)}><span className="mono">{String(s.no).padStart(2, '0')}</span>{s.title}<em className="mono">{s.beats.length}</em></button></li>)}</ol>
            {meta?.guides?.length > 0 && <details className="pt-more"><summary>의결·진행·환급 안내 영상</summary><div className="link-row">{meta.guides.map((g) => <a className="btn sm" key={g.id} href={g.url} target="_blank" rel="noreferrer">{g.title}</a>)}</div></details>}
            {ir.verification && <div className={'verify ' + (ir.verification.passed ? 'ok' : 'warn')}><h5><Icon n={ir.verification.passed ? 'check' : 'warn'} s={14} />IR 사실 확인 {ir.verification.revised ? '· 수정 반영' : ''}</h5><p>{ir.verification.summary}</p>
              {ir.verification.issues.length > 0 && <ul>{ir.verification.issues.map((x, i) => <li key={i}><b>{x.severity === 'high' ? '중요' : '참고'}</b>{x.problem}</li>)}</ul>}</div>}
            <div className="link-row">
              <button className="btn sm" onClick={() => { set({ tab: 'analysis', selectedAltId: v.plan.recommendedId }); setTimeout(() => document.querySelector('.rv-sheet')?.scrollIntoView({ block: 'start' }), 50); }}><Icon n="chart" s={13} />결제 근거·손익분기</button>
              {meta?.deck && <a className="btn sm" href={meta.deck.url} download><Icon n="download" s={13} />PPT 내려받기</a>}
              {meta?.video && <a className="btn sm" href={meta.video.url} target="_blank" rel="noreferrer"><Icon n="film" s={13} />IR 영상</a>}
              <span className="mono src">음성: {ir.media?.narration ? `${ir.media.narration.voice}` : '없음'} · 작성 {ir.model || ''}</span>
            </div>
          </>
        ) : meta?.producing ? <p className="empty">AI가 IR 대본을 쓰고 검증하는 중입니다. ‘AI 업무’에서 진행 상황을 볼 수 있습니다.</p>
          : <><p className="empty">{v.status === 'shelved' ? '이 투자 기회의 IR은 준비 중입니다. ‘개요’와 ‘분석’ 탭에서 사업계획과 AI 리스크 분석을 보고, ‘참여’ 탭에서 투자 의향을 남길 수 있습니다.' : meta?.withheld || '아직 IR이 없습니다.'}</p>{admin && <button className="btn wide" onClick={requestIr}><Icon n="spark" s={14} />AI에게 IR 작성 맡기기</button>}</>}
      </Sheet>
      <Sheet no="02" label="공개 질문" title={`질문과 답변 ${qa.filter((x) => x.status === 'answered').length}`}>
        <form className="ask" onSubmit={(e) => { e.preventDefault(); if (q.trim()) submit(q.trim()); }}>
          <textarea value={q} onChange={(e) => setQ(e.target.value)} placeholder="이 사업에 대해 궁금한 점을 자유롭게 물어보세요" maxLength={300} rows={2} />
          <label className="ack"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />질문과 AI의 답변은 이 사업의 공개 기록으로 남아 다른 방문자도 볼 수 있습니다. 지갑 연결은 필요 없습니다.</label>
          <button className="btn" disabled={!q.trim() || busy}>{askingId ? 'AI가 답하는 중' : sending ? '보내는 중' : '질문 보내기'}</button>
        </form>
        <div className="chip-row">{SAMPLE_Q.map((s) => <button key={s} className="chip" disabled={busy} onClick={() => submit(s)}>{s}</button>)}</div>
        <ul className="qa-list">{qa.map((x) => <QaItem key={x.id} x={x} />)}</ul>
        {qa.length === 0 && <p className="empty">아직 질문이 없습니다.</p>}
      </Sheet>
    </>
  );
}

function ListingCard() {
  const admin=useStore(s=>s.me?.role==='admin');
  const l = useStore((s) => s.listing);
  const linked = useStore((s) => l && s.ventures.find((v) => v.listingId === l.id));
  if (!l) return null;
  return (
    <aside className="panel">
      <header className="panel-head plain"><button className="hero-x" onClick={clearSelection} aria-label="닫기"><Icon n="close" s={15} /></button><span className="hero-tag static"><i style={{ background: l.monthlyRent?.value != null ? '#0B7A75' : '#929292' }} />사업 후보지{l.provider === 'daangn_realty' ? ' · 임대 매물' : ''}</span><h1>{l.title}</h1><p className="loc">{l.address}</p></header>
      <div className="panel-body">
        <Sheet no="01" label="확인 상태"><SiteStatus l={l} /></Sheet>
        <ListingInsight listingId={l.id} />
        <Sheet no="04" label="확보한 자료"><ul className="evidence">{l.evidence.map((e, i) => <li key={i}>{e.text}<small>{e.source} · 수집 {fmtDate(e.fetchedAt)}{e.url && <> · <a href={e.url} target="_blank" rel="noreferrer">원문 보기</a></>}</small></li>)}</ul></Sheet>
        <Sheet no="05" label="AI 기획">{linked ? <>
          <p className="prose">AI가 이 자리에서 <b>{linked.name}</b> 투자 기회를 만들었습니다. {linked.status === 'shelved' ? '지금은 투자 의향을 받고 있습니다.' : linked.status === 'funding' ? '예치 모집이 열려 있습니다.' : '공개 IR을 볼 수 있습니다.'}</p>
          <button className="btn wide" onClick={() => selectVenture(linked.id)}>투자 기회 보기</button></> :
          <p className="prose">아직 AI가 이 후보지의 사업을 기획하지 않았습니다. 조사를 맡기면 상권 분석부터 사업 대안, 예산, 인테리어 가안까지 만듭니다.</p>}
          {admin && !linked && <button className="btn accent wide" onClick={async () => { try { await post('/api/ai/plan', { listingId: l.id }); toast('AI가 이 후보지의 사업을 기획하기 시작했습니다. 진행 상황은 화면 위쪽에 표시됩니다'); } catch (e) { toast(e.message, 'error'); } }}><Icon n="spark" s={14} />AI에게 이 후보지 기획 맡기기</button>}</Sheet>
      </div>
    </aside>
  );
}

// 탭이 패널 폭보다 많을 때: 고른 탭을 가운데로 옮기고, 오른쪽에 더 있으면 흐리게 표시한다(polish.css)
function PanelTabs({ tabs, tab }) {
  const nav = useRef(null);
  const sync = () => { const n = nav.current, w = n?.parentElement; if (!n) return; w.dataset.end = n.dataset.end = n.scrollLeft + n.clientWidth >= n.scrollWidth - 4 ? '1' : '0'; w.dataset.start = n.scrollLeft > 4 ? '1' : '0'; };
  useEffect(() => {
    const n = nav.current, b = n?.querySelector('button.on');
    if (n && b) n.scrollTo({ left: Math.max(0, b.offsetLeft - n.offsetLeft - (n.clientWidth - b.offsetWidth) / 2), behavior: 'smooth' });
    sync(); const t = setTimeout(sync, 400);
    return () => clearTimeout(t);
  }, [tab, tabs.length]);
  return <div className="tabs-wrap"><nav className="tabs" ref={nav} onScroll={sync}>{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={(e) => {
    const panel = e.currentTarget.closest('aside');
    panel.scrollTop = Math.min(panel.scrollTop, panel.querySelector('header').offsetHeight);
    set({ tab: k });
  }}>{l}</button>)}</nav></div>;
}

export default function VenturePanel() {
  const v = useStore((s) => s.venture); const tab = useStore((s) => s.tab); const listingId = useStore((s) => s.listingId); const ventureId = useStore((s) => s.ventureId);
  const ir = useStore((s) => s.ir); const qaN = useStore((s) => s.qa.length);
  if (listingId) return <ListingCard />;
  if (!ventureId) return null;
  if (!v) return <aside className="panel"><div className="hero-skel" /><div className="pad"><Skeleton rows={5} /></div></aside>;
  const hasPlan = !!v.plan?.alternatives;
  const tabs = [['overview', '개요'], ['analysis', '분석'], ['space', '공간'], ['qa', `IR·질문${qaN ? ' ' + qaN : ''}`], ...(v.pilot ? [['pilot', '시범 판매']] : []), ...extraTabs.map((t) => [t.key, t.label])];
  const Extra = extraTabs.find((t) => t.key === tab)?.Component;
  return (
    <aside className="panel venture-panel" key={v.id} data-tab={tab}>
      <header className="panel-head">
        {tab === 'space' ? <button className="hero-x" onClick={clearSelection} aria-label="닫기"><Icon n="close" s={15} /></button> :
        <div className="hero" style={{ backgroundImage: `${v.active?.conceptId ? `url(/media/gen/${v.id}/space-concept-${v.active.conceptId}-iso.png), ` : ''}url(/media/gen/${v.id}/cue-site.png), linear-gradient(135deg, #F3F1EC 0%, #E4EAEC 100%)` }}>
          <span className="hero-tag" style={{ '--c': v.statusColor }}><i />{v.statusLabel}{v.plan?.review?.planVersion === v.planVersion && v.plan.review.overall === 'pass' ? ' · AI 리스크 낮음'
            : v.plan?.review?.overall === 'revise' && v.status === 'ir_open' ? ' · 시범 판매 후 예치 모집' : ''}</span>
          <button className="hero-x" onClick={clearSelection} title="닫기" aria-label="닫기"><Icon n="close" s={15} /></button>
          {hasPlan && <span className="hero-acts"><button onClick={() => set({ tab: 'space' })}><Icon n="layers" s={14} />전후 비교</button><button onClick={() => set({ stage: { type: 'space', mode: 'concept' } })}><Icon n="cube" s={14} />매장 3D</button>{(v.listing?.areaPhotos?.length || v.listing?.photos?.length) ? <button onClick={() => set({ stage: { type: 'photos' } })}><Icon n="camera" s={14} />사진</button> : null}</span>}
        </div>}
        <h1>{v.name}</h1>
        <p className="loc">{[v.listing?.address, v.listing?.floor?.value != null ? `${v.listing.floor.value}층` : null, v.listing?.areaM2?.value ? `${v.listing.areaM2.value}㎡` : null, v.listing?.monthlyRent?.value != null ? `보증금 ${manwon(v.listing.deposit?.value || 0)} / 월 ${manwon(v.listing.monthlyRent.value)}` : null].filter(Boolean).join(' · ')}</p>
        {tab !== 'space' && v.plan?.tagline && <p className="tagline">{v.plan.tagline}</p>}
      </header>
      <PanelTabs tabs={tabs} tab={tab} />
      <div className="panel-body" key={tab}>
        {!hasPlan ? <p className="empty">AI가 이 사업을 조사하고 있습니다.</p>
          : tab === 'pilot' && v.pilot ? <PilotWorkspace key={[v.id, v.planVersion, v.demand.alternativeId].join('/')} v={v} />
          : tab === 'overview' ? <Overview v={v} /> : tab === 'analysis' ? <Analysis v={v} /> : tab === 'space' ? <Space v={v} /> : tab === 'qa' ? <IrQa v={v} /> : Extra ? <Extra key={v.id} v={v} /> : null}
      </div>
    </aside>
  );
}
