// 사업 논리 검증: 기획 AI의 고객 논리와, 그것을 반박한 검증 AI의 판정을 그대로 보여 준다.
import { set } from '../store.js';
import { Icon, fmtDate } from '../ui.jsx';

const VERDICT = { sound: ['성립', 'ok'], weak: ['약함', 'warn'], unsound: ['성립 안 함', 'bad'] };
const HOLDS = { yes: ['온다', 'ok'], partly: ['일부만', 'warn'], no: ['안 온다', 'bad'] };
const JUDGE = { reasonable: ['타당', 'ok'], optimistic: ['낙관적', 'warn'], unsupported: ['근거 없음', 'bad'] };
const FACT = { confirmed: ['일치', 'ok'], differs: ['다름', 'bad'], not_checkable: ['확인 불가', 'warn'] };
const OVERALL = { pass: ['통과', 'ok'], revise: ['수정 필요', 'warn'], reject: ['반려', 'bad'] };
const LEVEL = { confirmed: '자료로 확인', inferred: '추정', none: '근거 없음' };
const FIELD = { dailyVisitors: '하루 방문 가정', ticket: '객단가', cogsRate: '원가율', openDays: '영업일', monthlyRent: '월 임대료', areaM2: '면적' };

export const reviewOf = (v, altId) => (v.plan?.review?.planVersion === v.planVersion ? v.plan.review.alternatives.find((a) => a.id === altId) : null);
export function Verdict({ r }) { if (!r) return null; const [t, c] = VERDICT[r.verdict] || [r.verdict, '']; return <i className={'rv-chip ' + c}>검증 {t}</i>; }

