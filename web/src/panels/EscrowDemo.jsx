import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Icon } from '../ui.jsx';
import { escrowTotals, parseDemoDeposit } from '@shared/escrow-demo.js';
import './escrow-demo.css';

const number = n => n.toLocaleString('ko-KR');
const percent = (n, total) => total ? (100 * n / total).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '%' : '0%';
const names = ['가람', '나래', '다온'];
const walletName = i => (names[i] || '참여자 ' + (i + 1)) + ' 지갑';
const short = s => s.slice(0, 5) + '…' + s.slice(-5);
const devnetReceipt = signature => 'https://explorer.solana.com/tx/' + encodeURIComponent(signature) + '?cluster=devnet';
const theme = ['#32705a', '#c47d41', '#57749b'];

function Receipt({ record, event }) {
  const receipt = event || record.opened;
  const explorer = record.cluster === 'devnet' ? devnetReceipt(receipt.signature) : null;
  return <details className="ed-proof"><summary>원장 영수증과 금고 주소</summary>
    <dl>
      <div><dt>확인한 원장</dt><dd>{record.cluster === 'devnet' ? 'Solana Devnet' : '로컬 Solana'} · 슬롯 {number(receipt.slot)}</dd></div>
      <div><dt>사업 금고</dt><dd><code>{record.vault}</code></dd></div>
      <div><dt>출금 권한</dt><dd>서버가 사업별 키로 서명 <code>{record.authority}</code></dd></div>
      <div><dt>KRWT 발행 주소</dt><dd><code>{record.mint}</code></dd></div>
      {event && <div><dt>{walletName(event.participant)}</dt><dd><code>{record.participants[event.participant].wallet}</code></dd></div>}
      <div><dt>거래 서명</dt><dd><code>{receipt.signature}</code>{explorer && <a href={explorer} target="_blank" rel="noreferrer">Devnet Explorer에서 열기 ↗</a>}</dd></div>
    </dl>
  </details>;
}

function Sandbox({ events, setEvents, totals, target, count }) {
  const [index, setIndex] = useState(0), [input, setInput] = useState(''), [error, setError] = useState('');
  const done = totals.refunded > 0;
  function deposit(e) {
    e.preventDefault();
    try {
      const amount = parseDemoDeposit(input, target - totals.balance);
      setEvents([...events, { kind: 'deposit', participant: index, amount }]); setInput(''); setError('');
    } catch (e) { setError(e.message); }
  }
  const reset = () => { setEvents([]); setInput(''); setError(''); setIndex(0); };
  return <div className="ed-action">
    <h3>내 금액으로 계산</h3>
    <form onSubmit={deposit}>
      <label>참여 지갑<select value={index} onChange={e => setIndex(Number(e.target.value))}>{Array.from({length: count}, (_, i) => <option key={i} value={i}>{walletName(i)}</option>)}</select></label>
      <label>금액 (KRWT)<input inputMode="numeric" value={input} placeholder="예: 1,000,000" onChange={e => { setInput(e.target.value); setError(''); }} aria-invalid={!!error} aria-describedby={error ? 'escrow-input-error' : undefined} /></label>
      <button className="ed-primary" disabled={done || totals.balance >= target}>계산에 반영</button>
    </form>
    {error && <p role="alert" id="escrow-input-error">{error}</p>}
    <div className="ed-minor"><button disabled={!totals.balance || done} onClick={() => {
      setEvents([...events, ...totals.positions.flatMap((p, i) => p.held ? [{ kind:'refund', participant:i, amount:p.held }] : [])]); setError('');
    }}>전액 환급 계산</button><button disabled={!events.length} onClick={reset}>처음부터</button></div>
    <p className="ed-note">입력한 금액은 이 화면에서만 계산합니다.</p>
  </div>;
}

