import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import '../../docs/pitch/story.js';

const temp=path.resolve('data/cache/product-pitch');
const assets={
  app:path.resolve('data/submission/gachi-demo.mp4'),
  money:path.join(temp,'money.mp4'),ir:path.join(temp,'ir-live.mp4'),
  calculator:path.join(temp,'calculator.mp4'),pilot:path.join(temp,'pilot.mp4')
};
const fps=30;
const full=[0,0,1920,1080];
const panel=[832,146,1088,612];
const body=[832,238,1088,612];
const upper=[768,50,1152,648];
const context=[384,82,1536,864];
function take(src,start,end,seconds,view=full,notice=''){
  return {src,start,end,seconds,view,notice};
}
const analysis=take('app',23.1,28.3,5.9,[704,134,1216,684]);
// Settle on the comparison panel before its copy is read. The right edge is fixed.
analysis.move={to:panel,first:9,last:111};
const edit=[
  [take('app',.65,16.65,16)],
  [take('money',0,24,24)],
  [take('app',122.14,132.02,11.5,body,'payment'),take('app',144.90,154.4,9.5,upper,'program')],
  [take('app',17.5,19.6,2.1),analysis,take('app',28.55,37.55,9,panel),take('app',38.68,45.38,10)],
  [take('ir',.10,7.8,8),take('app',54.28,63.28,9,panel,'devnet'),take('app',66.35,69.62,6)],
  [take('app',71.8,74.8,3,context,'staged'),take('app',81.6,87.4,5.8,panel),take('app',90.50,94.70,4.2,panel),take('app',100.70,104.20,3.5,body),take('app',105.1,110.50,5.4,body),take('app',118.4,121.50,3.1,upper)],
  [take('app',133.4,137.66,9,body,'ledger'),take('app',137.68,142.91,8,body)],
  [take('calculator',2.15,9.45,7.3,[768,386,1152,648]),take('pilot',1.0,8.3,7.3,body),take('app',157,161.4,4.4)]
];

function run(program,args){
  return new Promise((resolve,reject)=>{
    const p=spawn(program,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
    let log='';p.stderr.on('data',b=>log=(log+b).slice(-2000));
    p.once('error',reject);p.once('close',n=>n?reject(Error(log||program+' '+n)):resolve());
  });
}

function camera(shot){
  const [x,y,w,h]=shot.view;
  if(!shot.move){
    if(w===1920 && h===1080)return '';
    return ',crop='+[w,h,x,y].join(':')+',scale=1920:1080:flags=lanczos';
  }
  const {to,first,last}=shot.move;
  const [tx,ty,tw,th]=to;
  // perspective samples fractional source coordinates with a cubic kernel.
  // A quintic curve stops with zero velocity and acceleration at both endpoints.
  const u='clip((in-'+first+')/'+(last-first)+',0,1)';
  const blend=(a,b)=>a===b?String(a):"'st(0,"+u+");"+a+"+("+b+"-"+a+")*ld(0)^3*(10-15*ld(0)+6*ld(0)^2)'";
  const l=blend(x,tx),r=blend(x+w,tx+tw),t=blend(y,ty),b=blend(y+h,ty+th);
  return ',perspective=x0='+l+':y0='+t+':x1='+r+':y1='+t+':x2='+l+':y2='+b+':x3='+r+':y3='+b+':sense=source:interpolation=cubic:eval=frame';
}
const manifest=[];
let frame=0;
const totals=globalThis.GACHI_PITCH.map(c=>c.duration);
if(edit.length!==totals.length)throw Error('편집표와 대본 장 수가 다릅니다.');
for(const [chapter,shots] of edit.entries()){
  if(Math.abs(shots.reduce((s,c)=>s+c.seconds,0)-totals[chapter])>.001)throw Error('장면 길이 불일치 '+chapter);
  for(const shot of shots){
    const count=Math.round(shot.seconds*fps);
    manifest.push({...shot,chapter:chapter+1,startFrame:frame,count});frame+=count;
  }
}
await fs.mkdir(temp,{recursive:true});
await fs.writeFile(path.join(temp,'cut-list.json'),JSON.stringify(manifest,null,2));
for(const [i,s] of manifest.entries()){
  const args=['-hide_banner','-loglevel','error','-y','-ss',String(s.start),'-t',String(s.end-s.start),'-i',assets[s.src]];
  if(s.notice)args.push('-i',path.join(temp,'label-'+s.notice+'.png'));
  const picture='[0:v]setpts=PTS-STARTPTS,fps=30,scale=1920:1080:flags=lanczos'+camera(s)+',setsar=1,tpad=stop_mode=clone:stop_duration='+s.seconds+',format=yuv420p';
  const mark=s.notice?"[base];[base][1:v]overlay=44:H-h-34:enable='between(t,0.22,"+Math.min(s.seconds-.2,4.3)+")'[out]":'[out]';
  args.push('-filter_complex',picture+mark,'-map','[out]','-an','-frames:v',String(s.count),'-r','30','-c:v','libx264','-preset','veryfast','-crf','16','-threads','6','-pix_fmt','yuv420p','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-video_track_timescale','90000',path.join(temp,'take-'+i+'.mp4'));
  await run('ffmpeg',args);
}
await fs.writeFile(path.join(temp,'takes.txt'),manifest.map((_,i)=>"file 'take-"+i+".mp4'").join('\n')+'\n');
const result=path.join(temp,'gachi-pitch.mp4');
await run('ffmpeg',['-loglevel','error','-y','-f','concat','-safe','0','-i',path.join(temp,'takes.txt'),'-an','-c','copy','-movflags','+faststart',result]);
console.log(frame/fps+' seconds, '+manifest.filter(s=>s.src!=='money').reduce((s,a)=>s+a.count,0)/fps+' seconds of product footage.');
