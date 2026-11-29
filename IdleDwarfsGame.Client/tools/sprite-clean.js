// Чистка атласов от остатков фона: npm run sprites:clean [-- часть_имени] [--dry] [--debug папка]
//
// Видео сняты на белом фоне, и cutout (tools/cutout.js) убирает фон заливкой снаружи контура и крупные просветы внутри.
// Мелкие просветы — между рукой и плащом, между ногами, у края плаща — остаются белыми пятнами: контур вокруг них
// замкнут, а площадь меньше порога просвета. Здесь такие пятна ищутся прямо в готовых атласах (листов в репозитории нет):
// пятно — связная область светлого бесцветного цвета с почти белым ядром, вокруг которой тёмный контур, а не цвет,
// пустота или светлые детали; мелкое пятно должно быть вытянутым (щель), чтобы не задеть белки глаз и блики.
// Пятно и кайма снимаются color-to-alpha от белого: белое — прозрачное, смесь с контуром — полупрозрачная тень контура.
// Повторный запуск безопасен (вычищенное уже прозрачное) и нужен: после чистки соседние щели оказываются у края
// силуэта и находятся следующим проходом. Обычно хватает 2–3 проходов, пока «Итого» не станет около нуля.
// Атлас перекодируется с теми же настройками, что в sprite-atlas.js; размер и meta не меняются.
// --dry — только отчёт; --debug папка — каждое найденное пятно вблизи, до и после, на зелёном фоне
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { PNG } = require('pngjs');
const ffmpeg = require('ffmpeg-static');

const ATLAS = path.join(__dirname, '..', 'src', 'assets', 'sprite-atlas');
const QUALITY = 82;
// Атаки белых героев не трогаем: белые шлейфы удара внутри обведены контуром и неотличимы от просвета
const SKIP = /_attack_lvl\d+_white_/;

// Пиксель щели: непрозрачный, светлый, без цвета. Атлас уменьшен в 1.5 раза, и тонкая щель фона в 2–3 пикселя
// смешана с контуром: её пиксели светло-серые (165–230), а не белые
const SLIT_MIN = 168;
const SLIT_SAT = 30;
// В пятне должен быть хоть один почти белый пиксель — иначе это светло-серая деталь (блик на стали, мех)
const CORE_MIN = 205;
// Пятно меньше этого (в пикселях атласа) — точка: белок глаза, блик. Мелкие принимаются, только если вытянуты (щель)
const MIN_AREA = 8;
const SMALL_AREA = 16;
// Щель: средняя толщина (площадь / длина рамки) не больше этого, длина — не меньше
const SLIT_THICK = 2.6;
const SLIT_LEN = 6;
// Щель фона — у края силуэта: прозрачное не дальше NEAR пикселей. Зубы, блики на щите и кристаллах — глубоко внутри
const NEAR = 7;
// Пятно больше этого — уже не щель, а светлая деталь (борода, броня белых героев)
const MAX_AREA = 900;
// Кольцо вокруг пятна, где смотрим окружение, и какая его доля должна быть тёмным контуром
const RING = 3;
const DARK_LUM = 115;
// Контур — тёмное бесцветное. Тёмное насыщенное (фиолетовый кристалл, стекло склянки) вокруг белого — это блик на детали
const OUTLINE_SAT = 45;
const DARK_SHARE = 0.6;
// Белые герои (сияние): серебряная броня и белые кристаллы светлые и обведены контуром, как щель. Для них — прежние
// строгие правила: только почти белое, без мелких щелей; у белых дворфов промежутки между гранями бороды обведены
// контуром на ~60%, просветы фона — на 80%
const WHITE = /_white_/;
const WHITE_RULES = { slitMin: 222, coreMin: 222, minArea: 14, smallArea: 14, darkShare: 0.6 };
const WHITE_DWARF_DARK_SHARE = 0.75;
// Атаки дворфов: светлые шлейфы удара поверх тёмного похожи на щели — там тоже только строгие правила
const ATTACK = /^dwarf_attack_/;
// Пустота вокруг — шлейф или искра на краю силуэта, а не просвет: просвет замкнут контуром
const EMPTY_SHARE = 0.2;
// Цветное яркое вокруг (кристаллы, пламя, свечение) — это блик, а не фон
const GLOW_SAT = 45;
const GLOW_SHARE = 0.2;
// Светлое бесцветное вокруг (мех, белая броня, борода) — светлая деталь
const LIGHT_SHARE = 0.2;
// Разброс яркости внутри (10–90-й процентиль): щель с каймой даёт до ~60, больше — текстура
const MAX_SPREAD = 75;

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const sat = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);

const decode = file => {
  const png = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'image2pipe', '-vcodec', 'png', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2 ** 30 });
  return PNG.sync.read(png);
};

