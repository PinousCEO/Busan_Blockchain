// 사업 패널의 2~4단계 탭: 참여(자금) · 커뮤니티(의결) · 진행(현장·공사·채용·광고) · 운영(회계·정산)
import VaultProgram from './VaultProgram.jsx';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useStore, set, get, toast } from '../store.js';
import { api, post } from '../api.js';
import { Icon, Tag, Sheet, fmtTime, fmtDate , Skeleton } from '../ui.jsx';
import { manwon } from '@shared/model.js';
import { PROCESS_STEPS } from '@shared/policy.js';
import { parseDemoDeposit } from '@shared/escrow-demo.js';
import { interestPlanKey } from '@shared/investment-interest.js';
import * as wallet from '../wallet.js';
import { AuthBox, WalletBox, refreshMe } from './account.jsx';
import EscrowDemo, { escrowLinkIsOpen } from './EscrowDemo.jsx';
import InvestmentInterest from './InvestmentInterest.jsx';
import SolanaReceipt from './SolanaReceipt.jsx';
import InteriorBids from './InteriorBids.jsx';
import BudgetBreakdown, { ReserveHelp } from '../BudgetBreakdown.jsx';
import './invest.css';

const pct = (x) => `${(x * 100).toFixed(x < 0.1 ? 2 : 1)}%`;
function useData(path, evKeys = []) {
  const [snapshot, setSnapshot] = useState(null);
  const tick = useStore((s) => evKeys.map((k) => s.ev?.[k] || 0).join(',')); const me = useStore((s) => s.me?.id);
  const scope=JSON.stringify([path,me]), request=useRef(0);
  const load = useCallback(async () => {
    const n=++request.current;
    try { const data=await api(path); if (n===request.current) setSnapshot({scope,data,error:null}); }
    catch(error) {
      if (n===request.current) setSnapshot(previous=>({scope,data:previous?.scope===scope?previous.data:null,error}));
    }
  },[path,scope]);
  useEffect(() => { load(); return ()=>{request.current++;}; }, [load,tick]);
  return snapshot?.scope===scope?[snapshot.data,load,snapshot.error]:[null,load,null];
}
// 탭 자료를 받지 못했을 때: 끝없이 로딩을 보여 주지 않고 이유와 다시 시도 버튼을 보여 준다
const LoadFailed = ({ what, error, retry }) => <div className="pad load-failed" role="alert"><p className="empty">{what}을(를) 불러오지 못했습니다. {error?.message}</p><button className="btn sm" onClick={retry}><Icon n="refresh" s={13} />다시 시도</button></div>;
const act = async (fn, okMsg) => { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message + (e.action ? ` — ${e.action}` : ''), 'error'); return null; } };
const KIND = { refund: '환급', surplus_return: '초과 자본 반환', distribution: '영업 수익 분배', withdrawal: '철회 반환', liquidation: '종료 정산' };
const ST = { requested: ['요청됨', 'warn'], confirmed: ['체인 확인', 'ok'], failed: ['실패', 'bad'], refunded: ['환급 완료', ''], withdrawn: ['철회 완료', ''], withdraw_pending: ['철회 처리 중', 'warn'], pending: ['지급 대기', 'warn'], paid: ['지급 완료', 'ok'], conditions_pending: ['조건 확인 중', 'warn'], approved: ['승인', 'ok'], rejected: ['취소', 'bad'] };
const St = ({ s }) => { const [l, c] = ST[s] || [s, '']; return <span className={'st ' + c}>{l}</span>; };

function Photos({ value = [], onChange }) {
  const [busy, setBusy] = useState(false);
  const pick = async (e) => { const files = [...e.target.files]; if (!files.length) return; setBusy(true); const fd = new FormData(); files.forEach((f) => fd.append('photos', f));
    const r = await act(() => api('/api/uploads', { method: 'POST', form: fd })); if (r) onChange([...value, ...r.photos.map((p) => ({ url: p.url, kind: 'site' }))]); setBusy(false); e.target.value = ''; };
  return <div className="photo-in"><label className="btn sm"><Icon n="camera" s={13} />{busy ? '올리는 중' : '사진 올리기'}<input type="file" accept="image/*" multiple hidden onChange={pick} /></label>{value.map((p) => <img key={p.url} src={p.url} alt="" />)}</div>;
}
const Thumbs = ({ photos = [] }) => photos.length ? <div className="thumbs">{photos.map((p, i) => <a key={i} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt="" /></a>)}</div> : null;

