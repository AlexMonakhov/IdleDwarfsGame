// Маска зон и серая основа для кадров концепта (tools/concept-anim.js). Считается по полноразмерному листу (или его
// апскейлу), до сжатия атласа: у WebP цвет хранится блоками 2x2, и маска по сжатой картинке выходит ступеньками.
//
// Основа — три правила по оттенку пикселя (classify):
//   красный (RED_TO..330°) -> A (кристаллы, борода, меч), жёлтый (RED_TO..YELLOW_TO) -> B (броня),
//   зелёный (YELLOW_TO..GREEN_TO) -> C (кант, руны, плащ). Без заметного цвета (чёрный, белый, серый) — не красится.
// Разметка листа (labelSheet) уточняет их соседями, см. ниже.
const { PNG } = require('pngjs');

const A = 0, B = 1, C = 2, K = 3, NONE = 255;
const ZONE_RGB = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 0, 0]];
// Границы оттенков, градусы
const RED_FROM = 330, RED_TO = 25, YELLOW_TO = 68, GREEN_TO = 200;
// Меньше этой насыщенности или разницы каналов (0..255) — цвета нет
const MIN_SAT = 0.25, MIN_CHROMA = 20;
// На столько пикселей зоны продлеваются в прозрачное (при уменьшении атласа край силуэта не теряет долю зоны);
// в пикселях листа, где дворф как в idle (клетка idle 409.6 px), у апскейла в N раз — scale = N
const BLEED = 4;

function hsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), c = mx - mn;
  let h = c ? (mx === r ? ((g - b) / c) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4) : 0;
  h = (h * 60 + 360) % 360;
  return [h, mx ? c / mx : 0, mx];
}

// Зона пикселя по оттенку
function classify(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < MIN_CHROMA) return K;
  const [h, s] = hsv(r, g, b);
  if (s < MIN_SAT) return K;
  if (h >= RED_FROM || h < RED_TO) return A;
  if (h < YELLOW_TO) return B;
  if (h < GREEN_TO) return C;
  return K;
}

const forNeighbours = (p, W, H, fn) => {
  const x = p % W;
  if (x > 0) fn(p - 1);
  if (x < W - 1) fn(p + 1);
  if (p >= W) fn(p - W);
  if (p < W * (H - 1)) fn(p + W);
};

// Разметка с соседями. Отличия от трёх правил:
//   оранжевое (SMART.redTo..orangeTo) само не решает: тень на золоте и отсвет кристаллов на броне оранжевые, как и пламя.
//     Пятно оранжевого идёт к той зоне, красной или жёлтой, с которой граничит больше;
//   оливковое (furFrom..YELLOW_TO) — жёлтое, только если насыщенное и светлое, как золото; тёмное и блёклое
//     (мех на наручах) — зелёное;
//   пятна цветной зоны меньше SMART.speck пикселей внутри другой зоны отходят окружению (крапины, мигание).
const AMB = 4;
const SMART = { redTo: 12, orangeTo: 28, furFrom: 52, furSat: 0.85, furVal: 0.6, speck: 25 };

function classifySmart(r, g, b) {
  if (Math.max(r, g, b) - Math.min(r, g, b) < MIN_CHROMA) return K;
  const [h, s, v] = hsv(r, g, b);
  if (s < MIN_SAT) return K;
  if (h >= RED_FROM || h < SMART.redTo) return A;
  if (h < SMART.orangeTo) return AMB;
  if (h < SMART.furFrom) return B;
  if (h < YELLOW_TO) return s >= SMART.furSat && v >= SMART.furVal ? B : C;
  if (h < GREEN_TO) return C;
  return K;
}

// Связные пятна классов, отобранных pick; decide(пиксели, число соседей каждого класса, класс) -> новый класс или undefined
function relabelComponents(label, W, H, pick, decide) {
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  for (let p0 = 0; p0 < W * H; p0++) {
    if (seen[p0] || !pick(label[p0])) continue;
    const cls = label[p0], px = [], around = [0, 0, 0, 0, 0];
    let top = 0;
    stack[top++] = p0;
    seen[p0] = 1;
    while (top) {
      const p = stack[--top];
      px.push(p);
      forNeighbours(p, W, H, q => {
        const l = label[q];
        if (l === cls) { if (!seen[q]) { seen[q] = 1; stack[top++] = q; } } else if (l !== NONE) around[l]++;
      });
    }
    const to = decide(px, around, cls);
    if (to !== undefined) for (const p of px) label[p] = to;
  }
}

