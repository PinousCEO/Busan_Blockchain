import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import puppeteer from 'puppeteer-core';
import sizeOf from 'image-size';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

process.env.DB_FILE = ':memory:';
process.env.IMAGE_PROVIDER = '';
const { config, ROOT } = await import('../server/config.js');
const { q } = await import('../server/db.js');
const { join, assignStaff } = await import('../server/auth.js');
const { saveListing } = await import('../server/lib/listings.js');
const { buildMcpServer } = await import('../server/mcp/registry.js');
const { default: mountIR } = await import('../server/routes/ir.js');
const { default: mountApi } = await import('../server/routes/api.js');
const { comparisonContext } = await import('../server/lib/photo-comparison.js');
const { editListingPhoto } = await import('../server/lib/photo-edit.js');

const standard = { id: 'c11', name: '단지 앞 찬방', tierId: 'standard', costMultiplier: 1,
  materials: '데코타일 바닥, 석고보드 도장 벽, 원목 무늬 맞춤 카운터, 스테인리스 조리대',
  features: ['입구 쪽 냉장 쇼케이스 2대','유리 너머로 조리대가 보이는 반개방 주방','사전 예약 픽업 선반','오늘의 메뉴 칠판'],
  palette: {wall:'#F4F1EA',floor:'#8C8478',accent:'#2F5D50',counter:'#D9CBB0',sign:'#1F3A33'} };

