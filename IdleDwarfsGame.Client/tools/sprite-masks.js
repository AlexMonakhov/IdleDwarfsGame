// Маски зон окрасов: npm run sprites:masks [-- часть_имени] [--force] [--preview папка]
//
// Атлас: src/assets/sprite-atlas/{имя}.webp
// Маска: src/assets/sprite-masks/{имя}.webp (без потерь) — тот же размер и та же раскладка кадров, что у атласа.
//        Красный — зона A: кристаллы (борода, плечи, меч, корона; у 2-го ранга борода — волосы цвета стихии).
//        Зелёный — зона B: одежда и броня, всё остальное.
//        Синий — зона C: отделка (плащ, пояс, кант, руны). Скрипт её не ищет — только руками; без отдельного окраса
//        отделка красится как броня.
//        Чёрный — не красится: кожа (лицо, ладони) вместе с глазами.
//        Каждый непрозрачный пиксель атласа попадает ровно в одну из трёх групп.
// Как делится лист:
//   1. Кристаллы — пиксели, подходящие под ключ зоны A листа из src/battle/patternZones.json (ключ "{цвет}-{ранг}",
//      оттенок, насыщенность, яркость — как шейдер красит лист без маски, services/pixiFx/units/recolor.ts).
//   2. Кожа — светлый тёплый ненасыщенный цвет (оттенок 345–45°, насыщенность SKIN_SAT, яркость от SKIN_VAL).
//   3. Остальное — одежда и броня.
//   Потом чистка: сглаживание большинством 3x3, мелкие островки любой группы отдаются соседям (порог растёт
//   с размером клетки), а то, что почти со всех сторон окружено кожей (глаза, тени на лице), становится кожей.
//
// Маски можно править руками в любом редакторе с WebP (атлас — слоем под маской): закрасить чистым красным (#ff0000),
// зелёным (#00ff00), синим (#0000ff) или чёрным. Сохранять WebP без потерь (lossless), иначе цвета поплывут.
// Поэтому готовая маска не перезаписывается; --force — пересобрать заново (ручные правки пропадут).
// --preview папка — для каждого листа ещё и кадр с наложенной маской (проверить глазами).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { PNG } = require('pngjs');
const ffmpeg = require('ffmpeg-static');

const ROOT = path.join(__dirname, '..', 'src');
const ATLAS = path.join(ROOT, 'assets', 'sprite-atlas');
const MASKS = path.join(ROOT, 'assets', 'sprite-masks');
const META = JSON.parse(fs.readFileSync(path.join(ATLAS, 'atlas-meta.json'), 'utf8'));
const ZONES = JSON.parse(fs.readFileSync(path.join(ROOT, 'battle', 'patternZones.json'), 'utf8'));
const SPRITE_FILE = /^dwarf_[a-z]+_lvl(\d+)_([a-z]+)_\d+\.webp$/;

const NONE = 0, CRYSTAL = 1, ARMOR = 2, SKIN = 3;
// Кожа: тёплый оттенок, мало насыщенности, светлая (тёмная коричневая кожа ремней и дерево темнее)
const SKIN_SAT = [0.08, 0.42];
const SKIN_VAL = 0.45;
// Пиксели прозрачнее этого в маску не попадают
const MIN_ALPHA = 8;
// Островки меньше этого (в пикселях клетки стойки 547 px, для других клеток — пропорционально площади) отдаются соседям
const MIN_ISLAND = { [CRYSTAL]: 14, [ARMOR]: 14, [SKIN]: 60 };
// Сколько границы островка должно быть кожей, чтобы он стал кожей (глаза), и его наибольший размер
const ENCLOSED_SHARE = 0.8;
const ENCLOSED_MAX = 260;
// С какой насыщенности кристалл растёт и в пиксели, похожие на броню (по цвету листа). Только там, где тёмные грани
// кристаллов насыщеннее брони: у зелёного броня тусклая, а у пурпурного, фиолетового и синего она такая же яркая.
const VIVID = { green: 0.6 };

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const band = (x, lo, hi, soft) => smoothstep(lo - soft, lo, x) * (1 - smoothstep(hi, hi + soft, x));

// Как zoneMask в шейдере: 0..1
const zoneWeight = (h, s, v, key) => {
  if (!key) return 0;
  const hue = (((key.hue % 360) + 360) % 360) / 360;
  const width = Math.min(key.width, 180) / 360;
  const d = Math.abs(((h - hue + 0.5) % 1 + 1) % 1 - 0.5);
  const mh = width >= 0.5 ? 1 : 1 - smoothstep(width, width + key.soft, d);
  return mh * band(s, key.satMin, key.satMax, key.soft) * band(v, key.valMin, key.valMax, key.soft);
};

