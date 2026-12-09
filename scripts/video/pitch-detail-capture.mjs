import {launch,sleep} from './recorder.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
const out=path.resolve('data/cache/product-pitch');await fs.mkdir(out,{recursive:true});
const {page,browser}=await launch(1280,720,2);const base=process.env.DEMO_BASE||'http://localhost:8788';
async function open(tab,sel){await page.goto(base+'/?venture=v_1f9ae21a4f4a&tab='+tab,{waitUntil:'domcontentloaded'});await page.waitForSelector(sel);await sleep(600);}
async function snap(name,sel,needle='',height=0){
 const args=[sel,needle,height];const bounds=await page.evaluate(async ([sel,s,h])=>{
   const e=[...document.querySelectorAll(sel)].find(e=>e.innerText.includes(s));if(!e)throw Error(sel+' '+s);
   document.getElementById('pitch-excerpt')?.remove();
   // Freeze the real component and its typography so sticky navigation cannot
   // scroll across the evidence between measuring a DOM rect and capturing it.
   const copy=e.cloneNode(true), originals=[e,...e.querySelectorAll('*')],copies=[copy,...copy.querySelectorAll('*')];
   originals.forEach((node,i)=>{const cs=getComputedStyle(node),c=copies[i];for(const k of cs)c.style.setProperty(k,cs.getPropertyValue(k));c.style.animation='none';c.style.transition='none';c.style.opacity='1';c.style.transform='none';});
   const box=document.createElement('div');box.id='pitch-excerpt';const width=e.getBoundingClientRect().width;
   box.style.cssText='position:fixed;left:40px;top:15px;z-index:2147483647;background:white;overflow:hidden;pointer-events:none;width:'+width+'px;';
   copy.style.margin='0';box.append(copy);document.body.append(box);
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=box.getBoundingClientRect();
   return {x:b.left,y:b.top,width:b.width,height:Math.min(h||b.height,b.height,innerHeight-22)};
 },args);
 await page.screenshot({path:path.join(out,name+'-dom.png'),clip:bounds,captureBeyondViewport:false});
 await page.evaluate(()=>document.getElementById('pitch-excerpt')?.remove());}
try{
 await open('bids','.interior-bids .bid-numbers');
 await snap('contract','.interior-bids .sheet-sec','시공 계약');
 await snap('offer1','.interior-bids li:has(.bid-numbers)','바름시공',157);
 await snap('offer2','.interior-bids li:has(.bid-numbers)','해온공간',157);
 await open('invest','.spends li.confirmed');
 await snap('paid','.spends > li.confirmed','바닥',0);
 await page.$eval('.vp-run',e=>e.open=true);await sleep(500);
 await snap('checks1','.vp-run li','승인 없이 집행');
 await snap('checks2','.vp-run li','수취 계좌를 자기 계좌로');
 await snap('checks3','.vp-run li','같은 지출안을 한 번 더 집행');
 await open('ops','details.day[open]');
 await snap('daily','details.day[open]','2026-12-09',310);
}finally{await browser.close()}
