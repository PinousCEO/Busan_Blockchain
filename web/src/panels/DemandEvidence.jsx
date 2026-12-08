import { useEffect, useState } from 'react';
import { api, post } from '../api.js';
import { useStore } from '../store.js';

export default function DemandEvidence({v,alt}) {
  const member=useStore(s=>s.me?.id);
  return <PlanEvidence key={JSON.stringify([v.id,v.planVersion,alt.id,member])} v={v} alt={alt}/>;
}

function PlanEvidence({v,alt}) {
  const path='/api/ventures/'+v.id+'/demand-evidence';
  const [data,setData]=useState(null),[error,setError]=useState(''),[version,refresh]=useState(0),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    const query = new URLSearchParams({ alternative: alt.id, planVersion: String(v.planVersion) });
    api(path+'?'+query).then(d=>{if(active){setData(d);setError('');}},e=>{if(active){setData(null);setError(e.message);}});
    return ()=>{active=false;};
  },[path,alt.id,v.planVersion,version]);
  async function submit(e) {
    e.preventDefault();const form=e.currentTarget,values=Object.fromEntries(new FormData(form));
    setBusy(true);
    try {
      await post(path,{...values,planVersion:v.planVersion,alternativeId:alt.id,tradingDays:Number(values.tradingDays),
        orders:Number(values.orders),cancellations:Number(values.cancellations),share:Number(values.percent)/100});
      form.reset();refresh(x=>x+1);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <div className="interior-bids"><h5>유료 주문 근거</h5>
    <p className="note">계획은 하루 {alt.assumptions.dailyVisitors}건, 손익분기는 {alt.calc.bepDailyVisitors ?? '계산 대기'}건입니다.</p>
    {data && !data.sources.length && <p className="note">이 계획에 연결된 결제 관측 자료가 없습니다.</p>}
    {data?.sources.map(s=><details key={s.id}><summary>{s.type==='pilot'?'이 매장 시범 판매':'비교 매장'} · 하루 {s.daily.toLocaleString('ko-KR',{maximumFractionDigits:2})}건</summary>
      <p>{s.start} ~ {s.end} · 순결제 {s.net}건 ÷ 영업 {s.tradingDays}일 × 적용률 {Math.round(s.share*100)}%</p>
      {s.type==='comparable' && <p>유료 주문 {s.orders}건 · 전액 취소 {s.cancellations}건 · 기록 {s.author}</p>}
      <p>{s.comparison}</p><a className="link" href={s.sourceUrl} target="_blank" rel="noreferrer">관측 자료 열기</a></details>)}
    {error && <p role="alert" className="bid-error">{error}</p>}
    {data?.canEdit && <details><summary>비교 매장 결제 자료 등록</summary><form className="bid-form" onSubmit={submit}>
      <div className="bid-pair"><label>관측 시작일<input name="start" type="date" required /></label><label>종료일<input name="end" type="date" required /></label></div>
      {[['tradingDays','실제 영업일',1],['orders','유료 주문 건수',0],['cancellations','전액 취소 건수',0],['percent','이 매장에 적용할 비율 (%)',0.01]].map(([key,label,min])=><label key={key}>{label}<input name={key} type="number" required min={min} max={key==='percent'?100:undefined} step={key==='percent'?'0.01':'1'} /></label>)}
      <label>결제 집계 원문 주소<input name="sourceUrl" type="url" required /></label>
      <label>입지·가격·영업 시간 차이와 적용률 근거<textarea name="comparison" maxLength="1500" required /></label>
      <button className="btn sm" disabled={busy}>결제 근거 등록</button></form></details>}</div>;
}