const rgbToHsv = (r, g, b) => {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = ((h / 6) % 1 + 1) % 1;
  }
  return [h, max ? d / max : 0, max];
};

const isSkin = (h, s, v) => (h <= 45 / 360 || h >= 345 / 360) && s >= SKIN_SAT[0] && s <= SKIN_SAT[1] && v >= SKIN_VAL;

const decode = file => PNG.sync.read(execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'image2pipe', '-vcodec', 'png', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2 ** 30 }));

const neighbours4 = (p, W, H) => {
  const x = p % W, y = (p / W) | 0, out = [];
  if (x > 0) out.push(p - 1);
  if (x < W - 1) out.push(p + 1);
  if (y > 0) out.push(p - W);
  if (y < H - 1) out.push(p + W);
  return out;
};

// Сглаживание большинством 3x3 по непрозрачным пикселям
function majority(label, W, H) {
  const out = Uint8Array.from(label);
  const count = [0, 0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (!label[p]) continue;
    count[1] = count[2] = count[3] = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      count[label[yy * W + xx]]++;
    }
    let best = label[p];
    for (let l = 1; l <= 3; l++) if (count[l] > count[best]) best = l;
    out[p] = best;
  }
  return out;
}

// Островки: мелкие отдаются самой частой соседней группе; окружённые кожей становятся кожей
function islands(label, W, H, scale) {
  const seen = new Uint8Array(label.length);
  const comp = [];
  for (let s = 0; s < label.length; s++) {
    if (!label[s] || seen[s]) continue;
    const l = label[s];
    comp.length = 0;
    comp.push(s);
    seen[s] = 1;
    const border = [0, 0, 0, 0];
    for (let k = 0; k < comp.length; k++) {
      for (const n of neighbours4(comp[k], W, H)) {
        if (label[n] === l) {
          if (!seen[n]) { seen[n] = 1; comp.push(n); }
        } else border[label[n]]++;
      }
    }
    const edge = border[1] + border[2] + border[3];
    let target = 0;
    if (l !== SKIN && comp.length <= ENCLOSED_MAX * scale && edge && border[SKIN] / (edge + border[0]) >= ENCLOSED_SHARE) target = SKIN;
    else if (comp.length < MIN_ISLAND[l] * scale && edge) {
      for (let m = 1; m <= 3; m++) if (m !== l && (!target || border[m] > border[target])) target = m;
    }
    if (target) for (const p of comp) label[p] = target;
  }
}

// Наращивание кристаллов: от уверенных зёрен (ключ зоны A, но насыщеннее и светлее) по соседям того же оттенка —
// так в кристалл попадают и его тёмные грани, а похожие по цвету ремни и кожаные детали без зёрен остаются бронёй.
// У красного и жёлтого броня/золото близки по оттенку, поэтому тёмные пиксели туда не растут.
function crystals(d, n, W, H, key, keyB, color, hsv, skin) {
  const out = new Uint8Array(n);
  const lowSatKey = key.satMax <= 0.35;
  const strict = lowSatKey ? key : { ...key, satMin: Math.min(0.9, key.satMin + 0.05), valMin: Math.max(key.valMin, 0.35) };
  const anyHue = key.width >= 180;
  const lowSat = lowSatKey; // белый: кристаллы светлые и ненасыщенные — только зёрна, без наращивания
  const hueW = Math.min(0.5, (key.width * 1.5) / 360), hue = (((key.hue % 360) + 360) % 360) / 360;
  const warm = hue < 70 / 360 || hue > 330 / 360;
  const growSat = Math.max(0.22, key.satMin - 0.15), growVal = warm ? 0.3 : 0.12;
  const stack = [];
  for (let p = 0; p < n; p++) {
    if (d[p * 4 + 3] < MIN_ALPHA || skin[p]) continue;
    const j = p * 3;
    if (zoneWeight(hsv[j], hsv[j + 1], hsv[j + 2], strict) >= 0.5) { out[p] = 1; stack.push(p); }
  }
  if (lowSat) return out;
  const vivid = VIVID[color] ?? Infinity;
  const canGrow = p => {
    if (out[p] || skin[p] || d[p * 4 + 3] < MIN_ALPHA) return false;
    const j = p * 3, h = hsv[j], s = hsv[j + 1], v = hsv[j + 2];
    // броня по ключу зоны B листа — стена (у 4-го ранга кристаллы и броня одного оттенка, их делит только яркость)
    // (кроме насыщенного, если кристаллы листа заметно насыщеннее брони: тогда тёмные грани кристаллов узнаются по насыщенности)
    if (keyB && zoneWeight(h, s, v, keyB) >= 0.5 && s < vivid) return false;
    if (s < growSat || v < growVal) return false;
    if (anyHue) return true;
    return Math.abs(((h - hue + 0.5) % 1 + 1) % 1 - 0.5) <= hueW;
  };
  while (stack.length) {
    const p = stack.pop();
    for (const q of neighbours4(p, W, H)) if (canGrow(q)) { out[q] = 1; stack.push(q); }
  }
  return out;
}

