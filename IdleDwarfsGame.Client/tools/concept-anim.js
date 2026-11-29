// Анимации концепта для лаборатории /dwarf-patterns (вид «Картинка»): node tools/concept-anim.js [часть_имени] [--sheets | --atlas | --masks]
//
// Порядок как у игровых спрайтов: видео -> лист PNG -> (апскейл листа руками) -> атлас WebP -> маски по нему.
//  --sheets  видео -> листы unused-png/concept-sheets/concept_{анимация}_{вариант}.png (папка вне git). Лист, который
//            крупнее собранного ровно в N раз, — апскейл: не перезаписывается (положение кадров у него то же)
//  --atlas   листы из unused-png/concept-sheets -> src/assets/pattern-concepts/anim. Апскейл можно положить рядом под своим
//            именем ({лист}_upscayl_2x.png и т.п., ровно в N раз шире листа): тогда атлас и маска — по нему.
//            concept_{анимация}_{вариант}.webp (атлас, см. sprite-atlas.js), _mask.webp (маска зон, без потерь),
//            _grey.webp (серая основа для градиентов) и concept-anim.json — meta атласов, zoom кадра, подпись;
//            greyRanges — диапазоны яркости зон серой основы (от idle, общие для всех анимаций)
//  --masks   то же, что --atlas (маски считаются по листу, правила зон — в concept-zones.js)
//  без флага — и листы, и атласы.
// Видео: src/assets/videos/dwarflvl4/dwarf_attack_concept (idle, walk, victory — dark-concept, удары — default-concept;
// idle и walk стихий blood, fire, frost — concept_{анимация}_{стихия}).
// Листы собираются той же функцией, что игровые (sprite-sheets.js: вырезание фона, размер и ноги по idle, расширенное
// поле у атак), но в игру не попадают. Для чистоты у концепта ещё: тень с пола стирается и в ударах (серых эффектов
// у него нет), эффекты плавно гаснут у края видео, мелкие оторванные куски у края клетки убираются; лист удара 4096,
// а не 3072, — дворф в нём того же размера в пикселях, что в idle.
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { build } = require('./sprite-sheets');
const { packSheet } = require('./sprite-atlas');
const { conceptMask, greyRanges, greyBase } = require('./concept-zones');

const ROOT = path.join(__dirname, '..', 'src', 'assets');
const VIDEOS = path.join(ROOT, 'videos', 'dwarflvl4', 'dwarf_attack_concept');
const OUT = path.join(ROOT, 'pattern-concepts', 'anim');
const META = path.join(OUT, 'concept-anim.json');
const SHEETS = path.join(__dirname, '..', '..', 'unused-png', 'concept-sheets');

// Видео -> анимация, вариант, подпись в лаборатории и стихия дворфа. idle стихии идёт раньше её остальных анимаций:
// он задаёт размер и положение ног (как у игровых листов — по idle своего цвета). Удары default-concept — по idle dark
const VIDEOS_LIST = [
  ['dwarf-dark-concept-idle.mp4', 'idle', 1, 'Покой', 'dark'],
  ['dwarf-dark-concept-walk.mp4', 'walk', 1, 'Шаг', 'dark'],
  ['dwarf-dark-concept-victory.mp4', 'victory', 1, 'Победа', 'dark'],
  ['dwarf-default-concept-asm_greatsword_dragon_upper.mp4', 'attack', 1, 'Апперкот', 'dark'],
  ['dwarf-default-concept-asm_greatsword_titan_cleave.mp4', 'attack', 2, 'Рассечение', 'dark'],
  ['dwarf-default-concept-asm_sword_triple_combo.mp4', 'attack', 3, 'Тройное комбо', 'dark'],
  ['dwarf-blood-concept-idle.mp4', 'idle', 'blood', 'Покой (кровь)', 'blood'],
  ['dwarf-blood-concept-walk.mp4', 'walk', 'blood', 'Шаг (кровь)', 'blood'],
  ['dwarf-fire-concept-idle.mp4', 'idle', 'fire', 'Покой (огонь)', 'fire'],
  ['dwarf-fire-concept-walk.mp4', 'walk', 'fire', 'Шаг (огонь)', 'fire'],
  ['dwarf-frost-concept-idle.mp4', 'idle', 'frost', 'Покой (лёд)', 'frost'],
  ['dwarf-frost-concept-walk.mp4', 'walk', 'frost', 'Шаг (лёд)', 'frost'],
];
// Лист, по которому диапазоны яркости серой основы (общие для всех анимаций)
const GREY_FROM = 'concept_idle_1';
// Сторона листа удара и доля ширины видео, где эффекты гаснут к краю
const ATTACK_SHEET = 4096;
const FADE_EDGES = 0.06;