function labelSheet(sheet, scale) {
  const { width: W, height: H, data: d } = sheet;
  const label = new Uint8Array(W * H).fill(NONE);
  for (let p = 0; p < W * H; p++) {
    const i = p * 4;
    if (d[i + 3] >= 8) label[p] = classifySmart(d[i], d[i + 1], d[i + 2]);
  }
  const hueAt = p => hsv(d[p * 4], d[p * 4 + 1], d[p * 4 + 2])[0];
  relabelComponents(label, W, H, l => l === AMB, (px, around) => {
    if (around[A] !== around[B]) return around[A] > around[B] ? A : B;
    // Ни с кем не граничит (или поровну) — по среднему оттенку
    let sum = 0;
    for (const p of px) sum += hueAt(p);
    return sum / px.length < (SMART.redTo + SMART.orangeTo) / 2 ? A : B;
  });
  const min = SMART.speck * scale * scale;
  relabelComponents(label, W, H, l => l <= C, (px, around, cls) => {
    if (px.length >= min) return undefined;
    let best = -1;
    for (let k = A; k <= C; k++) if (k !== cls && (best < 0 || around[k] > around[best])) best = k;
    return around[best] > around[K] ? best : undefined;
  });
  return label;
}

// Маска листа: RGB — зона пикселя, зоны продлены на BLEED пикселей в прозрачное
function conceptMask(sheet, scale = 1) {
  const { width: W, height: H } = sheet;
  const label = labelSheet(sheet, scale);
  const count = [0, 0, 0, 0];
  for (const z of label) if (z !== NONE) count[z]++;
  const grown = Uint8Array.from(label);
  let edge = [];
  for (let p = 0; p < W * H; p++) if (grown[p] !== NONE) forNeighbours(p, W, H, q => { if (grown[q] === NONE) edge.push(p); });
  for (let step = 0; step < Math.round(BLEED * scale); step++) {
    const next = [];
    for (const p of edge) forNeighbours(p, W, H, q => { if (grown[q] === NONE) { grown[q] = grown[p]; next.push(q); } });
    edge = next;
  }
  const mask = new PNG({ width: W, height: H });
  for (let p = 0; p < W * H; p++) if (grown[p] !== NONE) mask.data.set([...ZONE_RGB[grown[p]], 255], p * 4);
  const total = count.reduce((a, b) => a + b, 0) || 1;
  return { mask, label, report: ['A', 'B', 'C', 'остальное'].map((z, k) => `${z} ${((100 * count[k]) / total).toFixed(1)}%`).join(', ') };
}

const lumAt = (d, p) => (0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]) / 255;

// Диапазон яркости каждой зоны: 2-й и 98-й процентиль (как concept-grey.js)
function greyRanges(sheet, label) {
  const d = sheet.data;
  const hist = [0, 1, 2].map(() => new Uint32Array(256));
  for (let p = 0; p < label.length; p++) if (label[p] <= C && d[p * 4 + 3] > 127) hist[label[p]][Math.round(lumAt(d, p) * 255)]++;
  return hist.map(h => {
    const total = h.reduce((a, b) => a + b, 0);
    if (total < 100) return [0, 1];
    const at = f => { let acc = 0; for (let v = 0; v < 256; v++) { acc += h[v]; if (acc >= total * f) return v / 255; } return 1; };
    return [at(0.02), at(0.98)];
  });
}

// Серая основа: яркость зон A, B, C растянута на 0..1 по их диапазону (ranges — общие для всех анимаций, от idle),
// «остальное» — своей яркостью
function greyBase(sheet, label, ranges) {
  const { width: W, height: H, data: d } = sheet;
  const out = new PNG({ width: W, height: H });
  for (let p = 0; p < W * H; p++) {
    const a = d[p * 4 + 3];
    if (!a) continue;
    const z = label[p];
    const [lo, hi] = z <= C ? ranges[z] : [0, 1];
    const v = Math.round(255 * Math.min(1, Math.max(0, (lumAt(d, p) - lo) / Math.max(hi - lo, 0.01))));
    out.data.set([v, v, v, a], p * 4);
  }
  return out;
}

module.exports = { conceptMask, greyRanges, greyBase, classify, hsv };
