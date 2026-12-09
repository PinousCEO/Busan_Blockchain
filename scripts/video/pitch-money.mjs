import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {launch,ffmpeg} from './recorder.mjs';

const out=path.resolve('data/cache/product-pitch');
await fs.mkdir(out,{recursive:true});
const {page,browser}=await launch(1280,720,1.5);
const staging=path.join(out,'money-render.mp4');
let encoder;
try{
  await page.goto(pathToFileURL(path.resolve('docs/pitch/money.html')).href,{waitUntil:'networkidle0'});
  await page.evaluate(()=>document.fonts.ready);
  const cdp=await page.createCDPSession();
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:1280,height:720,screenWidth:1280,screenHeight:720,deviceScaleFactor:1.5,mobile:false});
  encoder=spawn(ffmpeg,['-y','-v','error','-f','image2pipe','-framerate','30','-c:v','mjpeg','-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','15','-pix_fmt','yuv420p',staging],{stdio:['pipe','ignore','inherit'],windowsHide:true});
  const done=once(encoder,'close');
  for(let frame=0;frame<720;frame++){
    await page.evaluate(frame=>window.film.show(frame/30),frame);
    const {data}=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:96,fromSurface:true,clip:{x:0,y:0,width:1280,height:720,scale:1}});
    const jpeg=Buffer.from(data,'base64');
    if(!encoder.stdin.write(jpeg))await once(encoder.stdin,'drain');
    if(frame===345||frame===700){
      const still=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:96,fromSurface:true,clip:{x:0,y:120,width:954,height:592,scale:1}});
      await fs.writeFile(path.resolve('docs/pitch/assets/product',frame===345?'divert.jpg':'protect.jpg'),Buffer.from(still.data,'base64'));
    }
    if(frame%180===0)console.log('3D frame',frame,'/ 720');
  }
  encoder.stdin.end();
  const [code]=await done;if(code!==0)throw Error('Failed to encode the money sequence: '+code);
  await fs.rename(staging,path.join(out,'money.mp4'));
}finally{if(encoder && encoder.exitCode===null)encoder.kill();await browser.close();}