// Мелкие куски у края клетки — искры, обрезанные краем видео (удар доходит до края исходника): без них рамка кадра
// не растягивается на всё поле. Кусок — связная непрозрачная область меньше EDGE_BIT пикселей, касающаяся края клетки
const EDGE_BIT = 4000;
function dropEdgeBits(sheet) {
  const { width: W, data } = sheet;
  const cell = W / 5;
  const rows = Math.round(sheet.height / cell);
  let dropped = 0;
  for (let k = 0; k < 5 * rows; k++) {
    const x0 = Math.round((k % 5) * cell), y0 = Math.round(Math.floor(k / 5) * cell);
    const x1 = Math.round((k % 5 + 1) * cell), y1 = Math.round((Math.floor(k / 5) + 1) * cell);
    const seen = new Uint8Array((x1 - x0) * (y1 - y0));
    const at = (x, y) => (y - y0) * (x1 - x0) + x - x0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (seen[at(x, y)] || !data[(y * W + x) * 4 + 3]) continue;
      seen[at(x, y)] = 1;
      const part = [[x, y]];
      let edge = false;
      for (let j = 0; j < part.length; j++) {
        const [px, py] = part[j];
        if (px === x0 || py === y0 || px === x1 - 1 || py === y1 - 1) edge = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx, ny = py + dy;
          if (nx < x0 || ny < y0 || nx >= x1 || ny >= y1 || seen[at(nx, ny)] || !data[(ny * W + nx) * 4 + 3]) continue;
          seen[at(nx, ny)] = 1;
          part.push([nx, ny]);
        }
      }
      if (edge && part.length < EDGE_BIT) {
        for (const [px, py] of part) data.fill(0, (py * W + px) * 4, (py * W + px) * 4 + 4);
        dropped++;
      }
    }
  }
  return dropped;
}

// После уменьшения кадров в лист у края остаются бледные пиксели — обрывки серого фона и ореола, тонкие серые дуги
// (greyKey в sprite-sheets.js работает в пикселях видео). Бледный пиксель — светлее контура и с насыщенностью ниже
// PALE_SAT (полупрозрачный, alpha < PALE_ALPHA, — ниже PALE_SAT_SOFT). Бледные пятна, касающиеся прозрачного, — фон;
// внутри контура (глаза, блики) и почти белые (блики на гранях) остаются
const PALE_ALPHA = 160, PALE_SAT = 0.25, PALE_SAT_SOFT = 0.3, DARK_LUM = 70, WHITE_LUM = 205;
function dropPaleEdge(sheet) {
  const { width: W, height: H, data: d } = sheet;
  const n = W * H;
  const pale = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (!d[i + 3]) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // Белые блики (грани ледяного меча) — арт; белый фон dark вырезан ещё в greyKey
    if (lum < DARK_LUM || lum > WHITE_LUM) continue;
    const sat = (mx - mn) / mx;
    if (sat < PALE_SAT || (d[i + 3] < PALE_ALPHA && sat < PALE_SAT_SOFT)) pale[p] = 1;
  }
  const seen = new Uint8Array(n);
  let dropped = 0;
  for (let p = 0; p < n; p++) {
    if (!pale[p] || seen[p]) continue;
    const part = [p];
    seen[p] = 1;
    let edge = false;
    for (let j = 0; j < part.length; j++) {
      const q = part[j], x = q % W;
      for (const r of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) {
        if (r < 0 || r >= n) continue;
        if (d[r * 4 + 3] < 128 && !pale[r]) edge = true;
        if (pale[r] && !seen[r]) { seen[r] = 1; part.push(r); }
      }
    }
    if (!edge) continue;
    for (const q of part) d.fill(0, q * 4, q * 4 + 4);
    dropped += part.length;
  }
  return dropped;
}

const args = process.argv.slice(2);
const doSheets = !args.includes('--atlas') && !args.includes('--masks');
const doAtlas = !args.includes('--sheets');
const filter = args.find(a => !a.startsWith('--')) ?? '';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHEETS, { recursive: true });
const old = fs.existsSync(META) ? JSON.parse(fs.readFileSync(META, 'utf8')) : {};
// Записи анимаций, которых больше нет в списке (старые удары dark-concept), убираются
const known = new Set(VIDEOS_LIST.map(([, anim, variant]) => `concept_${anim}_${variant}`));
const meta = { greyRanges: old.greyRanges, sheets: Object.fromEntries(Object.entries(old.sheets ?? {}).filter(([key]) => known.has(key))) };
const save = () => fs.writeFileSync(META, JSON.stringify(meta, null, 1) + '\n');

