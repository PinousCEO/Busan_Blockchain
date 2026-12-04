import { useState } from 'react';
import { koreaToday as today } from '@shared/pilot.js';
import { api } from '../api.js';
import { get, set, useStore } from '../store.js';

const draftFor = (day, entry) => ({ day, paid: entry?.paid ?? '', reserved: entry?.reserved ?? '', grossAmount: entry?.grossAmount ?? '',
  cancelledAmount: entry?.cancelledAmount ?? '', source: entry?.source ?? '', revision: entry?.revision || 0 });

export function PilotForm({ v, entryDay, entry, onSaved }) {
  const [draft, setDraft] = useState(() => draftFor(entryDay || today(), entry || v.pilot.days.find((d) => d.day === (entryDay || today()))));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const change = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }));
  const choose = (day) => { setDraft(draftFor(day, v.pilot.days.find((d) => d.day === day))); setMessage(''); };
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const pilot = await api('/api/ventures/' + v.id + '/pilot/' + draft.day, { method: 'PUT', body: {
        ...draft, paid: Number(draft.paid), reserved: Number(draft.reserved),
        grossAmount: draft.grossAmount === '' ? null : Number(draft.grossAmount),
        cancelledAmount: draft.cancelledAmount === '' ? null : Number(draft.cancelledAmount),
        planVersion: v.planVersion, alternativeId: v.demand.alternativeId } });
      const current = get().venture;
      if (current?.id === v.id && current.planVersion === v.planVersion) set({ venture: { ...current, pilot } });
      setDraft(draftFor(draft.day, pilot.days.find((d) => d.day === draft.day)));
      setMessage('저장했습니다.');
      onSaved?.();
    } catch (error) {
      if (error.status === 409 && get().ventureId === v.id) {
        const current = await api('/api/ventures/' + v.id).catch(() => null);
        if (current && get().ventureId === v.id) {
          set({ venture: current });
          setDraft(draftFor(draft.day, current.pilot?.days.find((d) => d.day === draft.day)));
          onSaved?.();
        }
      }
      setMessage(error.message);
    } finally { setBusy(false); }
  }
  return <details className="pilot-form"><summary>{entryDay ? '담당자 집계 입력·수정' : '시범 판매 기록 입력·수정'}</summary>
    <form onSubmit={save}><fieldset disabled={busy}>
      {!entryDay && <label>기록일<input type="date" value={draft.day} max={today()} required onChange={(e) => choose(e.target.value)} /></label>}
      <div className="pilot-counts">{[['paid', '결제 완료'], ['reserved', '미결제 예약']].map(([key, label]) =>
        <label key={key}>{label} (건)<input name={key} required type="number" inputMode="numeric" min="0" step="1" value={draft[key]} onChange={(e) => change(key, e.target.value)} /></label>)}</div>
      <div className="pilot-counts">{[['grossAmount', '취소 전 총결제액', 'cancelledAmount'], ['cancelledAmount', '누적 취소액', 'grossAmount']].map(([key, label, pair]) =>
        <label key={key}>{label} (원)<input name={key} required={draft[pair] !== ''} type="number" inputMode="numeric" min="0" step="1" value={draft[key]} onChange={(e) => change(key, e.target.value)} /></label>)}</div>
      <small>결제 건수에는 전액 취소 주문을 제외하세요. 마감표 금액 두 가지를 입력하면 POS와 대조할 수 있습니다.</small>
      <label>집계 출처<input required maxLength={160} value={draft.source} onChange={(e) => change('source', e.target.value)} placeholder="예) 12월 4일 시범 판매 마감표" /></label>
      <small>출처와 작성자 별명은 공개됩니다. 고객 개인정보는 제외해 주세요.</small>
      <button className="btn sm" type="submit">{busy ? '저장 중' : '일별 기록 저장'}</button>
    </fieldset><p role="status">{message}</p></form>
  </details>;
}

export default function PilotEvidence({ v }) {
  const me = useStore((s) => s.me);
  const pilot = v.pilot;
  if (!pilot) return null;
  const canEdit = pilot.accepting && (me?.role === 'admin' || me?.roles?.some((r) => r.ventureId === v.id && r.role === 'field'));
  return <div className="pilot-evidence">
    <b>시범 판매 실측</b>
    {pilot.days.length ? <>
      <p>기록 {pilot.days.length}일 · 결제 {pilot.paid}건 · 미결제 예약 {pilot.reserved}건</p>
      <p>기록한 날 기준 하루 평균 결제 {pilot.dailyPaid.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}건</p>
      <details><summary>일별 기록과 출처</summary><ul>{pilot.days.map((d) =>
        <li key={d.day}><b>{d.day} · 결제 {d.paid}건 · 미결제 예약 {d.reserved}건</b>
          <span>{d.source} · {d.author} · {d.revision}차 기록</span></li>)}</ul></details>
    </> : <p>이 계획에 등록된 시범 판매 기록이 없습니다.</p>}
    <small>현장 확인 담당 · {pilot.staff.join(', ') || '미배정'}</small>
    <button className="link" onClick={() => set({ tab: 'pilot' })}>시범 판매 달력과 POS 대조 보기</button>
    {pilot.previous?.length > 0 && <details><summary>이전 계획·대안의 기록</summary><ul>{pilot.previous.map((d) =>
      <li key={[d.planVersion, d.alternativeId, d.day].join('/')}><b>계획 v{d.planVersion} · {d.alternativeId} · {d.day}</b>
        <span>결제 {d.paid}건 · 미결제 예약 {d.reserved}건 · {d.source} · {d.author}</span></li>)}</ul></details>}
    {canEdit && <PilotForm v={v} />}
  </div>;
}
