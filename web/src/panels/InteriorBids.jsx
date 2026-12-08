import { useCallback, useEffect, useRef, useState } from 'react';
import { api, post } from '../api.js';
import { set, useStore } from '../store.js';
import { Sheet, Tag, Skeleton } from '../ui.jsx';
import './interior-bids.css';

const money = n => Number(n).toLocaleString('ko-KR') + '원';
const fileLimit = 12 * 1024 * 1024;

function OfferForm({ v, alt, concept, me, onSubmitted }) {
  const [type, setType] = useState('base');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const errorRef = useRef(null);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget, data = new FormData(form);
    for (const key of ['deck','portfolio','design']) {
      const files = data.getAll(key).filter(file => file?.size);
      if (key === 'portfolio' && files.length > 4) { setMessage('시공 포트폴리오는 4개까지 올릴 수 있습니다.'); return; }
      if (files.some(file => file.size > fileLimit)) { setMessage('파일 한 개의 최대 크기는 12MB입니다.'); return; }
      if (!files.length) data.delete(key);
    }
    data.set('type',type); data.set('alternativeId',alt.id); data.set('conceptId',concept.id);
    data.set('planVersion',String(v.planVersion));
    if (me.wallet?.address) data.set('wallet',me.wallet.address);
    setBusy(true); setMessage('');
    try {
      const { id } = await api('/api/ventures/'+v.id+'/quotes',{method:'POST',form:data});
      form.reset(); setType('base'); onSubmitted(id);
    } catch(e) { setMessage(e.message); requestAnimationFrame(()=>errorRef.current?.focus()); }
    finally { setBusy(false); }
  }
  return <form className="bid-form" onSubmit={submit}>
    <fieldset><legend>제안 방식</legend><div className="bid-modes">
      {['base','alternative'].map(k=><label key={k}><input type="radio" name="mode" checked={type===k} onChange={()=>setType(k)} />{k==='base'?'AI 가안대로 시공':'다른 설계 제안'}</label>)}
    </div></fieldset>
    <label>업체명<input name="company" autoComplete="organization" required maxLength="80" /></label>
    {type==='alternative' && <label>대안 설계명<input name="title" required maxLength="120" /></label>}
    <div className="bid-pair"><label>총 견적 (원)<input name="amount" type="number" min="1" max="1000000000000" step="1" required /></label>
    <label>공사 기간 (일)<input name="days" type="number" min="1" max="3650" step="1" required /></label></div>
    <label>{type==='base'?'포함 공사·제외 항목':'가안에서 바꾸는 부분과 공사 범위'}<textarea name="scope" rows="3" maxLength="6000" required /></label>
    <label>업체 IR 덱 (선택)<input type="file" name="deck" accept=".pdf,.pptx" /><small>PDF, PPTX · 최대 12MB</small></label>
    <label>시공 포트폴리오 (선택)<input type="file" name="portfolio" accept=".pdf,.pptx,image/jpeg,image/png,image/webp" multiple /><small>이전에 수행한 공사 사진·사례집 · 최대 4개, 각 12MB</small></label>
    <label>업체 포트폴리오 링크 (선택)<input type="url" name="portfolioUrl" placeholder="https://" maxLength="2048" /></label>
    <label>이번 입찰의 설계 이미지 (선택)<input type="file" name="design" accept="image/jpeg,image/png,image/webp" /><small>JPG, PNG, WebP · 최대 12MB</small></label>
    <p className="note">견적과 첨부 자료는 이 사업에 공개됩니다.{!me.wallet && ' 제출 후 업체 선정 전까지 내 계정에 수취 지갑을 연결하세요.'}</p>
    {message && <p role="alert" tabIndex="-1" ref={errorRef} className="bid-error">{message}</p>}
    <button className="btn accent wide" disabled={busy}>{busy?'제출 중…':'입찰 제출'}</button>
  </form>;
}