function buildMask(png, keyA, keyB, color, scale) {
  const { width: W, height: H, data: d } = png;
  const n = W * H;
  let label = new Uint8Array(n);
  const hsv = new Float32Array(n * 3), skin = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (d[i + 3] < MIN_ALPHA) continue;
    const [h, s, v] = rgbToHsv(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255);
    hsv[p * 3] = h; hsv[p * 3 + 1] = s; hsv[p * 3 + 2] = v;
    if (isSkin(h, s, v) && zoneWeight(h, s, v, keyA) < 0.5) skin[p] = 1;
  }
  const crystal = crystals(d, n, W, H, keyA, keyB, color, hsv, skin);
  for (let p = 0; p < n; p++) {
    if (d[p * 4 + 3] < MIN_ALPHA) continue;
    label[p] = crystal[p] ? CRYSTAL : skin[p] ? SKIN : ARMOR;
  }
  label = majority(label, W, H);
  islands(label, W, H, scale);
  islands(label, W, H, scale);
  const out = Buffer.alloc(n * 4);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    out[i] = label[p] === CRYSTAL ? 255 : 0;
    out[i + 1] = label[p] === ARMOR ? 255 : 0;
    out[i + 3] = 255;
  }
  return { width: W, height: H, data: out };
}

// Кадр 0 с наложенной маской: слева атлас, справа маска поверх (красный/зелёный, кожа — как есть)
function preview(png, mask, name, file) {
  const meta = META[name.replace(/\.webp$/, '.png')];
  const s = png.width / meta.width;
  const [fx, fy, fw, fh] = meta.frames[0].slice(0, 4).map(v => Math.round(v * s));
  const out = new PNG({ width: fw * 2, height: fh });
  for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
    const i = ((fy + y) * png.width + fx + x) * 4, a = png.data[i + 3] / 255;
    const base = [0, 1, 2].map(c => Math.round(png.data[i + c] * a + 40 * (1 - a)));
    out.data.set([...base, 255], (y * fw * 2 + x) * 4);
    let c = base;
    if (a > 0.03) {
      if (mask.data[i]) c = base.map((v, k) => Math.round(v * 0.45 + [255, 0, 0][k] * 0.55));
      else if (mask.data[i + 1]) c = base.map((v, k) => Math.round(v * 0.45 + [0, 255, 0][k] * 0.55));
    }
    out.data.set([...c, 255], (y * fw * 2 + fw + x) * 4);
  }
  fs.writeFileSync(file, PNG.sync.write(out));
}

const args = process.argv.slice(2);
const force = args.includes('--force');
const previewAt = args.indexOf('--preview');
const previewDir = previewAt >= 0 ? args[previewAt + 1] : null;
const filter = args.find((a, i) => !a.startsWith('--') && (previewAt < 0 || i !== previewAt + 1)) ?? '';
fs.mkdirSync(MASKS, { recursive: true });
if (previewDir) fs.mkdirSync(previewDir, { recursive: true });

let made = 0, kept = 0, bytes = 0;
for (const name of fs.readdirSync(ATLAS).sort()) {
  const match = SPRITE_FILE.exec(name);
  if (!match || !name.includes(filter)) continue;
  const keys = ZONES[`${match[2]}-${match[1]}`];
  const meta = META[name.replace(/\.webp$/, '.png')];
  if (!keys || !meta) continue;
  const target = path.join(MASKS, name);
  if (fs.existsSync(target) && !force) {
    kept++;
    continue;
  }
  const png = decode(path.join(ATLAS, name));
  // Площадь персонажа относительно стойки: в ходьбе он вдвое мельче, в остальных анимациях того же размера
  // (клетки у победы и атак крупнее, но под прыжки и шлейфы, а не под персонажа)
  const scale = name.startsWith('dwarf_walk_') ? 0.25 : 1;
  const mask = buildMask(png, keys[0], keys[1], match[2], scale);
  execFileSync(ffmpeg, [
    '-v', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${mask.width}x${mask.height}`, '-i', '-',
    '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-frames:v', '1', target,
  ], { input: mask.data, maxBuffer: 2 ** 30 });
  if (previewDir) preview(png, mask, name, path.join(previewDir, name.replace(/\.webp$/, '.png')));
  const size = fs.statSync(target).size;
  bytes += size;
  made++;
  console.log(`${name}: ${mask.width}x${mask.height}, ${size >> 10} КБ`);
}
console.log(`Масок собрано: ${made} (${(bytes / 1048576).toFixed(1)} МБ), оставлено готовых: ${kept}${kept ? ' (--force — пересобрать)' : ''}`);