// ── 참여 ────────────────────────────────────────────────────────────────────
function Invest({ v }) {
  const planKey = [v.id, v.planVersion, v.active?.alternativeId, v.active?.conceptId, v.active?.target].join('/');
  const member = useStore(s => s.me?.id);
  const [showFunding,setShowFunding]=useState(()=>!escrowLinkIsOpen(v.id));
  const showLiveFunding = useCallback(() => setShowFunding(true), []);
  const replay=<EscrowDemo key={planKey} v={v} onClose={showLiveFunding}/>;
  if (!showFunding) return replay;
  const terms = interestPlanKey(v);
  const interest = terms && v.status !== 'researching' &&
    <InterestSection key={JSON.stringify([v.id, terms, member, v.status, v.funding?.deadline])} ventureId={v.id} terms={terms} member={member}/>;
  return <LiveFunding v={v} replay={replay} interest={interest}/>;
}
function InterestSection({ ventureId, terms, member }) {
  const path = `/api/ventures/${ventureId}/investment-interest?terms=${encodeURIComponent(terms)}`;
  const [data, reload, error] = useData(path, ['interest', 'funding']);
  return <InvestmentInterest path={path} member={member} data={data} reload={reload} error={error}/>;
}
// 금액 입력: 숫자만 남기고 세 자리마다 쉼표를 넣는다
const commas = (value) => { const digits = String(value).replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, ''); return digits ? Number(digits).toLocaleString('ko-KR') : ''; };
function LiveFunding({ v, replay, interest }) {
  const me = useStore((s) => s.me);
  const [f, reload, fundingError] = useData(`/api/ventures/${v.id}/funding`, ['funding', 'gov']);
  const [sp] = useData(`/api/ventures/${v.id}/spends`, ['funding', 'gov', 'work']);
  const [tx, refreshReceipts, receiptError] = useData(`/api/ventures/${v.id}/chain`, ['funding','gov','work']);
  const [network, refreshNetwork, networkError] = useData('/api/chain', ['funding']);
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [amount, setAmount] = useState(''); const [step, setStep] = useState(''); const [terms, setTerms] = useState({ min: 100000, days: 30 });
  if (fundingError && !f) return <><p role="alert" className="invest-error">모집 정보를 불러오지 못했습니다. <button className="link" onClick={reload}>다시 열기</button></p>{replay}{interest}</>;
  // 모집 현황과 Solana 연결을 함께 받아 온 뒤에 한 번에 보여 준다(중간 상태 문구를 띄우지 않는다)
  if (!f || (!network && !networkError)) return <InvestLoading />;
  const open = !!f.round; const min = f.round?.terms?.minContribution || f.terms?.minContribution;
  const extraUnits = Number(String(amount).replaceAll(',', '')) / (f.round?.terms?.unitPrice || 1);
  const totalUnits = (f.positions || []).reduce((total, p) => total + (p.units ?? p.amount), 0);
  const deposit = async () => {
    let amt;
    try { amt = parseDemoDeposit(amount, f.remaining); } catch (e) { toast(e.message, 'error'); return; }
    setStep('요청');
    const built = await act(() => post(`/api/ventures/${v.id}/deposits`, { wallet: me.wallet.address, amount: amt }));
    if (!built) return setStep('');
    setStep('지갑 서명');
    try { const signed = await wallet.signDeposit(me.wallet, built); setStep('체인 확인'); await post(`/api/deposits/${built.depositId}/submit`, signed); toast('예치가 체인에서 확인되었습니다'); setAmount(''); } catch (e) { toast(wallet.walletError(e), 'error'); }
    setStep(''); reload(); refreshMe();
  };
  const networkSheet = (
      <Sheet label="Solana 연결 정보" title={network?.cluster === 'devnet' ? 'Solana Devnet' : network?.cluster === 'localnet' ? '로컬 테스트 원장' : 'Solana'}
        right={<button className="btn sm" disabled={checking} onClick={async () => { setChecking(true); try { await Promise.all([refreshNetwork(), refreshReceipts(), reload()]); } finally { setChecking(false); } }}><Icon n="refresh" s={13} />{checking ? '확인 중' : '새로고침'}</button>}>
        <p className={'net-pill ' + (network?.ready ? 'ok' : 'warn')} role="status"><i />{networkError ? 'Solana 연결 정보를 불러오지 못했습니다' : network?.ready ? `연결됨${network.slot ? ' · 슬롯 ' + network.slot.toLocaleString('ko-KR') : ''}` : network?.reason || '연결 준비 중'}</p>
        <p className="note">참여자가 지갑으로 서명하면 테스트 KRWT가 이 사업의 Solana 금고에 모입니다. 신규 시공 입찰에서는 참여자 투표로 선정된 견적의 해시를 금고 지갑이 서명합니다. 현장 담당자가 공정을 승인하면 서버가 지급 조건을 확인하고, 금고에서 업체 지갑으로 이체합니다. 모집 미달 환급도 Solana 이체로 기록됩니다.</p>
        {tx?.contract && <div className="solana-contract"><b>{tx.contract.company} · 낙찰 계약</b><p>{tx.contract.amount.toLocaleString('ko-KR')} KRWT · {tx.contract.receipt?.status==='confirmed'?'금고 지갑 서명 기록됨':tx.contract.receipt?.status==='ledger_reset'?'이전 원장에 등록됨':'원장 등록 대기'}</p>
          <a className="bid-file" href={'/api/ventures/'+v.id+'/chain/contract.json'} download>계약 원문과 첨부 해시 내려받기</a>
          {tx.contract.receipt?.status==='confirmed' && <SolanaReceipt ventureId={v.id} transfer={tx.contract.receipt}/>}</div>}
        {network?.cluster === 'devnet' && <dl className="defs solana-accounts">
          <div><dt>수수료 지갑</dt><dd>
            <a href={network.platformExplorer} target="_blank" rel="noreferrer">{network.platform}</a>
            {network.balanceLamports != null && <small>테스트 {network.balanceLamports / 1e9} SOL</small>}
            {navigator.clipboard?.writeText && <button className="link" onClick={async () => {
              try { await navigator.clipboard.writeText(network.platform); toast('수수료 지갑 주소를 복사했습니다'); }
              catch { toast('클립보드 접근이 차단되었습니다. 위 지갑 주소를 선택해 복사하세요.', 'error'); }
            }}>주소 복사</button>}
          </dd></div>
          {network.mintExplorer && <div><dt>KRWT 발행 계정</dt><dd><a href={network.mintExplorer} target="_blank" rel="noreferrer">{network.mint}</a></dd></div>}
          {f.escrow?.explorer && <div><dt>사업 금고 주소</dt><dd><a href={f.escrow.explorer} target="_blank" rel="noreferrer">{f.escrow.vault}</a></dd></div>}
        </dl>}
        {network?.state === 'needs_sol' && <a className="link" href={network.faucetUrl} target="_blank" rel="noreferrer">공식 Faucet에서 테스트 SOL 받기 <Icon n="ext" s={12} /></a>}
        {tx?.demo && <div className="solana-proof"><b>시연용 사업에서 검증한 {tx.demo.amount.toLocaleString('ko-KR')} KRWT</b>
          <div className="link-row"><a className="link" href={tx.demo.deposit} target="_blank" rel="noreferrer">예치 영수증 ↗</a>
            <a className="link" href={tx.demo.refund} target="_blank" rel="noreferrer">전액 환급 영수증 ↗</a></div></div>}
      </Sheet>);
  const externalWallet = me?.wallet && me.wallet.kind !== 'test' && network?.cluster === 'devnet';
  return (
    <>
      {f.halt && <Sheet no="!" label="사업 중단" className="alert">
        <h3>이 사업은 중단되었습니다</h3><p className="prose">{f.halt.reason}</p>
        <dl className="defs"><div><dt>확인 자료</dt><dd>{f.halt.evidence?.map((e, i) => <span key={i}>{e.text} — {e.by} · {fmtTime(e.at)} </span>)}</dd></div>
          <div><dt>자금 집행 여부</dt><dd>{f.halt.spent ? `${manwon(f.halt.spent)} 집행됨` : '집행한 자금 없음'} · 지급 의무 {f.halt.obligations ? manwon(f.halt.obligations) : '없음'}</dd></div>
          <div><dt>반환 대상 금액</dt><dd><b className="num">{manwon(f.halt.refundTotal)}</b> {f.halt.fullRefund ? '(예치금 전액)' : '(잔액 비례)'}</dd></div>
          <div><dt>반환 진행</dt><dd>{manwon(f.refunded)} 반환 완료 {f.refunded >= f.halt.refundTotal ? '— 전액 완료' : '— 처리 중'}</dd></div></dl>
        <p className="note">{f.halt.note} 이 사업의 예치금은 다른 부지로 자동 이동하지 않습니다.</p></Sheet>}
      <Sheet no="01" label="모집 현황" title={`총 모집 목표 ${manwon(f.target)}`}>
        <BudgetBreakdown budget={f.breakdown} />
        <p className="note mono">{f.breakdown.formula}</p>
        <div className="raise"><div className="raise-bar"><i style={{ '--w': `${Math.min(100, (f.raised / f.target) * 100)}%` }} /></div>
          <div className="raise-nums"><span>현재 모집액<b className="num">{manwon(f.raised)}</b></span><span>남은 금액<b className="num">{manwon(f.remaining)}</b></span><span>참여 회원<b className="num">{f.members}명</b></span></div></div>
        {f.positions?.length > 0 && <details className="ed-live-positions"><summary>참여자별 확정 예치 · {f.members}명</summary>
          <ul>{f.positions.map(p => <li key={p.nickname}><span>{p.nickname}{p.me ? ' (나)' : ''}</span><b>{p.amount.toLocaleString('ko-KR')} KRWT</b><small>{pct(p.share)}</small></li>)}</ul>
        </details>}
        <dl className="defs">
          <div><dt>개인 최소 참여금</dt><dd>{min ? manwon(min) : <b className="need">미정</b>}</dd></div>
          <div><dt>모집 기한</dt><dd>{f.round?.terms?.deadline ? fmtDate(f.round.terms.deadline) : f.terms?.deadline ? fmtDate(f.terms.deadline) : <b className="need">미정</b>}</dd></div>
          <div><dt>모집 상태</dt><dd>{open ? ({ initial: f.terms?.simulation ? '모의 예치 모집 중' : '최초 모집 중', top_up: '변경된 목표의 부족분 모집 중', additional: `추가 모집 중 — ${f.round.terms.purpose || ''} (신규 참여 단가 ${f.round.terms.unitPrice})` })[f.round.kind] : f.rounds.length ? '모집 마감' : '모집 전'}</dd></div>
          <div><dt>사업별 에스크로</dt><dd className="mono sm">{f.escrow?.initialized ? <>{f.escrow.vault.slice(0, 10)}…{f.escrow.vault.slice(-6)} · 온체인 잔액 <b>{f.vault?.toLocaleString('ko-KR')} KRWT</b></> : <span className="need">{f.chainError || '금고 개설 전'}</span>}</dd></div>
        </dl>
        {me?.role === 'admin' && open && !f.escrow?.initialized && <button className="btn sm" disabled={opening || network?.state === 'needs_sol'} onClick={async () => {
          setOpening(true);
          try { await act(() => post('/api/ventures/' + v.id + '/escrow', {}), '사업 금고를 확인했습니다'); await Promise.all([reload(),refreshReceipts(),refreshNetwork()]); }
          finally { setOpening(false); }
        }}>{opening ? '금고 확인 중…' : '사업 금고 개설'}</button>}
        {!open && !f.rounds.length && <p className="note warn">{v.status === 'shelved' ? '지금은 투자 의향을 받는 단계이며 예치 모집은 아직 열리지 않았습니다. 위 금액은 AI가 계산한 계획 예산입니다.'
          : v.plan?.review?.overall === 'revise' ? '시범 판매·사전 예약으로 손익분기 결제 수를 확인한 뒤 예치 모집을 엽니다. 지금은 아래에서 투자 의향을 받습니다.' : '최소 참여금과 모집 기한이 아직 정해지지 않아 예치를 받지 않습니다. 정해지지 않은 조건을 확정된 것처럼 표시하지 않습니다.'}</p>}
        {me?.role === 'admin' && !f.rounds.length && <div className="admin-box"><b>운영자: 모집 조건 정하기</b><label>최소 참여금(원)<input value={terms.min} onChange={(e) => setTerms({ ...terms, min: e.target.value })} /></label><label>모집 기간(일)<input value={terms.days} onChange={(e) => setTerms({ ...terms, days: e.target.value })} /></label>
          <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/funding/open`, { minContribution: Number(terms.min), deadline: new Date(Date.now() + Number(terms.days) * 86400e3).toISOString() }), '모집을 열었습니다').then(reload)}>모집 개시</button></div>}
      </Sheet>
      <Sheet no="02" label={f.terms?.simulation ? '모의 투자하기' : '참여하기'}>
        {!me ? <AuthBox /> : !me.wallet ? <WalletBox /> : (
          <><WalletBox network={network} onFunded={() => { refreshNetwork(); reload(); }} />
            {open && <div className="deposit"><label>{f.terms?.simulation ? '모의 예치 금액 (테스트 KRWT)' : '예치 금액(원)'}<input inputMode="numeric" value={amount} onChange={(e) => setAmount(commas(e.target.value))} placeholder={min ? `${min.toLocaleString('ko-KR')} 이상` : ''} /></label>
              <div className="chip-row">{[min, 1_000_000, 5_000_000, f.remaining].filter((x, i, a) => x && a.indexOf(x) === i && x <= f.remaining).map((x) => <button key={x} className="chip" onClick={() => setAmount(commas(x))}>{x === f.remaining ? '남은 금액 전부' : manwon(x)}</button>)}</div>
              {extraUnits > 0 && <p className="note">예치 후 내 예상 참여 비율 {pct(((f.mine?.units || 0) + extraUnits) / (totalUnits + extraUnits))} (현재 참여자 기준). 의결권은 회원당 한 표입니다.</p>}
              {externalWallet && <p className="note wallet-net"><Icon n="warn" s={13} />{wallet.walletName(me.wallet.kind)}의 네트워크를 <b>Solana Devnet</b>으로 바꾼 뒤 서명하세요. 메인넷 상태로 서명하면 지갑이 거래를 미리 실행하다 실패합니다.</p>}
              <button className="btn accent wide" disabled={!!step || !(extraUnits > 0) || network?.state === 'needs_sol'} onClick={deposit}>{step ? `${step} 중…` : '이 사업에 예치'}</button>
              <p className="hint">예치금은 이 사업의 에스크로에만 들어가며 다른 사업과 섞이지 않습니다. 현장 확인에서 핵심 전제가 틀리면 미집행 예치금은 전액 반환됩니다.</p></div>}
          </>)}
      </Sheet>
      {interest}
      {f.mine && (f.mine.deposits.length > 0) && <Sheet no="03" label="내 참여" title={f.mine.amount ? `${manwon(f.mine.amount)} · 참여 비율 ${pct(f.mine.share)}` : '확인된 예치 없음'}>
        <ul className="rows">{f.mine.deposits.map((d) => <li key={d.id}><St s={d.status} /><b className="num">{manwon(d.amount)}</b><span className="mono">{fmtTime(d.created_at)} · 사업계획 v{d.plan_version}</span>{d.error && <em className="neg">{d.error}</em>}</li>)}</ul>
        {f.mine.payouts.length > 0 && <><h5>환급·정산 내역</h5><ul className="rows">{f.mine.payouts.map((p) => <li key={p.id}><St s={p.status} /><Tag>{KIND[p.kind]}</Tag><b className="num">{manwon(p.amount)}</b><span className="mono">{fmtTime(p.paid_at || p.created_at)}</span>{p.basis?.reason && <em>{p.basis.reason}</em>}</li>)}</ul></>}
        <p className="note">의결에 참여할 수 있는 항목: 부지 확정, 사업 방향, 인테리어, 예산 변경, 채용 조건, 광고, 추가 모집, 유지·매각·종료. ‘커뮤니티’ 탭에서 투표합니다.</p>
      </Sheet>}
      {f.changes.filter((c) => c.status === 'consent_open').map((c) => { const mine = c.consents.find((k) => k.member_id === me?.id);
        return <Sheet key={c.id} no="!" label="사업 조건 변경 — 재동의" className="alert"><p className="prose">{c.reason}</p>
          <div className="calc-changes"><span><em>모집 목표</em><b className="num">{manwon(c.before.target)}</b><i>→</i><b className="num to">{manwon(c.after.target)}</b></span><span><em>설립비</em><b className="num">{manwon(c.before.setup)}</b><i>→</i><b className="num to">{manwon(c.after.setup)}</b></span></div>
          <p className="note">기한 {fmtTime(c.deadline)} · 동의 {c.consents.filter((k) => k.decision === 'agree').length} · 철회 {c.consents.filter((k) => k.decision === 'withdraw').length} · 미응답 {c.consents.filter((k) => k.decision === 'pending').length}. 철회하면 예치금 전액이 지갑으로 돌아오고 모집액 집계에서 빠집니다.</p>
          {mine?.decision === 'pending' && <div className="cta-row"><button className="btn accent" onClick={() => act(() => post(`/api/consents/${c.id}`, { decision: 'agree' }), '변경된 조건에 동의했습니다').then(reload)}>변경에 동의</button><button className="btn" onClick={() => act(() => post(`/api/consents/${c.id}`, { decision: 'withdraw' })).then((r) => {
            const paid = r?.payouts?.every((p) => p.status === 'paid');
            if (r) toast(paid ? '예치금을 철회하고 지갑으로 돌려받았습니다' : '철회를 접수했습니다. 지갑 반환은 체인 확인이 끝나면 자동으로 다시 시도합니다');
            reload(); refreshMe(); })}>철회하고 돌려받기</button></div>}
          {mine && mine.decision !== 'pending' && <p className="note">내 결정: {mine.decision === 'agree' ? '동의' : '철회'}</p>}</Sheet>; })}
      {f.opening && <Sheet no="04" label="개업 정산 — 초과 자본 반환"><dl className="defs">
        <div><dt>실제 설립비</dt><dd className="num">{manwon(f.opening.actualSetup)} <em>(계획 {manwon(f.opening.planned.setup)})</em></dd></div><div><dt>이미 지급한 비용</dt><dd className="num">{manwon(f.opening.paidTotal)}</dd></div>
        <div><dt>확정 미지급 비용</dt><dd className="num">{manwon(f.opening.unpaidCommitted)}</dd></div><div><dt>필요한 초기 운영자금</dt><dd className="num">{manwon(f.opening.opexStillNeeded)}</dd></div>
        <div><dt>반환한 초과 자본</dt><dd><b className="num">{manwon(f.opening.surplus)}</b></dd></div></dl><p className="note mono">{f.opening.formula}</p><p className="note">이 반환은 영업 수익이 아니라 자본 반환입니다. 반환 후에도 참여자 사이의 비율은 그대로입니다.</p></Sheet>}
      {sp?.spends.length > 0 && <Sheet no="05" label="자금 집행 내역" title={`집행 ${manwon(f.spent)} · 집행 대기 ${sp.spends.filter((s) => s.status === 'conditions_pending').length}건`}>
        <ul className="spends">{sp.spends.map((s) => <li key={s.id} className={s.status}><header><St s={s.status} /><b>{s.title}</b><em className="num">{manwon(s.amount)}</em></header>
          <p className="mono">{s.budgetCode === 'reserve' ? <ReserveHelp budget={f.breakdown} /> : s.budgetLabel} · 수취 {s.payeeName}{s.payeeWallet ? ` (${s.payeeWallet.slice(0, 6)}…)` : ' — 지갑 미승인'}</p>
          <ul className="conds">{s.conditions.map((c, i) => <li key={i} className={c.met ? 'met' : ''}><Icon n={c.met ? 'check' : 'warn'} s={12} />{c.label}{c.detail && <small>{c.detail}</small>}</li>)}</ul>
          {s.explorer && <a className="link" href={s.explorer} target="_blank" rel="noreferrer">체인 기록 <Icon n="ext" s={11} /></a>}{s.error && <p className="neg">{s.error}</p>}</li>)}</ul>
        <p className="note">AI의 설명만으로 돈을 보내지 않습니다. 승인 예산·승인된 수취인·현장 확인·의결·검수 조건이 모두 기록으로 확인된 지출만 집행됩니다.</p>
        {me?.role === 'admin' && <PayeeForm vid={v.id} />}</Sheet>}
      {replay}
      <VaultProgram />
      {receiptError && <p role="alert">거래 목록을 불러오지 못했습니다. <button className="link" onClick={refreshReceipts}>다시 조회</button></p>}
      {tx && <Sheet label="이 사업의 Solana 거래 영수증">{tx.txs.length ? <ul className="rows txs">{tx.txs.slice(0, 30).map((t) => <li key={t.signature}>
        <St s={t.status === 'ledger_reset' ? '원장 초기화 전' : t.status} />
        <Tag>{({ contract_award:'낙찰 계약 등록', escrow_open:'금고 개설', deposit: '예치', spend: '지출', revenue_in: '매출 정산용 테스트 KRWT 발행', restore: '로컬 잔액 복구', liability: '채무 지급', asset_proceeds: '처분 대금 반영용 테스트 KRWT 발행', ...KIND })[t.kind] || t.kind}</Tag>
        {!['contract_award','escrow_open'].includes(t.kind) && <b className="num">{t.amount?.toLocaleString('ko-KR')} KRWT</b>}
        {t.slot != null && <small>슬롯 {t.slot.toLocaleString('ko-KR')}</small>}
        {t.explorer ? <a className="link" href={t.explorer} target="_blank" rel="noreferrer">Devnet 거래 보기 <Icon n="ext" s={12} /></a> : <span title={t.signature} className="mono">{t.signature.slice(0, 14)}…</span>}
        {t.verifiable && <SolanaReceipt ventureId={v.id} transfer={t}/>}
      </li>)}</ul> : <p className="note">이 사업의 예치·환급 거래가 확인되면 여기에 영수증이 표시됩니다.</p>}</Sheet>}
      {networkSheet}
    </>
  );
}
// 참여 탭 첫 로딩: 실제 화면과 같은 자리에 카드 모양을 먼저 그린다
function InvestLoading() {
  return <div className="invest-loading" role="status" aria-live="polite">
    <div className="il-card"><i className="il-line w40" /><i className="il-line w70 tall" /><i className="il-bar" /><div className="il-row"><i /><i /><i /></div></div>
    <div className="il-card"><i className="il-line w30" /><i className="il-line w90" /><i className="il-btn" /></div>
    <p className="il-cap"><span className="il-dot" />사업 금고와 모집 현황을 불러오는 중</p>
  </div>;
}
function PayeeForm({ vid }) {
  const [p, setP] = useState({ name: '', wallet: '', role: 'landlord' });
  return <div className="admin-box"><b>운영자: 수취인 지갑 승인</b><label>이름<input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label><label>지갑 주소<input value={p.wallet} onChange={(e) => setP({ ...p, wallet: e.target.value })} /></label>
    <label>구분<select value={p.role} onChange={(e) => setP({ ...p, role: e.target.value })}><option value="landlord">임대인</option><option value="vendor">시공 업체</option><option value="supplier">공급업체</option><option value="media">광고 매체</option></select></label>
    <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${vid}/payees`, p), '수취인을 승인했습니다')}>승인</button></div>;
}

