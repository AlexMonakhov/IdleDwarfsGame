// Вырезать ровный фон у картинки-концепта: node tools/concept-cut-bg.js <картинка.png> <выход.png> <R,G,B фона, например 156,156,156>
// pure-bg interior holes >= 400 px also removed. Edge pixels get alpha by distance from BG.
const {PNG}=require('pngjs');const fs=require('fs');
const [inp,outp,bgArg]=process.argv.slice(2);const BG=bgArg.split(',').map(Number);
const src=PNG.sync.read(fs.readFileSync(inp));const W=src.width,H=src.height,ch=src.data.length/(W*H),d=src.data;
const rgb=p=>[d[p*ch],d[p*ch+1],d[p*ch+2]];
const pure=p=>{const c=rgb(p);return c.every((v,k)=>Math.abs(v-BG[k])<=12)};
// glow over bg: red goes up, green and blue stay or go down a bit
const like=p=>{const [r,g,b]=rgb(p);return pure(p)||(r>=BG[0]-6&&r<=252&&g<=BG[1]+10&&b<=BG[2]+10&&Math.min(g,b)>=120&&r-Math.min(g,b)<=105)};
const dist=p=>{const c=rgb(p);return Math.hypot(c[0]-BG[0],c[1]-BG[1],c[2]-BG[2])};
const comp=new Uint8Array(W*H),bg=new Uint8Array(W*H);const stack=[];
for(let s=0;s<W*H;s++){if(comp[s]||!like(s))continue;const px=[];let border=false,tinted=false,sum=0,pureN=0;stack.push(s);comp[s]=1;
  while(stack.length){const p=stack.pop();px.push(p);if(!pure(p))tinted=true;if(dist(p)<=22)pureN++;sum+=dist(p);const x=p%W,y=(p/W)|0;if(x===0||y===0||x===W-1||y===H-1)border=true;
    for(const q of [x>0?p-1:-1,x<W-1?p+1:-1,y>0?p-W:-1,y<H-1?p+W:-1])if(q>=0&&!comp[q]&&like(q)){comp[q]=1;stack.push(q)}}
  if(border||(px.length>=25&&sum/px.length<=14))for(const p of px)bg[p]=1;
  // замкнутый просвет с чистым фоном в середине и подкрашенным свечением краем: убрать его серую часть
  else if(pureN>=8)for(const p of px)if(dist(p)<=70)bg[p]=1}
// glow squeezed between flame lines: eat like-pixels near bg inward from the cut background, a few passes
for(let pass=0;pass<6;pass++){const add=[];for(let p=0;p<W*H;p++){if(bg[p]||!like(p)||dist(p)>75)continue;const x=p%W,y=(p/W)|0;
  if((x>0&&bg[p-1])||(x<W-1&&bg[p+1])||(y>0&&bg[p-W])||(y<H-1&&bg[p+W]))add.push(p)}for(const p of add)bg[p]=1;if(!add.length)break}
const out=new PNG({width:W,height:H});
for(let p=0;p<W*H;p++){const c=rgb(p);let a=255;
  if(bg[p])a=0;else{const x=p%W,y=(p/W)|0;let near=false;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx>=0&&yy>=0&&xx<W&&yy<H&&bg[yy*W+xx])near=true}
    if(near){const dist=Math.hypot(c[0]-BG[0],c[1]-BG[1],c[2]-BG[2]);a=Math.round(255*Math.min(1,dist/90))}}
  out.data.set([...c,a],p*4)}
fs.writeFileSync(outp,PNG.sync.write(out));
