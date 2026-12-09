import fs from 'node:fs/promises';
import path from 'node:path';
import {launch,sleep,screenRecorder} from './recorder.mjs';
const out=path.resolve('data/cache/product-pitch');await fs.mkdir(out,{recursive:true});
const {page,browser}=await launch(1280,720,1.5);
try{
 await page.goto((process.env.DEMO_BASE||'http://localhost:8788')+'/?venture=v_66e3ea029a43&tab=qa',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>[...document.querySelectorAll('.venture-panel button')].some(b=>b.innerText.includes('IR 발표 재생')));
 await page.evaluate(()=>[...document.querySelectorAll('.venture-panel button')].find(b=>b.innerText.includes('IR 발표 재생')).click());
 await page.waitForSelector('.player-prog button:nth-child(3)');await page.click('.player-prog button:nth-child(3)');await sleep(300);
 // Advance with the same public controls a judge can use, then hold the completed comparison.
 await page.click('.player [title="다음 문장"]');await sleep(350);await page.click('.player [title="다음 문장"]');await sleep(900);
 await page.screenshot({path:path.join(out,'ir-live.png')});console.log('on screen',await page.$eval('.player .ch-btn',e=>e.innerText));
 const active=await page.$('.player [title="정지"]');if(active)await active.click();
 const rec=await screenRecorder(page,path.join(out,'ir-live.mp4'),{width:1920,height:1080});await rec.started();
 await sleep(3400);await page.click('.close-player');await sleep(400);
 await page.evaluate(()=>{const p=document.querySelector('.venture-panel'),qa=p.querySelector('.qa');if(qa)p.scrollTo({top:p.scrollTop+qa.getBoundingClientRect().top-p.getBoundingClientRect().top-70,behavior:'smooth'});});
 await sleep(4000);await rec.stop();
}finally{await browser.close()}