// ── 커뮤니티 ────────────────────────────────────────────────────────────────
function ProposalCard({ p, reload }) {
  const [c, setC] = useState('');
  const voting = p.status === 'voting'; const max = Math.max(1, ...Object.values(p.tally.counts));
  return (
    <li className={'prop ' + p.status}>
      <header><Tag tone={voting ? 'accent' : ''}>{voting ? '투표 중' : ({ passed: '가결', rejected: '부결', no_quorum: '정족수 미달' })[p.status]}</Tag><span className="mono">{p.kindLabel} · 제안 {p.author}</span></header>
      <h5>{p.title}</h5><p className="prose pre">{p.body}</p>
      <ul className="opts">{p.options.map((o) => <li key={o.id} className={(p.myVote === o.id ? 'mine ' : '') + (p.result?.chosen?.id === o.id ? 'won' : '')}>
        <button disabled={!voting} onClick={() => act(() => post(`/api/proposals/${p.id}/vote`, { optionId: o.id }), '투표했습니다').then(reload)}>
          <b>{o.label}</b>{o.detail && <span>{o.detail}</span>}<em>{o.cost ? (p.kind==='vendor_select'?'시공 견적 '+o.cost.toLocaleString('ko-KR')+'원':`예상 비용 ${manwon(o.cost)}`) : '비용 없음'}{o.impact ? ` · ${o.impact}` : ''}</em>
          <i className="vote-bar" style={{ '--w': `${(p.tally.counts[o.id] / max) * 100}%` }} /><strong className="num">{p.tally.counts[o.id]}표</strong>
        </button>{p.kind==='vendor_select' && o.id!=='reopen' && <a className="bid-file" target="_blank" rel="noreferrer" href={'/?venture='+encodeURIComponent(p.ventureId)+'&tab=bids#bid-'+encodeURIComponent(o.id)}>이 업체의 견적·IR 자료 보기</a>}</li>)}</ul>
      <p className="note mono">{p.rule.basis} · {p.rule.text} · 투표 {p.tally.voted}/{p.tally.eligible}명 · 마감 {fmtTime(p.closesAt)}{p.myVote ? ' · 내 선택 완료(변경 가능)' : ''}</p>
      {p.execution && <p className={'exec ' + p.execution.status}><b>실행 {p.execution.status === 'done' ? '완료' : '실패'}</b>{p.execution.summary || p.execution.error}</p>}
      <ul className="cmts">{p.comments.map((x) => <li key={x.id}><b>{x.author}</b>{x.body}<time className="mono">{fmtTime(x.createdAt)}</time></li>)}</ul>
      <form className="cmt-in" onSubmit={(e) => { e.preventDefault(); if (c.trim()) act(() => post(`/api/ventures/${p.ventureId}/posts`, { body: c, proposalId: p.id })).then(() => { setC(''); reload(); }); }}><input value={c} onChange={(e) => setC(e.target.value)} placeholder="의견 남기기" /><button className="btn sm">등록</button></form>
    </li>
  );
}
function Community({ v }) {
  const me = useStore((s) => s.me);
  const [d, reload, error] = useData(`/api/ventures/${v.id}/community`, ['gov', 'funding']);
  const [body, setBody] = useState('');
  if (error) return <div className="pad"><p className="empty">{error.status === 401 ? '경영 커뮤니티는 이 사업에 참여한 회원만 볼 수 있습니다. 로그인해 주세요.' : error.status === 403 ? '경영 커뮤니티는 이 사업에 예치가 확인된 참여자만 들어올 수 있습니다. 공개 질문은 ‘IR·질문’ 탭을 이용해 주세요.' : error.message}</p>{!me && <AuthBox />}</div>;
  if (!d) return <Skeleton />;
  const K = { proposal: '안건', decision: '결정', execution: '실행', system: '알림', work: 'AI 보고', report: 'AI 보고', spend: '집행', halt: '중단', change: '변경', milestone: '진행', settlement: '정산', funding: '모집', post: '의견', comment: '댓글' };
  return (
    <>
      <Sheet no="01" label="의결 안건" title={`투표 중 ${d.proposals.filter((p) => p.status === 'voting').length} · 결정 ${d.proposals.filter((p) => p.status !== 'voting').length}`} right={<span className="mono src">의결권 {d.voters}명 · 1인 1표</span>}>
        {d.proposals.length === 0 && <p className="empty">아직 안건이 없습니다. AI가 제안을 올리면 여기에서 토론하고 투표합니다.</p>}
        <ul className="props">{d.proposals.map((p) => <ProposalCard key={p.id} p={p} reload={reload} />)}</ul>
        <p className="note">흐름: AI의 제안 → 참여자의 토론 → 투표 → 결정 → 실행 진행 → 결과 보고. 경영 의결은 회원당 한 표이고, 수익과 자본 반환은 경제적 참여 비율로 계산합니다.</p>
      </Sheet>
      <Sheet no="02" label="진행 보고와 의견">
        <form className="cmt-in big" onSubmit={(e) => { e.preventDefault(); if (body.trim()) act(() => post(`/api/ventures/${v.id}/posts`, { body })).then(() => { setBody(''); reload(); }); }}><input value={body} onChange={(e) => setBody(e.target.value)} placeholder="참여자에게 의견 남기기" /><button className="btn sm">등록</button></form>
        <ul className="feed">{d.feed.filter((x) => x.kind !== 'comment').map((x) => <li key={x.id} className={x.kind}><span className="mono">{K[x.kind] || x.kind}</span><p><b>{x.author}</b>{x.body}</p><time className="mono">{fmtTime(x.createdAt)}</time></li>)}</ul>
      </Sheet>
    </>
  );
}