const encode = (png, target) => {
  const tmp = target.replace(/\.webp$/, '.tmp.webp');
  execFileSync(ffmpeg, [
    '-v', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${png.width}x${png.height}`, '-i', '-',
    '-c:v', 'libwebp', '-lossless', '0', '-quality', String(QUALITY), '-pix_fmt', 'yuva420p',
    '-compression_level', '6', '-frames:v', '1', tmp,
  ], { input: png.data, maxBuffer: 2 ** 30 });
  fs.renameSync(tmp, target);
};

const DEFAULT_RULES = { slitMin: SLIT_MIN, coreMin: CORE_MIN, minArea: MIN_AREA, smallArea: SMALL_AREA, darkShare: DARK_SHARE };

const rulesFor = name => {
  if (!WHITE.test(name)) return ATTACK.test(name) ? WHITE_RULES : DEFAULT_RULES;
  return { ...WHITE_RULES, darkShare: name.startsWith('dwarf_') ? WHITE_DWARF_DARK_SHARE : WHITE_RULES.darkShare };
};

function findSpots(png, rules = DEFAULT_RULES) {
  const { slitMin, coreMin, minArea, smallArea, darkShare } = rules;
  const { width: W, height: H, data: d } = png;
  const n = W * H;
  const paper = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (d[i + 3] >= 200 && Math.min(d[i], d[i + 1], d[i + 2]) >= slitMin && sat(d, i) <= SLIT_SAT) paper[p] = 1;
  }
  // Расстояние до прозрачного (до NEAR + 1) — волна от всех прозрачных пикселей
  const dist = new Uint8Array(n).fill(255);
  let wave = [];
  for (let p = 0; p < n; p++) if (d[p * 4 + 3] < 128) { dist[p] = 0; wave.push(p); }
  for (let step = 1; step <= NEAR + 1 && wave.length; step++) {
    const next = [];
    for (const q of wave) {
      const x = q % W;
      for (const nb of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
        if (nb >= 0 && nb < n && dist[nb] === 255) { dist[nb] = step; next.push(nb); }
      }
    }
    wave = next;
  }
  const seen = new Uint8Array(n);
  const spots = [];
  const ringMark = new Int32Array(n).fill(-1);
  for (let p = 0; p < n; p++) {
    if (!paper[p] || seen[p]) continue;
    seen[p] = 1;
    const pts = [p];
    for (let j = 0; j < pts.length && pts.length <= MAX_AREA; j++) {
      const q = pts[j], x = q % W;
      for (const nb of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
        if (nb >= 0 && nb < n && paper[nb] && !seen[nb]) { seen[nb] = 1; pts.push(nb); }
      }
    }
    if (pts.length < minArea || pts.length > MAX_AREA) continue;
    if (!pts.some(q => Math.min(d[q * 4], d[q * 4 + 1], d[q * 4 + 2]) >= coreMin)) continue;

    let near = 255;
    for (const q of pts) near = Math.min(near, dist[q]);

    // Форма: мелкое компактное пятно — точка (глаз, блик), мелкое вытянутое — щель
    let x0 = W, x1 = 0, y0 = H, y1 = 0;
    for (const q of pts) { const x = q % W, y = (q / W) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const length = Math.hypot(x1 - x0 + 1, y1 - y0 + 1);
    const thick = pts.length / length;
    const slit = thick <= SLIT_THICK && length >= SLIT_LEN;

    // Разброс без крайних значений шума: по 10-му и 90-му процентилю
    const ls = pts.map(q => lum(d, q * 4)).sort((a, b) => a - b);
    const spread = ls[Math.floor(ls.length * 0.9)] - ls[Math.floor(ls.length * 0.1)];

    const id = spots.length;
    let ring = 0, dark = 0, tinted = 0, empty = 0, glow = 0, light = 0;
    for (const q of pts) {
      const qx = q % W, qy = (q / W) | 0;
      for (let dy = -RING; dy <= RING; dy++) for (let dx = -RING; dx <= RING; dx++) {
        const x = qx + dx, y = qy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const r = y * W + x;
        if (paper[r] || ringMark[r] === id) continue;
        ringMark[r] = id;
        ring++;
        const i = r * 4;
        if (d[i + 3] < 128) empty++;
        else if (lum(d, i) < DARK_LUM) { if (sat(d, i) <= OUTLINE_SAT) dark++; else tinted++; }
        else if (sat(d, i) > GLOW_SAT) glow++;
        else if (lum(d, i) > 170) light++;
      }
    }
    if (!ring) continue;
    const ok = (pts.length >= smallArea || slit) && near <= NEAR
      && dark >= ring * darkShare && empty < ring * EMPTY_SHARE && glow < ring * GLOW_SHARE && light < ring * LIGHT_SHARE
      && spread <= MAX_SPREAD;
    spots.push({ pts, ok, area: pts.length, slit, near, dark: dark / ring, tinted: tinted / ring, empty: empty / ring, glow: glow / ring, light: light / ring, spread });
  }
  return spots;
}

// Пятно и его кайма (на RING пикселей) — color-to-alpha от белого: белое становится прозрачным,
// смесь фона с контуром — полупрозрачной тенью контура
const unwhite = (d, i) => {
  const m = Math.min(d[i], d[i + 1], d[i + 2]);
  // Минимальная непрозрачность, при которой цвет — смесь белого с чем-то тёмнее (с запасом на светлый шум WebP)
  const a = Math.min(1, Math.max(0, (250 - m) / 250) * 1.15);
  if (a <= 0.03) { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; return; }
  for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, Math.min(255, Math.round((d[i + c] - (1 - a) * 255) / a)));
  d[i + 3] = Math.round(Math.min(d[i + 3], a * 255));
};

function erase(png, spots) {
  const { width: W, height: H, data: d } = png;
  const hole = new Uint8Array(W * H);
  for (const s of spots) for (const q of s.pts) { hole[q] = 1; unwhite(d, q * 4); }
  const done = new Uint8Array(W * H);
  for (const s of spots) for (const q of s.pts) {
    const qx = q % W, qy = (q / W) | 0;
    for (let dy = -RING; dy <= RING; dy++) for (let dx = -RING; dx <= RING; dx++) {
      const x = qx + dx, y = qy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const r = y * W + x;
      if (hole[r] || done[r]) continue;
      done[r] = 1;
      const i = r * 4;
      if (d[i + 3] === 0 || sat(d, i) > SLIT_SAT * 1.5 || lum(d, i) < DARK_LUM) continue;
      unwhite(d, i);
    }
  }
}

// Отладка: каждое найденное пятно вблизи — до и после чистки на зелёном фоне (пары в ряд, увеличено вдвое)
const CROP = 56;
const ZOOM = 2;
const COLS = 6;

function composite(png) {
  const { width: W, height: H, data: d } = png;
  const out = Buffer.alloc(W * H * 3);
  for (let p = 0; p < W * H; p++) {
    const i = p * 4, a = d[i + 3] / 255;
    const bg = [30, 160, 70];
    for (let c = 0; c < 3; c++) out[p * 3 + c] = d[i + c] * a + bg[c] * (1 - a);
  }
  return out;
}

function debugImage(png, spots, target) {
  const { width: W, height: H } = png;
  const before = composite(png);
  const copy = { width: W, height: H, data: Buffer.from(png.data) };
  erase(copy, spots);
  const after = composite(copy);
  const tile = CROP * ZOOM;
  const rows = Math.ceil(spots.length / COLS);
  const out = new PNG({ width: COLS * (tile * 2 + 8), height: rows * (tile + 8) });
  out.data.fill(255);
  spots.forEach((s, k) => {
    let cx = 0, cy = 0;
    for (const q of s.pts) { cx += q % W; cy += (q / W) | 0; }
    cx = Math.round(cx / s.pts.length - CROP / 2);
    cy = Math.round(cy / s.pts.length - CROP / 2);
    const ox = (k % COLS) * (tile * 2 + 8), oy = Math.floor(k / COLS) * (tile + 8);
    [before, after].forEach((src, side) => {
      for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) {
        const sx = cx + Math.floor(x / ZOOM), sy = cy + Math.floor(y / ZOOM);
        const o = ((oy + y) * out.width + ox + side * tile + x) * 4;
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
        const i = (sy * W + sx) * 3;
        out.data[o] = src[i]; out.data[o + 1] = src[i + 1]; out.data[o + 2] = src[i + 2]; out.data[o + 3] = 255;
      }
    });
  });
  fs.writeFileSync(target, PNG.sync.write(out));
}

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const debugAt = args.indexOf('--debug');
const debugDir = debugAt >= 0 ? args[debugAt + 1] : null;
const filter = args.find((a, i) => !a.startsWith('--') && (debugAt < 0 || i !== debugAt + 1)) ?? '';
if (debugDir) fs.mkdirSync(debugDir, { recursive: true });

const files = fs.readdirSync(ATLAS).filter(f => f.endsWith('.webp') && !f.endsWith('.tmp.webp') && !SKIP.test(f) && f.includes(filter)).sort();
let total = 0;
for (const name of files) {
  const file = path.join(ATLAS, name);
  const png = decode(file);
  const spots = findSpots(png, rulesFor(name));
  const found = spots.filter(s => s.ok);
  const px = found.reduce((sum, s) => sum + s.area, 0);
  if (debugDir && found.length) debugImage(png, found, path.join(debugDir, name.replace(/\.webp$/, '.png')));
  if (process.env.SPOT_STATS) spots.forEach(s => console.log(JSON.stringify({ ok: s.ok, area: s.area, x: s.pts[0] % png.width, y: (s.pts[0] / png.width) | 0, slit: s.slit, near: s.near, dark: +s.dark.toFixed(2), tinted: +s.tinted.toFixed(2), empty: +s.empty.toFixed(2), glow: +s.glow.toFixed(2), light: +s.light.toFixed(2), spread: Math.round(s.spread) })));
  if (!found.length) continue;
  total += found.length;
  console.log(`${name}: пятен ${found.length}, пикселей ${px}${spots.length > found.length ? ` (отброшено ${spots.length - found.length})` : ''}`);
  if (dry) continue;
  erase(png, found);
  encode(png, file);
}
console.log(`Итого пятен: ${total}${dry ? ' (--dry: атласы не изменены)' : ''}`);
