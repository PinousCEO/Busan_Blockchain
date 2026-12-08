import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { imageSize } from 'image-size';
import { q, kvGet, kvSet, now, uid, J, P, tx } from '../db.js';
import { assignStaff } from '../auth.js';
import { emit } from '../tasks.js';
import { ventureView } from './ventures.js';
import * as F from './funding.js';
import * as G from './gov.js';
import { saveContract, resumeContracts } from './contract-proof.js';

const err = (status, message) => Object.assign(new Error(message), { status });
const won = (n) => n.toLocaleString('ko-KR') + '원';
const phases = (id) => q.all("SELECT id,amount,conditions,status FROM spends WHERE venture_id=? AND budget_code='interior' ORDER BY created_at,rowid", id)
  .map(s => ({ ...s, work: P(s.conditions, []).find(x => x.type === 'inspection')?.workItemId })).filter(s => s.work);
const field = (value, max, label) => {
  const text = String(value || '').trim();
  if (!text || text.length > max) throw err(400, label + '을(를) 확인해 주세요.');
  return text;
};
const integer = (value, max, label) => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw err(400, label + '은 범위 안의 양의 정수로 입력하세요.');
  return n;
};

function project(id) {
  const v = ventureView(id, { light:true });
  if (!v?.active) throw err(404, '입찰할 사업계획이 없습니다.');
  return v;
}
function reference(v, alternativeId = v.active.alternativeId, conceptId) {
  const alt = v.plan.alternatives.find(a => a.id === alternativeId);
  const c = alt?.concepts.find(x => x.id === (conceptId || alt.conceptId));
  if (!c) throw err(400, '사업안과 인테리어 가안을 다시 선택하세요.');
  const { deltaTarget, target, setup, ...terms } = c;
  const basis = [v.listing?.id, v.listing?.floorplan, alt.assumptions.areaM2, alt.id, terms];
  return { planVersion:v.planVersion, alternativeId:alt.id, conceptId:c.id, name:c.name, estimate:c.interior,
    fingerprint:createHash('sha256').update(J(basis)).digest('hex') };
}
const construction = id => kvGet('construction.' + id, {});
const pending = id => q.get("SELECT id,kind,closes_at FROM proposals WHERE venture_id=? AND kind IN ('vendor_select','bid_reserve') AND status='voting' ORDER BY rowid DESC LIMIT 1",id);
const mayBid = v => ['ir_open','funding','field_check','construction'].includes(v.status) && !construction(v.id).vendor && !pending(v.id);
const bids = id => q.all(`SELECT r.id,r.body,r.data,r.created_at,exists(SELECT 1 FROM wallets w
    WHERE w.address=json_extract(r.data,'$.wallet') AND w.member_id=json_extract(r.data,'$.memberId')) AS wallet_ready
    FROM reports r WHERE r.venture_id=? AND r.kind='quote' ORDER BY r.rowid DESC`,id)
  .map(r => ({ ...P(r.data,{}), id:r.id, scope:r.body, createdAt:r.created_at,walletReady:!!r.wallet_ready }));
