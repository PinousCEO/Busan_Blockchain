"""Extract public pitch stills from the app capture at their native pixel coordinates."""
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps, ImageFont
ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'data/cache/product-pitch'
OUT=ROOT/'docs/pitch/assets/product'
OUT.mkdir(parents=True,exist_ok=True)
WORK.mkdir(parents=True,exist_ok=True)
def frame(src,second):
    path=WORK/(src+'-frame-'+str(second)+'.png')
    inp=ROOT/'data/submission/gachi-demo.mp4' if src=='app' else WORK/(src+'.mp4')
    subprocess.run(['ffmpeg','-v','error','-y','-ss',str(second),'-i',str(inp),'-frames:v','1',str(path)],check=True)
    return Image.open(path).convert('RGB')
def crop(key,src,t,rect,w,h):
    image=frame(src,t).crop(rect)
    # Resize without changing aspect. Small margins preserve original UI copy.
    target=(w*2,h*2)
    image.thumbnail(target,Image.Resampling.LANCZOS)
    background=Image.new('RGB',target,'#f7f7f2' if src!='money' else '#132632')
    if image.width<target[0] and image.height<target[1]:
        size=min(target[0]/image.width,target[1]/image.height)
        image=image.resize((round(size*image.width),round(size*image.height)),Image.Resampling.LANCZOS)
    background.paste(image,((target[0]-image.width)//2,(target[1]-image.height)//2))
    background.save(OUT/(key+'.jpg'),quality=94,subsampling=0)
def tag(key,words):
    font=ImageFont.truetype('C:/Windows/Fonts/malgunbd.ttf',26)
    p=Image.new('RGBA',(round(font.getlength(words))+38,55),(0,0,0,0))
    d=ImageDraw.Draw(p);d.rounded_rectangle((0,0,p.width-1,p.height-1),9,fill=(19,37,41,240));d.text((19,8),words,font=font,fill=(255,255,250));p.save(WORK/('label-'+key+'.png'))
for key,words in [('devnet','Solana Devnet · 테스트 토큰'),('staged','대연동 · 개업까지 진행한 시연 사업'),('ledger','매출과 비용은 시연용 입력'),('program','별도 배포한 Devnet 금고 프로그램'),('payment','대연동 시연 · 공정별 지급 내역')]:
    tag(key,words)
crop('map','app',14.3,(0,6,1920,798),1196,486)
crop('alternatives','app',31,(1297,202,1884,668),550,405)
crop('room','app',44,(90,160,1830,1015),621,405)
crop('ir','app',48.6,(150,130,1790,1005),595,407)
crop('explorer','app',68,(192,90,1713,998),563,407)
crop('bids','app',107,(1302,240,1883,992),591,399)
crop('contract','app',119,(1301,390,1884,770),563,399)
crop('divert','money',11.8,(175,173,1745,1050),590,385)
crop('protect','money',23.3,(175,173,1745,1050),563,385)
crop('paid','app',126,(1307,337,1881,783),591,399)
crop('checks','app',152.2,(1306,281,1881,851),563,399)
crop('daily','app',135.8,(1302,260,1882,934),591,399)
crop('share','app',139.6,(1301,223,1883,846),563,399)
crop('calculator','calculator',8.8,(1244,522,1860,1032),591,399)
crop('pilot','pilot',6.4,(1245,463,1865,835),563,399)

def excerpt(key, images, w, h):
    # Separate source excerpts retain their actual wording, controls and order.
    m=max(im.width for im in images)
    images=[im.resize((m,round(im.height*m/im.width)),Image.Resampling.LANCZOS) for im in images]
    sample=Image.new('RGB',(m,sum(im.height for im in images)+12*(len(images)-1)),'#f7f7f2')
    y=0
    for im in images:
        sample.paste(im,(0,y));y+=im.height+12
    target=(w*2,h*2);size=min(target[0]/sample.width,target[1]/sample.height)
    sample=sample.resize((round(sample.width*size),round(sample.height*size)),Image.Resampling.LANCZOS)
    background=Image.new('RGB',target,'#f7f7f2')
    background.paste(sample,((target[0]-sample.width)//2,(target[1]-sample.height)//2))
    background.save(OUT/(key+'.jpg'),quality=95,subsampling=0)
def dom(key):
    return Image.open(WORK/(key+'-dom.png')).convert('RGB')
excerpt('bids',[dom(n).crop((0,0,784,263)) for n in ['offer1','offer2']],591,399)
excerpt('contract',[dom('contract').crop((0,0,880,350))],563,260)
excerpt('paid',[dom('paid')],591,399)
excerpt('checks',[dom(n) for n in ['checks1','checks2','checks3']],563,399)
excerpt('daily',[dom('daily').crop((0,0,784,224))],591,220)
excerpt('ir',[Image.open(WORK/'ir-live.png').crop((60,134,1168,748))],595,407)
