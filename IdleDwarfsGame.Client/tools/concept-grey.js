// Серая основа картинки-концепта для окрасов градиентами: node tools/concept-grey.js <картинка.png> <маска.png> <выход.png>
// Градиент шейдера берёт яркость пикселя (0.299 R + 0.587 G + 0.114 B), а у зон она очень разная: красные кристаллы
// тёмные, жёлтая броня светлая. Здесь яркость каждой зоны маски (A, B, C) растягивается на 0..1 по её 2-му и 98-му
// процентилю, поэтому любой градиент ложится на зону целиком. «Остальное» (контуры, ремни) остаётся своей яркостью.
const { PNG } = require('pngjs');
const fs = require('fs');
const [imageFile, maskFile, outFile] = process.argv.slice(2);
const image = PNG.sync.read(fs.readFileSync(imageFile));
const mask = PNG.sync.read(fs.readFileSync(maskFile));
const { width: W, height: H } = image;
const zoneOf = p => { const i = p * 4; return mask.data[i] > 127 ? 0 : mask.data[i + 1] > 127 ? 1 : mask.data[i + 2] > 127 ? 2 : 3; };
const lum = p => { const i = p * 4; return (0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2]) / 255; };
const values = [[], [], [], []];
for (let p = 0; p < W * H; p++) if (image.data[p * 4 + 3] > 127) values[zoneOf(p)].push(lum(p));
const ranges = values.map((list, z) => {
  if (z === 3 || list.length < 100) return [0, 1];
  list.sort((a, b) => a - b);
  return [list[Math.floor(list.length * 0.02)], list[Math.floor(list.length * 0.98)]];
});
const out = new PNG({ width: W, height: H });
for (let p = 0; p < W * H; p++) {
  const [lo, hi] = ranges[zoneOf(p)];
  const v = Math.round(255 * Math.min(1, Math.max(0, (lum(p) - lo) / Math.max(hi - lo, 0.01))));
  out.data.set([v, v, v, image.data[p * 4 + 3]], p * 4);
}
fs.writeFileSync(outFile, PNG.sync.write(out));
console.log('zone ranges (A, B, C):', ranges.slice(0, 3).map(r => r.map(x => x.toFixed(2)).join('..')).join(', '));