// ── 진행 ────────────────────────────────────────────────────────────────────
const STAGE_IDX = { researching: 0, shelved: 0, ir_open: 0, funding: 1, field_check: 2, construction: 4, operating: 7, halted: 2, closed: 7 };
function FieldForm({ w, reload }) {
  const [r, setR] = useState({ exists: null, vacant: null, leasable: null, feasible: null, areaM2: '', floor: '', monthlyRent: '', deposit: '', condition: '' });
  const [photos, setPhotos] = useState([]); const [notes, setNotes] = useState('');
  const answered = [r.exists, r.vacant, r.leasable, r.feasible].every((v) => typeof v === 'boolean');
  const yn = (k, label) => <div role="group" aria-label={label} className="yn"><span>{label}</span><div className="seg-ctl sm">{[true, false].map((v) =>
    <button key={String(v)} type="button" aria-pressed={r[k] === v} className={r[k] === v ? 'on' : ''} onClick={() => setR({ ...r, [k]: v })}>{v ? '예' : '아니오'}</button>)}</div></div>;
  const num = (k, label) => <label>{label}<input type="number" step={k === 'areaM2' ? 'any' : 1} value={r[k]} onChange={(e) => setR({ ...r, [k]: e.target.value })} /></label>;
  const value = (k) => r[k] === '' ? undefined : Number(r[k]);
  const submit = () => act(() => post(`/api/work/${w.id}/field-check`, { results: { ...r, areaM2: value('areaM2'), floor: value('floor'), monthlyRent: value('monthlyRent'), deposit: value('deposit') }, photos, takenAt: new Date().toISOString(), notes }), '현장 확인을 제출했습니다').then(reload);
  return <div className="role-form"><b>현장 담당 입력</b>{yn('exists', '상가가 실제로 존재한다')}{yn('vacant', '현재 비어 있거나 사용 가능하다')}{yn('leasable', '계약 가능한 상태다')}{yn('feasible', '필요한 설비·공사가 가능하다')}
    <div className="grid2">{num('areaM2', '전용면적(㎡)')}{num('floor', '층')}{num('monthlyRent', '월 임대료(원)')}{num('deposit', '보증금(원)')}</div>
    <label>시설 상태<input value={r.condition} onChange={(e) => setR({ ...r, condition: e.target.value })} /></label><label>메모<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    <Photos value={photos} onChange={setPhotos} /><button className="btn accent wide" disabled={!answered || !photos.length} onClick={submit}>확인 결과 제출</button><p className="hint">네 항목에 답하고 현장 사진을 한 장 이상 올려 주세요. 하나라도 ‘아니오’면 사업을 중지하고 미집행 예치금의 환급 절차를 시작합니다.</p></div>;
}
function Progress({ v }) {
  const [d, reload, loadError] = useData(`/api/ventures/${v.id}/progress`, ['work', 'gov', 'funding']);
  const me = useStore((s) => s.me); const [rep, setRep] = useState({}); const [photos, setPhotos] = useState([]);
  if (!d) return loadError ? <LoadFailed what="진행 상황" error={loadError} retry={reload} /> : <Skeleton />;
  const roles = d.access.roles; const is = (r) => d.access.admin || roles.includes(r);
  const cur = STAGE_IDX[v.status] ?? 0;
  const fcWork = d.work.find((w) => w.kind === 'field_check'); const fcRep = d.reports.find((r) => r.kind === 'field_check');
  const con = d.work.filter((w) => w.kind === 'construction'); const pre = d.work.filter((w) => w.kind === 'pre_opening');
  const quotes = d.reports.filter((r) => r.kind === 'quote');
  const days = {}; for (const r of d.reports.filter((x) => ['progress', 'change', 'inspection_result', 'inspection_request'].includes(x.kind))) (days[(r.takenAt || r.createdAt).slice(0, 10)] ||= []).push(r);
  const lastReport = d.reports.filter((x) => x.kind === 'progress')[0];
  return (
    <>
      <Sheet no="01" label="사업 진행 단계"><ol className="stages">{PROCESS_STEPS.map((s, i) => <li key={s.key} className={i < cur ? 'done' : i === cur ? 'cur' : ''}><span className="mono">{String(i + 1).padStart(2, '0')}</span><b>{s.label}</b></li>)}</ol>
        {d.staff.length > 0 && <p className="note">담당: {d.staff.map((s) => `${({ field: '현장 담당', vendor: '업체', manager: '매니저', recruiter: '채용 담당', staff: '직원' })[s.role]} ${s.nickname}`).join(' · ')}</p>}</Sheet>
      <Sheet no="02" label="현장 확인" title={!d.fieldCheck ? '모집 완료 후 배정' : ({ assigned: '현장 담당자 확인 중', passed: '현장 확인 통과', failed: '핵심 전제 불일치 — 사업 중단' })[d.fieldCheck.status]}>
        {!d.fieldCheck && <p className="empty">모집이 끝나면 AI가 현장 담당자에게 확인 업무를 배정합니다. 확인 전에는 자금을 집행하지 않습니다.</p>}
        {fcWork && <ul className="checks">{d.fieldItems.map((it) => { const val = fcRep?.data?.[it.key === 'area' ? 'areaM2' : it.key === 'terms' ? 'monthlyRent' : it.key]; return <li key={it.key} className={val === false ? 'bad' : val != null ? 'ok' : ''}><Icon n={val === false ? 'close' : val != null ? 'check' : 'warn'} s={13} />{it.label}<b>{val === true ? '예' : val === false ? '아니오' : val != null ? (it.key === 'terms' ? manwon(val) : `${val}㎡`) : '확인 전'}</b></li>; })}</ul>}
        {fcRep && <><p className="note">{fcRep.author} · {fmtTime(fcRep.takenAt)} — {fcRep.body}</p><Thumbs photos={fcRep.photos} /></>}
        {fcWork?.status !== 'done' && fcWork && is('field') && <FieldForm w={fcWork} reload={reload} />}
      </Sheet>
      {(con.length > 0 || v.status === 'construction') && <Sheet no="03" label="공사" title={d.construction?.completedAt ? '공사 완료 — 공동 창업 준비 완료' : con.length ? `공정 ${con.filter((w) => w.result?.inspection === 'passed').length}/${con.length} 검수 통과` : 'AI가 공사 일정을 작성하는 중'}>
        {d.construction?.vendor && <p className="note">시공: {d.construction.vendor.company} · 계약 {manwon(d.construction.contractTotal)} (기획 견적 {manwon(d.construction.quoteTotal)})</p>}
        <ol className="phases">{con.map((w) => <li key={w.id} className={w.result?.inspection === 'passed' ? 'done' : w.status}>
          <header><b>{w.title}</b><span className="mono">예정 {fmtDate(w.dueAt)}</span><Tag>{w.result?.inspection === 'passed' ? '검수 통과' : w.status === 'inspection' ? '검수 대기' : w.result?.inspection === 'failed' ? '보완 요청' : w.status === 'in_progress' ? '시공 중' : '시공 예정'}</Tag></header><p>{w.detail}</p>
          {is('vendor') && w.result?.inspection !== 'passed' && <div className="row-actions"><button className="btn sm" onClick={() => setRep({ id: w.id })}>진행 보고</button><button className="btn sm" onClick={() => act(() => post(`/api/work/${w.id}/inspection-request`, {}), '검수를 요청했습니다').then(reload)}>검수 요청</button></div>}
          {(is('field') || is('manager')) && w.status === 'inspection' && <div className="row-actions"><button className="btn sm accent" onClick={() => act(() => post(`/api/work/${w.id}/inspection`, { passed: true, note: '검수 통과' }), '검수 통과 — 조건이 맞는 대금이 지급됩니다').then(reload)}>검수 통과</button><button className="btn sm" onClick={() => act(() => post(`/api/work/${w.id}/inspection`, { passed: false, note: '보완 필요' })).then(reload)}>보완 요청</button></div>}
          {rep.id === w.id && <div className="role-form"><label>작업 내용<input value={rep.body || ''} onChange={(e) => setRep({ ...rep, body: e.target.value })} /></label><div className="grid2"><label>비용 변동(원)<input value={rep.costDelta || ''} onChange={(e) => setRep({ ...rep, costDelta: e.target.value })} /></label><label>일정 변동(일)<input value={rep.daysDelta || ''} onChange={(e) => setRep({ ...rep, daysDelta: e.target.value })} /></label></div><Photos value={photos} onChange={setPhotos} />
            <button className="btn sm accent" onClick={() => act(() => post(`/api/work/${w.id}/report`, { body: rep.body, photos, takenAt: new Date().toISOString(), costDelta: Number(rep.costDelta) || 0, daysDelta: Number(rep.daysDelta) || 0, kind: Number(rep.costDelta) || Number(rep.daysDelta) ? 'change' : 'progress' }), '보고를 올렸습니다').then(() => { setRep({}); setPhotos([]); reload(); })}>보고 올리기</button></div>}
        </li>)}</ol>
        {Object.keys(days).length > 0 && <><h5>하루 단위 진행 기록</h5>{Object.entries(days).map(([day, list]) => <details key={day} className="day"><summary><b className="mono">{day}</b> 보고 {list.length}건 · 사진 {list.reduce((s, r) => s + r.photos.length, 0)}장</summary>{list.map((r) => <div key={r.id} className="day-item"><p><Tag>{({ progress: '진행', change: '변경', inspection_request: '검수 요청', inspection_result: '검수 결과' })[r.kind]}</Tag> <b>{r.data?.phase || con.find((w) => w.id === r.workItemId)?.title}</b> — {r.body} <span className="mono">{r.author} · 촬영·보고 {fmtTime(r.takenAt)}</span></p><Thumbs photos={r.photos} /></div>)}</details>)}
          <p className="note">최신 보고 시점: {lastReport ? fmtTime(lastReport.takenAt) : '아직 진행 보고 없음'}. 새 사진이 없는 날은 이 시점의 기록이 최신입니다.</p></>}
        {quotes.length > 0 && <><h5>업체 견적</h5><ul className="rows">{quotes.map((r) => <li key={r.id}><b>{r.data.company}</b><b className="num">{manwon(r.data.amount)}</b><span>{r.data.days}일 · {r.body}</span></li>)}</ul></>}
        <button className="btn sm" onClick={()=>set({tab:'bids'})}>시공 입찰 열기</button>
        {d.access.insider && quotes.length > 0 && !d.construction?.vendor && <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/vendor-proposal`, {}), '업체 선정 안건을 올렸습니다')}>견적 비교 안건 올리기</button>}
      </Sheet>}
      {d.readiness && <Sheet no="04" label="개업 준비 상태"><ul className="ready">{d.readiness.map((r) => <li key={r.key} className={r.ok ? 'ok' : ''}><Icon n={r.ok ? 'check' : 'warn'} s={14} /><b>{r.label}</b><span>{r.detail}</span></li>)}</ul>
        {pre.length > 0 && <ul className="rows">{pre.map((w) => <li key={w.id}><St s={w.status === 'done' ? 'paid' : 'pending'} /><span>{w.title}</span>{is('manager') && w.status !== 'done' && <button className="link" onClick={() => act(() => post(`/api/work/${w.id}/done`, {})).then(reload)}>완료 처리</button>}</li>)}</ul>}
        {is('manager') && v.status === 'construction' && <button className="btn accent wide" onClick={() => act(() => post(`/api/ventures/${v.id}/open`, {}), '개업 처리와 개업 정산을 실행했습니다').then(reload)}>개업 처리 · 개업 정산 실행</button>}</Sheet>}
      {(d.hiring.length > 0 || ['construction', 'operating'].includes(v.status)) && <Hiring v={v} d={d} reload={reload} is={is} />}
      {(d.campaigns.length > 0 || ['construction', 'operating'].includes(v.status)) && <Ads v={v} d={d} reload={reload} is={is} />}
    </>
  );
}
function Hiring({ v, d, reload, is }) {
  const [val, setVal] = useState({}); const [ap, setAp] = useState({});
  return <Sheet no="05" label="직원·매니저 채용" title={d.hiring.length ? `직무 ${d.hiring.length}개` : '채용 계획 전'}>
    {!d.hiring.length && d.access.insider && <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/hiring/plan`, {}), 'AI가 채용 계획을 작성했습니다').then(reload)}><Icon n="spark" s={13} />AI에게 채용 계획 맡기기</button>}
    {d.hiring.map((h) => <div key={h.id} className="hire">
      <header><b>{h.role}</b><span className="mono">{h.plan.count}명 · {h.plan.hours}</span><Tag>{({ planning: '조건 의견 수렴', posting: '공고 중', closed: '채용 완료' })[h.status]}</Tag></header>
      <p className="prose">{(h.plan.duties || []).join(' · ')}</p>
      <div className="kpi-row three"><div><span>AI 급여안</span><b className="num">{manwon(h.plan.wage_monthly)}</b></div><div><span>의견 평균</span><b className="num">{h.wageOpinions.avg ? manwon(h.wageOpinions.avg) : '—'}</b></div><div><span>확정 급여</span><b className="num">{h.plan.wage_final ? manwon(h.plan.wage_final) : '미정'}</b></div></div>
      {h.wageOpinions.buckets.length > 0 && <div className="hist">{h.wageOpinions.buckets.map((b) => <span key={b.from} title={`${manwon(b.from)}~`} style={{ '--h': `${(b.n / Math.max(...h.wageOpinions.buckets.map((x) => x.n))) * 100}%` }}><i /><em className="mono">{Math.round(b.from / 10000)}</em></span>)}</div>}
      {h.status === 'planning' && d.access.participant && <div className="cmt-in"><input placeholder="적정 월 급여(원)" value={val[h.id] || ''} onChange={(e) => setVal({ ...val, [h.id]: e.target.value })} /><button className="btn sm" onClick={() => act(() => post(`/api/hiring/${h.id}/wage-opinion`, { value: Number(val[h.id]) }), '의견을 남겼습니다').then(reload)}>급여 의견</button><button className="btn sm" onClick={() => act(() => post(`/api/hiring/${h.id}/propose-terms`, {}), '채용 조건 안건을 올렸습니다')}>조건 안건 올리기</button></div>}
      {h.posting && <details><summary>채용 공고 {h.posting.external ? '' : '(샌드박스 게시 — 외부 채용 서비스 미연결)'}</summary><p className="prose pre">{h.posting.text}</p><p className="note">{h.posting.note}</p></details>}
      <details><summary>지원자 비교 기준 · 면접 질문</summary><ul className="feat">{[...(h.plan.criteria || []), ...(h.plan.interview_questions || [])].map((x) => <li key={x}>{x}</li>)}</ul></details>
      {d.applicants.filter((a) => a.hiringId === h.id).map((a) => <div key={a.id} className={'applicant ' + a.status}><header><b>{a.profile.alias}</b><Tag>{({ applied: '지원', interviewed: '면접 완료', hired: '채용' })[a.status]}</Tag><span className="mono">희망 {manwon(a.profile.desiredWage)}</span></header>
        <p>{a.profile.experience} · {(a.profile.skills || []).join(', ')}{a.interview ? ` · 면접 ${a.interview.score}점 — ${a.interview.summary}` : ''} · 참여자 평가 {a.rating.a ? `${a.rating.a.toFixed(1)}점(${a.rating.n}명)` : '없음'}</p>
        {a.private && <p className="private mono">채용 담당 전용: {a.private.name} · {a.private.phone}</p>}
        {a.questions.length > 0 && <ul className="feat">{a.questions.map((x, i) => <li key={i}>{x.nickname}의 질문 제안: {x.body}</li>)}</ul>}
        {d.access.participant && a.status !== 'hired' && <div className="row-actions">{[1, 2, 3, 4, 5].map((n) => <button key={n} className="chip" onClick={() => act(() => post(`/api/applicants/${a.id}/opinion`, { kind: 'rating', value: n }), '평가했습니다').then(reload)}>{n}점</button>)}</div>}
        {is('recruiter') && a.status === 'applied' && <button className="btn sm" onClick={() => { const score = Number(prompt('면접 점수(0~100)')); const summary = prompt('면접 요약'); if (score) act(() => post(`/api/applicants/${a.id}/interview`, { score, summary })).then(reload); }}>면접 결과 입력</button>}</div>)}
      {is('recruiter') && h.status === 'posting' && <div className="role-form"><b>채용 담당: 지원자 등록</b><div className="grid2"><label>표시 이름<input value={ap.alias || ''} onChange={(e) => setAp({ ...ap, alias: e.target.value })} /></label><label>희망 급여<input value={ap.desiredWage || ''} onChange={(e) => setAp({ ...ap, desiredWage: e.target.value })} /></label></div><label>경력<input value={ap.experience || ''} onChange={(e) => setAp({ ...ap, experience: e.target.value })} /></label><div className="grid2"><label>실명(비공개)<input value={ap.name || ''} onChange={(e) => setAp({ ...ap, name: e.target.value })} /></label><label>연락처(비공개)<input value={ap.phone || ''} onChange={(e) => setAp({ ...ap, phone: e.target.value })} /></label></div><label>회원 별명(채용 시 담당자로 연결)<input value={ap.memberNickname || ''} onChange={(e) => setAp({ ...ap, memberNickname: e.target.value })} /></label>
        <button className="btn sm accent" onClick={() => act(() => post(`/api/hiring/${h.id}/applicants`, { profile: { alias: ap.alias, experience: ap.experience, skills: [], desiredWage: Number(ap.desiredWage), summary: '' }, priv: { name: ap.name, phone: ap.phone, memberNickname: ap.memberNickname } }), '지원자를 등록했습니다').then(() => { setAp({}); reload(); })}>등록</button></div>}
      {d.access.insider && h.status === 'posting' && d.applicants.some((a) => a.hiringId === h.id && a.status === 'interviewed') && <button className="btn sm" onClick={() => act(() => post(`/api/hiring/${h.id}/propose-hire`, {}), '채용 후보 안건을 올렸습니다')}>채용 후보 안건 올리기</button>}
    </div>)}
  </Sheet>;
}
function Ads({ v, d, reload, is }) {
  const next = { approved: 'running', running: 'ended' };
  return <Sheet no="06" label="광고" title={d.campaigns.length ? `광고안 ${d.campaigns.length}개` : '광고안 작성 전'}>
    {d.access.insider && <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/ads/plan`, { phase: v.status === 'operating' ? '운영 중' : '개업' }), 'AI가 광고안을 만들고 투표에 올렸습니다').then(reload)}><Icon n="spark" s={13} />AI에게 광고안 맡기기</button>}
    {d.campaigns.map((c) => <div key={c.id} className={'ad ' + c.status}>
      <header><b>{c.plan.name}</b><Tag tone={c.status === 'running' ? 'accent' : ''}>{d.adStatus[c.status]}</Tag><span className="num">{manwon(c.plan.budget)}</span></header>
      <ol className="ad-steps">{Object.entries(d.adStatus).map(([k, l]) => <li key={k} className={Object.keys(d.adStatus).indexOf(k) <= Object.keys(d.adStatus).indexOf(c.status) ? 'on' : ''}>{l}</li>)}</ol>
      <p className="ad-copy">“{c.plan.copy}”</p>
      <dl className="defs"><div><dt>목적</dt><dd>{c.plan.objective}</dd></div><div><dt>대상</dt><dd>{c.plan.target} · {c.plan.area}</dd></div><div><dt>채널·기간</dt><dd>{(c.plan.channels || []).join(', ')} · {c.plan.period_days}일</dd></div><div><dt>행사</dt><dd>{c.plan.promo}</dd></div><div><dt>이미지</dt><dd>{c.plan.visual}</dd></div><div><dt>성과 확인</dt><dd>{c.plan.kpi} — {c.plan.measure}</dd></div></dl>
      {c.changes.length > 0 && <ul className="feat">{c.changes.map((x, i) => <li key={i} className={x.major ? 'neg' : ''}>{fmtTime(x.at)} {x.by} 변경{x.afterApproval ? '(승인 후)' : ''}: {x.diffs.map((y) => `${y.field} ${JSON.stringify(y.from)} → ${JSON.stringify(y.to)}`).join(', ')}</li>)}</ul>}
      {c.results && <div className="verify ok"><h5>성과 보고</h5><p>{c.results.analysis.summary}</p><p className="mono">입력 자료: {JSON.stringify(c.results.input)} · 집행 {manwon(c.spent)}</p><ul className="feat">{(c.results.analysis.next || []).map((x) => <li key={x}>다음 제안: {x}</li>)}</ul></div>}
      {is('manager') && next[c.status] && <button className="btn sm" onClick={() => act(() => post(`/api/campaigns/${c.id}/status`, { status: next[c.status] }), `${d.adStatus[next[c.status]]} 단계로 바꿨습니다`).then(reload)}>{d.adStatus[next[c.status]]}(으)로</button>}
      {is('manager') && c.status === 'ended' && <button className="btn sm accent" onClick={() => { const reach = Number(prompt('도달 수')); const coupons = Number(prompt('쿠폰 사용 수')); act(() => post(`/api/campaigns/${c.id}/report`, { reach, couponsRedeemed: coupons }), '성과를 보고했습니다').then(reload); }}>성과 자료 입력</button>}
    </div>)}
  </Sheet>;
}

// ── 운영 ────────────────────────────────────────────────────────────────────
function Operations({ v }) {
  const [d, reload, loadError] = useData(`/api/ventures/${v.id}/operations`, ['ops', 'funding', 'gov']);
  const [range, setRange] = useState('daily'); const [lines, setLines] = useState({}); const [bill, setBill] = useState({ kind: 'utility' }); const [xf, setXf] = useState({});
  const pendingSale = useRef(null);
  const [orderingSku, setOrderingSku] = useState(null);
  const [savingSale, setSavingSale] = useState(false);
  async function saveSales() {
    if (pendingSale.current?.busy) return;
    const items = Object.entries(lines).filter(([, value]) => value.trim() && Number(value) !== 0)
      .map(([sku, value]) => ({ sku, qty: Number(value) }));
    if (!items.length || items.some(({ qty }) => !Number.isSafeInteger(qty) || qty < 1)) { toast('판매 수량은 1 이상의 정수로 입력하세요.', 'error'); return; }
    const basket = JSON.stringify(items);
    if (pendingSale.current?.basket !== basket) pendingSale.current = { basket, requestId: crypto.getRandomValues(new Uint32Array(4)).join('-') };
    const sale = pendingSale.current;
    sale.busy = true; setSavingSale(true);
    try {
      await post(`/api/ventures/${v.id}/sales`, { lines: items, requestId: sale.requestId });
      pendingSale.current = null; setLines({}); toast('판매를 기록했습니다(미입금 매출)'); await reload();
    } catch (e) { toast(e.message, 'error'); }
    finally { sale.busy = false; setSavingSale(false); }
  }
  if (!d) return loadError ? <LoadFailed what="운영 정보" error={loadError} retry={reload} /> : <Skeleton />;
  const is = (r) => d.access.admin || d.access.roles.includes(r);
  if (!d.opened) return <div className="pad"><p className="empty">아직 개업 전입니다. 개업하면 매출·비용·재고·운영 보고와 정산 내역이 매일 갱신됩니다.</p></div>;
  const rows = range === 'daily' ? d.daily.map((x) => ({ k: x.date, revenue: x.revenue, cost: x.cogs + x.rent + x.wage + x.utility + x.ad + x.other, profit: x.profit })) : d[range].map((x) => ({ k: x.period, revenue: x.revenue, cost: x.cogs + x.opex, profit: x.profit }));
  const maxR = Math.max(1, ...rows.map((r) => r.revenue));
  const unsettled = d.daily.filter((x) => x.revenue > 0);
  return (
    <>
      <Sheet no="01" label="손익과 현금" title="회계상 손익과 실제 쓸 수 있는 현금은 다릅니다">
        <div className="kpi-row"><div><span>누적 매출</span><b className="num">{manwon(d.totals.revenue)}</b></div><div><span>회계상 손익</span><b className={'num ' + (d.totals.profit < 0 ? 'neg' : '')}>{manwon(d.totals.profit)}</b></div><div><span>에스크로 현금</span><b className="num">{manwon(d.cash.vault)}</b></div><div><span>분배 가능</span><b className="num">{manwon(d.distributable?.amount ?? 0)}</b></div></div>
        <dl className="defs"><div><dt>미입금 매출</dt><dd className="num">{manwon(d.cash.receivable)} <em>— 입금 확인 전에는 분배하지 않습니다</em></dd></div><div><dt>미지급 비용</dt><dd className="num">{manwon(d.cash.payable + d.cash.committed)}</dd></div><div><dt>남은 초기 운영자금</dt><dd className="num">{manwon(d.cash.opexBudgetLeft)}</dd></div>
          {d.distributable && <div><dt>운영 여유자금</dt><dd className="num">{manwon(d.distributable.float)} <em>({d.distributable.policy.floatDays}일치 고정비)</em></dd></div>}</dl>
        {d.distributable && <p className="note mono">{d.distributable.formula}</p>}
        {is('manager') && <div className="row-actions"><button className="btn sm" disabled={!(d.distributable?.amount > 0)} onClick={() => act(() => post(`/api/ventures/${v.id}/distribute`, {}), '분배를 실행했습니다').then(reload)}>분배 실행</button><button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/close-day`, {}), 'AI가 일일 운영 보고를 작성했습니다').then(reload)}>오늘 마감 · AI 보고</button></div>}
      </Sheet>
      {d.mine && <Sheet no="02" label="내 정산" title={`참여 비율 ${pct(d.mine.share)}`}>
        <div className="kpi-row three"><div><span>내 분배 대상</span><b className="num">{manwon(d.mine.accrued)}</b></div><div><span>지급 대기</span><b className="num">{manwon(d.mine.pending)}</b></div><div><span>지급 완료(수익)</span><b className="num">{manwon(d.mine.byKind.distribution)}</b></div></div>
        <p className="note">초과 자본 반환 {manwon(d.mine.byKind.surplus_return)}은 영업 수익과 따로 표시합니다.</p>
        <ul className="rows">{d.mine.paid.map((p) => <li key={p.id}><St s={p.status} /><Tag>{KIND[p.kind]}</Tag><b className="num">{manwon(p.amount)}</b><span className="mono">{fmtTime(p.paid_at)}</span></li>)}</ul></Sheet>}
      <Sheet no="03" label="매출·비용" right={<div className="seg-ctl sm">{[['daily', '일'], ['weekly', '주'], ['monthly', '월']].map(([k, l]) => <button key={k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>)}</div>}>
        <table className="acct"><thead><tr><th>기간</th><th>매출</th><th /><th>비용</th><th>손익</th></tr></thead><tbody>{rows.map((r) => <tr key={r.k}><td className="mono">{r.k}</td><td className="num">{manwon(r.revenue)}</td><td><i className="mini" style={{ '--w': `${(r.revenue / maxR) * 100}%` }} /></td><td className="num">{manwon(r.cost)}</td><td className={'num ' + (r.profit < 0 ? 'neg' : '')}>{manwon(r.profit)}</td></tr>)}</tbody></table>
        {d.daily[0] && <p className="note">최근 일자 비용 구성: 원가 {manwon(d.daily[0].cogs)} · 임대료 {manwon(d.daily[0].rent)} · 인건비 {manwon(d.daily[0].wage)} · 관리비 {manwon(d.daily[0].utility)} · 광고 {manwon(d.daily[0].ad)} · 기타 {manwon(d.daily[0].other)}</p>}
      </Sheet>
      <Sheet no="04" label="상품별 판매와 재고"><table className="acct"><thead><tr><th>품목</th><th>판매</th><th>매출</th><th>재고</th></tr></thead><tbody>{d.inventory.map((i) => { const s = d.bySku.find((x) => x.sku === i.sku); return <tr key={i.sku} className={i.low ? 'low' : ''}><td>{i.name}</td><td className="num">{s?.qty || 0}</td><td className="num">{manwon(s?.amount || 0)}</td><td className="num">{i.qty}{i.low && <em> 부족</em>}</td></tr>; })}</tbody></table>
        {is('manager') && d.inventory.filter(i => i.low).map(i =>
          <button key={i.sku} className="btn sm" disabled={i.orderPending || orderingSku !== null} onClick={async () => {
            setOrderingSku(i.sku);
            try {
              await act(() => post(`/api/ventures/${v.id}/stock-orders`, { sku: i.sku, updatedAt: i.updated_at }), '발주를 등록했습니다');
              await reload();
            } finally { setOrderingSku(null); }
          }}>
            {i.name} {i.reorder_qty}개 {i.orderPending ? '발주됨' : orderingSku === i.sku ? '등록 중' : '발주'} · {(i.reorder_qty * i.unit_cost).toLocaleString()}원
          </button>)}
      </Sheet>
      <Sheet no="05" label="AI 일일 운영 보고">{d.reports.length === 0 && <p className="empty">아직 마감한 날이 없습니다.</p>}
        {d.reports.map((r) => <details key={r.date} className="day" open={r === d.reports[0]}><summary><b className="mono">{r.date}</b> {r.headline}</summary><dl className="defs"><div><dt>매출</dt><dd>{r.sales}</dd></div><div><dt>비용</dt><dd>{r.costs}</dd></div><div><dt>재고</dt><dd>{r.inventory}</dd></div><div><dt>직원·시설</dt><dd>{r.issues}</dd></div><div><dt>다음 할 일</dt><dd><ul className="feat">{(r.next || []).map((x) => <li key={x}>{x}</li>)}</ul></dd></div></dl></details>)}</Sheet>
      {is('manager') && <Sheet no="06" label="매니저 입력">
        <div className="role-form"><b>오늘 판매 입력</b><div className="grid2">{d.inventory.map((i) => <label key={i.sku}>{i.name} <em className="mono">재고 {i.qty}</em><input disabled={savingSale} inputMode="numeric" value={lines[i.sku] || ''} onChange={(e) => setLines({ ...lines, [i.sku]: e.target.value })} /></label>)}</div>
          <button className="btn sm accent" disabled={savingSale} onClick={saveSales}>{savingSale ? '판매 저장 중' : '판매 기록'}</button></div>
        <div className="role-form"><b>비용 청구서</b><div className="grid2"><label>종류<select value={bill.kind} onChange={(e) => setBill({ ...bill, kind: e.target.value })}><option value="rent">임대료</option><option value="wage">인건비</option><option value="utility">관리비·공과금</option><option value="restock">재고 매입</option><option value="other">기타</option></select></label><label>금액(원)<input value={bill.amount || ''} onChange={(e) => setBill({ ...bill, amount: e.target.value })} /></label></div><label>내용<input value={bill.memo || ''} onChange={(e) => setBill({ ...bill, memo: e.target.value })} /></label><div className="grid2"><label>수취인<input value={bill.payeeName || ''} onChange={(e) => setBill({ ...bill, payeeName: e.target.value })} /></label><label>수취 지갑<input value={bill.payeeWallet || ''} onChange={(e) => setBill({ ...bill, payeeWallet: e.target.value })} /></label></div>
          <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/bills`, { ...bill, amount: Number(bill.amount) })).then((r) => { if (r) toast(r.routine ? '승인된 운영 범위 안의 지출로 등록했습니다' : '운영 범위를 넘어 의결 안건을 올렸습니다'); reload(); })}>청구서 등록</button></div>
      </Sheet>}
      {d.access.insider && <Sheet no="07" label="자금·사업 방향">
        <div className="role-form"><b>추가 자금이 필요할 때</b><div className="grid2"><label>필요 금액(원)<input value={xf.amount || ''} onChange={(e) => setXf({ ...xf, amount: e.target.value })} /></label><label>목적<input value={xf.purpose || ''} onChange={(e) => setXf({ ...xf, purpose: e.target.value })} /></label></div>
          <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/extra-funding`, { amount: Number(xf.amount), purpose: xf.purpose }), 'AI가 추가 모집안을 작성해 안건으로 올렸습니다')}>AI에게 추가 모집안 맡기기</button><p className="hint">신규 참여자를 받기 전에 기존 참여자가 조건과 비율 변화를 보고 의결합니다.</p></div>
        <button className="btn sm" onClick={() => act(() => post(`/api/ventures/${v.id}/exit-options`, {}), 'AI가 개선·매각·종료 대안을 분석해 안건으로 올렸습니다')}><Icon n="spark" s={13} />AI에게 개선·매각·종료 대안 분석 맡기기</button>
        {d.exit?.decision && <p className="note">결정된 방향: {d.exit.decision.title} ({fmtDate(d.exit.decision.at)})</p>}
        {d.exit?.liquidation && <div className="verify ok"><h5>종료 정산</h5><p>자산 처분 {manwon(d.exit.liquidation.assetProceeds)} · 채무 지급 {manwon(d.exit.liquidation.liabilitiesPaid.reduce((s, x) => s + x.amount, 0))} · 잔여 {manwon(d.exit.liquidation.residual)}을 참여 비율대로 반환</p></div>}
      </Sheet>}
    </>
  );
}

export const extraTabs = [
  { key: 'invest', label: '참여', Component: Invest },
  { key: 'bids', label: '시공 입찰', Component: InteriorBids },
  { key: 'community', label: '커뮤니티', Component: Community },
  { key: 'progress', label: '진행', Component: Progress },
  { key: 'ops', label: '운영', Component: Operations },
];
