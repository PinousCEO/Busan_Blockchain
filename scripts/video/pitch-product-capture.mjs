// Capture the public calculator and pilot workflow without saving any business data.
import path from 'node:path';
import fs from 'node:fs/promises';
import { launch, sleep, screenRecorder } from './recorder.mjs';
const out = path.resolve('data/cache/product-pitch');
await fs.mkdir(out,{recursive:true});
const url = new URL('/?venture=v_66e3ea029a43&tab=analysis',process.env.DEMO_BASE || 'http://localhost:8788');
const {browser,page}=await launch(1280,720,1.5);
try {
  await page.goto(url.href,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#daily-orders');
  await page.evaluate(()=>{const cursor=document.createElement('div');cursor.style.cssText='position:fixed;z-index:999999;width:14px;height:14px;border-radius:50%;border:2px solid white;background:#c6402d;box-shadow:0 0 0 2px #87352099;pointer-events:none;transform:translate(-50%,-50%);left:-99px';document.body.append(cursor);document.addEventListener('mousemove',e=>{cursor.style.left=e.clientX+'px';cursor.style.top=e.clientY+'px'});});
  const scroll=async sel=>{await page.$eval('.venture-panel',(p,sel)=>{const e=p.querySelector(sel);p.scrollTo({top:p.scrollTop+e.getBoundingClientRect().top-p.getBoundingClientRect().top-70,behavior:'instant'});},sel);await sleep(450);};
  await scroll('.demand-calculator');
  const knob=await page.$('#daily-orders');
  const rect=await knob.boundingBox();
  const range=await knob.evaluate(e=>[+e.min,+e.max,+e.value]);
  const xAt=v=>rect.x+7+(rect.width-14)*(v-range[0])/(range[1]-range[0]);
  const yy=rect.y+rect.height/2;
  const rec=await screenRecorder(page,path.join(out,'calculator.mp4'),{width:1920,height:1080});await rec.started();
  await sleep(1200);await page.mouse.move(xAt(range[2]),yy,{steps:16});await knob.focus();
  for(let n=0;n<12;n++){await page.keyboard.press('ArrowLeft');await sleep(130);}
  await sleep(3600);
  if(await knob.evaluate(e=>+e.value)===range[2])throw Error('계산기에 변경값이 적용되지 않았습니다.');
  console.log('calculation',range[2],await knob.evaluate(e=>+e.value),await page.$eval('.calc-grid',e=>e.innerText.slice(0,100)));
  await rec.stop();
  await page.goto(url.href.replace('tab=analysis','tab=overview'),{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.pilot-evidence');await scroll('.pilot-evidence');
  const recording=await screenRecorder(page,path.join(out,'pilot.mp4'),{width:1920,height:1080});await recording.started();
  await sleep(2600);await page.click('.pilot-evidence button.link');await page.waitForSelector('.pilot-work');await sleep(850);
  await scroll('.pilot-work');await sleep(4300);await recording.stop();
}finally{await browser.close();}
