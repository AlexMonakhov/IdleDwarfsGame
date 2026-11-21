// Маска зон из перекрашенной картинки листа: npm run sprites:mask-image -- <картинка> <имя листа> [--dark 0.15] [--blue-from 180]
//
// Картинка — тот же лист в той же раскладке кадров (любого размера: растягивается до размера атласа, пиксель берётся
// из ближайшего пикселя картинки, без смешивания). Зона пикселя — только по его оттенку, соседи не смотрятся:
// ближе к красному — зона A (красный), к зелёному — B (зелёный), к синему — C, отделка (синий).
// Границы оттенков: красный — до 60° и от 300°, зелёный — 60°..--blue-from (по умолчанию 180°, середина), синий — дальше.
// Бирюзовые линии (190–200°) по умолчанию уходят в синий; --blue-from 205 отдаст их зелёному.
// Почти чёрные пиксели (яркость ниже --dark, по умолчанию 0.15) — не красятся (чёрный): у них оттенка нет.
// Пиксели, прозрачные в атласе, в маску не попадают. Результат: src/assets/sprite-masks/<имя листа>.webp (без потерь).
const path = require('path');
const { execFileSync } = require('child_process');
const { PNG } = require('pngjs');
const ffmpeg = require('ffmpeg-static');

const args = process.argv.slice(2);
const option = (name, def) => { const i = args.indexOf(name); return i >= 0 ? +args[i + 1] : def; };
const DARK = option('--dark', 0.15);
const BLUE_FROM = option('--blue-from', 180);
const optionValues = new Set(['--dark', '--blue-from'].map(n => args.indexOf(n)).filter(i => i >= 0).map(i => i + 1));
const [imageFile, sheetArg] = args.filter((a, i) => !a.startsWith('--') && !optionValues.has(i));
if (!imageFile || !sheetArg) {
  console.log('npm run sprites:mask-image -- <картинка> <имя листа, например dwarf_idle_lvl4_blue_1> [--dark 0.15] [--blue-from 180]');
  process.exit(1);
}
const sheet = sheetArg.replace(/\.(webp|png)$/, '');
const ROOT = path.join(__dirname, '..', 'src', 'assets');
const decode = file => PNG.sync.read(execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'image2pipe', '-vcodec', 'png', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2 ** 30 }));

const atlas = decode(path.join(ROOT, 'sprite-atlas', `${sheet}.webp`));
const image = decode(path.resolve(imageFile));
const W = atlas.width, H = atlas.height;
const out = Buffer.alloc(W * H * 4);
const count = { red: 0, green: 0, blue: 0, black: 0 };

for (let y = 0; y < H; y++) {
  const iy = Math.min(image.height - 1, Math.floor(((y + 0.5) * image.height) / H));
  for (let x = 0; x < W; x++) {
    const q = (y * W + x) * 4;
    if (atlas.data[q + 3] < 8) continue;
    const ix = Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / W));
    const p = (iy * image.width + ix) * 4;
    const r = image.data[p], g = image.data[p + 1], b = image.data[p + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let color;
    if (max / 255 < DARK || max === min) color = 'black';
    else {
      // оттенок 0..360 и ближайший из трёх: красный 0, зелёный 120, синий 240
      let h = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
      h = (h * 60 + 360) % 360;
      color = h < 60 || h >= 300 ? 'red' : h < BLUE_FROM ? 'green' : 'blue';
    }
    count[color]++;
    out.set(color === 'red' ? [255, 0, 0, 255] : color === 'green' ? [0, 255, 0, 255] : color === 'blue' ? [0, 0, 255, 255] : [0, 0, 0, 255], q);
  }
}

const target = path.join(ROOT, 'sprite-masks', `${sheet}.webp`);
execFileSync(ffmpeg, [
  '-v', 'error', '-y',
  '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', '-',
  '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-frames:v', '1', target,
], { input: out, maxBuffer: 2 ** 30 });
const total = Object.values(count).reduce((a, b) => a + b, 0);
const share = n => `${((100 * n) / total).toFixed(1)}%`;
console.log(`${sheet}: картинка ${image.width}x${image.height} -> ${W}x${H}; красный ${share(count.red)}, зелёный ${share(count.green)}, синий ${share(count.blue)}, чёрный ${share(count.black)}`);