const ownsWallet = (bid, wallet=bid.wallet) => !!wallet && !!q.get('SELECT 1 FROM wallets WHERE address=? AND member_id=?',wallet,bid.memberId);
function availableReserve(id, planned) {
  const committed = q.get("SELECT COALESCE(sum(amount), 0) AS amount FROM spends WHERE venture_id=? AND budget_code='reserve' AND status NOT IN ('rejected','cancelled')", id);
  return Math.max(0, planned - committed.amount);
}
function applicable(bid, ref) {
  return !!ref && bid.reference?.fingerprint === ref.fingerprint && bid.walletReady;
}
export function bidBoard(id, member) {
  const v = project(id), plan = construction(id), vote = pending(id), ref = v.active.conceptId ? reference(v) : null;
  const filesByBid=new Map();
  for (const file of q.all('SELECT id,bid_id,name,kind,mime FROM bid_files WHERE venture_id=? ORDER BY rowid',id)) {
    if (!filesByBid.has(file.bid_id)) filesByBid.set(file.bid_id,[]);
    filesByBid.get(file.bid_id).push({id:file.id,kind:file.kind,mime:file.mime,name:file.name,url:'/api/ventures/'+id+'/bids/'+file.bid_id+'/files/'+file.id});
  }
  const offers = bids(id).map(b => {
    const walletReady=!!b.walletReady;
    return {id:b.id,company:b.company,amount:b.amount,days:b.days,type:b.type || 'base',title:b.title,scope:b.scope,example:!!b.example,
      portfolioUrl:b.portfolioUrl || null,reference:b.reference,createdAt:b.createdAt,own:!!member && b.memberId===member.id,
      walletReady,eligible:applicable(b,ref),files:filesByBid.get(b.id) || []};
  });
  return { offers, open:!!ref && mayBid(v), vote:vote || null, awarded:plan.vendor ? { id:plan.bidId, company:plan.vendor.company,
    title:plan.vendor.title, amount:plan.contractTotal, days:plan.vendor.days, dueAt:plan.dueAt } : null,
    canPropose:v.status === 'construction' && !!plan.plannedAt && v.plan.interiorDecided?.conceptId===ref?.conceptId && mayBid(v) && offers.some(b=>b.eligible),
    reference:ref, status:v.status };
}
function portfolioLink(value) {
  if (!value) return null;
  let url;
  try { url = new URL(String(value).trim()); } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048)
    throw err(400,'포트폴리오 주소는 공개 HTTPS 링크로 입력해 주세요.');
  return url.href;
}

export async function readBidFiles(upload={}) {
  const files=[];
  for (const [kind, filesOfKind] of Object.entries(upload)) for (const f of filesOfKind) {
    const bytes=f.buffer;
    let ext, mime;
    if (kind !== 'design' && bytes.subarray(0,5).toString() === '%PDF-') { ext='pdf'; mime='application/pdf'; }
    else if (kind === 'deck' || (kind === 'portfolio' && bytes[0] === 0x50 && bytes[1] === 0x4b)) {
      let zip;
      try { zip=await JSZip.loadAsync(bytes,{createFolders:false}); } catch {}
      if (!zip?.file('ppt/presentation.xml') || !zip.file('[Content_Types].xml')) throw err(400,'IR 자료는 PDF 또는 PPTX로 올려 주세요.');
      ext='pptx'; mime='application/vnd.openxmlformats-officedocument.presentationml.presentation';
    } else {
      let info;
      try { info=imageSize(bytes); } catch {}
      if (!['jpg','png','webp'].includes(info?.type) || !info.width || !info.height) throw err(400,kind === 'design' ? '설계 이미지는 JPG, PNG 또는 WebP로 올려 주세요.' : '포트폴리오는 PDF, PPTX, JPG, PNG 또는 WebP로 올려 주세요.');
      ext=info.type; mime=ext==='jpg'?'image/jpeg':'image/'+ext;
    }
    const original = Buffer.from(f.originalname,'latin1').toString('utf8');
    const stem=original.split(/[\\/]/).pop().replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _.-]/gu,'').trim().slice(0,80);
    files.push({ id:uid('bf_'),name:(stem || (kind==='deck'?'업체 소개':'시공 제안'))+'.'+ext,kind,mime,bytes });
  }
  return files;
}
// 시연용 예시 견적: 실제 업체 입찰이 아직 없는 모집 사업에 AI 가안의 공종별 견적을 바탕으로 3건을 넣는다.
// 화면에 '예시'로 표시하고, 수취 지갑이 없어 업체 선정 투표·지급 대상이 되지 않는다. 실제 입찰과 함께 보인다.
const EXAMPLE_VENDORS = [
  { company: '해온공간', rate: 0.96, days: 21, note: '공정별 사진 보고, 준공 후 1년 하자 보수' },
  { company: '바름시공 부산', rate: 1.06, days: 16, note: '야간·주말 공정으로 공사 기간 단축, 영업 준비 기간 확보' },
  { company: '모퉁이디자인랩', rate: 0.88, days: 25, alternative: true },
];
export function seedExampleBids(id) {
  const v = ventureView(id, { light: true });
  // 검증 보류 사업도 가안과 업체 견적을 비교해 볼 수 있게 넣는다(입찰 접수는 닫혀 있다)
  if (!v?.active?.conceptId || construction(id).vendor || !(mayBid(v) || v.status === 'shelved')) return 0;
  if (q.get("SELECT 1 FROM reports WHERE venture_id=? AND kind='quote' AND json_extract(data,'$.example')=1", id)) return 0;
  const ref = reference(v), alt = v.plan.alternatives.find((a) => a.id === ref.alternativeId);
  const c = alt.concepts.find((x) => x.id === ref.conceptId);
  const items = (c.quote?.items || []).map((x) => x.label).filter(Boolean);
  const round = (n) => Math.round(n / 10000) * 10000;
  return tx(() => EXAMPLE_VENDORS.map((x, i) => {
    const bid = { type: x.alternative ? 'alternative' : 'base', reference: ref, example: true,
      title: x.alternative ? `${c.name} — 기성 집기 조합안` : ref.name, company: x.company, portfolioUrl: null,
      amount: round(ref.estimate * x.rate), days: x.days, wallet: null, memberId: null };
    const scope = x.alternative
      ? `목공 제작 카운터·선반 대신 기성 집기와 쇼케이스를 조합해 공사비를 줄인 안입니다. 바닥은 기존 마감을 연마·코팅하고, 조명·간판은 가안과 같게 시공합니다. 포함: ${items.slice(0, 4).join(', ') || '내부 마감, 전기, 간판'}.`
      : `AI 가안 "${ref.name}" 그대로 시공합니다. 포함: ${items.join(', ') || '철거, 내부 마감, 전기, 간판'}. ${x.note}.`;
    const stamp = new Date(Date.now() - (EXAMPLE_VENDORS.length - i) * 3600e3).toISOString();
    q.run("INSERT INTO reports(id,venture_id,kind,author,author_role,body,data,photos,taken_at,created_at) VALUES(?,?,'quote',?,'bidder',?,?,'[]',?,?)",
      uid('rp_'), id, x.company, scope, J(bid), stamp, stamp);
    return 1;
  }).length);
}