function EscrowDialog({ v, close }) {
  const dialog = useRef(null);
  const [lookup, setLookup] = useState({ state:'loading', record:null }), [retry, setRetry] = useState(0);
  const [choice, setChoice] = useState(null), [cursor, setCursor] = useState(0), [custom, setCustom] = useState([]);
  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => {
    let current = true;
    api('/api/ventures/' + v.id + '/escrow-demo').then(({record}) => {
      if (current) setLookup({ state:'ready', record });
    }, () => { if (current) setLookup({ state:'error', record:null }); });
    return () => { current = false; };
  }, [v.id, retry]);
  const record = lookup.record;
  const mode = choice !== 'custom' && (record || lookup.state === 'loading') ? 'record' : 'custom';
  const replay = mode === 'record' && !!record;
  const target = v.active.target, count = replay ? record.participants.length : names.length;
  const events = replay ? record.transfers.slice(0, cursor) : custom;
  const totals = escrowTotals(count, events), last = events.at(-1);
  const balance = replay ? last?.vaultAfter ?? 0 : totals.balance;
  const lastStep = replay && cursor === record.transfers.length;
  const next = replay && record.transfers[cursor];
  const alt = v.plan.alternatives.find(a => a.id === v.active.alternativeId);
  const concept = alt?.concepts?.find(c => c.id === v.active.conceptId);
  const title = !last ? '빈 금고에서 시작' : last.kind === 'deposit' ? walletName(last.participant) + ' 예치' :
    replay ? walletName(last.participant) + ' 원금 환급' : '전액 환급 계산 완료';
  return <dialog ref={dialog} className="escrow-dialog" aria-labelledby="ed-title" onClose={close}>
    <header className="ed-head"><div><p>{concept?.name || v.name} · 계획 v{v.planVersion}</p><h2 id="ed-title">사업 금고</h2></div>
      <button className="ed-close" aria-label="사업 금고 닫기" onClick={() => dialog.current.close()}><Icon n="close" s={18}/></button></header>
    <div className="ed-tabs" role="group" aria-label="사업 금고 보기">
      <button aria-pressed={mode === 'record'} disabled={!record && lookup.state !== 'loading'} onClick={() => setChoice('record')}>원장 거래 따라보기</button>
      <button aria-pressed={mode === 'custom'} onClick={() => setChoice('custom')}>예치금 계산</button>
    </div>
    {lookup.state === 'error' && <p className="ed-message" role="status">원장 기록을 불러오지 못했습니다. <button onClick={() => { setLookup({state:'loading', record:null}); setRetry(r => r + 1); }}>다시 조회</button></p>}
    {lookup.state === 'ready' && !record && <p className="ed-message">이 가안의 검증된 거래 기록이 아직 없습니다.</p>}
    {mode === 'record' && !replay ? <p className="ed-message" role="status">원장 거래를 불러오는 중…</p> : <>
      <div className="ed-grid">
        <div className="ed-main"><div className="ed-balance">
          <span className="ed-ledger">{replay ? (record.cluster === 'devnet' ? 'Solana Devnet' : '로컬 Solana') + ' · 테스트 KRWT 거래 기록' : '브라우저 계산 · 지갑 서명 없음'}</span>
          <h3>금고 잔액</h3><strong data-testid="escrow-balance">{number(balance)} <small>KRWT</small></strong>
          <div className="ed-fill" role="meter" aria-label="목표 대비 보관액" aria-valuemin={0} aria-valuemax={target} aria-valuenow={balance} aria-valuetext={percent(balance,target)}>{totals.positions.map((p,i) => <i key={i} style={{width: (100 * p.held / target) + '%',backgroundColor:theme[i % theme.length]}}/>)}</div>
          <div className="ed-target"><span>모집 목표 {number(target)}</span><b>{percent(balance, target)}</b></div>
          <dl><div><dt>누적 예치</dt><dd>{number(totals.deposited)}</dd></div><div><dt>누적 환급</dt><dd>{number(totals.refunded)}</dd></div></dl>
        </div>
        <div className="ed-positions"><h3>참여자별 금액 <small>KRWT</small></h3>
          <table><thead><tr><th scope="col">참여자</th><th scope="col">누적 예치</th><th scope="col">금고 보관액</th></tr></thead>
          <tbody>{totals.positions.map((p,i) => <tr key={i}><th scope="row"><i style={{backgroundColor:theme[i % theme.length]}}/>{walletName(i)}{replay && <small>{short(record.participants[i].wallet)}</small>}</th><td>{number(p.deposited)}</td><td>{number(p.held)}<small>{percent(p.held,balance)}</small></td></tr>)}</tbody></table>
        </div></div>
        <div className="ed-side">
          {replay ? <div className="ed-action">
            <p className="ed-step">거래 {cursor + 1} / {record.transfers.length + 1}</p><h3>{title}</h3>
            <p className="ed-state">{!last ? '사업 전용 KRWT 계좌를 원장에 개설했습니다.' : last.kind === 'deposit' ?
              '참여자가 지갑으로 서명해 사업 금고에 보냈습니다.' : '계약이 무산된 경우를 시연해 각 지갑에 미집행 원금을 돌려줬습니다.'}</p>
            {last && <dl className="ed-change"><div><dt>이번 {last.kind === 'deposit' ? '예치' : '환급'}</dt><dd>{number(last.amount)} KRWT</dd></div>
              <div><dt>금고 잔액</dt><dd>{number(last.vaultBefore)} → {number(last.vaultAfter)}</dd></div>
              <div><dt>참여자 지갑 잔액</dt><dd>{number(last.walletBefore)} → {number(last.walletAfter)}</dd></div></dl>}
            <div className="ed-controls"><button onClick={() => setCursor(c => c - 1)} disabled={!cursor}>이전</button>
              <button className="ed-primary" onClick={() => setCursor(c => lastStep ? 0 : c + 1)}>{lastStep ? '다시 보기' : next.kind === 'deposit' ? walletName(next.participant) + ' 예치 보기' : walletName(next.participant) + ' 환급 보기'}</button></div>
            <p className="ed-note">{new Date(record.verifiedAt).toLocaleDateString('ko-KR')} 확인 · 시연 전용 금고</p>
            {record.cluster === 'devnet' && <nav className="ed-receipts" aria-label="공개 Devnet 영수증">
              <a href={devnetReceipt(record.transfers[0].signature)} target="_blank" rel="noreferrer">첫 예치 영수증 ↗</a>
              <a href={devnetReceipt(record.transfers.at(-1).signature)} target="_blank" rel="noreferrer">마지막 환급 영수증 ↗</a>
            </nav>}
          </div> : <Sandbox events={custom} setEvents={setCustom} totals={totals} target={target} count={count}/>}
          {replay && <Receipt record={record} event={last}/>}
          <p className="ed-sr" role="status">{title}. 금고 {number(balance)} KRWT, 누적 환급 {number(totals.refunded)} KRWT.</p>
        </div>
      </div>
    </>}
  </dialog>;
}

export function escrowLinkIsOpen(id) {
  return location.hash === '#escrow' && new URLSearchParams(location.search).get('venture') === id;
}

export default function EscrowDemo({ v, onClose }) {
  const [open, setOpen] = useState(() => escrowLinkIsOpen(v.id));
  useEffect(() => {
    const sync = () => {
      const show = escrowLinkIsOpen(v.id);
      setOpen(show);
      if (!show) onClose?.();
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [v.id, onClose]);
  if (!v.active?.target) return null;
  function toggle(show) {
    const url = new URL(location.href);
    if (show) { url.searchParams.set('venture',v.id); url.searchParams.set('tab','invest'); url.hash = 'escrow'; }
    else if (url.hash === '#escrow') url.hash = '';
    history.replaceState(history.state,'',url);
    setOpen(show);
    if (!show) onClose?.();
  }
  return <><section className="ed-entry"><div><h3>예치·환급 흐름 보기</h3><p>검증용 금고의 거래 기록을 따라가고, 입력한 금액의 참여 비율을 계산합니다.</p></div>
    <button onClick={() => toggle(true)}>사업 금고 열기 <Icon n="chevron" s={15}/></button></section>
    {open && <EscrowDialog v={v} close={() => toggle(false)}/>}</>;
}