export default function InteriorBids({v}) {
  const me=useStore(s=>s.me), selected=useStore(s=>s.selectedAltId), selectedConcept=useStore(s=>s.selectedConceptId);
  const events=useStore(s=>[s.ev?.work,s.ev?.gov,s.ev?.venture].join('/'));
  const [board,setBoard]=useState(null), [error,setError]=useState(''), [notice,setNotice]=useState(''), [busy,setBusy]=useState(false);
  const [newBid,setNewBid]=useState(''), formRef=useRef(null), seq=useRef(0);
  const alt=v.plan.alternatives.find(a=>a.id===(selected || v.active.alternativeId)) || v.plan.alternatives[0];
  const concept=alt?.concepts?.find(c=>c.id===(selectedConcept || (alt.id===v.active.alternativeId && v.active.conceptId) || alt.conceptId)) || alt?.concepts?.[0];
  const path='/api/ventures/'+v.id;
  const refresh=useCallback(async()=>{
    const n=++seq.current;
    try {const b=await api(path+'/bids'); if (n===seq.current) {setBoard(b);setError('');}}
    catch(e){if (n===seq.current) setError(e.message);}
  },[path,me?.id]);
  useEffect(()=>{refresh(); return ()=>{seq.current++;};},[refresh,events]);
  useEffect(()=>{
    if (!board || !location.hash.startsWith('#bid-')) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({block:'start'});
  },[board]);
  const startBid=()=>{ if (!me) { set({acct:'login'}); return; } formRef.current?.scrollIntoView({block:'start'}); formRef.current?.querySelector('[name=company]')?.focus({preventScroll:true}); };
  const action=async(fn,msg)=>{ if(busy)return;setBusy(true);try{await fn();setNotice(msg);await refresh();}catch(e){setError(e.message);}finally{setBusy(false);}};

  if (!board) return error?<p role="alert">{error} <button className="btn sm" onClick={refresh}>다시 열기</button></p>:<Skeleton />;
  const openView=(aid,cid)=>set({stage:{type:'space',mode:'concept',altId:aid,conceptId:cid},selectedAltId:aid,selectedConceptId:cid});
  return <div className="interior-bids">
    <Sheet label="시공 입찰" title={board.awarded?'시공 계약':board.vote?'업체 선정 의결':board.open?'시공 제안 받는 중':'입찰 접수 마감'}>
      {board.awarded ? <div><p><strong>{board.awarded.company}</strong>{board.awarded.title && ' · '+board.awarded.title}</p>
        <p>{money(board.awarded.amount)}{board.awarded.days ? ' · 공사 '+board.awarded.days+'일' : ''}{board.awarded.dueAt && ' · 완료 예정 '+new Date(board.awarded.dueAt).toLocaleDateString('ko-KR')}</p>
        {board.awarded.id && <button className="link" onClick={()=>document.getElementById('bid-'+board.awarded.id)?.scrollIntoView({block:'start'})}>선정된 견적·제안서 보기</button>}
        <button className="btn sm" onClick={()=>set({tab:'invest'})}>Solana 금고·지급 영수증 보기</button></div> :
        <p className="note">{board.vote?'제안서와 견적을 비교하고 커뮤니티에서 투표하세요.':board.open?'AI 가안에 견적을 내거나 자체 설계를 제안하세요. 업체가 직접 올린 IR과 시공 포트폴리오가 견적에 함께 표시됩니다.':'마감된 입찰의 견적과 업체 제출 자료를 열람할 수 있습니다.'}</p>}
      {board.open && alt && concept && <button className="btn accent" onClick={startBid}>{me?'우리 업체 견적·자료 제출':'로그인하고 입찰하기'}</button>}
      {alt && concept && <div className="bid-reference"><label>기준 사업안<select value={alt.id} onChange={e=>set({selectedAltId:e.target.value,selectedConceptId:null})}>{v.plan.alternatives.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>AI 인테리어 가안<select value={concept.id} onChange={e=>set({selectedConceptId:e.target.value})}>{alt.concepts.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
        <div><b>기획 견적 {money(concept.interior)}</b><button className="btn sm" onClick={()=>openView(alt.id,concept.id)}>가안 3D 보기</button></div></div>}
      {alt && <button className="link" onClick={()=>set({tab:'space',selectedAltId:alt.id,selectedConceptId:concept?.id})}>공간 사진과 전후 비교 보기</button>}
    </Sheet>
    <Sheet label="업체 제안" title={'접수한 입찰 '+board.offers.length+'건'}>
      {notice && <p role="status" className="note">{notice}</p>}{error && <p role="alert" className="bid-error">{error}</p>}
      {!board.offers.length && <p className="note">아직 접수된 입찰이 없습니다. 업체가 제출하면 견적과 포트폴리오가 여기에 표시됩니다.</p>}
      {board.offers.some(b=>b.example) && <p className="note bid-example-note">‘예시’ 견적은 AI 가안의 공종별 견적을 바탕으로 만든 시연용 견적입니다. 실제 업체가 제출한 견적과 함께 비교할 수 있고, 업체 선정·지급 대상은 아닙니다.</p>}
      <ul className="bid-list">{board.offers.map(b=><li key={b.id} id={'bid-'+b.id} className={newBid===b.id?'bid-new':''}>
        <header><Tag>{board.awarded?.id===b.id?'선정':b.type==='alternative'?'업체 대안':'가안 시공'}</Tag><b>{b.company}</b>{b.example && <span className="bid-example" title="AI 가안의 공종별 견적을 바탕으로 만든 시연용 견적입니다. 업체 선정·지급 대상이 아닙니다.">예시</span>}</header>
        {b.createdAt && <time className="bid-date" dateTime={b.createdAt}>제출 {new Date(b.createdAt).toLocaleDateString('ko-KR')}</time>}
        <h4>{b.title || b.reference?.name || '업체 견적'}</h4>
        <div className="bid-numbers"><strong>{money(b.amount)}</strong><span>{b.days?'공사 '+b.days+'일':'공사 기간 미기재'}</span></div>
        {b.reference && <p className="note">기준 {b.reference.name} · 계획 v{b.reference.planVersion} · 기획 견적 {money(b.reference.estimate)}</p>}
        <p className="bid-scope">{b.scope}</p>
        {(b.files.length > 0 || b.portfolioUrl) && <div className="bid-materials"><strong>{b.company} 제출 자료</strong>
          {b.files.map(file => {
            const image = file.mime.startsWith('image/');
            const label = {deck:'업체 IR', portfolio:'시공 포트폴리오', design:'이번 입찰 설계'}[file.kind];
            const href = file.url + (image || file.mime === 'application/pdf' ? '?view=1' : '');
            return <a key={file.id || file.url} className="bid-file" href={href} target="_blank" rel="noreferrer">
              {image && <img className="bid-design-thumb" src={href} loading="lazy" alt={file.name} />}
              {label} · {file.name}
            </a>;
          })}
          {b.portfolioUrl && <a className="bid-file" href={b.portfolioUrl} target="_blank" rel="noreferrer">업체 포트폴리오 사이트 열기</a>}
        </div>}
        {b.own && !b.eligible && board.open && <button className="btn sm" type="button" disabled={busy} onClick={()=>me.wallet?
          action(()=>post(path+'/bids/'+b.id+'/confirm',{wallet:me.wallet.address}),'현재 가안과 수취 지갑을 확인했습니다.'):set({acct:'me',meTab:'wallet'})}>{me?.wallet?'이 견적의 기준 가안·지갑 재확인':'수취 지갑 연결'}</button>}
      </li>)}</ul>
      {board.canPropose && <button className="btn accent" disabled={busy} onClick={()=>action(()=>post(path+'/vendor-proposal',{}),'업체 선정 투표를 열었습니다.')}>업체 선정 투표 열기</button>}
      {board.vote && <button className="btn" onClick={()=>set({tab:'community'})}>커뮤니티에서 안건 보기</button>}
    </Sheet>
    {board.open && alt && concept && me && <div ref={formRef} className="bid-entry-form"><Sheet label="사업자 입찰" title="우리 업체의 견적과 제출 자료"><OfferForm key={[v.id,alt.id,concept.id].join('/')} v={v} alt={alt} concept={concept} me={me} onSubmitted={id=>{
      setNewBid(id);setNotice('입찰을 접수했습니다.');refresh().then(()=>requestAnimationFrame(()=>document.getElementById('bid-'+id)?.scrollIntoView({block:'nearest'})));
    }}/></Sheet></div>}
  </div>;
}