export function submitBid(member,id,body,files=[]) {
  return tx(()=>{
    const v=project(id);
    if (!mayBid(v)) throw err(409,'입찰 접수가 마감됐습니다.');
    if (body.planVersion != null && Number(body.planVersion)!==v.planVersion) throw err(409,'사업계획이 바뀌었습니다. 가안을 다시 확인하세요.');
    const ref=reference(v,body.alternativeId,body.conceptId);
    const type=body.type || 'base';
    if (!['base','alternative'].includes(type)) throw err(400,'입찰 방식을 선택하세요.');
    const bid={ type,reference:ref, title:type==='alternative'?field(body.title,120,'대안 설계명'):ref.name,
      company:field(body.company || member.nickname,80,'업체명'), portfolioUrl:portfolioLink(body.portfolioUrl), amount:integer(body.amount,1e12,'견적 금액'),
      days:integer(body.days,3650,'공사 기간'), wallet:body.wallet || null, memberId:member.id };
    if (bid.wallet && !ownsWallet(bid)) throw err(400,'회원에게 연결된 수취 지갑을 선택하세요.');
    const scope=field(body.scope,6000,'공사 범위와 제안 내용');
    const bidId=uid('rp_'), stamp=now();
    q.run("INSERT INTO reports(id,venture_id,kind,author,author_role,body,data,photos,taken_at,created_at) VALUES(?,?,'quote',?,'bidder',?,?,'[]',?,?)",
      bidId,id,member.nickname,scope,J(bid),stamp,stamp);
    for (const f of files) q.run('INSERT INTO bid_files VALUES(?,?,?,?,?,?,?)',f.id,id,bidId,f.name,f.kind,f.mime,f.bytes);
    emit('work',{ventureId:id});
    return bidId;
  });
}
export function confirmBid(member,id,bidId,wallet) {
  const v=project(id), bid=bids(id).find(b=>b.id===bidId);
  if (!bid || bid.memberId!==member.id) throw err(403,'본인의 입찰만 확인할 수 있습니다.');
  if (!mayBid(v)) throw err(409,'입찰 접수가 마감됐습니다.');
  if (!ownsWallet(bid,wallet)) throw err(400,'본인 계정에 연결된 지갑이 필요합니다.');
  const row=q.get('SELECT data FROM reports WHERE id=?',bidId);
  const data=P(row.data,{});
  data.wallet=wallet;
  data.reference=reference(v,bid.reference?.alternativeId,bid.reference?.conceptId);
  q.run('UPDATE reports SET data=? WHERE id=?',J(data),bidId);
  emit('work',{ventureId:id});
}
export function proposeVendor(id) {
  const current=pending(id);
  if (current) return G.getProposal(current.id);
  const v=project(id), plan=construction(id);
  if (!mayBid(v) || v.status!=='construction' || !plan.plannedAt || v.plan.interiorDecided?.conceptId!==v.active.conceptId || !phases(id).length) throw err(409,'가안 의결과 공정별 지급계획이 준비되면 업체를 선정할 수 있습니다.');
  const ref=reference(v);
  const list=bids(id).filter(b=>applicable(b,ref));
  if (!list.length) throw err(409,'확정 가안과 본인 수취 지갑을 확인한 입찰이 필요합니다.');
  const limits=F.budgetOf(v).codes;
  const usableReserve=availableReserve(id, limits.reserve);
  const options=list.filter(b=>b.amount<=limits.interior+Math.max(0,usableReserve)).map(b=>({
    id:b.id, label:b.company+' · '+b.title, detail:b.days+'일 · '+b.scope, cost:b.amount,
    impact:b.amount>limits.interior?'예비비 '+won(b.amount-limits.interior)+' 별도 승인 필요':'인테리어 예산 이내'
  }));
  if (!options.length) throw err(409,'접수한 견적이 가용 예산을 초과합니다. 예산 변경 또는 새 견적이 필요합니다.');
  options.push({ id:'reopen',label:'선정 보류 · 입찰 다시 받기',cost:0 });
  return G.createProposal({ventureId:id,kind:'vendor_select',title:'인테리어 시공 입찰 선정',author:'참여자',
    body:'시공 입찰 탭에서 공사 범위, 업체 IR, 설계 자료를 확인하고 선택하세요.',options,meta:{reference:ref}});
}
function award(id, bidId, proposalId, reserveApproval=null) {
  return tx(()=>{
    const v=project(id), plan=construction(id), b=bids(id).find(x=>x.id===bidId);
    if (plan.bidId===bidId) return {summary:plan.vendor.company+' 계약 확정'};
    if (plan.vendor || !b || !applicable(b,reference(v)) || v.status!=='construction') throw err(409,'가안 또는 입찰 조건이 바뀌었습니다.');
    const items=phases(id), budget=F.budgetOf(v).codes;
    const base=budget.interior;
    if (!items.length || items.some(s=>s.status!=='conditions_pending')) throw err(409,'공정별 지급 계획을 확인하세요.');
    const extra=Math.max(0,b.amount-base);
    if (extra > availableReserve(id, budget.reserve)) throw err(409,'다른 예비비 약정으로 가용액이 바뀌었습니다. 새 견적 또는 예산 변경이 필요합니다.');
    if (extra && !reserveApproval) {
      const previous=q.get("SELECT id FROM proposals WHERE venture_id=? AND kind='bid_reserve' AND json_extract(rule,'$.meta.proposalId')=?",id,proposalId);
      if(previous) return {summary:'같은 계약의 예비비 의결을 확인하세요.',reserveProposalId:previous.id};
      const vote=G.createProposal({ventureId:id,kind:'bid_reserve',title:'시공 입찰의 예비비 사용 승인',author:'참여자',
        body:b.company+' 제안은 인테리어 예산보다 '+won(extra)+' 높습니다. 승인하면 계약을 확정합니다.',
        options:[{id:'yes',label:'예비비 사용 승인',cost:extra},{id:'no',label:'재입찰',cost:0}],meta:{bidId,proposalId,extra}});
      return {summary:'계약 전 예비비 사용 안건을 열었습니다.',reserveProposalId:vote.id};
    }
    if (extra && reserveApproval?.rule?.meta?.extra !== extra) throw err(409,'예비비 의결 금액과 계약이 일치하지 않습니다.');
    const total=items.reduce((n,s)=>n+s.amount,0);
    if (!total) throw err(409,'공정별 예산이 비어 있습니다.');
    F.approvePayee(id,{name:b.company,wallet:b.wallet,role:'vendor'},proposalId);
    assignStaff(id,b.memberId,'vendor',b.company,proposalId);
    const payments=[];
    let cumulative=0, allocated=0;
    for (const s of items) {
      cumulative+=s.amount;
      const next=Number(BigInt(b.amount)*BigInt(cumulative)/BigInt(total));
      const regular=Math.min(next,base)-Math.min(allocated,base);
      q.run('UPDATE spends SET payee_name=?,payee_wallet=?,amount=?,proposal_id=?,status=? WHERE id=?',b.company,b.wallet,regular,proposalId,regular?'conditions_pending':'cancelled',s.id);
      if (regular) payments.push({spendId:s.id,workId:s.work,amount:regular});
      const reserve=next-allocated-regular;
      if (reserve) {
        const spend=F.createSpend({ventureId:id,title:'공정별 계약 예비비',budgetCode:'reserve',payeeName:b.company,payeeWallet:b.wallet,
        amount:reserve,proposalId:reserveApproval.id,workItemId:s.work,evidence:[{text:'업체 선정 의결 '+proposalId}]});
        payments.push({spendId:spend.id,workId:s.work,amount:reserve});
      }
      allocated=next;
    }
    const signedAt = now();
    const tasks = q.all("SELECT id,sort,status FROM work_items WHERE venture_id=? AND kind='construction' ORDER BY sort, created_at, rowid", id);
    const weights = tasks.map(task => Number(plan.phases?.[task.sort]?.days) || 1);
    const totalDays = weights.reduce((sum, days) => sum + days, 0);
    let elapsed = 0;
    for (const [index, task] of tasks.entries()) {
      elapsed += weights[index];
      const days = Math.ceil(b.days * elapsed / totalDays);
      if (task.status === 'assigned') q.run('UPDATE work_items SET due_at=?,updated_at=? WHERE id=?',
        new Date(Date.parse(signedAt) + days * 86400e3).toISOString(), signedAt, task.id);
    }
    saveContract(id,b,proposalId,reserveApproval?.id || null,payments,signedAt);
    queueMicrotask(()=>resumeContracts().catch(e=>console.error('낙찰 원장 등록',e.message)));
    kvSet('construction.'+id,{...plan,bidId,awardProposalId:proposalId,vendor:b,contractTotal:b.amount,signedAt,
      dueAt:new Date(Date.parse(signedAt) + b.days * 86400e3).toISOString()});
    return {summary:b.company+' · '+b.title+' 계약 '+won(b.amount)+'을 공정별 검수 지급계획에 반영했습니다.'};
  });
}
function applySelection(p) {
  if (p.kind==='bid_reserve') return award(p.ventureId,p.rule.meta.bidId,p.rule.meta.proposalId,p);
  return p.result?.winner==='reopen' ? {summary:'입찰을 다시 받습니다.'} : award(p.ventureId,p.result.winner,p.id);
}
G.onDecided('vendor_select',applySelection);
G.onDecided('bid_reserve',applySelection);
export function resumeBidDecisions() {
  const interrupted=q.all("SELECT id FROM proposals WHERE kind IN ('vendor_select','bid_reserve') AND status='passed' AND execution IS NULL");
  for(const {id} of interrupted) {
    const p=G.getProposal(id);
    try { G.setExecution(id,{status:'done',at:now(),...applySelection(p)}); }
    catch(e) { G.setExecution(id,{status:'failed',at:now(),error:e.message}); }
  }
}