// 개요 탭 맨 위: 지금 계획이 검증을 받았는지, 결과가 무엇인지
export function ReviewBanner({ v }) {
  const r = v.plan?.review; const hist = v.plan?.reviewHistory || [];
  if (!r && !['researching', 'ir_open', 'shelved'].includes(v.status)) return null;
  if (!r && hist.length) { const h = hist[hist.length - 1]; return (
    <div className="rv-banner warn">
      <div className="rv-banner-head"><span className="cap mono">사업 논리 검증 · {h.round}차 지적 반영</span><b>재검증 중</b></div>
      <p>{h.round}차 심사({h.overallLabel})의 지적을 받아 기획 AI가 계획을 고쳤습니다. 고친 계획은 다시 심사를 받는 중입니다.</p>
      <ol className="rv-hist">{hist.map((x) => <li key={x.round}><span className="mono">{x.round}차</span><b className={(OVERALL[x.overall] || [])[1]}>{x.overallLabel}</b><em>추천안 {x.recommended}</em></li>)}</ol>
    </div>); }
  if (!r) return <div className="rv-banner none"><b>사업 논리 검증 전</b><p>이 사업계획은 아직 검증 AI의 반박 심사를 받지 않았습니다.</p></div>;
  const stale = r.planVersion !== v.planVersion;
  const [t, c] = OVERALL[r.overall] || [r.overall, ''];
  return (
    <div className={'rv-banner ' + c}>
      <div className="rv-banner-head"><span className="cap mono">사업 논리 검증 · {r.round}차</span><b>{stale ? '고친 계획 재검증 대기' : r.overall==='pass' && !r.volumeObservation ? '이전 심사 · 결제 근거 재확인 필요' : t}</b></div>
      <p>{v.plan.reviewAddendum?.planVersion === r.planVersion ? v.plan.reviewAddendum.text : r.summary}</p>
      {hist.length > 1 && <ol className="rv-hist">{hist.map((h) => <li key={h.round}><span className="mono">{h.round}차</span><b className={(OVERALL[h.overall] || [])[1]}>{h.overallLabel}</b><em>추천안 {h.recommended}</em></li>)}</ol>}
      <button className="link" onClick={() => { set({ tab: 'analysis' }); setTimeout(() => document.querySelector('.rv-sheet')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }}>검증 AI의 반박 전문 보기<Icon n="chevron" s={12} /></button>
    </div>
  );
}

// 기획 AI가 적은 고객 논리(누가, 왜 여기서 돈을 쓰는가, 근거)
export function CustomerLogic({ alt }) {
  const rows = alt.customerLogic || [];
  if (!rows.length) return <p className="note warn">이 사업안은 고객군별 논리(누가 왜 오는가)를 적기 전 방식으로 만들어졌습니다.</p>;
  return (
    <ul className="rv-logic">{rows.map((c, i) => (
      <li key={i}>
        <div className="rv-logic-head"><b>{c.segment}</b><span className="num">{c.sharePct}%</span></div>
        <div className="rv-share"><i style={{ '--w': `${Math.min(100, c.sharePct)}%` }} /></div>
        <p>{c.why}</p>
        <small className={'lv ' + c.level}><em>{LEVEL[c.level] || c.level}</em>{c.evidence}</small>
      </li>))}</ul>
  );
}

// 분석 탭: 선택한 사업안에 대한 검증 AI의 반박
export function ReviewDetail({ v, alt }) {
  const r = v.plan?.review; const hist = v.plan?.reviewHistory || [];
  if (!r && hist.length) return <div className="rv"><p className="note">고친 계획을 다시 심사하는 중입니다. 아래는 앞선 심사 기록입니다.</p><ol className="rv-hist wide">{hist.map((h) => <li key={h.round}><span className="mono">{h.round}차 · 계획 v{h.planVersion}</span><b className={(OVERALL[h.overall] || [])[1]}>{h.overallLabel}</b><em>추천안 {h.recommended}</em><p>{h.summary}</p></li>)}</ol></div>;
  if (!r) return <p className="empty">아직 검증 기록이 없습니다.</p>;
  const a = r.alternatives.find((x) => x.id === alt.id);
  const stale = r.planVersion !== v.planVersion;
  const [ot, oc] = OVERALL[r.overall] || [r.overall, ''];
  return (
    <div className="rv">
      {v.plan.reviewAddendum?.planVersion === r.planVersion && <p className="note"><b>심사 이후 정정</b> · {v.plan.reviewAddendum.text}</p>}
      <div className={'rv-overall ' + oc}><b>{stale ? `이전 계획(v${r.planVersion}) 기준 · ${ot}` : r.overall==='pass' && !r.volumeObservation ? '이전 심사 · 결제 근거 재확인 필요' : ot}</b><p>{v.plan.reviewAddendum?.planVersion === r.planVersion && '당시 심사 원문 · '}{r.summary}</p></div>
      {hist.length > 1 && <ol className="rv-hist wide">{hist.map((h) => <li key={h.round}><span className="mono">{h.round}차 · 계획 v{h.planVersion}</span><b className={(OVERALL[h.overall] || [])[1]}>{h.overallLabel}</b><em>추천안 {h.recommended}</em><p>{h.summary}</p></li>)}</ol>}
      {!a ? <p className="note">이 사업안은 검증 뒤에 새로 들어온 안입니다.</p> : <>
        <h5>이 사업안 판정 <Verdict r={a} /></h5>
        <blockquote className="rv-counter"><span className="cap mono">가장 강한 반론</span>{a.counter}</blockquote>
        <h5>고객군별로 “정말 오는가”</h5>
        <ul className="rv-checks">{a.customerChecks.map((c, i) => { const [t, k] = HOLDS[c.holds] || [c.holds, '']; return <li key={i}><i className={'rv-chip ' + k}>{t}</i><div><b>{c.segment}</b><p>{c.reason}</p></div></li>; })}</ul>
        {a.assumptionChecks?.length > 0 && <><h5>가정값 점검</h5>
          <ul className="rv-checks">{a.assumptionChecks.map((c, i) => { const [t, k] = JUDGE[c.judgement] || [c.judgement, '']; return <li key={i}><i className={'rv-chip ' + k}>{t}</i><div><b>{FIELD[c.field] || c.field} · {c.value}</b><p>{c.reason}{c.suggested ? ` → 제안: ${c.suggested}` : ''}</p></div></li>; })}</ul></>}
        {a.factChecks?.length > 0 && <><h5>인용한 수치 다시 조회</h5>
          <ul className="rv-checks">{a.factChecks.map((c, i) => { const [t, k] = FACT[c.result] || [c.result, '']; return <li key={i}><i className={'rv-chip ' + k}>{t}</i><div><b>{c.claim}</b><p>{c.note}</p></div></li>; })}</ul></>}
        {a.mustVerify?.length > 0 && <><h5>현장에서 반드시 확인할 것</h5><ul className="todo">{a.mustVerify.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      </>}
      {r.external?.length > 0 && <><h5>검증 AI가 찾은 이 지역 사정 <span className="rv-ext-tag mono">외부 자료</span></h5>
        <ul className="rv-ext">{r.external.map((e, i) => <li key={i}>{e.finding}<a href={e.url} target="_blank" rel="noreferrer">{e.title || new URL(e.url).hostname}<Icon n="ext" s={11} /></a></li>)}</ul></>}
      <p className="note mono">검증 {fmtDate(r.at)}{r.model ? ` · ${r.model}` : ''} · 기획 AI와 다른 역할의 AI가 고객 입장에서 반박한 기록입니다. 방문객 조사나 매출 자료가 아닙니다.</p>
    </div>
  );
}
