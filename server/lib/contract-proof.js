import { createHash } from 'node:crypto';
import { db, q, P, J } from '../db.js';
import { config } from '../config.js';
import { anchorContract } from '../chain/solana.js';
import { emit } from '../tasks.js';

const conflict = message => Object.assign(new Error(message), {status:409});
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])]));
}
const canonical = record => JSON.stringify(sorted(record));
export const hashRecord = record => hash(canonical(record));
const recordOf = id => q.get('SELECT * FROM contract_records WHERE venture_id=?',id);

function attachments(id,bidId) {
  const query = db.prepare('SELECT id,kind,name,mime,bytes FROM bid_files WHERE venture_id=? AND bid_id=? ORDER BY id');
  return Array.from(query.iterate(id,bidId), ({bytes,...file})=>({...file,sha256:hash(bytes)}));
}

// 선정 직후 같은 DB 트랜잭션에서 견적·자료·수취 지갑과 공정별 배분을 고정한다.
export function saveContract(id,bid,proposalId,reserveId,payments,at) {
  const terms = {version:1,ventureId:id,bidId:bid.id,proposalId,reserveId,company:bid.company,type:bid.type || 'base',
    title:bid.title,scope:bid.scope,reference:bid.reference,amount:bid.amount,days:bid.days,wallet:bid.wallet,
    portfolioUrl:bid.portfolioUrl || null,files:attachments(id,bid.id),payments,awardedAt:at};
  if (payments.reduce((total,phase)=>total+phase.amount,0)!==bid.amount) throw conflict('공정별 지급 합계가 계약 금액과 다릅니다.');
  q.run('INSERT INTO contract_records(venture_id,bid_id,digest,terms,created_at) VALUES(?,?,?,?,?)',id,bid.id,hashRecord(terms),J(terms),at);
}
const active = new Map();
export function registerContract(id) {
  if (active.has(id)) return active.get(id);
  const record = recordOf(id);
  if (!record || hashRecord(P(record.terms))!==record.digest) throw conflict('선정 견적의 원본과 계약 해시가 일치하지 않습니다.');
  const attempt = anchorContract(id,record.bid_id,record.digest).then(receipt=>{
    emit('funding',{ventureId:id});
    return receipt;
  }).finally(()=>active.delete(id));
  active.set(id,attempt);
  return attempt;
}
export async function resumeContracts() {
  if (!['devnet','localnet'].includes(config.solanaCluster)) return;
  const pending = q.all(`SELECT c.venture_id FROM contract_records c WHERE NOT EXISTS
    (SELECT 1 FROM chain_txs t WHERE t.venture_id=c.venture_id AND t.ref_id=c.bid_id AND t.kind='contract_award' AND t.status='confirmed')`);
  for (const {venture_id:id} of pending) {
    try { await registerContract(id); } catch { /* 원장 복구 후 같은 서명으로 재개한다. */ }
  }
}
export function contractSummary(id) {
  const r = recordOf(id);
  if (!r) return null;
  const terms = P(r.terms);
  const receipt=q.get("SELECT signature,slot,status FROM chain_txs WHERE venture_id=? AND ref_id=? AND kind='contract_award' ORDER BY (status='confirmed') DESC, rowid DESC LIMIT 1",id,r.bid_id);
  return {bidId:r.bid_id,hash:r.digest,company:terms.company,amount:terms.amount,wallet:terms.wallet,
    createdAt:r.created_at,receipt:receipt || null};
}
export function contractDocument(id) {
  const record=recordOf(id);
  if (!record) throw Object.assign(new Error('이 사업에 등록한 낙찰 계약이 없습니다.'),{status:404});
  const bytes=canonical(P(record.terms));
  if (hash(bytes)!==record.digest) throw conflict('보관된 계약 원문의 해시가 다릅니다.');
  return bytes;
}
function approvedInspection(spend,workId) {
  const work=q.get("SELECT id,result FROM work_items WHERE id=? AND venture_id=? AND kind='construction'",workId,spend.ventureId);
  const result=P(work?.result);
  const report=q.get("SELECT id,body,data,photos,author,author_role,created_at FROM reports WHERE id=? AND venture_id=? AND work_item_id=? AND kind='inspection_result'",
    result?.inspectionReportId || '',spend.ventureId,workId);
  if (result?.inspection!=='passed' || !report || P(report.data)?.passed!==true) throw conflict('이 공정의 승인 검수 기록을 확인하세요.');
  return {reportId:report.id,workId,inspector:report.author,inspectorId:P(report.data)?.inspectorId || null,role:report.author_role,note:report.body,photos:P(report.photos,[]),at:report.created_at};
}
export function paymentEvidence(spend) {
  const condition=spend.conditions.find(c=>c.type==='inspection');
  if (!condition) return null;
  const contract=recordOf(spend.ventureId);
  if (!contract) return null; // 이전 계약에는 소급한 서명 근거를 붙이지 않는다.
  const terms=P(contract.terms), workId=condition.workItemId;
  if (hashRecord(terms)!==contract.digest || terms.wallet!==spend.payeeWallet) throw conflict('낙찰 계약과 지급 지갑을 확인하세요.');
  const part=terms.payments.find(p=>p.spendId===spend.id);
  if (part) {
    if (part.workId!==workId || part.amount!==spend.amount) throw conflict('낙찰 계약의 공정 금액과 지급 전표가 다릅니다.');
  } else {
    const amendment=q.get("SELECT rule FROM proposals WHERE id=? AND venture_id=? AND kind='budget_change' AND status='passed'",spend.proposalId || '',spend.ventureId);
    const meta=P(amendment?.rule)?.meta;
    if (spend.budgetCode!=='reserve' || meta?.workItemId!==workId || meta?.costDelta!==spend.amount) throw conflict('계약에 추가한 공정비의 승인 의결을 확인하세요.');
  }
  const evidence={version:1,contractHash:contract.digest,spendId:spend.id,amount:spend.amount,wallet:spend.payeeWallet,
    amendmentId:part?null:spend.proposalId,inspection:approvedInspection(spend,workId)};
  const digest=hashRecord(evidence);
  q.run('INSERT INTO payment_proofs(spend_id,contract_hash,inspection_hash,inspection) VALUES(?,?,?,?) ON CONFLICT(spend_id) DO NOTHING',
    spend.id,contract.digest,digest,J(evidence));
  const saved=q.get('SELECT * FROM payment_proofs WHERE spend_id=?',spend.id);
  if (saved.contract_hash!==contract.digest || saved.inspection_hash!==digest || hashRecord(P(saved.inspection))!==digest)
    throw conflict('서명할 때 고정한 검수 기록과 현재 전표가 다릅니다.');
  return {h:contract.digest,i:digest};
}
export function expectedProof(row) {
  if (row.kind!=='contract_award' && row.kind!=='spend') return {};
  const record=recordOf(row.venture_id);
  if (!record) return {};
  const terms=P(record.terms);
  if (hashRecord(terms)!==record.digest) throw conflict('보관된 계약 조건이 바뀌었습니다.');
  if (row.kind==='contract_award') {
    if (row.ref_id!==record.bid_id || hashRecord(attachments(row.venture_id,record.bid_id))!==hashRecord(terms.files)) throw conflict('낙찰 업체의 원본 첨부와 계약이 일치하지 않습니다.');
    return {h:record.digest};
  }
  const proof=q.get('SELECT * FROM payment_proofs WHERE spend_id=?',row.ref_id);
  if (!proof) return {};
  const snapshot=P(proof.inspection);
  if (proof.contract_hash!==record.digest || hashRecord(snapshot)!==proof.inspection_hash || snapshot.contractHash!==record.digest ||
      snapshot.wallet!==terms.wallet || snapshot.spendId!==row.ref_id || snapshot.amount!==row.amount ||
      hashRecord(snapshot.inspection)!==hashRecord(approvedInspection({ventureId:row.venture_id},snapshot.inspection.workId)))
    throw conflict('지급 전표와 계약·검수 기록이 다릅니다.');
  return {h:record.digest,i:proof.inspection_hash};
}
