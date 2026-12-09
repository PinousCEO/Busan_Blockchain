// Render the pitch without commentary. The founder records the accompanying script.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch, probe } from './recorder.mjs';
import '../../docs/pitch/story.js';
const chapters=globalThis.GACHI_PITCH;
const out=path.resolve('data/submission'), cache=path.resolve('data/cache/gachi-pitch-studio');
const url=pathToFileURL(path.resolve('docs/pitch/index.html')).href;
const duration=chapters.reduce((n,c)=>n+c.duration,0);
const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t)%60).padStart(2,'0')+(t%1?'.5':'');
await fs.mkdir(cache,{recursive:true});
await fs.mkdir(out,{recursive:true});
let t=0;
const script=chapters.map((c,i)=>{
 const start=t;t+=c.duration;
 const lines=c.speech.map((line,n)=>c.beats?'['+stamp(start+c.beats[n])+'] '+line:line);
 return '## '+stamp(start)+' – '+stamp(t)+'　'+c.title+'\n\n'+lines.join('\n\n');
}).join('\n\n');
await fs.writeFile(path.join(out,'pitch-script.md'),'# 가치(Gachi) 피칭 녹음 대본\n\n전체 '+stamp(duration)+' · 정일현 발표\n\n시간은 무음 영상의 장면 시작과 끝입니다. 장면 제목은 건너뛰고 본문만 읽습니다. 문단 사이에는 숨을 한 번 고릅니다.\n\n'+script+'\n','utf8');
const shots=process.argv.includes('--shots'),pdfOnly=process.argv.includes('--pdf'),scriptOnly=process.argv.includes('--script');
const {browser,page}=await launch(1280,720,1.5);
try{
 if(!process.argv.includes('--video')){
   let cursor=0;
   const sections=chapters.map(c=>{
     const begin=cursor;cursor+=c.duration;
     const words=c.speech.map((s,n)=>'<p>'+(c.beats?'<small style="float:none;margin:0 3mm 0 0">'+stamp(begin+c.beats[n])+'</small>':'')+s+'</p>').join('');
     return '<section><h2><time>'+stamp(begin)+' – '+stamp(cursor)+'</time>'+c.title+'</h2>'+words+'</section>';
   });
   const sheets=[sections.slice(0,4),sections.slice(4)].map((items,i)=>'<article><header>Gachi　/　가치 <small>정일현　·　피칭 녹음 대본　'+(i+1)+' / 2</small></header>'+items.join('')+'</article>');
   await page.setContent('<html lang="ko"><meta charset="utf-8"><style>@page{size:A4;margin:16mm 18mm}*{box-sizing:border-box}body{font-family:"Noto Sans KR","Malgun Gothic",sans-serif;color:#172e28;margin:0}article{break-after:page}article:last-child{break-after:auto}header{font-size:22pt;font-weight:750;padding-bottom:8mm;border-bottom:1px solid #a8b9ad}small{float:right;font-size:10.5pt;margin-top:4mm;color:#456156}section{break-inside:avoid;margin-top:8mm}h2{font-size:13.5pt;margin:0 0 2.3mm}time{font-size:12pt;color:#9b381d;margin-right:5mm}p{font-size:13pt;line-height:1.62;margin:1.8mm 0;word-break:keep-all;letter-spacing:-.02em}</style><body>'+sheets.join('')+'</body></html>');
   await page.evaluate(()=>document.fonts.ready);
   const scriptName=process.argv.find(a=>a.startsWith('--script-name='))?.slice('--script-name='.length)||'gachi-recording-script.pdf';
   if(path.basename(scriptName)!==scriptName || !scriptName.endsWith('.pdf'))throw Error('Expected a PDF filename.');
   await page.pdf({path:path.join(out,scriptName),printBackground:true,preferCSSPageSize:true});
 }
 if(!process.argv.includes('--video')&&!scriptOnly){
   await page.goto(url+'?print=1',{waitUntil:'networkidle0'});await page.evaluate(()=>document.fonts.ready);
   const broken=await page.evaluate(()=>[...document.images].filter(i=>!i.complete||!i.naturalWidth).map(i=>i.src));
   if(broken.length)throw new Error('Missing pitch assets: '+broken.join(', '));
   const pdfFile=path.join(cache,'checked-deck.pdf');
   await page.pdf({path:pdfFile,printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false});
   await fs.copyFile(pdfFile,path.join(out,'gachi-pitch-deck.pdf'));
 }
 if(shots){
   await page.goto(url,{waitUntil:'networkidle0'});
   for(let i=0;i<chapters.length;i++){await page.evaluate(i=>pitch.show(i),i);await page.screenshot({type:'jpeg',quality:90,path:path.join(cache,'scene-'+(i+1)+'.jpg')});}
 }
 if(!shots&&!pdfOnly&&!scriptOnly){
   await import('./pitch-cut.mjs');
   const file=path.resolve('data/cache/product-pitch/gachi-pitch.mp4');
   const info=await probe(file);
   if(Math.abs(Number(info.format.duration)-duration)>.1||info.streams.length!==1||info.streams[0].width!==1920)throw new Error('Unexpected recording timing or streams: '+JSON.stringify(info));
   await fs.copyFile(file,path.join(out,'gachi-pitch.mp4'));
   console.log(info.format.duration+'s · 무음 피칭 영상');
 }
}finally{await browser.close()}

