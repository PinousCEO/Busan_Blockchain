import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_FILE=':memory:';
process.env.SOLANA_CLUSTER='offline-test';
const {q,kvGet,now}=await import('../server/db.js');
const G=await import('../server/lib/gov.js');
const F=await import('../server/lib/funding.js');
const {seedSolanaDemo}=await import('./seed-solana-demo.mjs');
const {join}=await import('../server/auth.js');
seedSolanaDemo();
const id='v_solana_demo';
test('지출 조건에는 같은 사업의 의결과 공정 검수만 반영한다', async () => {
  assert.equal(F.getSpend('missing-spend'), null);
  await assert.rejects(F.executeSpend('missing-spend'), { status: 404 });
  for (const [suffix, venture] of [['local', id], ['other', 'another-shop']]) {
    q.run("INSERT INTO proposals(id,venture_id,status) VALUES(?,?,'passed')", 'approval-'+suffix, venture);
    q.run('INSERT INTO work_items(id,venture_id,result) VALUES(?,?,?)', 'inspection-'+suffix, venture, JSON.stringify({inspection:'passed'}));
    const spend=F.createSpend({ventureId:id,title:'공정 검수 검증',budgetCode:'equipment',payeeName:'검증 납품사',amount:10000,
      needsVote:true,proposalId:'approval-'+suffix,workItemId:'inspection-'+suffix});
    const gates=spend.conditions.filter(c=>['proposal','inspection'].includes(c.type));
    assert.deepEqual(gates.map(c=>c.met), [venture===id,venture===id]);
    if (venture!==id) assert.throws(()=>F.linkSpendProposal(spend.id,'approval-other'),{status:409});
  }
});
const members=Array.from({length:10},(_,i)=>join('검증회원'+i,'fixture-password'));
for(const [i,m] of members.entries()) q.run("INSERT INTO deposits(id,venture_id,member_id,wallet,amount,status,units) VALUES(?,?,?,?,10000,'confirmed',10000)",'d'+i,id,m.id,'fixture-wallet'+i);
test('출석 5/10·6/10, 찬반 동수 및 선택지 동률',()=>{
  const p=G.createProposal({ventureId:id,kind:'review_fixture',title:'과반',body:'검증',options:[{id:'yes'},{id:'no'}]});
  for(const m of members.slice(0,5))G.vote(p.id,m,'yes');
  assert.equal(G.getProposal(p.id).tally.quorumMet,false);
  G.vote(p.id,members[5],'yes');assert.equal(G.getProposal(p.id).tally.passed,true);
  for(const m of members.slice(0,3))q.run("UPDATE votes SET option_id='no' WHERE member_id=? AND proposal_id=?",m.id,p.id);
  assert.equal(G.getProposal(p.id).tally.passed,false);
  const choices=G.createProposal({ventureId:id,kind:'review_fixture',title:'선택',body:'검증',options:[{id:'a'},{id:'b'}]});
  for(const [i,m] of members.slice(0,6).entries()) G.vote(choices.id,m,i%2?'a':'b');
  assert.equal(G.getProposal(choices.id).tally.winner,null);
});
test('RPC 중단 시 개업 정산 미확정, 목표 미달의 각 원금 전표는 재실행 뒤에도 한 건',async()=>{
  await assert.rejects(F.openingSettlement(id,{execute:true}),/잔액/);
  assert.equal(F.openingInfo(id),null);assert.equal(kvGet('openingPending.'+id),null);
  const round=q.get("SELECT * FROM rounds WHERE venture_id=?",id);
  q.run('UPDATE rounds SET terms=? WHERE id=?',JSON.stringify({...JSON.parse(round.terms),deadline:'2000-01-01'}),round.id);
  await F.sweepFundingDeadlines();await F.sweepFundingDeadlines();await F.resumeRefunds();
  const rows=q.all("SELECT * FROM payouts WHERE kind='refund' AND venture_id=?",id);
  assert.equal(rows.length,10);assert.equal(new Set(rows.map(x=>JSON.parse(x.basis).depositId)).size,10);
  assert.deepEqual(rows.map(x=>x.amount),Array(10).fill(10000));assert.ok(rows.every(x=>x.status!=='paid'));
  assert.equal(F.haltInfo(id).refundTotal,100000);assert.equal(q.get('SELECT status FROM ventures WHERE id=?',id).status,'halted');
});
