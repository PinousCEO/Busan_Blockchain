// 공개 사업에서 열람할 수 있는 사업계획과 해당 사업자가 제출한 입찰 자료를 묶는다.
import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';

const base=new URL(process.env.JUDGE_SOURCE || 'http://127.0.0.1:8787');
const read=async (route,body)=>{
  const response=await fetch(new URL(route,base),{method:body?'POST':'GET',headers:body?{'content-type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined, signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error('공개 자료 조회 실패 '+route+' ('+response.status+')');
  return response.json();
};
const publicList=(await read('/api/ventures')).filter(x=>!x.isTest && !['researching','shelved'].includes(x.status) && x.irVersion>0);
const id=process.argv[2] || publicList[0]?.id;
if (!/^v_[a-zA-Z0-9_-]+$/.test(id || '') || !publicList.some(v=>v.id===id)) throw Error('IR을 공개한 사업을 선택하세요.');
const prefix='/api/ventures/'+id;
const [v,irResult,proof,board,ledger]=await Promise.all([read(prefix),read(prefix+'/ir'),read(prefix+'/escrow-demo'),read(prefix+'/bids'),read(prefix+'/chain')]);
const alt=v.plan.alternatives.find(x=>x.id===v.active.alternativeId);
const photo=await read(prefix+'/photo-comparison',{alternative_id:alt.id,concept_id:v.active.conceptId});
const files=new Map(), esc=x=>String(x??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
const won=n=>Number(n).toLocaleString('ko-KR')+'원';
const image=async publicPath=>{
  if (!/^\/space-examples\/[a-z0-9-]+\.webp$/.test(publicPath||'')) return null;
  const filename=path.basename(publicPath);
  files.set(filename,await fs.readFile(path.resolve('web/public/space-examples',filename)));
  return filename;
};
const pics=photo.available && photo.example ? await Promise.all([photo.before_url,photo.after_url,photo.model_preview?.before_url,photo.model_preview?.after_url].map(image)):[];
const model=pics.length===4 && pics.every(Boolean);
const record=proof.record, isPublic=record?.cluster==='devnet';
const receipt=t=>isPublic?'<a rel="noreferrer" target="_blank" href="https://explorer.solana.com/tx/'+encodeURIComponent(t.signature)+'?cluster=devnet">Explorer 영수증</a>':'슬롯 '+esc(t.slot);
const trs=(record?.transfers || []).map(t=>'<tr><td>참여자 '+(t.participant+1)+'</td><td>'+(t.kind==='deposit'?'예치':'환급')+'</td><td>'+t.amount.toLocaleString('ko-KR')+'</td><td>'+t.vaultAfter.toLocaleString('ko-KR')+'</td><td>'+receipt(t)+'</td></tr>').join('');
const ir=irResult.ir;
if (!ir || irResult.withheld) throw Error('이 사업에 공개된 IR을 확인하세요.');
const marketSources = (ir.slides?.counter?.counter?.sources || []).flatMap(source => {
  const url = URL.parse(source?.url);
  if (!source?.title || !url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return [];
  return ['<a rel="noreferrer" href="'+esc(url.href)+'">'+esc(source.title)+'</a>'];
});
const deck = (ir.scenes || []).map(scene => {
  const speech = scene.beats.map(b => '<p>'+esc(b.text || b.speech || b.narration)+'</p>').join('');
  const sources = scene.chapter === 'counter' && marketSources.length ? '<p>'+marketSources.join(' · ')+'</p>' : '';
  return '<details><summary>'+esc(scene.title)+'</summary>'+speech+sources+'</details>';
}).join('');
const dest=path.resolve('data','gen','judge',id);
const offers = [];
for (const offer of board.offers.filter((o) => !o.example)) { // 시연용 예시 견적은 '업체가 제출한 입찰'에 넣지 않는다
  const links = [];
  for (const file of offer.files) {
    if (!/^rp_[a-zA-Z0-9_-]+$/.test(offer.id) || !/^bf_[a-zA-Z0-9_-]+$/.test(file.id) ||
        file.url !== prefix+'/bids/'+offer.id+'/files/'+file.id) throw Error('입찰 첨부의 사업 또는 업체가 일치하지 않습니다.');
    const ext = path.extname(file.name).toLowerCase();
    if (!['.pdf','.pptx','.jpg','.png','.webp'].includes(ext)) throw Error('첨부 파일 형식을 확인하세요.');
    const r = await fetch(new URL(file.url,base),{redirect:'error', signal:AbortSignal.timeout(20000)});
    if (!r.ok) throw Error('입찰 첨부를 읽을 수 없습니다. '+file.name);
    const name = 'attachments/'+offer.id+'/'+file.id+ext;
    files.set(name,Buffer.from(await r.arrayBuffer()));
    links.push('<li><a href="'+name+'">'+esc({deck:'업체 IR',portfolio:'시공 포트폴리오',design:'제안 설계'}[file.kind])+' · '+esc(file.name)+'</a></li>');
  }
  if (offer.portfolioUrl && new URL(offer.portfolioUrl).protocol === 'https:') links.push('<li><a rel="noreferrer" href="'+esc(offer.portfolioUrl)+'">업체 포트폴리오 사이트</a></li>');
  offers.push('<article><h3>'+esc(offer.company)+(offer.title?' · '+esc(offer.title):'')+'</h3><p>'+won(offer.amount)+(offer.days?' · 공사 '+esc(offer.days)+'일':'')+'</p><p>'+esc(offer.scope)+'</p><ul>'+links.join('')+'</ul></article>');
}
const kindNames={escrow_open:'금고 개설',contract_award:'낙찰 계약 등록',deposit:'예치',spend:'대금 지급',revenue_in:'매출 정산용 테스트 KRWT 발행',asset_proceeds:'처분 대금 반영용 테스트 KRWT 발행',refund:'환급',distribution:'분배',withdrawal:'철회 반환'};
const liveRows=ledger.txs.filter(t=>t.status==='confirmed').map(t=>{
  const explorer=t.explorer && t.cluster==='devnet'?' <a href="https://explorer.solana.com/tx/'+encodeURIComponent(t.signature)+'?cluster=devnet">Explorer</a>':'';
  return '<li>'+esc(kindNames[t.kind] || t.kind)+' · '+esc(t.cluster)+' · 슬롯 '+esc(t.slot)+(t.amount?' · '+esc(t.amount.toLocaleString('ko-KR'))+' KRWT':'')+explorer+'<br><code>'+esc(t.signature)+'</code></li>';
});
let contract='';
if(ledger.contract){
  const response=await fetch(new URL(prefix+'/chain/contract.json',base),{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok) throw Error('낙찰 계약 원문을 읽을 수 없습니다.');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(createHash('sha256').update(bytes).digest('hex')!==ledger.contract.hash) throw Error('계약 원문의 해시가 다릅니다.');
  const terms=JSON.parse(bytes);
  for (const file of terms.files) {
    const saved=files.get('attachments/'+terms.bidId+'/'+file.id+path.extname(file.name).toLowerCase());
    if (!saved || createHash('sha256').update(saved).digest('hex')!==file.sha256) throw Error('선정 업체의 첨부와 계약 원문이 다릅니다.');
  }
  files.set('awarded-contract.json',bytes);
  contract='<p>'+esc(ledger.contract.company)+' · '+won(ledger.contract.amount)+' · '+(ledger.contract.receipt?.status==='confirmed'?'금고 지갑 서명 기록됨':'원장 등록 대기')+'</p><a href="awarded-contract.json">낙찰 계약과 첨부 해시</a>';
}
const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(v.name)+' · 부산 트윈</title>'+
'<style>*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f7f6f2;color:#222520;font:16px/1.65 system-ui,sans-serif;word-break:keep-all}main{max-width:820px;margin:auto;padding:28px 20px 72px}h1{font-size:clamp(28px,5vw,42px);line-height:1.17}h2{font-size:22px}section{padding:18px 0 26px;border-top:1px solid #c9c8be}nav{display:flex;gap:18px;flex-wrap:wrap;margin:16px 0 38px}a{color:#285843}summary,button{cursor:pointer}summary{padding:8px 0;font-weight:600}button{padding:9px 15px;border:1px solid #656c63;background:#fff;border-radius:8px}figure{margin:12px 0}.compare{position:relative;aspect-ratio:3/2;background:#dedfd7}.compare img{position:absolute;width:100%;height:100%;object-fit:contain}.after{clip-path:inset(0 0 0 var(--split,50%))}.compare:after{content:"";position:absolute;inset:0 auto 0 var(--split,50%);width:2px;background:white}input[type=range]{width:100%;accent-color:#286348}.table{overflow:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:left;padding:8px;border-bottom:1px solid #d3d8cf}small{color:#51584e}code{overflow-wrap:anywhere}dt{font-weight:600}dd{margin:0 0 8px}</style></head><body><main>'+
'<small>부산 트윈 · 사업 열람본</small><h1>'+esc(v.name)+'</h1><p>'+esc(v.sigungu)+' '+esc(v.listing.adong)+' · 계획 v'+v.planVersion+' · 공개 IR v'+(ir?.version||'—')+'</p><nav><a href="#plan">사업과 수요</a><a href="#space">공간 가안</a><a href="#bids">시공 입찰</a><a href="#vault">사업 금고</a><a href="#ir">공개 IR</a></nav>'+
'<section id="plan"><h2>사업과 수요</h2><h3>'+esc(alt.name)+'</h3><p>1건 '+won(alt.assumptions.ticket)+' · 하루 '+alt.assumptions.dailyVisitors+'건 가정 · 손익분기 '+alt.calc.bepDailyVisitors+'건</p><p>'+
(v.plan.review?.volumeObservation?'심사에 사용한 관측 규모는 하루 '+esc(v.plan.review.volumeObservation.daily)+'건입니다.':'현재 공개 심사에는 유료 주문 원자료와 대조한 하루 결제 수가 없습니다.')+
'</p></section><section id="space"><h2>공간 가안</h2><p>'+esc(alt.concepts.find(c=>c.id===v.active.conceptId)?.name)+'</p>'+
(model?'<p>같은 배치를 기준으로 만든 예시 공간입니다.</p><button id="photo">전후 이미지</button> <button id="model">3D 배치 조감도</button><figure><div class="compare"><img id="before" src="'+pics[0]+'" alt="변경 전"><img id="after" class="after" src="'+pics[1]+'" alt="가안 적용 후"></div><figcaption><label>왼쪽은 변경 전, 오른쪽은 가안 적용 후<input id="position" type="range" min="0" max="100" value="50" aria-label="전후 비교 경계"></label></figcaption></figure>':'<p>이 사업의 공개 열람본에 포함된 비교 이미지가 없습니다.</p>')+
'</section><section id="bids"><h2>업체가 제출한 시공 입찰</h2>'+(offers.join('') || '<p>이 사업에 접수된 입찰이 없습니다.</p>')+'</section>'+
'<section id="vault"><h2>사업 금고</h2><p>모집 목표 '+won(v.active.target)+' · 예비비 '+won(v.active.reserve)+'</p>'+
(liveRows.length?'<ul>'+liveRows.join('')+'</ul>':'<p>이 사업에 확인된 Solana 거래가 없습니다.</p>')+contract+
(record?'<details><summary>별도 금고의 예치·환급 검증 기록</summary><p>'+ (isPublic?'Solana Devnet':'격리한 로컬 Solana 원장')+'에서 같은 계획을 복제해 진행한 예치·환급 검증 기록입니다. 확인일 '+esc(record.verifiedAt.slice(0,10))+'</p><div class="table"><table><thead><tr><th>지갑</th><th>거래</th><th>금액</th><th>거래 후 금고</th><th>확인</th></tr></thead><tbody>'+trs+'</tbody></table></div></details>':'')+
'</section><section id="ir"><h2>공개 IR</h2><p>발표 당시 계획 v'+esc(ir.planVersion)+' · 현재 계획 v'+esc(v.planVersion)+'</p>'+deck+'</section></main>'+
(model?'<script>const before=document.querySelector("#before"),after=document.querySelector("#after");function pair(a,b){before.src=a;after.src=b}document.querySelector("#photo").onclick=()=>pair("'+pics[0]+'","'+pics[1]+'");document.querySelector("#model").onclick=()=>pair("'+pics[2]+'","'+pics[3]+'");document.querySelector("#position").oninput=e=>document.querySelector(".compare").style.setProperty("--split",e.target.value+"%");</script>':'')+'</body></html>';
files.set('index.html',html);
await fs.mkdir(dest,{recursive:true});
const zip=new JSZip();
for(const [name,body] of files) {
  const target=path.join(dest,name);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.writeFile(target,body);
  zip.file(name,body);
}
await fs.writeFile(path.join(dest,'부산트윈_심사용.zip'),await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
console.log(dest);
