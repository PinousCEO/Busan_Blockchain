// 사업 장부를 건드리지 않고 낙찰 서명과 검수 후 이체를 실제 로컬 Solana에서 검사한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createHash, randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Connection, Keypair, Transaction } from '@solana/web3.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const bin=process.env.SOLANA_TEST_VALIDATOR || path.join(root,'data/solana/solana-release/bin',process.platform==='win32'?'solana-test-validator.exe':'solana-test-validator');
if (!fs.existsSync(bin)) throw new Error('Agave solana-test-validator 실행 파일 경로를 SOLANA_TEST_VALIDATOR로 지정하세요.');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'busan-contract-'));
const feePayer=Keypair.generate(), rpcPort=randomInt(2200,4600)*10;
const rpc='http://127.0.0.1:'+rpcPort;
Object.assign(process.env,{DB_FILE:':memory:',SOLANA_CLUSTER:'localnet',SOLANA_RPC_URL:rpc,SOLANA_KEYS_DIR:path.join(dir,'keys')});
fs.mkdirSync(process.env.SOLANA_KEYS_DIR);
fs.writeFileSync(path.join(process.env.SOLANA_KEYS_DIR,'platform.json'),JSON.stringify([...feePayer.secretKey]),{mode:0o600});
const log=fs.openSync(path.join(dir,'validator.log'),'a');
const validator=spawn(bin,['--ledger',path.join(dir,'ledger'),'--bind-address','127.0.0.1','--mint',feePayer.publicKey.toBase58(),
  '--ticks-per-slot','320','--rpc-port',String(rpcPort),'--faucet-port',String(rpcPort+2),'--gossip-port',String(rpcPort+3),
  '--dynamic-port-range',(rpcPort+10)+'-'+(rpcPort+60),'--log'],{stdio:['ignore',log,log],env:{...process.env,RUST_LOG:'error'},windowsHide:true});
fs.closeSync(log);
const stopped=new Promise(resolve=>validator.once('close',resolve));
let launchError;
validator.once('error',e=>{launchError=e;});

