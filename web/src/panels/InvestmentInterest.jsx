import { useEffect, useRef, useState } from 'react';
import { INTEREST_CHOICES, INTEREST_REASONS } from '@shared/investment-interest.js';
import { api } from '../api.js';
import { set } from '../store.js';
import { Sheet } from '../ui.jsx';
import './investment-interest.css';

export default function InvestmentInterest({ path, member, data, reload, error }) {
  const [draft, setDraft] = useState(null), [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(''), [saveError, setSaveError] = useState('');
  const editButton = useRef(null), options = useRef(null);
  const editing = !!draft && !!data?.accepting;
  useEffect(() => {
    if (editing) (options.current?.querySelector(':checked') || options.current?.querySelector('input'))?.focus();
  }, [editing]);
  function edit() {
    setFeedback(''); setSaveError('');
    if (!member) { set({ acct: 'login' }); return; }
    setDraft({ choice: data.mine?.choice || '', reason: data.mine?.reason || '' });
  }
  function closeForm() {
    setDraft(null);
    requestAnimationFrame(() => editButton.current?.focus());
  }
  async function save(remove) {
    setBusy(true); setFeedback(''); setSaveError('');
    try {
      await api(path, remove ? { method: 'DELETE' } : { method: 'PUT', body: { choice: draft.choice, reason: draft.reason || null } });
      await reload(); closeForm(); setFeedback(remove ? '내 응답을 철회했습니다.' : '내 의향을 저장했습니다.');
    } catch (e) { setSaveError(e.message); }
    finally { setBusy(false); }
  }
  return <Sheet className="investment-interest" label="투자 의향" title="이 사업에 투자할 의향이 있나요?">
    <p>현재 사업안을 본 회원의 응답입니다. 모집액과 의결권은 예치가 확인된 뒤 반영됩니다.</p>
    {error && <p role="alert">{error.message} <button className="link" onClick={reload}>다시 조회</button></p>}
    {!data && !error && <p role="status">응답을 불러오는 중…</p>}
    {data && <>
      {data.total ? <><ul className="interest-counts" aria-label={'투자 의향 응답 ' + data.total + '명'}>
        {Object.entries(INTEREST_CHOICES).map(([key, label]) => <li key={key}><span>{label}</span><b>{data.counts[key]}명</b></li>)}
      </ul>{Object.keys(data.reasons).length > 0 && <details><summary>회원들이 고려한 점</summary><ul className="interest-reasons">
        {Object.entries(INTEREST_REASONS).filter(([key]) => data.reasons[key]).map(([key, label]) => <li key={key}>{label} · {data.reasons[key]}명</li>)}
      </ul></details>}</> : <p className="interest-empty">아직 이 사업안에 응답한 회원이 없습니다.</p>}
      {data.mine && <p><strong>내 응답</strong> · {INTEREST_CHOICES[data.mine.choice]}{data.mine.reason && ' · ' + INTEREST_REASONS[data.mine.reason]}</p>}
      {editing ? <form onSubmit={e => { e.preventDefault(); save(false); }}>
        <fieldset ref={options} disabled={busy}><legend>내 투자 의향</legend>
          {Object.entries(INTEREST_CHOICES).map(([key, label]) => <label key={key} className="interest-option">
            <input type="radio" name="interest" value={key} checked={draft.choice === key} required onChange={() => setDraft({ ...draft, choice: key })}/>{label}
          </label>)}
        </fieldset>
        <label className="interest-reason">판단에 가장 영향을 준 점 (선택)
          <select value={draft.reason} disabled={busy} onChange={e => setDraft({ ...draft, reason: e.target.value })}>
            <option value="">선택 안 함</option>{Object.entries(INTEREST_REASONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
        <div className="interest-actions"><button className="btn accent" disabled={!draft.choice || busy}>{busy ? '저장 중…' : '의향 저장'}</button>
          <button type="button" className="btn" disabled={busy} onClick={closeForm}>취소</button></div>
      </form> : <div className="interest-actions">
        {data.accepting ? <button ref={editButton} className="btn" disabled={busy} onClick={edit}>{data.mine ? '응답 수정' : member ? '내 의향 남기기' : '로그인하고 의향 남기기'}</button> : <span>의향 조사 마감</span>}
        {data.mine && <button className="link" disabled={busy} onClick={() => save(true)}>응답 철회</button>}
      </div>}
    </>}
    {feedback && <p role="status">{feedback}</p>}{saveError && <p role="alert">{saveError}</p>}
  </Sheet>;
}
