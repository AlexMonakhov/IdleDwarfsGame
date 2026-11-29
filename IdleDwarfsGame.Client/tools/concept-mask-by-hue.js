// Маска зон для одной картинки по оттенку (концепт в /dwarf-patterns, вид «Картинка»): node tools/concept-mask-by-hue.js <картинка.png> <маска.png> <отладка.png> [порог насыщенности кристаллов, 0.58 — без кожи, 0.25 — с лицом] [строка, выше которой тёплое — пламя, в A]
// Красные кристаллы, борода, меч -> A (красный), жёлтая броня -> B (зелёный), зелёный кант, руны и синий плащ -> C (синий), кожа, мех, пояс, линии -> чёрный.
// Маску потом в lossless webp: src/assets/pattern-concepts/<имя>_mask.webp
const {PNG}=require('pngjs');
const SKIN_MAX=+(process.argv[5]||0.58);
// выше этой строки тёплые оттенки (пламя на мече) — кристаллы, а не броня; 0 — выключено
const FIRE_Y=+(process.argv[6]||0);const fs=require('fs');
const im=PNG.sync.read(fs.readFileSync(process.argv[2]));const d=im.data,W=im.width,H=im.height;
const out=new PNG({width:W,height:H}),dbg=new PNG({width:W,height:H});const cnt={A:0,B:0,C:0,K:0};
for(let i=0;i<d.length;i+=4){
  if(d[i+3]<8){continue}
  const r=d[i]/255,g=d[i+1]/255,b=d[i+2]/255;const mx=Math.max(r,g,b),mn=Math.min(r,g,b),c=mx-mn;const s=mx?c/mx:0;
  let h=c?(mx===r?((g-b)/c)%6:mx===g?(b-r)/c+2:(r-g)/c+4):0;h=(h*60+360)%360;
  let z='K';
  if(mx>=0.15&&(s>=0.3||(h>=320&&s>=0.12))){
    // кожа тоже красная, но приглушённая (насыщенность 0.3..0.58) — кристаллам нужна насыщенность выше
    // или бледный блик (насыщенность ниже 0.3 при яркости от 0.8, как грани меча)
    if(FIRE_Y&&(i/4/W|0)<FIRE_Y&&h>=14&&h<68) z='A';
    else if(h>=320||h<14) z=(s>=SKIN_MAX||(h>=320&&s<0.3&&mx>=0.8))?"A":"K";
    else if(h>=24&&h<68) z=s>=0.42?'B':'K';
    else if(h>=68&&h<235) z='C';
  }
  cnt[z]++;
  const col=z==='A'?[255,0,0]:z==='B'?[0,255,0]:z==='C'?[0,0,255]:[0,0,0];
  out.data.set([...col,255],i);
  const dc=z==='A'?[255,80,160]:z==='B'?[80,200,255]:z==='C'?[255,230,0]:[d[i]*0.3,d[i+1]*0.3,d[i+2]*0.3];
  dbg.data.set([...dc.map(Math.round),255],i);
}
fs.writeFileSync(process.argv[3],PNG.sync.write(out));fs.writeFileSync(process.argv[4],PNG.sync.write(dbg));
const t=Object.values(cnt).reduce((a,b)=>a+b);console.log(Object.entries(cnt).map(([k,v])=>k+' '+(100*v/t).toFixed(1)+'%').join(', '));
