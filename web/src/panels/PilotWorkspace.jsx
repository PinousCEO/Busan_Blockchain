import { useCallback, useEffect, useRef, useState } from 'react';
import { won } from '@shared/model.js';
import { koreaToday, pilotDates, PILOT_DECISIONS, POS_COLUMNS, POS_FILE_LIMIT, validDay } from '@shared/pilot.js';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { openLogin } from './account.jsx';
import { PilotForm } from './PilotEvidence.jsx';
import './pilot.css';

const fmt = (n) => n == null ? '—' : n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
const dateLabel = (day) => new Date(day + 'T00:00:00Z').toLocaleDateString('ko-KR', { timeZone: 'UTC', month: 'numeric', day: 'numeric', weekday: 'short' });
const STATES = { planned: '예정', today: '오늘', missing: '미입력', closed: '휴무', zero: '결제 0건', matched: '대조 완료',
  mismatch: '집계 차이', needs_entry: '담당자 미입력', needs_pos: 'POS 미입력', needs_amount: '금액 미입력' };
const columns = POS_COLUMNS.join(',');
const template = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + columns + '\r\n');

function PeriodForm({ period, busy, write }) {
  const [start, setStart] = useState(period?.start || koreaToday());
  const [closed, setClosed] = useState(period?.closed || []);
  const dates = validDay(start) ? pilotDates(start) : [];
  return <details className="pw-form" open={!period || undefined}><summary>{period ? '기간·휴무일 수정' : '4주 일정 등록'}</summary>
    <form onSubmit={(e) => { e.preventDefault(); write('/period', { start, closed, revision: period?.revision || 0 }); }}>
      <fieldset disabled={busy}><label>시작일<input type="date" required value={start} onChange={(e) => {
        const next = e.target.value;
        setStart(next); setClosed(validDay(next) ? closed.filter((day) => pilotDates(next).includes(day)) : []);
      }} /></label>
        <fieldset className="pw-closures"><legend>휴무일 선택</legend><div className="pw-date-grid">{dates.map((day) =>
          <label key={day} title={dateLabel(day)}><input type="checkbox" checked={closed.includes(day)}
            onChange={(e) => setClosed(e.target.checked ? [...closed, day] : closed.filter((d) => d !== day))} />
            <span>{day.slice(5).replace('-', '/')}</span></label>)}</div></fieldset>
        <button className="btn dark" type="submit">일정 저장</button>
      </fieldset>
    </form>
  </details>;
}

function AssignField({ busy, assign }) {
  const [name, setName] = useState('');
  return <details className="pw-form"><summary>담당자 배정</summary><form onSubmit={async (e) => {
    e.preventDefault(); if (await assign(name.trim())) setName('');
  }}><fieldset disabled={busy}><label>현장 담당자 회원 별명<input required maxLength={16} value={name}
    onChange={(e) => setName(e.target.value)} /></label><button className="btn" type="submit">현장 담당자로 배정</button></fieldset></form></details>;
}

function PosForm({ row, busy, write }) {
  const [file, setFile] = useState(null), [zero, setZero] = useState(false);
  const [source, setSource] = useState(row.pos?.source || ''), [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  async function submit(e) {
    e.preventDefault(); setError('');
    if (!file && !zero) { setError('파일을 선택하거나 주문 0건 마감을 표시하세요.'); return; }
    if (file && file.size > POS_FILE_LIMIT) { setError('1MB 이하의 마감 파일을 선택하세요.'); return; }
    setReading(true);
    try {
      const csv = file ? await file.text() : columns;
      await write('/pos/' + row.day, { csv, confirmEmpty: zero, source, revision: row.pos?.revision || 0 });
    } catch { setError('파일을 읽지 못했습니다. 다시 선택하세요.'); }
    finally { setReading(false); }
  }
  return <details className="pw-form"><summary>POS 마감 등록·교체</summary>
    <p>원결제일의 주문 전체를 한 줄씩 담습니다. 나중에 취소한 주문은 원결제일 파일의 누적 취소금액을 고쳐 다시 올리세요.</p>
    <a className="link" href={template} download="시범판매_POS마감_양식.csv">CSV 양식 받기</a>
    <details><summary>파일 작성 예시</summary><code>{columns}<br />{row.day},A37,C08,12000,3000</code>
      <p>위 주문의 남은 결제액은 9,000원입니다. 고객코드는 주마다 같은 익명 식별자를 쓰고, 모르면 빈칸으로 둡니다. 파일은 UTF-8로 저장하세요.</p></details>
    <form onSubmit={submit}><fieldset disabled={busy || reading}>
      <label>일별 마감 CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files[0] || null); setError(''); }} /></label>
      <label className="pw-check"><input type="checkbox" checked={zero} onChange={(e) => setZero(e.target.checked)} />원거래가 0건인 날로 마감</label>
      <label>마감 자료 이름<input required maxLength={160} value={source} placeholder="예) 대연점 단말기 일마감" onChange={(e) => setSource(e.target.value)} /></label>
      <button className="btn dark" type="submit">{reading ? '파일 처리 중' : 'POS 마감 저장'}</button></fieldset>
      {error && <p role="alert">{error}</p>}</form>
  </details>;
}