async function run() {
  const connection=new Connection(rpc,'confirmed');
  let ready=false;
  for (let i=0;i<160;i++) {
    if (launchError || validator.exitCode!==null) throw new Error('검증 원장 시작 실패 · '+dir);
    try { ready=await connection.getBalance(feePayer.publicKey,'processed')>0; } catch {}
    if (ready) break;
    await delay(500);
  }
  assert.ok(ready,'검증 원장의 제네시스 수수료 지갑');
  const {q,db,now,kvSet}=await import('../server/db.js');
  const {join,linkWallet}=await import('../server/auth.js');
  const chain=await import('../server/chain/solana.js');
  const F=await import('../server/lib/funding.js'), G=await import('../server/lib/gov.js');
  const B=await import('../server/lib/bids.js'), W=await import('../server/lib/work.js');
  const {ventureView}=await import('../server/lib/ventures.js');
  const {registerContract,expectedProof,contractDocument}=await import('../server/lib/contract-proof.js');
  const {seedSolanaDemo}=await import('./seed-solana-demo.mjs');
  seedSolanaDemo();
  const id='v_solana_demo', v=ventureView(id);
  const voter=join('원장검사참여','test-password'), signer=Keypair.generate(), wallet=signer.publicKey.toBase58();
  linkWallet(voter,wallet);
  await chain.faucet(wallet,v.active.target);
  const opened=await chain.prepareEscrow(id);
  assert.ok(opened.created);assert.equal((await chain.prepareEscrow(id)).created,false);
  const built=await F.requestDeposit(voter,id,wallet,v.active.target);
  const tx=Transaction.from(Buffer.from(built.tx,'base64'));tx.partialSign(signer);
  await F.submitDeposit(voter,built.depositId,{signedTxBase64:tx.serialize().toString('base64')});

  // 현장 확인과 부지·가안 의결을 마친 사업에서 시공 입찰을 시작한다.
  q.run("UPDATE ventures SET status='construction',plan=json_set(plan,'$.fieldCheck',json_object('status','passed'),'$.siteConfirmed',json_object('at',?),'$.interiorDecided',json_object('conceptId',?)) WHERE id=?",now(),v.active.conceptId,id);
  const phases=['바닥','마감'].map((title,sort)=>W.createWork({ventureId:id,kind:'construction',title,assigneeRole:'vendor',sort}));
  const budget=F.budgetOf(v).codes.interior, first=Math.floor(budget/2), price=Math.min(21837319,budget-1);
  phases.forEach((phase,i)=>F.createSpend({ventureId:id,budgetCode:'interior',title:phase.title,payeeName:'선정 전',amount:i?budget-first:first,
    workItemId:phase.id,needsVote:false}));
  kvSet('construction.'+id,{plannedAt:now(),quoteTotal:budget,phases:[{days:8},{days:12}]});
  const firm=join('원장검사업체','test-password'), recipient=Keypair.generate().publicKey.toBase58();
  linkWallet(firm,recipient);
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNRsAAAAASUVORK5CYII=','base64');
  const files=await B.readBidFiles({portfolio:[{originalname:'work.png',buffer:image}]});
  const bid=B.submitBid(firm,id,{company:'검증 업체',scope:'바닥·마감 공사',amount:price,days:20,wallet:recipient},files);
  const decision=await G.vote(B.proposeVendor(id).id,voter,bid);
  assert.equal(decision.execution.status,'done',decision.execution.error);
  const anchor=await registerContract(id);
  assert.equal((await registerContract(id)).signature,anchor.signature);
  assert.equal(await chain.walletBalance(recipient),0);

  const inspector=join('원장검수담당','test-password');
  W.requestInspection(firm,phases[0].id);
  await W.recordInspection(inspector,phases[0].id,{passed:false,note:'보완 요청'});
  assert.equal(await chain.walletBalance(recipient),0);
  for (const phase of phases) {
    W.requestInspection(firm,phase.id);
    await W.recordInspection(inspector,phase.id,{passed:true,note:'현장 검수 완료'});
  }
  const spends=F.listSpends(id);
  assert.ok(spends.every(s=>s.status==='confirmed'));
  assert.equal(await chain.walletBalance(recipient),price);
  assert.equal(await chain.vaultBalance(id),v.active.target-price);
  const contractHash=createHash('sha256').update(contractDocument(id)).digest('hex');
  async function read(signature) {
    for (let i=0;i<40;i++) {
      const result=await chain.verifyReceipt(id,signature,expectedProof);
      if(result.status!=='unavailable') return result;
      await delay(300);
    }
    throw new Error('RPC에 거래 원문이 없습니다.');
  }
  await chain.payIn(id,2300,'revenue_in','settlement-fixture');
  const rows=chain.txList(id).filter(t=>t.verifiable);
  assert.equal(rows.filter(t=>t.kind==='contract_award').length,1);
  assert.equal(rows.filter(t=>t.kind==='spend').length,2);
  for (const row of rows) {
    const result=await read(row.signature);
    assert.equal(result.status,'verified',result.reason);
    if (row.kind==='contract_award' || row.kind==='spend') assert.equal(result.contractHash,contractHash);
    if (row.kind==='spend') {assert.equal(result.wallet,recipient);assert.match(result.inspectionHash,/^[a-f0-9]{64}$/);}
  }
  const oldBalance=await chain.walletBalance(recipient);
  const paid=spends[0], proof=q.get('SELECT contract_hash AS h,inspection_hash AS i FROM payment_proofs WHERE spend_id=?',paid.id);
  const recovered=await chain.resumeSignedSpend(id,recipient,paid.amount,paid.id,proof);
  assert.equal(recovered.signature,paid.signature);
  assert.equal(await chain.walletBalance(recipient),oldBalance);
  q.run('UPDATE bid_files SET bytes=? WHERE id=?',Buffer.from('changed fixture'),files[0].id);
  assert.equal((await read(anchor.signature)).status,'mismatch');
  console.log(JSON.stringify({cluster:'localnet',contract:price,awardPayment:0,failedInspectionPayment:0,
    signedAward:1,phaseTransfers:spends.map(s=>s.amount),receiptsChecked:rows.length,recoveryMatches:true,detectsChangedAttachment:true}));
  db.close();
}
let verified=false;
try { await run(); verified=true; }
finally {
  if (validator.exitCode===null) validator.kill();
  await stopped;
  if (verified) {
    const target=fs.realpathSync(dir);
    if (path.dirname(target)!==fs.realpathSync(os.tmpdir()) || !/^busan-contract-[a-zA-Z0-9]+$/.test(path.basename(target)) || fs.lstatSync(dir).isSymbolicLink())
      throw new Error('검증용 임시 폴더를 확인하세요.');
    await fs.promises.rm(target,{recursive:true,maxRetries:4,retryDelay:180});
  } else console.error('검증 로그',path.join(dir,'validator.log'));
}