// Ширина PNG из заголовка
const pngWidth = file => {
  const header = Buffer.alloc(24);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, header, 0, 24, 0); } finally { fs.closeSync(fd); }
  return header.readUInt32BE(16);
};

// Апскейл листа: {лист}_*.png рядом (например concept_attack_1_upscayl_2x.png), ровно в N раз шире листа; самый крупный
const upscaleOf = (name, width) => fs.readdirSync(SHEETS)
  .filter(f => f.startsWith(`${name}_`) && f.endsWith('.png'))
  .map(f => ({ file: path.join(SHEETS, f), w: pngWidth(path.join(SHEETS, f)) }))
  .filter(({ w }) => w > width && w % width === 0)
  .sort((a, b) => b.w - a.w)[0]?.file;

// 1. Видео -> листы
if (doSheets) {
  const rests = {};
  for (const [file, anim, variant, title, element] of VIDEOS_LIST) {
    const name = `concept_${anim}_${variant}`;
    const selected = name.includes(filter) || file.includes(filter);
    const rest = rests[element];
    // idle стихии считается всегда: по нему поза покоя остальных её анимаций
    if (!selected && !(anim === 'idle' && !rest)) continue;
    const video = { file: `dwarf_${anim}_lvl4_concept_${variant}.mp4`, path: path.join(VIDEOS, file), unit: 'dwarf', anim, lvl: '4', color: 'concept', variant: String(variant) };
    // Серого в арте дворфа нет: серое и белое (фон, просветы, дым) и кайма свечения вычищаются (greyKey в sprite-sheets.js)
    const opts = anim === 'attack' ? { sheetPx: ATTACK_SHEET, eraseShadow: true, fadeEdges: FADE_EDGES } : { greyKey: true };
    const res = build(video, anim, rest, opts);
    if (anim === 'idle' && !rest) rests[element] = res.restPose;
    if (!selected) continue;
    const target = path.join(SHEETS, `${name}.png`);
    meta.sheets[name] = { ...meta.sheets[name], title, anim, zoom: res.field };
    if (fs.existsSync(target) && pngWidth(target) > res.size && pngWidth(target) % res.size === 0) {
      console.log(`${file} -> ${name}.png  оставлен апскейл ${pngWidth(target)}px`);
      continue;
    }
    const sheet = PNG.sync.read(res.png);
    const bits = dropEdgeBits(sheet);
    if (opts.greyKey) dropPaleEdge(sheet);
    fs.writeFileSync(target, PNG.sync.write(sheet));
    console.log(`${file} -> ${path.relative(path.join(__dirname, '..', '..'), target)}  (${res.info})${res.clip ? `  обрезано: ${res.clip}` : ''}${bits ? `, убрано кусков у края клетки: ${bits}` : ''}`);
  }
  save();
}

// 2. Листы -> атласы, маски, серая основа. GREY_FROM нужен всегда: по нему диапазоны серой основы
if (doAtlas) {
  for (const [file, anim, variant] of VIDEOS_LIST) {
    const name = `concept_${anim}_${variant}`;
    const selected = name.includes(filter) || file.includes(filter);
    if (!selected && name !== GREY_FROM) continue;
    const plain = path.join(SHEETS, `${name}.png`);
    if (!fs.existsSync(plain) || !meta.sheets[name]) { console.warn(`${name}: нет листа, сначала --sheets`); continue; }
    const source = upscaleOf(name, pngWidth(plain)) ?? plain;
    const sheet = PNG.sync.read(fs.readFileSync(source));
    // Размеры правил маски — в пикселях листа, где дворф как в idle (клетка idle 409.6 px)
    const scale = sheet.width / 5 / meta.sheets[name].zoom / 409.6;
    const { mask, label, report } = conceptMask(sheet, scale);
    if (name === GREY_FROM) meta.greyRanges = greyRanges(sheet, label).map(r => r.map(v => Math.round(v * 1000) / 1000));
    if (!selected) continue;
    const grey = greyBase(sheet, label, meta.greyRanges);
    const { meta: atlas } = packSheet(sheet, path.join(OUT, `${name}.webp`), [
      { png: mask, target: path.join(OUT, `${name}_mask.webp`), lossless: true },
      { png: grey, target: path.join(OUT, `${name}_grey.webp`) },
    ]);
    meta.sheets[name] = { ...meta.sheets[name], ...atlas };
    console.log(`${name}: лист ${path.basename(source)} ${sheet.width}px, маска ${report}`);
    save();
  }
  save();
}