function DayDetail({ v, row, editable, busy, write, reload }) {
  const { record, pos } = row;
  return <section className="pw-day" aria-label="선택한 날의 마감">
    <h4>{dateLabel(row.day)} <span>{STATES[row.state]}</span></h4>
    {(record || pos) && <dl className="pw-ledger">
      <div><dt>담당자 집계</dt><dd>{record ? `결제 ${fmt(record.paid)}건 · 미결제 예약 ${fmt(record.reserved)}건` : '미입력'}</dd></div>
      {record?.grossAmount != null && <div><dt>담당자 마감표</dt><dd>결제 {won(record.grossAmount)} · 취소 {won(record.cancelledAmount)}</dd></div>}
      {pos && <><div><dt>POS 결제</dt><dd>{fmt(pos.grossOrders)}건 · {won(pos.gross)}</dd></div>
        <div><dt>취소</dt><dd>전액 {pos.full}건 · 부분 {pos.partial}건 · {won(pos.cancelled)}</dd></div>
        <div><dt>취소 반영 후</dt><dd>{fmt(pos.paid)}건 · {won(pos.net)}</dd></div></>}
      {row.state === 'mismatch' && <div><dt>차이 (POS − 마감표)</dt><dd>{row.difference}건<br />결제 {won(row.grossDifference)} · 취소 {won(row.cancelDifference)}</dd></div>}
    </dl>}
    {record && <small>담당자 집계 · {record.source} · {record.author} · {record.revision}차</small>}
    {pos && <small>POS 마감 · {pos.source} · {pos.author} · {pos.revision}차</small>}
    {editable && !['closed', 'planned'].includes(row.state) && <>
      <PilotForm key={row.day} v={v} entryDay={row.day} entry={record} onSaved={reload} />
      <PosForm key={row.day + '-' + (pos?.revision || 0)} row={row} busy={busy} write={write} /></>}
  </section>;
}

function Comparison({ c }) {
  return <><table className="pw-table"><caption>계획과 대조된 영업일의 실적</caption>
    <thead><tr><th>항목</th><th>시작 당시 계획</th><th>시범 판매 기준</th></tr></thead><tbody>
      <tr><th>하루 결제</th><td>{fmt(c.plannedDaily)}건</td><td>{c.daily == null ? '—' : fmt(c.daily) + '건'}</td></tr>
      <tr><th>건당 결제액</th><td>{won(c.plannedTicket)}</td><td>{won(c.ticket)}</td></tr>
      <tr><th>예상 월 손익</th><td>{won(c.plannedProfit)}</td><td>{won(c.projected)}</td></tr>
    </tbody></table>
    <small>월 손익은 취소 반영 매출과 기존 비용·월 {c.monthlyOpenDays}일 영업 가정으로 환산한 값입니다. 계획상 손익분기는 하루 {fmt(c.breakEven)}건입니다.</small></>;
}

