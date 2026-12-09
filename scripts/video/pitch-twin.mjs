import * as T from 'three';

const V=(x,y,z)=>new T.Vector3(x,y,z);
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
const span=(t,a,b)=>smooth((t-a)/(b-a));
const lerp=T.MathUtils.lerp;
const cream=0xe7dfce, slate=0x263d4d, gold=0xe3ff52, coral=0xff7855, mint=0x70f0ba;
const A=V(-11,.6,-9.5), B=V(9,.6,-11.8), C=V(16,.6,8.5), bank=V(-3,.55,5), wallets=V(-16,.55,13);
const room=V(-11,1,-9.5), origin=V(0,0,0);
const unit=new T.BoxGeometry(1,1,1), temp=new T.Object3D();
function batch(parent,roughness=.74) {
  const items=[];
  return {box(x,y,z,w,h,d,c,angle=0){items.push([x,y,z,w,h,d,c,angle])},
    finish(){const mesh=new T.InstancedMesh(unit,new T.MeshStandardMaterial({roughness,metalness:.08}),items.length);
      items.forEach(([x,y,z,w,h,d,c,a],i)=>{temp.position.set(x,y,z);temp.rotation.set(0,a,0);temp.scale.set(w,h,d);temp.updateMatrix();mesh.setMatrixAt(i,temp.matrix);mesh.setColorAt(i,new T.Color(c));});
      mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;}};
}
function mesh(parent,geometry,material,x=0,y=0,z=0){
  const m=new T.Mesh(geometry,material);m.position.set(x,y,z);parent.add(m);return m;
}
const standard=(color,roughness=.6)=>new T.MeshStandardMaterial({color,roughness,metalness:.12});
const unlit=(color)=>new T.MeshBasicMaterial({color,toneMapped:false});
function cylinder(parent,x,y,z,r,h,c,sides=48){
  const m=mesh(parent,new T.CylinderGeometry(r,r,h,sides),standard(c),x,y,z);m.castShadow=true;m.receiveShadow=true;return m;
}
function ring(parent,x,y,z,r,c,thickness=.055){
  const m=mesh(parent,new T.TorusGeometry(r,thickness,8,80),unlit(c),x,y,z);m.rotation.x=-Math.PI/2;return m;
}
function polyline(parent,points,c,opacity=.85){
 const geo=new T.BufferGeometry().setFromPoints(points);
 const l=new T.Line(geo,new T.LineBasicMaterial({color:c,transparent:true,opacity}));parent.add(l);return l;
}
function panelTexture(name,color){
 const cv=document.createElement('canvas');cv.width=768;cv.height=128;
 const ctx=cv.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,768,128);
 ctx.fillStyle='#faf7e9';ctx.font='bold 76px "Malgun Gothic",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(name,384,63);
 const tx=new T.CanvasTexture(cv);tx.colorSpace=T.SRGBColorSpace;return tx;
}
function signage(parent,x,y,z,w,h,value,color){
 const mat=new T.MeshBasicMaterial({map:panelTexture(value,color)});
 mesh(parent,new T.PlaneGeometry(w,h),mat,x,y,z);
}
function haloTexture(){
 const cv=document.createElement('canvas');cv.width=cv.height=128;const c=cv.getContext('2d');
 const g=c.createRadialGradient(64,64,1,64,64,64);g.addColorStop(0,'rgba(255,255,255,.86)');g.addColorStop(.22,'rgba(255,255,255,.36)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(0,0,128,128);return new T.CanvasTexture(cv);
}
const haze=haloTexture();
function glow(parent,x,y,z,size,color,opacity=.42){
 const s=new T.Sprite(new T.SpriteMaterial({map:haze,color,transparent:true,opacity,blending:T.AdditiveBlending,depthWrite:false}));s.position.set(x,y,z);s.scale.setScalar(size);parent.add(s);return s;
}
function lights(s){
 s.add(new T.HemisphereLight(0xe2f3ff,0x728794,1.65));
 const key=new T.DirectionalLight(0xffe4b6,3);key.position.set(-27,47,23);key.castShadow=true;key.shadow.mapSize.set(2048,2048);
 Object.assign(key.shadow.camera,{left:-48,right:48,top:48,bottom:-48,far:155});key.shadow.normalBias=.035;key.shadow.bias=-.00025;s.add(key);
 const edge=new T.DirectionalLight(0x7dbfe7,1.2);edge.position.set(30,12,-30);s.add(edge);
}
function ground(s) {
 const m=mesh(s,new T.PlaneGeometry(550,550),standard(0x182d3c,1),0,-2.9,0);m.rotation.x=-Math.PI/2;m.receiveShadow=true;
}
function cityWorld(geo){
 const scene=new T.Scene();scene.background=new T.Color(0x112431);scene.fog=new T.FogExp2(0x122938,.006);lights(scene);ground(scene);
 const land=new T.Group();scene.add(land);
 const palette=[0x8298a3,0x6c898d,0x64818e,0x8a9c9e,0x708890];
 geo.districts.forEach((f,k)=>{for(const pts of f.rings){if(pts.length<4)continue;const shape=new T.Shape();pts.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();
   const base=new T.ExtrudeGeometry(shape,{depth:.66,bevelEnabled:false});base.rotateX(-Math.PI/2);
   const material=standard(f.name==='남구'?0xc9c4a0:palette[k%palette.length]);const m=mesh(land,base,material);m.receiveShadow=true;m.castShadow=true;
   polyline(land,pts.map(([x,z])=>V(x,.70,z)),0xd7eeeb,.54);
 }});
 const dem=geo.terrain;
 const height=(x,z)=>{const col=Math.round((x-dem.west)/dem.step),row=Math.round((z-dem.north)/dem.step);return .75+Math.max(0,dem.h[row*dem.cols+col]||0)/104;};
 const xyz=[],colours=[],indices=[],contours=[];
 const low=new T.Color(0x9aaca6),high=new T.Color(0x506f6e);
 for(let j=0;j<dem.rows;j++)for(let i=0;i<dem.cols;i++){
   const k=j*dem.cols+i,h=dem.h[k],x=dem.west+dem.step*i,z=dem.north+dem.step*j;
   xyz.push(x,.73+Math.max(0,h)/104,z);colours.push(...low.clone().lerp(high,Math.min(1,Math.max(0,h)/550)).toArray());
   if(i===0||j===0)continue;
   for(const tri of [[k-dem.cols-1,k-1,k],[k-dem.cols-1,k,k-dem.cols]]){
     if(tri.some(v=>dem.h[v]<0))continue;
     indices.push(...tri);
     const elev=tri.map(v=>dem.h[v]);
     for(let level=80;level<=Math.max(...elev);level+=80){
       const hits=[];
       for(let n=0;n<3;n++){const a=tri[n],b=tri[(n+1)%3],ha=dem.h[a],hb=dem.h[b];if((ha<level)===(hb<level))continue;
         const u=(level-ha)/(hb-ha);hits.push(lerp(xyz[a*3],xyz[b*3],u),.755+level/104,lerp(xyz[a*3+2],xyz[b*3+2],u));}
       if(hits.length===6)contours.push(...hits);
     }
   }
 }
 const terrain=new T.BufferGeometry();terrain.setAttribute('position',new T.Float32BufferAttribute(xyz,3));terrain.setAttribute('color',new T.Float32BufferAttribute(colours,3));terrain.setIndex(indices);terrain.computeVertexNormals();
 const relief=mesh(land,terrain,new T.MeshStandardMaterial({vertexColors:true,roughness:.91}));relief.receiveShadow=true;relief.castShadow=true;
 const isos=new T.BufferGeometry();isos.setAttribute('position',new T.Float32BufferAttribute(contours,3));
 land.add(new T.LineSegments(isos,new T.LineBasicMaterial({color:0xdeefe2,transparent:true,opacity:.34})));
 const blocks=batch(land);
 geo.texture.forEach(([x,z,n],i)=>{const h=Math.min(2.15,.12+Math.log(n+1)*.28),w=.19+(i%6)*.035;
   blocks.box(x,height(x,z)+h/2,z,w,h,w*1.37,i%7<2?0xe4dbc9:0xa4b7b8,(i%5)*.2);});blocks.finish();
 const points=new T.Group();land.add(points);
 const g=new T.BufferGeometry().setFromPoints(geo.listings.map(([x,z])=>V(x,height(x,z)+.9,z)));
 points.add(new T.Points(g,new T.PointsMaterial({size:.42,color:0xffec94,map:haze,transparent:true,depthWrite:false,blending:T.AdditiveBlending})));
 const chosen=batch(points);geo.ventures.forEach(([x,z])=>chosen.box(x,height(x,z)+.85,z,.18,2,.18,0xecff73));chosen.finish();
 const [x,z]=geo.daeyeon;const focus=ring(land,x,1.3,z,1.05,gold,.075);glow(land,x,1.3,z,4,gold);
 // A few subdued water contours keep scale visible while the camera descends.
 for(let j=0;j<20;j++)polyline(scene,Array.from({length:80},(_,k)=>V(-60+k*1.7,-2.83,28+j*1.35+Math.sin(k*.135+j*.07)*1.4)),0x6798aa,.22);
 return {scene,points,focus,daeyeon:V(x,1.5,z)};
}

function streetWorld(){
 const scene=new T.Scene();scene.background=new T.Color(0x142632);scene.fog=new T.FogExp2(0x233645,.007);lights(scene);ground(scene);
 const world=new T.Group();scene.add(world);
 const b=batch(world);b.box(0,-1.55,0,51.8,2.5,42.5,0x415a62);b.box(0,-.22,0,52,.45,42.8,0xaaa89b);
 b.box(0,.035,0,51.8,.08,42.6,0x5b6b70);
 // Pavement strips, road markings and small crosswalks are built at street scale.
 for(const z of [-16,0,17.5]){b.box(0,.09,z,51.5,.12,3.4,slate);for(let x=-24;x<25;x+=3.3)b.box(x,.166,z,1.5,.02,.09,0xc7cab5);}
 for(const x of [-21,1,21]){b.box(x,.10,0,2.8,.12,42.2,slate);for(let z=-19;z<21;z+=3.3)b.box(x,.174,z,.07,.02,1.3,0xc7cab5);}
 for(const x of [1,21,-21])for(let i=0;i<6;i++)b.box(x-1.1+i*.43,.18,2.2,.22,.03,1.28,0xe0dccc);
 // Kerbs, parking bays, bus shelter and shop deliveries give the block a human scale.
 for(const z of [-14,2.05,15.55])for(let i=0;i<33;i++)b.box(-24+i*1.48,.20,z,1.43,.19,.23,0xaaa99d);
 for(const [x,z,paint] of [[-15,17,0xc5ccb8],[-4,-16.6,0xbb6e47],[12,16.9,0x847c64],[17,-.8,0xf0deae],[-8,.85,0x8fa6b3]]){
   b.box(x,.57,z,2.7,.61,1.20,paint);b.box(x-.16,1.02,z,1.56,.36,.99,0x697d81);
   for(const a of [-.90,.92])for(const s of [-1,1])b.box(x+a,.34,z+s*.56,.45,.35,.18,0x334348);
   b.box(x+1.37,.65,z,.04,.12,.97,0xf3df9c);
 }
 for(const z of [-9,-5,-2]){b.box(-18.5,.17,z,2.8,.05,.07,0xd6d4be);}
 for(const x of [4.5,7.4])b.box(x,1.35,2.65,.09,2.5,.09,0x7a8c8d);
 b.box(6,2.62,2.65,3.5,.19,1.14,0x849a90);b.box(6,.71,2.62,2,.12,.48,0xaf8d69);
 function lot(x,z,w,d){b.box(x,.28,z,w,.38,d,0xbbbaaa);b.box(x,.5,z,w-.19,.08,d-.19,0xa9a89a);}
 function tower(x,z,w,d,h,seed){
   const y=.55;lot(x,z,w+.7,d+.7);
   b.box(x,y+h/2,z,w,h,d,[0xa3acaa,0xb4b5aa,0x94a7ab,0xd5cabb][seed%4]);
   b.box(x,y+h+.09,z,w+.23,.18,d+.23,0xb4bfbc);
   b.box(x+w*.16,y+h+.37,z-d*.10,w*.34,.6,d*.38,0x8e9d9a);
   for(let f=1;f<h/.93;f++) {
     for(let k=0;k<4;k++){const c=(f*5+k*3+seed)%13<3?0xe4c78b:0x506875;b.box(x-w*.35+k*w*.23,y+f*.88,z+d*.5+.035,w*.125,.47,.075,c);}
     for(let k=0;k<3;k++)b.box(x+w*.5+.022,y+f*.88,z-d*.32+k*d*.31,.065,.47,d*.15,0x627b84);
   }
 }
 // Distant housing and shops behind the three narrative sites.
 for(let i=0;i<9;i++)tower(-23+i*5.7,-18.85,3.6+(i%3)*.3,3.2,3.1+(i%4)*1.55,i+4);
 for(let i=0;i<5;i++)tower(-23.8,-10+i*5.2,2.9,3.1,3+(i%3)*.9,i+2);
 for(let i=0;i<5;i++)tower(24,-11+i*5,2.7,3.1,2.9+i%3,i+7);
 function tree(x,z,size){
   cylinder(world,x,.75,z,.10,1.15,0x6b6857,7);
   const leaf=mesh(world,new T.IcosahedronGeometry(size,1),standard(0x6d8877),x,1.2+size*.55,z);leaf.scale.y=1.18;leaf.castShadow=true;
 }
 [[-18,-4],[-17,-5.5],[3,-4],[4,-4],[12,-2],[17,-1],[8,11],[8,13],[-12,3],[20,14],[-19,-13],[-3,-13]].forEach(([x,z],i)=>tree(x,z,.65+(i%3)*.1));
 // Lamps and street furniture.
 for(const [x,z] of [[-19,1.9],[4,1.9],[19.1,1.9],[-1.1,16]]){
  b.box(x,1.8,z,.11,3.2,.11,0x77888b);b.box(x+.34,3.44,z,.83,.09,.12,0xa9b1aa);b.box(x+.72,3.4,z,.35,.1,.29,0xf4df9f);
 }
 const roofs=[], shutters=[], signs=[];
 function shop(p,w,d,h,mark,base,sign,letter){
   const x=p.x,z=p.z,y=.58;lot(x,z,w+1.65,d+1.75);
   b.box(x,y+.1,z,w,.20,d,0xddd0b5);b.box(x,y+h/2,z-d/2+.1,w,h,.20,base);
   for(const side of [-1,1]){b.box(x+side*(w/2-.11),y+h/2,z,.22,h,d,base);
     for(let k=0;k<3;k++)b.box(x+side*(w/2+.018),y+h*.57,z-d*.27+k*d*.27,.06,h*.28,d*.16,0x4f737e);}
   for(let i=0;i<5;i++){const xx=x-w/2+(i+.5)*w/5;
      if(i!==2)b.box(xx,y+h*.36,z+d/2,w/5-.12,h*.58,.1,0x5b7e83);
      b.box(xx-w/10,y+h*.39,z+d/2+.04,.105,h*.75,.14,0xe2ddd0);}
   b.box(x,y+h*.79,z+d/2+.03,w,h*.22,.29,0x2a434b);
   signage(world,x,y+h*.79,z+d/2+.20,w*.95,h*.195,sign,mark);
   if(letter!=='A')for(let j=0;j<14;j++){
     const c=j%2===0?(letter==='B'?0x9d7851:0x76928f):0xe1d7bb;
     b.box(x-w/2+w*(j+.5)/14,y+h*.65,z+d/2+.52,w/14,.10,1.04,c);
     b.box(x-w/2+w*(j+.5)/14,y+h*.62,z+d/2+1.01,w/14,.25,.08,c);
   }
   // Raised roof, parapet, seams, rooftop condenser and vents.
   const top=new T.Group();world.add(top);top.position.set(x,y+h,z);const roof=batch(top);
   roof.box(0,.09,0,w+.4,.18,d+.35,0xcac6b7);roof.box(0,.21,0,w-.1,.08,d-.15,0x969e99);
   for(const q of [-1,1]){roof.box(q*w/2,.29,0,.14,.4,d+.2,0xddd8c6);roof.box(0,.29,q*d/2,w,.4,.13,0xddd8c6);}
   for(let j=0;j<4;j++)roof.box(-w*.38+j*w*.25,.27,0,.04,.04,d-.4,0xb4b7a6);
   roof.box(-w*.22,.63,-d*.24,w*.34,.68,d*.25,0xc8c7b9);
   for(let j=0;j<6;j++)roof.box(-w*.34+j*.27,.99,-d*.24,.12,.035,d*.2,0x66777a);
   roof.finish();roofs.push({m:top,base:y+h});
   const shutter=new T.Group();world.add(shutter);shutter.position.set(x,y+h*.65,z+d/2+.22);
   const sh=batch(shutter);sh.box(0,-h*.3,0,w*.93,h*.60,.08,0x889394);
   for(let n=0;n<13;n++)sh.box(0,-n*h*.046,0.07,w*.94,.045,.065,0x566871);sh.finish();shutters.push(shutter);
   const star=glow(world,x,1.95,z+d/2+.3,5,letter==='A'?gold:coral,.0);signs.push(star);
 }
 shop(A,8.0,6.5,4.6,'#354945','A     반찬가게', 'A');
 shop(B,7.4,6.0,5.5,'#4d5355','B     임대 점포','B');
 shop(C,7.5,5.2,4.45,'#484b4d','C     공사 점포','C');
 shutters[1].scale.y=.09;shutters[2].scale.y=.18;
 // The room under A's roof is furnished as a small pick-up shop.
 const shopFit=new T.Group();world.add(shopFit);shopFit.position.copy(A);const fixtures=batch(shopFit);
 fixtures.box(0,.16,0,7.5,.19,6.0,0xd6bd99);
 for(const x of [-2.7,-.4,2]){fixtures.box(x,.72,-1.9,1.95,1,1.08,0xc79565);fixtures.box(x,1.26,-1.9,2.05,.12,1.18,0xf4e9cd);}
 fixtures.box(2.3,.8,.5,1.2,1.4,2.25,0xb48352);fixtures.box(2.3,1.55,.5,1.36,.14,2.38,cream);
 for(let i=0;i<6;i++)fixtures.box(-2.8+i*.92,1.4,-1.9,.57,.19,.44,i%2?0x9cad69:0xb56d46);
 fixtures.box(-2.7,1.02,1.85,1.63,1.9,.64,0x865f43);for(let i=0;i<3;i++)fixtures.box(-2.7,.42+i*.55,2.04,1.74,.095,.65,cream);
 for(let j=0;j<3;j++)for(let k=0;k<3;k++)fixtures.box(-3.21+k*.48,.59+j*.54,1.88,.34,.27,.28,k===1?0xb8995a:0xe1c49c);
 for(let k=0;k<4;k++)fixtures.box(.82+k*.43,1.68,.7,.31,.22,.32,k%2?0xb18759:0xb5ba7c);
 fixtures.box(-.65,.78,.5,1.9,1.08,1.16,0x986c4a);fixtures.box(-.65,1.37,.5,2.05,.14,1.30,0xf8e3b1);
 for(let k=0;k<4;k++)fixtures.box(-1.32+k*.46,1.49,.53,.36,.13,.57,k%2?0x817f42:0xb45e46);
 fixtures.finish();b.finish();
 // Raised physical terminals. The investor and the company remain spatially distinct.
 for(const [p,r] of [[wallets,2.0],[bank,2.65]]){
   cylinder(world,p.x,.61,p.z,r,.55,0x5d737c);cylinder(world,p.x,.97,p.z,r*.87,.22,0x283e4d);
   ring(world,p.x,1.1,p.z,r*.77,0xbad1cd,.052);
 }
 const vault=new T.Group();world.add(vault);vault.position.copy(bank);
 const vb=batch(vault);vb.box(0,1.08,0,2.85,1.52,2.15,0xb8c7c6);vb.box(0,1.14,1.11,2.5,1.24,.16,0x314c53);
 vb.box(0,1.96,0,2.95,.18,2.23,0xcad9d2);vb.finish();
 const dial=mesh(vault,new T.TorusGeometry(.40,.07,9,35),standard(0xe5e9da),0,1.12,1.27);dial.rotation.z=.3;
 const paths={};
 function cable(key,from,to,color,peak,side=0,dashed=false){
   const st=terminal(from),en=terminal(to);
   const a=st.clone().lerp(en,.28),b=st.clone().lerp(en,.7);a.y=peak;b.y=peak*.92;a.x+=side;b.x+=side;
   const curve=new T.CubicBezierCurve3(st,a,b,en);const geo=new T.TubeGeometry(curve,84,dashed?.065:.155,8,false);
   const wire=mesh(world,geo,unlit(color));const fogGlow=mesh(world,new T.TubeGeometry(curve,84,.30,8,false),new T.MeshBasicMaterial({color,transparent:true,opacity:.13,depthWrite:false,blending:T.AdditiveBlending}));
   const beads=[];for(let i=0;i<10;i++){const bead=mesh(world,new T.SphereGeometry(.235,12,8),unlit(color));beads.push(bead);}
   paths[key]={curve,wire,fogGlow,beads,dashed};
 }
 cable('in',wallets,bank,gold,5.2,-.8);cable('promise',bank,A,0xf1df9d,6.8,-2,true);
 cable('b',bank,B,coral,9,2);cable('c',bank,C,coral,7,1.6);cable('a',bank,A,mint,7,-.7);
 cable('out',A,wallets,gold,7,-1.5);
 const pulses=[A,B,C].map((p,i)=>ring(world,p.x,.62,p.z,4.9,i?coral:mint,.08));
 const coins=Array.from({length:10},()=>{const g=new T.Group();world.add(g);
   const body=mesh(g,new T.CylinderGeometry(.75,.75,.22,32),new T.MeshStandardMaterial({color:0xffc347,roughness:.29,metalness:.48,emissive:0x6c470b,emissiveIntensity:.35}));body.castShadow=true;
   ring(g,0,.123,0,.60,0xffdf88,.035);const mark=batch(g);mark.box(0,.13,.02,.54,.018,.09,0x9e711e);mark.box(0,.13,-.13,.54,.018,.08,0x9e711e);mark.finish();return g;});
 const gates=['b','c'].map((key,i)=>{const g=new T.Group();world.add(g);g.position.copy(paths[key].curve.getPoint(i?.27:.30));
   for(const a of [-.72,.72]){const bar=mesh(g,new T.BoxGeometry(.25,2.24,.24),unlit(0xff7959));bar.rotation.z=a;}glow(g,0,0,0,4.2,coral,.42);return g;});
 return {scene,world,roofs,shutters,shopFit,vault,paths,pulses,signs,coins,gates};
}

function terminal(site){
 const dz=site===A?4.35:site===B?4.6:site===C?4.2:site===bank?1.65:0;
 return V(site.x,site===bank||site===wallets?1.34:.77,site.z+dz);
}
function pile(site,n){
 const p=terminal(site);p.x+=(n%2-.5)*1.49;p.y+=Math.floor(n/2)*.24;return p;
}
function flight(coin,path,from,to,nFrom,nTo,u){
 if(u<=0){coin.position.copy(pile(from,nFrom));coin.rotation.x=0;return;}
 if(u>=1){coin.position.copy(pile(to,nTo));coin.rotation.x=0;return;}
 const p=path.curve.getPoint(smooth(u));
 const start=pile(from,nFrom).sub(terminal(from)).multiplyScalar(1-u);
 const end=pile(to,nTo).sub(terminal(to)).multiplyScalar(u);
 coin.position.copy(p.add(start).add(end));coin.rotation.x=Math.sin(u*Math.PI)*.85;
}
function route(path,amount,time,motion=true,stopAt=1) {
 const p=clamp(amount)*stopAt;
 for(const m of [path.wire,path.fogGlow]){
   m.visible=p>.003;m.geometry.setDrawRange(0,Math.floor(84*p)*8*6);
 }
 path.beads.forEach((b,i)=>{
   const u=((time*.19+i/8)%1+1)%1;
   b.visible=motion&&p>.03&&u<p&&i<(path.dashed?0:6);
   if(b.visible){b.position.copy(path.curve.getPoint(u));b.scale.setScalar(.84+.3*Math.sin(i+time*3));}
 });
}
function plateElement(parent,tag,cls){
 const d=document.createElement(tag);d.className=cls;parent.append(d);return d;
}
function createPitchTwin(host,{centered=false,lockedOverview=false}={}) {
 const renderer=new T.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
 renderer.setSize(1280,720,false);renderer.setPixelRatio(Math.min(1.5,window.devicePixelRatio||1));
 renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
 host.append(renderer.domElement);
 const photo=plateElement(host,'img','harbour');photo.src='assets/twin/busan-harbour.jpg';photo.alt='';
 const house=plateElement(host,'div','cutaway');const housePhoto=plateElement(house,'img','harbour');housePhoto.src='assets/twin/empty-house.jpg';housePhoto.alt='';
 const ns='http://www.w3.org/2000/svg',measure=document.createElementNS(ns,'svg');measure.setAttribute('viewBox','0 0 680 382.5');house.append(measure);
 const traces=['M 437 112 L 578 96 L 580 204 L 436 210 Z','M 437 211 L 581 207 L 580 284 L 435 302 Z'].map(d=>{
   const line=document.createElementNS(ns,'path');line.setAttribute('d',d);line.setAttribute('fill','none');line.setAttribute('stroke','#f2d689');line.setAttribute('stroke-width','.95');line.setAttribute('pathLength','1');line.setAttribute('stroke-dasharray','1 1');measure.append(line);return line;
 });
 const shade=plateElement(host,'div','film-shade');
 const evidence=plateElement(host,'div','evidence');
 const evidenceLabel=plateElement(evidence,'div','evidence-label'),evidenceImg=plateElement(evidence,'img','evidence-still'),evidenceVideo=plateElement(evidence,'video','evidence-video');
 evidenceVideo.muted=true;evidenceVideo.playsInline=true;evidenceVideo.preload='auto';
 const names={
   bank:plateElement(host,'div','map-label'),wallets:plateElement(host,'div','map-label'),
   A:plateElement(host,'div','map-label'),B:plateElement(host,'div','map-label'),C:plateElement(host,'div','map-label'),
   area:plateElement(host,'div','map-label'),result:plateElement(host,'div','scene-result')
 };
 for(const [key,element] of Object.entries(names))element.dataset.place=key;
 const geo=window.BUSAN_GEOMETRY, city=cityWorld(geo), street=streetWorld(), cam=new T.PerspectiveCamera(37,16/9,.12,500);
 let lastEvidence='',frameNum=0;
 function camera(target,offset,shift){
   cam.position.copy(target).add(offset);cam.lookAt(target);cam.updateProjectionMatrix();cam.projectionMatrix.elements[8]-=centered?0:shift;cam.updateMatrixWorld();
 }
 function name(key,p,h,txt,tone,visible=true){
   const el=names[key];if(!visible){el.hidden=true;return;}
   const q=V(p.x,p.y+h,p.z).project(cam), x=(q.x+1)*640, y=(1-q.y)*360;
   el.hidden=x<(centered?28:310)||x>1252||y<39||y>642;
   if(el.hidden)return;
   el.textContent=txt;el.dataset.tone=tone;el.style.left=x+'px';el.style.top=y+'px';
 }
 function result(value,tone='good'){
   const el=names.result;el.hidden=!value;if(value){el.textContent=value;el.dataset.tone=tone;}
 }
 function showEvidence(key,top,image,clip,alpha,still){
   evidence.hidden=!key||alpha<.01;
   if(evidence.hidden){if(!evidenceVideo.paused)evidenceVideo.pause();lastEvidence='';return;}
   evidence.style.opacity=alpha;evidence.style.transform='translateY('+((1-alpha)*12)+'px)';
   if(key!==lastEvidence){
     evidenceLabel.textContent=top;evidenceImg.src='assets/film/'+image;
     evidenceVideo.pause();evidenceVideo.removeAttribute('src');evidenceVideo.load();
     if(clip&&!still){evidenceVideo.src='assets/film/'+clip;evidenceVideo.play().catch(()=>{});}
     lastEvidence=key;
   }
   evidenceVideo.style.display=clip&&!still&&evidenceVideo.readyState>=2?'block':'none';
 }
 function draw(i,t,still=false){
   frameNum++;
   Object.values(names).forEach(e=>{e.hidden=true});
   let overlay=null;
   const inCity=i===0||(i===4&&t<7)||(i===7&&t>12);
   const harbour=i===0?(1-span(t,3.6,6.5)):(i===7?span(t,13,15.8)*.96:0);
   photo.style.opacity=harbour;photo.style.transform='scale('+(i===0?1.08-t*.003:1.03+(t-12)*.003)+')';
   const section=i===0?span(t,7.7,9.4)*(1-span(t,16.0,17.8)):0;
   house.style.opacity=section;house.style.transform='scale('+(1+span(t,8,17)*.046)+')';
   traces.forEach((line,n)=>line.setAttribute('stroke-dashoffset',1-span(t,9+n*1.1,11.5+n*1.1)));
   shade.style.opacity=1;
   if(inCity){
     const tCity=i===0?t:i===4?t+5:20-t*.4;
     const theta=.25+.16*Math.cos(tCity*.105);
     const drift=i===0?span(t,12.3,19):i===4?span(t,2.5,7):0;
     const target=origin.clone().lerp(city.daeyeon,drift*.80);target.z-=2.5*(1-drift);
     const distance=(i===0?83:79)*(1-.50*drift), ap=.73+.42*drift;
     camera(target,V(Math.sin(theta)*distance*.65,Math.sin(ap)*distance,Math.cos(ap)*distance),.31);
     city.points.visible=i===4;city.focus.visible=i===4||(i===0&&t>12.7);
     city.focus.scale.setScalar(1+.18*Math.sin(t*2.5));
     renderer.render(city.scene,cam);
     if(i===0&&t>6.1&&t<7.8)name('area',V(2.2,.5,2),2,'부산광역시','neutral');
     if((i===4&&t>2)||(i===0&&t>17.4))name('area',city.daeyeon,2,'남구  ·  대연동','gold');
   }else{
     const f=i===1?t/17:i===2?t/21:i===3?t/29:t/24;
     let target=V(0,.5,0),offset,shift=.33;
     if(i===1){const a=span(t,0,5.5);target=V(lerp(-9,-1,a),lerp(1.6,.55,a),lerp(-8,0,a));
        offset=V(lerp(11,14,a),lerp(16,36,a),lerp(20,51,a));}
     if(i===2){offset=V(14-12*f,36+3*Math.sin(f*2),51-2*f);}
     if(i===3){const a=span(t,0,6);target=V(lerp(-2,0,a),.6,lerp(4,0,a));
        offset=V(lerp(4,14,a)+f*2,lerp(23,36,a),lerp(34,50,a));}
     if(i===4){const a=span(t,7,13.4);target=V(-10.9,.7,-9.6);offset=V(12-7*a,17+5*a,22-15*a);shift=.33;}
     if(i===5){target=V(-10.8,1,-9);offset=V(13-9*f,15+3*f,20-2*f);shift=.29;}
     if(i===6){const a=span(t,10,20);target=room.clone().lerp(V(-10,.4,1),a);offset=V(11+4*a,14+11*a,19+14*a);}
     if(i===7){const a=span(t,0,12);target=room.clone().lerp(origin,a);offset=V(11+5*a,14+30*a,20+36*a);}
     if(lockedOverview && i>=1 && i<=3)camera(V(0,.6,0),V(12,37,50),0);
     else camera(target,offset||V(10,32,44),shift);
     const open=i===3?span(t,19,24):i===4?span(t,7,13):i>=5?1:0;
     const cut=i===4?span(t,7.2,12):i===5?1-span(t,7.5,14):0;
     street.shopFit.visible=open>.05;street.shopFit.scale.y=.05+.95*open;
     street.roofs[0].m.visible=cut<.999;street.roofs[0].m.scale.y=1-.92*cut;
     street.roofs[0].m.position.y=street.roofs[0].base+cut*2.5;
     street.shutters[0].scale.y=1-.965*open;
     street.vault.visible=i===3;
     for(const p of Object.values(street.paths))route(p,0,t,false);
     street.paths.promise.wire.material.opacity=i===2?.28:.82;street.paths.promise.wire.material.transparent=true;
     street.gates.forEach(g=>{g.visible=i===3&&t>5.9&&t<14.4;g.quaternion.copy(cam.quaternion);});
     let deposited=0,debited=0,arrivedB=0,arrivedC=0,arrivedA=0;
     for(const [n,coin] of street.coins.entries()){
       coin.visible=i>=1&&i<=3;if(!coin.visible)continue;
       if(i===1){const u=(t-3-n*.39)/1.85;flight(coin,street.paths.in,wallets,bank,n,n,u);deposited+=Number(u>=1);}
       if(i===2){const b=n<6,start=b?1.9+n*.54:7.5+(n-6)*.61,u=(t-start)/2.1;
         flight(coin,b?street.paths.b:street.paths.c,bank,b?B:C,n,b?n:n-6,u);
         debited+=Number(u>0);arrivedB+=Number(b&&u>=1);arrivedC+=Number(!b&&u>=1);}
       if(i===3){const u=n<3?(t-18.4-n*.67)/2.25:0;flight(coin,street.paths.a,bank,A,n,n,u);arrivedA+=Number(u>=1);debited+=Number(u>0);}
     }
     street.signs.forEach((s,j)=>{s.material.opacity=j===0?open*.45:0;});
     street.pulses.forEach(s=>s.visible=false);
     function pulse(n,k){const r=street.pulses[n];r.visible=k>.03;r.scale.setScalar(.95+.05*Math.sin(t*2.8));}
     if(i===1){
       route(street.paths.in,span(t,2.4,4.6),t,false);route(street.paths.promise,span(t,8,12),t,false);
       pulse(0,1);
       name('A',A,5.1,'A　약정 점포','gold');
       name('B',B,6.0,'B','neutral',t>5);name('C',C,5.1,'C','neutral',t>5);
       name('wallets',wallets,1.6,'투자자','neutral',t>4);
       name('bank',bank,2.7,deposited?'운영사　'+(deposited*100).toLocaleString('ko-KR')+'만 원':'운영사 계좌','gold',t>5);
     }else if(i===2){
       route(street.paths.promise,1,t,false);
       // Leave only a subdued architectural trace of the intended route.
       street.paths.promise.wire.material.transparent=true;street.paths.promise.wire.material.opacity=.32;
       route(street.paths.b,span(t,1,3.4),t,false);route(street.paths.c,span(t,6.3,9),t,false);
       name('A',A,5.1,'A　공사비 0원','neutral');
       name('B',B,6.1,arrivedB?'B　임대료 '+arrivedB*100+'만':'B　다른 점포','bad');
       name('C',C,5.0,arrivedC?'C　공사비 '+arrivedC*100+'만':'C　다른 점포','bad');
       name('bank',bank,2.7,'운영사　'+(debited===10?'잔액 0원':((10-debited)*100).toLocaleString('ko-KR')+'만'),'bad');
       street.signs[1].material.opacity=.54*arrivedB/6;street.signs[2].material.opacity=.54*arrivedC/4;
       pulse(1,span(t,4,6));pulse(2,span(t,8.5,11));
     }else if(i===3){
       const bad=span(t,4,6.3)*(1-span(t,13.5,16)), good=span(t,17,22);
       route(street.paths.b,bad,t,false,.30);route(street.paths.c,bad,t,false,.27);
       // Rejected payment paths stop at the vault. No token travels on either branch.
       if(bad>.25){result('×　수취 지갑 불일치  /  지급 거부','bad');}
       if(t>17.9)result(arrivedA===3?'✓　A 시공업체에 300만 원 지급':'현장 검수 완료  /  승인 금액 지급 중','good');
       route(street.paths.a,good,t,false);pulse(0,good);
       name('A',A,5.1,arrivedA?'A 시공업체　'+arrivedA*100+'만':'A　승인된 공정','good');
       name('B',B,6.0,'B','neutral',t>3);name('C',C,5.0,'C','neutral',t>3);
       name('bank',bank,3.0,'A 금고　잔액 '+((10-debited)*100).toLocaleString('ko-KR')+'만','gold');
     }else if(i===4){
       if(t<18)name('A',V(A.x,.7,A.z-3.3),cut>.95?4.8:5.2,'대연동　39.6㎡ 공간 시안','gold');
       const alpha=span(t,15.3,16.1)*(1-span(t,22.7,23.7));
       overlay=['ir','제품 화면  /  투자설명회','ir.jpg','ir.mp4',alpha];
     }else if(i===5){
       if(t<8.2)name('A',A,2,'대연동　반찬가게 시안','gold');
       const alpha=span(t,7.3,8.4)*(1-span(t,18.7,19.8));
       overlay=['bid','시연 계약  /  시공 입찰','bid.jpg','bid.mp4',alpha];
     }else if(i===6){
       if(t>13){route(street.paths.out,span(t,13,17.5),t,true);name('wallets',wallets,1.8,'참여자 지갑','gold');name('A',A,5.1,'A　사업 정산','good');result('별도 정산 기간　/　확정 이익 분배 예시','good');}
       const alpha=span(t,.6,1.4)*(1-span(t,11.9,13.3));
       overlay=['ops','시연 영업 자료  /  12월 9일','ops.jpg','ops.mp4',alpha];
     }
     renderer.render(street.scene,cam);
   }
   if(overlay)showEvidence(...overlay,still);else showEvidence('',null,null,null,0,still);
   return frameNum;
 }
 return {draw};
}
window.createPitchTwin=createPitchTwin;
