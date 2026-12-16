// Icona di WorkShift Pro: orologio (turno in giallo) con spunta (timbratura confermata) su sfondo blu.
// Disegnata con campi di distanza e antialias 4x4, senza programmi di grafica: npm run icona (in mobile/).
// Genera le icone dell'app (iOS, Android adattiva e monocromatica, avvio) e quelle della versione web (public/).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { PNG } = require('pngjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'mobile', 'assets');

const hex = (h) => [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
const TOP = hex('#3b93f5'), BOT = hex('#123f78'), WHITE = [255,255,255], AMBER = hex('#fbbf24');
const C = 512, R = 300, RW = 62, CW = 72;
const A = [382,512], B = [474,604], Cc = [654,418];
const a0 = -Math.PI/2, a1 = Math.PI/6; // da ore 12 a ore 4: il turno
const segD = (p, a, b) => { const vx=b[0]-a[0], vy=b[1]-a[1]; const t=Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vy)/(vx*vx+vy*vy))); return Math.hypot(p[0]-a[0]-t*vx, p[1]-a[1]-t*vy); };
const ringD = (p) => Math.abs(Math.hypot(p[0]-C,p[1]-C)-R) - RW/2;
const arcD = (p) => { const ang=Math.atan2(p[1]-C,p[0]-C); if (ang>=a0 && ang<=a1) return ringD(p);
  const e = (a) => Math.hypot(p[0]-(C+R*Math.cos(a)), p[1]-(C+R*Math.sin(a))) - RW/2; return Math.min(e(a0), e(a1)); };
const checkD = (p) => Math.min(segD(p,A,B), segD(p,B,Cc)) - CW/2;
const rrectD = (p, rad) => { const h=512-rad; const qx=Math.abs(p[0]-512)-h, qy=Math.abs(p[1]-512)-h; return Math.hypot(Math.max(qx,0),Math.max(qy,0))+Math.min(Math.max(qx,qy),0)-rad; };

function render(size, { bg = 'full', glyph = true, scale = 1, mono = false }) {
  const png = new PNG({ width: size, height: size }); const k = 1024/size; const S = 4;
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    let acc=[0,0,0,0];
    for (let sy=0;sy<S;sy++) for (let sx=0;sx<S;sx++) {
      const p0=[(x+(sx+.5)/S)*k,(y+(sy+.5)/S)*k];
      let col=[0,0,0], a=0;
      if (bg !== 'none') { const inside = bg==='full' ? true : rrectD(p0,225) <= 0;
        if (inside) { const t=Math.min(1,Math.max(0,(p0[0]+p0[1])/2048)); col=TOP.map((v,i)=>v+(BOT[i]-v)*t); a=1; } }
      if (glyph) { const p=[C+(p0[0]-C)/scale, C+(p0[1]-C)/scale];
        const layers=[[ringD(p),WHITE],[arcD(p), mono?WHITE:AMBER],[checkD(p),WHITE]];
        for (const [d,c] of layers) if (d<=0) { col=c; a=1; } }
      acc[0]+=col[0]*a; acc[1]+=col[1]*a; acc[2]+=col[2]*a; acc[3]+=a;
    }
    const i=(y*size+x)*4, n=S*S;
    if (acc[3]>0) { png.data[i]=Math.round(acc[0]/acc[3]); png.data[i+1]=Math.round(acc[1]/acc[3]); png.data[i+2]=Math.round(acc[2]/acc[3]); }
    png.data[i+3]=Math.round(255*acc[3]/n);
  }
  return PNG.sync.write(png);
}
const files = {
  'icon.png': [1024, { bg: 'full' }],
  'android-icon-background.png': [512, { bg: 'full', glyph: false }],
  'android-icon-foreground.png': [512, { bg: 'none', scale: 0.82 }],
  'android-icon-monochrome.png': [512, { bg: 'none', scale: 0.82, mono: true }],
  'splash-icon.png': [1024, { bg: 'rounded' }],
  'favicon.png': [48, { bg: 'rounded' }],
  'apple-touch-icon.png': [180, { bg: 'full' }],
};
fs.mkdirSync(out, { recursive: true });
for (const [name, [size, opt]] of Object.entries(files)) { fs.writeFileSync(path.join(out,name), render(size,opt)); console.log('ok', name); }
// versione web: favicon e icona per "Aggiungi a Home" di Safari
const pub = path.join(root, 'public');
fs.mkdirSync(pub, { recursive: true });
fs.renameSync(path.join(out, 'apple-touch-icon.png'), path.join(pub, 'apple-touch-icon.png'));
fs.copyFileSync(path.join(out, 'favicon.png'), path.join(pub, 'favicon.png'));