function Retention({ weeks }) {
  return <><table className="pw-table"><caption>다음 주 재구매</caption>
    <thead><tr><th>기간</th><th>기준 고객</th><th>다시 결제</th><th>재구매율</th></tr></thead><tbody>{weeks.map((w) =>
      <tr key={w.from}><th>{w.from} → {w.to}주</th><td>{fmt(w.customers)}</td><td>{fmt(w.returning)}</td>
        <td>{!w.complete ? '집계 대기' : w.rate == null ? '대상 없음' : fmt(w.rate * 100) + '%'}</td></tr>)}</tbody></table>
    <small>두 주가 마감되면 첫 주에 결제한 고객 중 다음 주에도 결제한 비율을 표시합니다. 고객코드가 없는 주문과 전액 취소는 제외합니다.</small>
    {weeks.some((w) => w.anonymous > 0) && <small>{weeks.filter((w) => w.anonymous > 0).map((w) =>
      `${w.from}~${w.to}주 코드 없는 주문 ${w.anonymous}건`).join(' · ')}</small>}</>;
}

function ResultForm({ data, last, busy, write }) {
  const [decision, setDecision] = useState(last?.decision || ''), [reason, setReason] = useState(last?.reason || '');
  return <form className="pw-form" onSubmit={(e) => { e.preventDefault(); write('/results', { decision, reason, revision: last?.revision || 0,
    fingerprint: data.fingerprint }, 'POST'); }}><fieldset disabled={busy}>
    <label>결과에 따른 제안<select required value={decision} onChange={(e) => setDecision(e.target.value)}><option value="">선택하세요</option>
      {Object.entries(PILOT_DECISIONS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
    <label>판단 근거<textarea required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    <button className="btn dark" type="submit">결과 공개 및 참여자 알림</button></fieldset>
  </form>;
}

function ResultHistory({ results, fingerprint }) {
  return results.map((r, i) => <details className="pw-history" key={r.revision} open={i === 0 || undefined}>
    <summary>{PILOT_DECISIONS[r.decision]} · {r.revision}차 공개</summary>
    <p>{r.reason}</p><small>{r.author} · {new Date(r.publishedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })} · {r.snapshot.start} ~ {r.snapshot.end}</small>
    <p>공개 당시 영업 {r.snapshot.totals.matchedDays}일 · 결제 {fmt(r.snapshot.totals.paid)}건 · {won(r.snapshot.totals.revenue)}</p>
    <Comparison c={r.snapshot.comparison} /><Retention weeks={r.snapshot.weeks} />
    {i === 0 && r.fingerprint !== fingerprint && <p>공개 후 기록이 정정되었습니다. 위 숫자는 해당 결과를 공개한 시점의 값입니다.</p>}
  </details>);
}

export default function PilotWorkspace({ v }) {
  const me = useStore((s) => s.me);
  const [archive, setArchive] = useState(''), [data, setData] = useState(null), [day, setDay] = useState(koreaToday);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 6500);
    return () => clearTimeout(timer);
  }, [message]);
  const request = useRef(0);
  const base = '/api/ventures/' + v.id + '/pilot';
  const reload = useCallback(async () => {
    const id = ++request.current;
    try {
      const r = await api(base + archive);
      if (id === request.current) { setData(r); setError(''); }
    } catch (e) { if (id === request.current) setError(e.message); }
  }, [base, archive]);
  useEffect(() => { reload(); return () => { ++request.current; }; }, [reload, v.updatedAt]);
  async function perform(fn, notice) {
    setBusy(true); setMessage('');
    try { await fn(); await reload(); setMessage(notice); return true; }
    catch (e) { if (e.status === 409) await reload(); setMessage(e.message); return false; }
    finally { setBusy(false); }
  }
  const write = (path, body, method = 'PUT') => perform(() => api(base + path, { method,
    body: { ...body, planVersion: data.planVersion, alternativeId: data.alternativeId } }), method === 'POST' ? '결과를 공개했습니다.' : '저장했습니다.');
  if (!data) return <div className="pad" role="status">{error || '시범 판매 자료를 불러오는 중입니다.'}{error && <button className="link" onClick={reload}>다시 불러오기</button>}</div>;
  const editable = data.accepting && (me?.role === 'admin' || me?.roles?.some((r) => r.ventureId === v.id && r.role === 'field'));
  const archives = data.periods.filter((p) => p.planVersion !== v.planVersion || p.alternativeId !== v.demand?.alternativeId);
  const row = data.calendar?.find((d) => d.day === day) || data.calendar?.find((d) => d.state === 'missing') || data.calendar?.[0];
  const results = data.results.filter((r) => r.planVersion === data.planVersion && r.alternativeId === data.alternativeId);
  return <article className="pilot-work">
    <h3>4주 시범 판매</h3>
    {archives.length > 0 && <label>조회할 일정<select value={archive} disabled={busy} onChange={(e) => {
      setData(null); setArchive(e.target.value); setMessage('');
    }}><option value="">현재 계획 v{v.planVersion}</option>{archives.map((p) => {
      const key = '?' + new URLSearchParams({ planVersion: p.planVersion, alternativeId: p.alternativeId });
      return <option key={key} value={key}>계획 v{p.planVersion} · {p.name} · {p.start}</option>;
    })}</select></label>}
    <p className="pw-sub">현장 담당 · {data.staff.join(', ') || '미배정'}</p>
    {!archive && me?.role === 'admin' && data.accepting && <AssignField busy={busy} assign={(nickname) =>
      perform(() => api('/api/ventures/' + v.id + '/staff', { method: 'POST', body: { nickname, role: 'field' } }), '담당자를 배정했습니다.')} />}
    {!data.period && <div className="pw-empty"><h4>아직 등록된 일정이 없습니다</h4>
      <p>{data.accepting ? '현장 담당자가 시작일과 휴무일을 등록하면 결제 기록을 날짜별로 대조할 수 있습니다.' : '시범 판매 일정은 사업 공개 후 개업 전에 등록할 수 있습니다.'}</p>
      {!me && data.accepting && <button className="link" onClick={openLogin}>담당자 로그인</button>}</div>}
    {editable && <PeriodForm key={data.period?.revision || 0} period={data.period} busy={busy} write={write} />}
    {data.period && <>
      <section><h4>영업일 달력</h4><p>{data.period.start} ~ {data.period.end}</p>
        <div className="pw-stats"><div><small>대조 완료</small><strong>{data.totals.matchedDays} / {data.totals.tradingDays}일</strong></div>
          <div><small>오늘까지 미완료</small><strong>{data.totals.pending}일</strong></div></div>
        <div className="pw-calendar">{data.calendar.map((d) => <button type="button" key={d.day} className={'pw-cell ' + d.state}
          aria-pressed={row.day === d.day} aria-label={dateLabel(d.day) + ' ' + STATES[d.state]} onClick={() => setDay(d.day)}>
          <span>{d.day.slice(5).replace('-', '/')}</span><small>{STATES[d.state]}</small></button>)}</div>
        <DayDetail key={row.day} v={v} row={row} editable={editable} busy={busy} write={write} reload={reload} />
      </section>
      <section><h4>대조된 판매 실적</h4><p>{data.totals.matchedDays ? `영업 ${data.totals.matchedDays}일 · 결제 ${fmt(data.totals.paid)}건 · 취소 반영 매출 ${won(data.totals.revenue)}` : '아직 담당자 집계와 POS 마감이 일치한 영업일이 없습니다.'}</p>
        <Comparison c={data.comparison} /><Retention weeks={data.weeks} /></section>
      <section><h4>공개 결과</h4>
        {!results.length && <p>{data.ready ? '담당자가 결과와 판단 근거를 공개할 수 있습니다.' : '4주가 지나고 모든 영업일을 대조하면 결과를 공개할 수 있습니다.'}</p>}
        <ResultHistory results={results} fingerprint={data.fingerprint} />
        {editable && data.ready && <ResultForm key={(results[0]?.revision || 0) + ':' + data.fingerprint} data={data} last={results[0]} busy={busy} write={write} />}</section>
    </>}
    {!!data.planUpdates.length && <section><h4>사업계획 변경 기록</h4>{data.planUpdates.map((n) => <p key={n.id}>{n.body}</p>)}</section>}
    {error && <p role="alert">{error} <button className="link" onClick={reload}>다시 불러오기</button></p>}
    <div className="pw-feedback" role="status" aria-live="polite">{busy ? '저장 중…' : message}</div>
  </article>;
}