test('MCP → 공간 전후 비교 → 같은 3D 배치', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'busan-photo-test-'));
  config.uploadDir = temp; config.dataDir = temp;
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const listing = saveListing({ id:'L-photo', title:'시험 점포', provider:'test', lat:35.13, lng:129.09, sigungu:'남구',
    areaM2:{value:39.6}, monthlyRent:{value:400000}, deposit:{value:5000000}, status:{}, roadview:{}, evidence:[], photos:[] });
  const other = { ...standard, id:'custom', name:'다른 배치', tierId:'signature' };
  const plan = { listingId:listing.id, recommendedId:'a', isTest:true, alternatives:[{id:'a',typeId:'banchan', name:'시험 매장',
    recommendedConceptId:standard.id, concepts:[standard,other]}] };
  q.run("INSERT INTO ventures(id,name,sigungu,lat,lng,plan,plan_version,status) VALUES('v_photo','사진 비교','남구',35.13,129.09,?,1,'ir_open')",JSON.stringify(plan));
  const staff = join('현장담당', 'testing'); assignStaff('v_photo', staff.id, 'field', '현장 담당','검증');
  const client = new Client({ name:'photo-test',version:'1' });
  const [left,right] = InMemoryTransport.createLinkedPair();
  await buildMcpServer('digital-twin').connect(right); await client.connect(left); t.after(() => client.close());
  const selection = { venture_id:'v_photo', alternative_id:'a', concept_id:'c11' };
  const compare = async (extra = {}) => {
    const res = await client.callTool({ name:'compare_listing_photo', arguments:{...selection,...extra} });
    assert.ok(!res.isError, res.content[0].text); return JSON.parse(res.content[0].text);
  };
  const assets = path.join(ROOT,'web','public','space-examples');
  const app = express(); app.use(express.json()); app.use('/media/uploads',express.static(temp));
  app.get('/api/city', (req,res) => res.json({districts:{type:'FeatureCollection',features:[]},stats:[],grid:{cells:[],cellLat:.01,cellLng:.01}}));
  app.get('/api/mcp', (req,res) => res.json([]));
  app.get('/api/ventures/:id/progress', (req,res) => res.json({reports:[]}));
  app.get('/api/ventures/:id/scenes', (req,res) => res.json({cues:{},slides:{}}));
  mountIR(app); mountApi(app); app.use(express.static(path.join(ROOT,'web/dist')));
  app.use((e,req,res,next) => res.status(e.status || 500).json({error:e.message}));
  const server = app.listen(0,'127.0.0.1'); await once(server,'listening'); t.after(() => {server.closeAllConnections();server.close();});
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (suffix, body, member) => fetch(base+'/api/ventures/v_photo/photo-comparison/'+suffix, {method:'POST',headers:{
    'content-type':'application/json', ...(member ? {authorization:'Bearer '+member.token} : {})},body:JSON.stringify(body)});
  const executablePath = [process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  const browser=await puppeteer.launch({executablePath,headless:true,args:['--no-first-run','--disable-webgl']});
  t.after(() => browser.close()); const page=await browser.newPage();page.setDefaultTimeout(12000);
  await page.setViewport({width:1250,height:850});

  await t.test('예시는 일치하는 가안에만 표시되며 실사진보다 우선하지 않는다', async () => {
    const example = await compare();
    assert.equal(example.example,true);assert.equal(example.after_url,'/space-examples/banchan-standard.webp');
    assert.equal(example.model_preview.before_url,'/space-examples/current-3d.webp');
    assert.equal(example.model_preview.after_url,'/space-examples/banchan-standard-3d.webp');
    const savedSize=name=>{const {width,height}=sizeOf(fs.readFileSync(path.join(assets,name+'-3d.webp')));return [width,height];};
    for(const name of ['banchan-standard','banchan-essential','banchan-signature']) assert.deepEqual(savedSize(name),savedSize('current'));
    assert.equal((await compare({concept_id:'custom'})).before_url,null);
    for(const name of ['empty','banchan-standard','banchan-essential','banchan-signature']){
      const img=sizeOf(fs.readFileSync(path.join(assets,name+'.webp')));assert.deepEqual([img.type,img.width,img.height], ['webp',1536,1024]);
    }
    fs.copyFileSync(path.join(assets,'empty.webp'),path.join(temp,'room.webp'));
    fs.copyFileSync(path.join(assets,'banchan-standard.webp'),path.join(temp,'edit.webp'));
    fs.copyFileSync(path.join(assets,'banchan-signature.webp'),path.join(temp,'other.webp'));
    listing.photos.push({url:'/media/uploads/room.webp',kind:'interior'}); saveListing(listing);
    const real=await compare();assert.equal(real.example,false);assert.equal(real.before_url,listing.photos[0].url);assert.equal(real.after_url,null);
    assert.equal(real.model_preview,null);
    const foreign=await client.callTool({name:'compare_listing_photo',arguments:{...selection,photo_url:'/media/uploads/unregistered.webp'}});
    assert.ok(foreign.isError);
  });

  await t.test('원본·가안·담당 권한·사진 비율을 확인한 후에만 공개한다',async () => {
    const pair=await compare();
    const body={...selection,photo_url:pair.before_url,comparison_key:pair.comparison_key,after_url:'/media/uploads/edit.webp'};
    assert.equal((await call('publish',body)).status,401);
    assert.equal((await call('publish',body,join('일반회원','testing'))).status,403);
    assert.equal((await call('publish',{...body,concept_id:'custom'},staff)).status,409);
    assert.equal((await call('publish',{...body,after_url:body.photo_url},staff)).status,400);
    await page.setViewport({width:640,height:400});await page.screenshot({path:path.join(temp,'other-ratio.png')});
    assert.equal((await call('publish',{...body,after_url:'/media/uploads/other-ratio.png'},staff)).status,400);
    assert.equal((await call('prepare',body,staff)).status,503);
    assert.equal((await call('publish',body,staff)).status,200);
    assert.equal((await compare()).after_url,body.after_url);
    const alt=await compare({concept_id:'custom'});assert.equal(alt.available,false);
    assert.equal((await call('publish',{...body,concept_id:'custom',comparison_key:alt.comparison_key,after_url:'/media/uploads/other.webp'},staff)).status,200);
  });

  await t.test('확대 화면에서 원본·가안 픽셀이 달라지고 사진과 3D의 가안 선택이 양방향으로 연결된다', async () => {
    await page.setViewport({width:1250,height:850});
    await page.goto(base+'/?venture=v_photo&tab=space#compare',{waitUntil:'domcontentloaded'});
    const range=await page.waitForSelector('dialog[open] .space-frame input');
    await range.focus();await page.keyboard.press('End');
    const clip=await page.$eval('dialog .space-frame',el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width*.2,y:r.y+r.height*.55,width:60,height:60};});
    const before=await page.screenshot({clip});await page.keyboard.press('Home');
    assert.notDeepEqual(await page.screenshot({clip}),before);
    await page.select('dialog[open] select','custom');
    await page.waitForSelector('dialog[open] .space-after[src$="other.webp"]');
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('dialog[open] .space-after[src$="other.webp"]');
    await page.keyboard.press('Escape');assert.equal(await page.$('dialog[open]'),null);
    await page.click('.space-model-link');await page.waitForFunction(()=>document.querySelector('.stage-space h4')?.textContent.includes('다른 배치'));
    await page.click('.stage-space .seg-ctl button:first-child');await page.waitForSelector('.space-after[src$="edit.webp"]');
    await page.select('.space-pickers select','custom');await page.waitForFunction(()=>document.querySelector('.stage-space h4')?.textContent.includes('다른 배치'));
    assert.equal(await page.$eval('.space-pickers select',el=>el.value),'custom');
  });

  await t.test('편집기에 실제 원본과 같은 가안의 3D 렌더 두 장을 보내고 원본 비율로 돌려준다',async () => {
    listing.photos.push({url:'/media/uploads/other-ratio.png',kind:'exterior'});saveListing(listing);
    const c=comparisonContext({...selection,photo_url:'/media/uploads/other-ratio.png'});
    const result=await editListingPhoto(c,true,{capture:async(id,opts)=>{
      assert.equal(id,'v_photo');assert.deepEqual(opts,{altId:'a',conceptId:'c11',mode:'concept',preset:'front'});
      return {file:path.join(temp,'other-ratio.png')};
    }, request:async(url,{body})=>{
      assert.equal(new URL(url).pathname,'/v1/images/edits');
      const [original,reference]=body.getAll('image[]');assert.ok(original && reference);
      assert.deepEqual(Buffer.from(await reference.arrayBuffer()),fs.readFileSync(path.join(temp,'other-ratio.png')));
      const framed=Buffer.from(await original.arrayBuffer());const meta=sizeOf(framed);assert.equal(meta.width,1536);assert.equal(meta.height,1024);
      return Response.json({data:[{b64_json:framed.toString('base64')}]});
    }});
    const img=sizeOf(fs.readFileSync(path.join(temp,path.basename(result))));
    assert.ok(Math.abs(img.width/img.height-1.6)<0.002);
    assert.equal((await compare({photo_url:c.photo.url})).available,false);
  });

  await t.test('3D 전후를 같은 카메라로 회전하고 경계를 움직이면 각 쪽이 단독 보기와 일치한다',async t => {
    const gpu=await puppeteer.launch({executablePath,headless:true,args:['--no-first-run','--enable-unsafe-swiftshader']});
    t.after(()=>gpu.close());
    const p=await gpu.newPage();
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.setViewport({width:1150,height:790,hasTouch:true});
    await p.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await p.goto(base+'/?venture=v_photo&tab=space&concept=c11#compare-3d');
    await p.waitForSelector('.space-canvas[aria-busy="false"]').catch(async e=>{
      throw Error(e.message+' '+JSON.stringify({errors,studio:await p.$eval('body',el=>el.innerText.slice(-400))}));
    });
    const button=async(group,label)=>{
      const el=await p.waitForFunction((s,l)=>[...document.querySelectorAll(s+' button')].find(b=>b.textContent.trim()===l),{timeout:10000},group,label)
        .catch(async e=>{throw Error(label+' '+e.message+' '+JSON.stringify({errors,url:p.url(),body:await p.$eval('body',el=>el.innerText.slice(-700))}));});
      await el.asElement().click();await el.dispose();
    };
    const frame=()=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const bounds=()=>p.$eval('.studio-viewport',el=>{const b=el.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height};});
    assert.ok(await p.$('.studio-viewport.pair .studio-model canvas'));
    await button('.studio-modes','사진');
    await p.waitForSelector('.studio-viewport.pair .studio-pictures.photo .proposed img[src$="edit.webp"]');
    const equalPanes=()=>p.$$eval('.studio-pictures.photo>div',els=>els.map(el=>[el.clientWidth,el.clientHeight]));
    let panes=await equalPanes();
    assert.ok(Math.abs(panes[0][0]-panes[1][0])<=1 && panes[0][1]===panes[1][1]);
    await button('.studio-modes','3D 공간');
    // 사진에서 돌아오면 새 3D 장면이 재질과 조명을 다시 불러온다.
    await p.waitForSelector('.studio-model .space-canvas[aria-busy="false"]');
    await button('.studio-camera','조감');await button('.studio-views','겹쳐 보기');
    const {x,y,w,h}=await bounds();
    await p.mouse.move(x+w*.35,y+h*.57);await p.mouse.down();await p.mouse.move(x+w*.4,y+h*.54,{steps:5});await p.mouse.up();
    await p.mouse.wheel({deltaY:-90});
    await frame();
    const grab=async(f,view)=>{
      await p.waitForFunction(expected=>document.querySelector('.studio-model .space-canvas[aria-busy="false"]')?.dataset.renderedView===expected,{},view);
      await frame();
      const rect=await bounds();
      return Buffer.from(await p.screenshot({clip:{x:Math.floor(rect.x+rect.w*f),y:Math.floor(rect.y+rect.h*.35),width:Math.floor(rect.w*.29),height:Math.floor(rect.h*.50)}}));
    };
    // Compare decoded colours. MSAA can round boundary pixels differently with a scissor.
    const meanDifference=(a,b)=>p.evaluate(async(left,right)=>{
      async function pixels(data){
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const img=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
        const ctx=new OffscreenCanvas(img.width,img.height).getContext('2d');
        ctx.drawImage(img,0,0);const out=ctx.getImageData(0,0,img.width,img.height).data;
        img.close();return out;
      }
      const [a,b]=await Promise.all([pixels(left),pixels(right)]);
      let sum=0;for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
      return sum/(a.length*.75);
    },a.toString('base64'),b.toString('base64'));
    const left=await grab(.17,'wipe'),right=await grab(.54,'wipe');
    await button('.studio-views','전');
    const leftError=await meanDifference(left,await grab(.17,'before'));assert.ok(leftError<.5,'적용 전 픽셀 평균 차이 '+leftError);
    const beforeRight=await grab(.54,'before');
    await button('.studio-views','후');
    const rightError=await meanDifference(right,await grab(.54,'after'));assert.ok(rightError<.5,'적용 후 픽셀 평균 차이 '+rightError);
    assert.ok(await meanDifference(right,beforeRight)>2 || await meanDifference(left,await grab(.17,'after'))>2);
    await button('.studio-views','겹쳐 보기');
    const slider=await p.$('.studio-divider');await slider.focus();await p.keyboard.press('End');
    assert.equal(await slider.evaluate(el=>el.getAttribute('aria-valuenow')),'100');
    await p.keyboard.press('Home');assert.equal(await slider.evaluate(el=>el.getAttribute('aria-valuenow')),'0');
    await p.setViewport({width:390,height:844,hasTouch:true});await frame();
    await button('.studio-views','겹쳐 보기');
    await p.waitForFunction(()=>document.querySelector('.studio-divider')?.getAttribute('aria-valuenow')==='50');
    await p.$eval('.studio-divider',el=>el.scrollIntoView({block:'nearest',behavior:'instant'}));
    await frame();
    const b=await bounds(),touch=await p.createCDPSession(),pt=f=>({x:b.x+b.w*f,y:b.y+b.h/2});
    const handle=await p.$eval('.studio-divider',el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[handle]});
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[pt(.70)]});
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await p.waitForFunction(()=>{
      const pos=Number(document.querySelector('.studio-divider').getAttribute('aria-valuenow'));
      return pos>=68 && pos<=72;
    },{timeout:4000});
    await button('.studio-modes','사진');await button('.studio-views','나란히');panes=await equalPanes();
    assert.equal(panes[0][0],panes[1][0]);assert.ok(Math.abs(panes[0][1]-panes[1][1])<=1);
    assert.ok(await p.$eval('.studio-viewport',el=>el.clientHeight>el.clientWidth));
    await button('.studio-modes','3D 공간');await p.keyboard.press('Escape');assert.equal(await p.$('.space-studio'),null);
  });

  await t.test('도면과 계획 버전이 바뀌면 이전 사진 가안을 다시 쓰지 않는다',async () => {
    const key=(await compare()).comparison_key;
    listing.floorplan={kind:'polygon',unit:'m',source:'실측',areaM2:38,ceilingHeight:2.7,
      openings:[],rooms:[{name:'매장',areaM2:38,polygon:[[0,0],[5,0],[5,7.6],[0,7.6]]}]};saveListing(listing);
    const changed=await compare();assert.notEqual(changed.comparison_key,key);assert.equal(changed.available,false);
    q.run("UPDATE ventures SET plan_version=2 WHERE id='v_photo'");
    assert.notEqual((await compare()).comparison_key,changed.comparison_key);
  });
});
