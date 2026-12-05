import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import express from 'express';
import puppeteer from 'puppeteer-core';
import { Keypair } from '@solana/web3.js';
import pptxgen from 'pptxgenjs';

process.env.DB_FILE=':memory:';
process.env.SOLANA_CLUSTER='offline-test';
process.env.SOLANA_RPC_URL='http://127.0.0.1:1';
const {q,now,kvSet,kvGet}=await import('../server/db.js');
const {ROOT}=await import('../server/config.js');
const A=await import('../server/auth.js');
const F=await import('../server/lib/funding.js');
const G=await import('../server/lib/gov.js');
const W=await import('../server/lib/work.js');
const {seedSolanaDemo}=await import('./seed-solana-demo.mjs');
const {default:ops}=await import('../server/routes/ops.js');
const {default:apiRoutes}=await import('../server/routes/api.js');
const {default:ir}=await import('../server/routes/ir.js');
const {mountMcp}=await import('../server/mcp/registry.js');

test('일반 사업자의 가안 견적과 자체 설계가 공개 열람·참여자 선정·검수 지급계획으로 이어진다',async t=>{
  seedSolanaDemo();
  const id='v_solana_demo',base='/api/ventures/'+id;
  const bidder=A.join('동백시공','fixture-password'), competitor=A.join('바다설계','fixture-password'), voter=A.join('참여회원','fixture-password');
  const addr=Keypair.generate().publicKey.toBase58(), alternate=Keypair.generate().publicKey.toBase58();
  A.linkWallet(bidder,addr);A.linkWallet(competitor,alternate);
  assert.equal(A.access(id,bidder).insider,false);
  const app=express();app.use(express.json());
  app.get('/api/events',(req,res)=>{res.writeHead(200,{'content-type':'text/event-stream'});res.write(': ready\n\n');});
  app.get('/api/city',(req,res)=>res.json({districts:{type:'FeatureCollection',features:[]},stats:[],grid:[]}));
  app.get('/api/zone',(req,res)=>res.json({stores:[],facilities:[],hours:[]}));
  app.get('/api/wallets/:address/balance',(req,res)=>res.json({balance:0}));
  app.get('/api/ventures/:id/scenes',(req,res)=>res.json({cues:{},slides:{}}));
  apiRoutes(app);ir(app);ops(app);mountMcp(app);
  app.use(express.static(path.join(ROOT,'web/dist')));
  app.use((e,req,res,next)=>res.status(e.status||500).json({error:e.message}));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const host='http://127.0.0.1:'+server.address().port;
  t.after(()=>{server.closeAllConnections();server.close();});
  const request=(route,body,member)=>fetch(host+route,{method:body?'POST':'GET',headers:{...(body && !(body instanceof FormData)?{'content-type':'application/json'}:{}),
    ...(member?{authorization:'Bearer '+member.token}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  const get=async(route,body,member)=>{const r=await request(route,body,member);const d=await r.json();assert.equal(r.ok,true,d.error);return d;};
  const offer={company:'동백시공',amount:23700000,days:21,wallet:addr,scope:'기존 바닥을 보존하고 카운터와 조명을 설치합니다.'};
  assert.equal((await request(base+'/quotes',offer)).status,401);
  assert.equal((await request('/api/ai/plan',{})).status,401);
  assert.equal((await request(base+'/ir',{},bidder)).status,403);
  assert.equal((await request(base+'/quotes',{...offer,wallet:alternate},bidder)).status,400);
  assert.equal((await request(base+'/quotes',{...offer,planVersion:99},bidder)).status,409);
  const empty=await get(base+'/bids');assert.deepEqual(empty.offers,[]);assert.equal((await request(base+'/chain/contract.json')).status,404);
  assert.equal((await request(base+'/quotes',{...offer,portfolioUrl:'http://portfolio.example/work'},bidder)).status,400);
  const plain=await get(base+'/quotes',offer,bidder);
  const deck=new pptxgen(); const slide=deck.addSlide();
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNRsAAAAASUVORK5CYII=';
  slide.addText('시공 제안',{x:1,y:1,w:5,h:1});slide.addImage({data:'image/png;base64,'+png,x:0,y:0,w:0.2,h:0.2});
  const deckBytes=await deck.write({outputType:'nodebuffer'});
  const files=new FormData();for(const [k,v] of Object.entries({...offer,company:'바다설계',amount:21837319,days:26,wallet:alternate,type:'alternative',title:'픽업 동선을 넓힌 설계',scope:'배식대 위치를 옮기고 입구 통로를 넓힙니다.'}))files.set(k,v);
  files.set('deck',new Blob([deckBytes]),'바다설계 IR.pptx');
  const layout = fs.readFileSync(path.join(ROOT,'web/public/space-examples/banchan-signature-3d.webp'));
  files.set('design',new Blob([layout],{type:'image/webp'}),'대안 배치 예시.webp');
  files.append('portfolio',new Blob([deckBytes]),'시공 사례집.pptx');
  files.append('portfolio',new Blob([layout]),'이전 매장.webp');
  files.set('portfolioUrl','https://portfolio.example/our-work');
  const proposal=await get(base+'/quotes',files,competitor);
  const board=await get(base+'/bids');
  const alt=board.offers.find(b=>b.id===proposal.id);assert.equal(board.offers.length,2);assert.equal(alt.eligible,true);
  const portfolios=alt.files.filter(f=>f.kind==='portfolio');
  assert.equal(portfolios.length,2); assert.equal(new Set(portfolios.map(f=>f.id)).size,2);
  assert.equal(alt.portfolioUrl,'https://portfolio.example/our-work');
  for(const file of portfolios){
    const result=await request(file.url+'?view=1');
    assert.equal(result.ok,true);assert.deepEqual(Buffer.from(await result.arrayBuffer()),file.mime.startsWith('image/')?layout:deckBytes);
  }
  assert.equal((await request(portfolios[0].url.replace(id,'v_other_project'))).status,404);
  const attachment=alt.files.find(f=>f.kind==='deck'),res=await request(attachment.url);
  assert.equal(attachment.name,'바다설계 IR.pptx');assert.deepEqual(Buffer.from(await res.arrayBuffer()),deckBytes);
  assert.equal((await request(attachment.url.replace(proposal.id,plain.id))).status,404);
  assert.equal((await request(base+'/vendor-proposal',{},bidder)).status,403);

  const exe=process.env.CHROME_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser=await puppeteer.launch({executablePath:exe,headless:true,args:['--disable-webgl','--no-first-run']});
  t.after(()=>browser.close());const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const shots=process.env.VERIFY_BID_SHOTS; if(shots)fs.mkdirSync(shots,{recursive:true});
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  async function capture(selector, name) {
    if (!shots) return;
    await page.bringToFront();
    await page.evaluate(() => document.fonts.ready);
    const target = await page.waitForSelector(selector, {visible:true});
    await target.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.waitForFunction(selector => {
      for (let el=document.querySelector(selector); el; el=el.parentElement) {
        if (Number(getComputedStyle(el).opacity)<0.99) return false;
      }
      return true;
    },{},selector);
    await new Promise(resolve=>setTimeout(resolve,350));
    const box = await target.boundingBox();
    await page.screenshot({path:path.join(shots,name+'.png'),captureBeyondViewport:false,clip:box});
  }
  await page.setViewport({width:1365,height:1700});await page.goto(host+'/?venture='+id+'&tab=bids',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.bid-file',{visible:true});
  assert.equal(await page.$$eval('.bid-materials a',els=>els.filter(a=>a.textContent.includes('시공 포트폴리오')).length),2);
  assert.equal(await page.$eval('.bid-materials a[href^="https:"]',a=>a.href),'https://portfolio.example/our-work');
  await capture('.bid-list','입찰-제안비교');
  assert.equal(await page.$$eval('.bid-list li',els=>els.length),2);
  await page.evaluate(token=>localStorage.setItem('bt.token',token),bidder.token);await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForSelector('.bid-form');await page.setViewport({width:390,height:844});
  await page.locator('.bid-form input[name="company"]').fill('동백시공 추가안');
  await page.locator('.bid-form input[name="amount"]').fill('22400000');await page.locator('.bid-form input[name="days"]').fill('12');
  await page.locator('.bid-form input[type="radio"]:last-of-type').wait();
  await page.$$eval('.bid-form input[type="radio"]',els=>els[1].click());
  await page.locator('.bid-form [name="title"]').fill('진열대 재배치');await page.locator('.bid-form textarea').fill('중앙 진열대 위치 변경과 조명 교체');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bid-pdf-'));const pdf=path.join(dir,'company.pdf');
  const printPage=await browser.newPage();await printPage.setContent('<h1>Proposal</h1>');await printPage.pdf({path:pdf});await printPage.close();
  t.after(()=>{fs.unlinkSync(pdf);fs.rmdirSync(dir);});
  await (await page.$('[name="deck"]')).uploadFile(pdf);
  await (await page.$('[name="portfolio"]')).uploadFile(pdf);
  await page.locator('[name="portfolioUrl"]').fill('https://example.org/our-business');
  if (shots) {
    await page.setViewport({width:1365,height:1960});
    await capture('.bid-form','입찰-업체제출');
    await page.setViewport({width:390,height:844});
  }
  await page.locator('.bid-form button').click();await page.waitForFunction(()=>document.querySelectorAll('.bid-list li').length===3);
  assert.deepEqual(errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await capture('.bid-list li:nth-child(1)','입찰-모바일');

  const voterWallet=Keypair.generate().publicKey.toBase58();
  q.run("INSERT INTO deposits(id,venture_id,member_id,wallet,amount,status,units) VALUES('participant',?,?,?,10000,'confirmed',10000)",id,voter.id,voterWallet);
  q.run("UPDATE ventures SET status='construction',plan=json_set(plan,'$.interiorDecided',json_object('conceptId','basic')) WHERE id=?",id);
  for(const [i,amount] of [300000,700000].entries()) {
    const work=W.createWork({ventureId:id,kind:'construction',assigneeRole:'vendor',title:'공정 '+i});
    F.createSpend({ventureId:id,budgetCode:'interior',title:work.title,payeeName:'시공 업체(선정 전)',payeeWallet:null,amount,workItemId:work.id,needsVote:false});
  }
  kvSet('construction.'+id,{plannedAt:now(),quoteTotal:1000000});
  const poll=await get(base+'/vendor-proposal',{},voter);
  assert.equal((await get(base+'/vendor-proposal',{},voter)).id,poll.id);
  assert.match(poll.rule.text,/단독 최다 득표/);
  assert.equal((await request(base+'/quotes',offer,bidder)).status,409);
  await page.evaluate(token=>localStorage.setItem('bt.token',token),voter.token);
  await page.setViewport({width:1365,height:1720});
  await page.goto(host+'/?venture='+id+'&tab=community',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.opts button');
  const choice=await page.$$('.opts button');
  const winning=await Promise.all(choice.map(b=>b.evaluate(el=>el.textContent.includes('바다설계'))));
  const button=choice[winning.indexOf(true)];assert.ok(button);
  await capture('.props','입찰-참여자투표');
  await button.click();
  await page.waitForFunction(()=>document.body.innerText.includes('공정별 검수 지급계획'));
  const decided=G.getProposal(poll.id);
  assert.equal(decided.execution.status,'done',decided.execution.error);assert.equal(kvGet('construction.'+id).bidId,proposal.id);
  const spends=F.listSpends(id);assert.equal(spends.reduce((sum,s)=>sum+s.amount,0),21837319);
  assert.ok(spends.every(s=>s.payeeWallet===alternate && !s.executable));
  assert.equal(A.access(id,competitor).roles.includes('vendor'),true);assert.deepEqual(A.access(id,bidder).roles,[]);
  assert.equal((await get(base+'/bids')).open,false);
  const {contractSummary,hashRecord}=await import('../server/lib/contract-proof.js');
  const summary=contractSummary(id);
  assert.equal(summary.amount,21837319);assert.equal(summary.wallet,alternate);assert.equal(summary.receipt,null);
  const terms=JSON.parse(q.get('SELECT terms FROM contract_records WHERE venture_id=?',id).terms);
  const {createHash}=await import('node:crypto');
  const exported=await (await request(base+'/chain/contract.json')).text();assert.deepEqual(JSON.parse(exported),terms);
  assert.equal(createHash('sha256').update(exported).digest('hex'),summary.hash);
  assert.equal(hashRecord(terms),summary.hash);assert.equal(terms.files.length,4);
  assert.equal(terms.payments.reduce((sum,s)=>sum+s.amount,0),terms.amount);
  const phase=terms.payments[0].workId;
  W.requestInspection(competitor,phase);
  await assert.rejects(W.recordInspection(competitor,phase,{passed:true}),/다른 현장 담당자/);
  await assert.rejects(W.recordInspection(voter,phase,{passed:'false'}),/검수 결과/);
  await W.recordInspection(voter,phase,{passed:false,note:'마감 보완'});
  assert.ok(F.listSpends(id).every(s=>s.status!=='confirmed'));

  if (shots) {
    await page.goto(host+'/?venture='+id+'&tab=bids',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('.interior-bids')?.innerText.includes('시공 계약'));
    await capture('.interior-bids .sheet-sec','입찰-계약');
  }
  assert.deepEqual(errors,[]);
});

test('낙찰 보류 및 초과 예비비 부결은 재입찰을 열고, 별도 승인 뒤에만 계약을 반영한다', async () => {
  seedSolanaDemo();
  const B = await import('../server/lib/bids.js');
  const {ventureView} = await import('../server/lib/ventures.js');
  const id = 'v_bid_reserve';
  q.run("INSERT INTO ventures(id,name,status,lat,lng,sigungu,plan,plan_version,ir_version,funding,created_at,updated_at) SELECT ?,name,'construction',lat,lng,sigungu,json_set(plan,'$.interiorDecided',json_object('conceptId','basic')),plan_version,ir_version,funding,created_at,updated_at FROM ventures WHERE id='v_solana_demo'", id);
  const bidder = A.join('예비비시공','fixture-password');
  const voter = A.join('예비비참여','fixture-password');
  const wallet = Keypair.generate().publicKey.toBase58();
  A.linkWallet(bidder,wallet);
  q.run("INSERT INTO deposits(id,venture_id,member_id,wallet,amount,status,units) VALUES('reserve-member',?,?,?,10000,'confirmed',10000)",id,voter.id,Keypair.generate().publicKey.toBase58());
  const budget = F.budgetOf(ventureView(id)).codes;
  const extra = 12345;
  const work = W.createWork({ventureId:id,kind:'construction',assigneeRole:'vendor',title:'마감'});
  F.createSpend({ventureId:id,title:'검수 지급',budgetCode:'interior',amount:budget.interior,payeeName:'선정 전',payeeWallet:null,workItemId:work.id,needsVote:false});
  kvSet('construction.'+id,{plannedAt:now(),quoteTotal:budget.interior});
  const bid = B.submitBid(bidder,id,{company:'예비비시공',wallet,days:20,amount:budget.interior+extra,scope:'동선 개선 공사와 출입구 정비'});
  const choose = () => G.vote(B.proposeVendor(id).id,voter,bid);
  const reopened = await G.vote(B.proposeVendor(id).id,voter,'reopen');
  assert.equal(reopened.execution.status,'done');
  assert.equal(B.bidBoard(id,voter).open,true);
  const first = await choose();
  const rejected = await G.vote(first.execution.reserveProposalId,voter,'no');
  assert.equal(rejected.status,'rejected');
  assert.equal(B.bidBoard(id,voter).open,true);
  assert.equal(A.access(id,bidder).roles.length,0);
  const second = await choose();
  const approval = await G.vote(second.execution.reserveProposalId,voter,'yes');
  assert.equal(approval.execution.status,'done',approval.execution.error);
  const contract = B.bidBoard(id,voter).awarded;
  assert.equal(contract.amount,budget.interior+extra);
  assert.equal(W.getWork(work.id).dueAt,contract.dueAt);
  const charges = F.listSpends(id);
  assert.deepEqual(charges.map(row=>[row.budgetCode,row.amount]).sort(),[['interior',budget.interior],['reserve',extra]]);
  assert.ok(charges.every(row=>row.payeeWallet===wallet && !row.executable));
});
