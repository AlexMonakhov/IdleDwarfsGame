// Маски зон дворфов 4 уровня из одного эталона: npm run sprites:masks4 [-- часть_имени_листа]
//
// Эталоны — нарисованные руками кадры листов синего: tools/mask-refs/refs.json ({ лист: [кадры] }) и разметка в
// tools/mask-refs/<лист>.webp. Обязателен эталон idle (по умолчанию кадр 10 — второй слева в верхнем ряду атласа);
// эталоны walk, victory и атак — по желанию (позы, которых нет в idle). Другие стихии берут эталоны синего: красный — A (борода, кристаллы, меч, корона),
// зелёный — B (броня), синий — C (отделка: канты), чёрный — не красится (лицо, штаны). Остальные кадры этого файла
// Все маски 4 уровня пересобираются (старые перезаписываются). Чтобы поправить — перерисовать эталонный кадр (в редакторе
// лаборатории /dwarf-patterns или в GIMP) и запустить снова. Цвета считаются параллельно (JOBS процессов, по умолчанию
// до 4 — сколько позволяет память: ~0.8 ГБ на процесс).
//
// Цепочка: эталон -> idle других цветов (тот же кадр, та же поза; сопоставление по светотени, без цвета) -> все кадры
// idle (от эталонного кадра) -> walk, victory, атаки того же цвета: каждый кадр — от idle (подгонка масштаба и сдвига
// по силуэту) и от предыдущего кадра, плюс узнавание по виду (наивный Байес, обучен на готовых масках idle этого
// цвета: цвет, средний цвет окна, светотень и разброс); очки складываются по областям между тёмными линиями рисунка.
// На каждом переносе: поле сдвигов (грубо-точно, по светотени) + голосование похожих пикселей источника рядом со
// сдвинутой точкой, уверенность учитывает качество совпадения. В конце листа: голос соседних кадров с поправкой на
// движение, привязка границ зон к тёмным линиям, мелкие островки — соседям.
// Движение — плотный поток (блочный поиск грубо-точно + уточнение Лукаса–Канаде по каждому пикселю), тёмные линии —
// на двух масштабах. Маска мягкая: на границах зон — доли (голоса соседних кадров + сглаживание 3x3), потом доли
// усредняются по соседним кадрам с поправкой на движение; шейдер смешивает зоны сложением долей.
// После каждого листа и в конце — отчёт: дрожание и доля границы зон на тёмных линиях.
// Зоны: 1 — A (красный), 2 — B (зелёный), 3 — не красится (чёрный), 4 — C, отделка (синий).
// Настройки (переменные окружения): COLORS=blue,red — только эти цвета; SOFT=0 — жёсткая маска; RIGID=1 — idle
// переносится целыми частями (аффинно); TWR/TW — окно голосования соседних кадров (idle / остальные), STW — окно
// усреднения мягких долей; REPORT=0 — без отчёта. Около 20 минут на все 44 листа.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const C = path.join(__dirname, '..');
const OUT = path.join(C, 'src/assets/sprite-masks');
const FILTER = process.argv[2] ?? '';
const { PNG } = require(path.join(C, 'node_modules/pngjs'));
const FF = require(path.join(C, 'node_modules/ffmpeg-static'));
const ATLAS = path.join(C, 'src/assets/sprite-atlas');
const META = require(path.join(ATLAS, 'atlas-meta.json'));
const REF_SHEET = 'dwarf_idle_lvl4_blue_1', REF_FRAME = +(process.env.REF_FRAME || 10);
const COLORS = (process.env.COLORS || 'blue,red,green,yellow,purple,violet,white,rainbow').split(',');
const MIN_A = 8;

const decode = f => PNG.sync.read(execFileSync(FF, ['-v', 'error', '-i', f, '-f', 'image2pipe', '-vcodec', 'png', '-pix_fmt', 'rgba', '-'], { maxBuffer: 2 ** 30 }));
const sheets = new Map();
// Лист: картинка атласа, кадры в координатах клетки (как в cells.js)
function sheet(name) {
  if (sheets.has(name)) return sheets.get(name);
  const meta = META[name + '.png'], img = decode(path.join(ATLAS, name + '.webp'));
  const s = img.width / meta.width, N = Math.ceil(meta.cell * s);
  const frames = meta.frames.map(f => { const [x, y, w, h] = f.slice(0, 4).map(v => Math.round(v * s)); return { x, y, w, h, ox: Math.round(f[4] * s), oy: Math.round(f[5] * s) }; });
  const sh = { name, img, N, frames, s };
  sheets.set(name, sh);
  return sh;
}
const atIdx = (sh, k, cx, cy) => { const f = sh.frames[k], x = cx - f.ox, y = cy - f.oy; if (x < 0 || y < 0 || x >= f.w || y >= f.h) return -1; return ((f.y + y) * sh.img.width + f.x + x) * 4; };

// Кадр в координатах клетки: альфа, цвет, яркость, «светотень» (яркость минус среднее окна, делённая на разброс)
function grab(sh, k) {
  const N = sh.N, n = N * N, d = sh.img.data;
  const A = new Uint8Array(n), rgb = new Float32Array(n * 3), L = new Float32Array(n);
  const f = sh.frames[k];
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const cx = x + f.ox, cy = y + f.oy; if (cx < 0 || cy < 0 || cx >= N || cy >= N) continue;
    const i = ((f.y + y) * sh.img.width + f.x + x) * 4, q = cy * N + cx;
    A[q] = d[i + 3]; rgb[q * 3] = d[i]; rgb[q * 3 + 1] = d[i + 1]; rgb[q * 3 + 2] = d[i + 2];
    L[q] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  return finish({ N, A, rgb, L });
}
function finish(F) {
  const { N, A, L } = F, R = 4;
  const S = integral(N, q => A[q] >= 128 ? L[q] : 0), S2 = integral(N, q => A[q] >= 128 ? L[q] * L[q] : 0), C1 = integral(N, q => A[q] >= 128 ? 1 : 0);
  const hp = new Float32Array(N * N), mean = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const q = y * N + x; if (A[q] < 128) continue;
    const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(N, x + R + 1), y1 = Math.min(N, y + R + 1);
    const c = Math.max(1, box(C1, N, x0, y0, x1, y1)), m = box(S, N, x0, y0, x1, y1) / c, sd = Math.sqrt(Math.max(0, box(S2, N, x0, y0, x1, y1) / c - m * m));
    mean[q] = m; hp[q] = (L[q] - m) / Math.max(12, sd);
  }
  F.hp = hp; F.mean = mean;
  return F;
}
function integral(N, val) { const I = new Float64Array((N + 1) * (N + 1)); for (let y = 0; y < N; y++) { let row = 0; for (let x = 0; x < N; x++) { row += val(y * N + x); I[(y + 1) * (N + 1) + x + 1] = I[y * (N + 1) + x + 1] + row; } } return I; }
const box = (I, N, x0, y0, x1, y1) => I[y1 * (N + 1) + x1] - I[y0 * (N + 1) + x1] - I[y1 * (N + 1) + x0] + I[y0 * (N + 1) + x0];

// Источник (кадр + зоны) в клетку размера N с масштабом sc вокруг центра силуэта и сдвигом к центру цели
function remap(F, lab, N, sc, dx, dy) {
  const n = N * N, A = new Uint8Array(n), rgb = new Float32Array(n * 3), L = new Float32Array(n), lb = new Int8Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const sx = Math.round((x - dx) / sc), sy = Math.round((y - dy) / sc);
    if (sx < 0 || sy < 0 || sx >= F.N || sy >= F.N) continue;
    const p = sy * F.N + sx, q = y * N + x;
    A[q] = F.A[p]; L[q] = F.L[p]; lb[q] = lab[p]; for (let c = 0; c < 3; c++) rgb[q * 3 + c] = F.rgb[p * 3 + c];
  }
  return { F: finish({ N, A, rgb, L }), lab: lb };
}
const silhouette = F => { let n = 0, sx = 0, sy = 0; for (let q = 0; q < F.N * F.N; q++) if (F.A[q] >= 128) { n++; sx += q % F.N; sy += q / F.N | 0; } return { n, cx: sx / n, cy: sy / n }; };

// Поле сдвигов цели T -> источник S (на сетке STEP), грубо-точно: уровень 1/2 с радиусом SR, потом уточнение ±3
function flow(T, S, SR) {
  const N = T.N, STEP = 8, G = Math.ceil(N / STEP), BS = 8;
  const cost = (bx, by, dx, dy, st, best) => {
    let e = 0;
    for (let y = by - BS; y <= by + BS && e < best; y += st) for (let x = bx - BS; x <= bx + BS; x += st) {
      if (x < 0 || y < 0 || x >= N || y >= N) continue;
      const u = x + dx, v = y + dy, q = y * N + x, ta = T.A[q] >= 128;
      const sa = u >= 0 && v >= 0 && u < N && v < N && S.A[v * N + u] >= 128;
      e += !ta && !sa ? 0 : ta !== sa ? 3 : Math.min(3, Math.abs(T.hp[q] - S.hp[v * N + u]));
    }
    return e + (Math.abs(dx) + Math.abs(dy)) * 0.15;
  };
  const DX = new Float32Array(G * G), DY = new Float32Array(G * G), ok = new Uint8Array(G * G);
  for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
    const bx = gx * STEP, by = gy * STEP; let op = 0;
    for (let y = by - BS; y <= by + BS; y += 4) for (let x = bx - BS; x <= bx + BS; x += 4) if (x >= 0 && y >= 0 && x < N && y < N && T.A[y * N + x] >= 128) op++;
    if (op < 4) continue;
    let best = Infinity, bdx = 0, bdy = 0;
    for (let dy = -SR; dy <= SR; dy += 2) for (let dx = -SR; dx <= SR; dx += 2) { const c = cost(bx, by, dx, dy, 4, best); if (c < best) { best = c; bdx = dx; bdy = dy; } }
    const cx = bdx, cy = bdy; best = Infinity;
    for (let dy = cy - 3; dy <= cy + 3; dy++) for (let dx = cx - 3; dx <= cx + 3; dx++) { const c = cost(bx, by, dx, dy, 2, best); if (c < best) { best = c; bdx = dx; bdy = dy; } }
    const q = gy * G + gx; DX[q] = bdx; DY[q] = bdy; ok[q] = 1;
  }
  // медиана 5x5 по надёжным узлам (выбросы), пустые узлы — от ближайших
  const MX = new Float32Array(G * G), MY = new Float32Array(G * G);
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
    for (let r = 2; r <= 8; r += 2) { const xs = [], ys = [];
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const u = gx + i, v = gy + j; if (u < 0 || v < 0 || u >= G || v >= G || !ok[v * G + u]) continue; xs.push(DX[v * G + u]); ys.push(DY[v * G + u]); }
      if (xs.length >= 5 || r === 8) { if (xs.length) { MX[gy * G + gx] = med(xs); MY[gy * G + gx] = med(ys); } break; } }
  }
  return (x, y) => {
    const fx = Math.min(G - 1.001, Math.max(0, x / STEP)), fy = Math.min(G - 1.001, Math.max(0, y / STEP)), ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
    const g = (M, i, j) => M[Math.min(G - 1, j) * G + Math.min(G - 1, i)];
    const b = M => (g(M, ix, iy) * (1 - tx) + g(M, ix + 1, iy) * tx) * (1 - ty) + (g(M, ix, iy + 1) * (1 - tx) + g(M, ix + 1, iy + 1) * tx) * ty;
    return [b(MX), b(MY)];
  };
}


// Плотный поток (Лукас–Канаде): старт с блочного поля, уточнение каждого пикселя по яркости (сглаженной),
// окно 7x7, 2 масштаба по 3 итерации, поле сглаживается коробкой 5x5. Возвращает disp(x, y) как flow().
function blur3(N, A, src) { const out = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (A[q] < 128) continue; let s = 0, c = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = x + i, v = y + j; if (u < 0 || v < 0 || u >= N || v >= N || A[v * N + u] < 128) continue; s += src[v * N + u]; c++; } out[q] = s / c; } return out; }
function denseFlow(T, S, SR) {
  const N = T.N, n = N * N, coarse = flow(T, S, SR);
  if (!+(process.env.DENSE ?? 1)) return coarse;
  const DX = new Float32Array(n), DY = new Float32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [dx, dy] = coarse(x, y); DX[y * N + x] = dx; DY[y * N + x] = dy; }
  const IT = T.Ls || (T.Ls = blur3(N, T.A, T.L)), IS = S.Ls || (S.Ls = blur3(N, S.A, S.L));
  // градиенты цели (обратная композиция)
  const gx = new Float32Array(n), gy = new Float32Array(n);
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const q = y * N + x; if (T.A[q] < 128) continue; gx[q] = (IT[q + 1] - IT[q - 1]) / 2; gy[q] = (IT[q + N] - IT[q - N]) / 2; }
  const sample = (I, A, x, y) => { const ix = Math.floor(x), iy = Math.floor(y); if (ix < 0 || iy < 0 || ix >= N - 1 || iy >= N - 1) return -1; const tx = x - ix, ty = y - iy, q = iy * N + ix;
    if (A[q] < 128 || A[q + 1] < 128 || A[q + N] < 128 || A[q + N + 1] < 128) return -1;
    return (I[q] * (1 - tx) + I[q + 1] * tx) * (1 - ty) + (I[q + N] * (1 - tx) + I[q + N + 1] * tx) * ty; };
  const R = 3;
  const valid = new Uint8Array(n); for (let q = 0; q < n; q++) valid[q] = T.A[q] >= 128 ? 1 : 0;
  const Ixx = integral(N, q => valid[q] ? gx[q] * gx[q] : 0), Ixy = integral(N, q => valid[q] ? gx[q] * gy[q] : 0), Iyy = integral(N, q => valid[q] ? gy[q] * gy[q] : 0);
  for (let it = 0; it < 4; it++) {
    const e = new Float32Array(n), ok = new Uint8Array(n);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (!valid[q]) continue; const v = sample(IS, S.A, x + DX[q], y + DY[q]); if (v < 0) continue; e[q] = v - IT[q]; ok[q] = 1; }
    const Bx = integral(N, q => ok[q] ? gx[q] * e[q] : 0), By = integral(N, q => ok[q] ? gy[q] * e[q] : 0);
    const nX = Float32Array.from(DX), nY = Float32Array.from(DY);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (!valid[q]) continue;
      const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(N, x + R + 1), y1 = Math.min(N, y + R + 1);
      const a = box(Ixx, N, x0, y0, x1, y1) + 1, b = box(Ixy, N, x0, y0, x1, y1), c = box(Iyy, N, x0, y0, x1, y1) + 1, det = a * c - b * b;
      if (det < 1e-3) continue; const bx = box(Bx, N, x0, y0, x1, y1), by = box(By, N, x0, y0, x1, y1);
      let ux = -(c * bx - b * by) / det, uy = -(a * by - b * bx) / det; const m = Math.hypot(ux, uy); if (m > 2) { ux *= 2 / m; uy *= 2 / m; }
      nX[q] = DX[q] + ux; nY[q] = DY[q] + uy; }
    // сглаживание поля 5x5 по непрозрачным
    const SX = integral(N, q => valid[q] ? nX[q] : 0), SY = integral(N, q => valid[q] ? nY[q] : 0), SC = integral(N, q => valid[q] ? 1 : 0);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (!valid[q]) continue; const x0 = Math.max(0, x - 2), y0 = Math.max(0, y - 2), x1 = Math.min(N, x + 3), y1 = Math.min(N, y + 3), c = box(SC, N, x0, y0, x1, y1); DX[q] = box(SX, N, x0, y0, x1, y1) / c; DY[q] = box(SY, N, x0, y0, x1, y1) / c; }
  }
  return (x, y) => { const xi = Math.min(N - 1, Math.max(0, Math.round(x))), yi = Math.min(N - 1, Math.max(0, Math.round(y))), q = yi * N + xi; return valid[q] ? [DX[q], DY[q]] : coarse(x, y); };
}


// Перенос целыми частями: цельные куски зон эталона (связные, от MINP px) переносятся аффинно — преобразование
// подбирается по плотному потоку эталон -> кадр внутри куска (наименьшие квадраты). Пиксель кадра берёт зону куска,
// который в него попал (при наложении — куска с меньшей ошибкой подгонки); непокрытое — из обычного переноса.
function rigidTransfer(T, S, Slab, fallback) {
  const N = T.N, n = N * N, MINP = 40, d = denseFlow(S, T, 12);
  const comp = new Int32Array(n).fill(-1), parts = [];
  for (let s0 = 0; s0 < n; s0++) { if (!Slab[s0] || comp[s0] >= 0) continue; const L0 = Slab[s0], list = [s0]; comp[s0] = parts.length;
    for (let h = 0; h < list.length; h++) { const q = list[h], x = q % N, y = q / N | 0; for (const p of [x > 0 ? q - 1 : -1, x < N - 1 ? q + 1 : -1, y > 0 ? q - N : -1, y < N - 1 ? q + N : -1]) if (p >= 0 && comp[p] < 0 && Slab[p] === L0) { comp[p] = parts.length; list.push(p); } }
    parts.push({ L: L0, list }); }
  const out = Int8Array.from(fallback), err = new Float32Array(n).fill(Infinity);
  for (const part of parts) { if (part.list.length < MINP) continue;
    // u = a*x + b*y + c, v = d*x + e*y + f (координаты кадра по координатам эталона)
    let Sxx = 0, Sxy = 0, Syy = 0, Sx = 0, Sy = 0, S1 = 0, Bu = [0, 0, 0], Bv = [0, 0, 0];
    for (const q of part.list) { const x = q % N, y = q / N | 0, [dx, dy] = d(x, y), u = x + dx, v = y + dy;
      Sxx += x * x; Sxy += x * y; Syy += y * y; Sx += x; Sy += y; S1++; Bu[0] += x * u; Bu[1] += y * u; Bu[2] += u; Bv[0] += x * v; Bv[1] += y * v; Bv[2] += v; }
    const M = [[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, S1]], solve = B => { const m = M.map((r, i) => [...r, B[i]]);
      for (let i = 0; i < 3; i++) { let piv = i; for (let j = i + 1; j < 3; j++) if (Math.abs(m[j][i]) > Math.abs(m[piv][i])) piv = j; [m[i], m[piv]] = [m[piv], m[i]]; if (Math.abs(m[i][i]) < 1e-9) return null;
        for (let j = 0; j < 3; j++) if (j !== i) { const f = m[j][i] / m[i][i]; for (let c = i; c < 4; c++) m[j][c] -= f * m[i][c]; } }
      return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]]; };
    const pu = solve(Bu), pv = solve(Bv); if (!pu || !pv) continue;
    let e = 0; for (const q of part.list) { const x = q % N, y = q / N | 0, [dx, dy] = d(x, y); e += Math.hypot(pu[0] * x + pu[1] * y + pu[2] - x - dx, pv[0] * x + pv[1] * y + pv[2] - y - dy); } e /= part.list.length;
    if (e > 2.5) continue; // кусок гнётся — аффинно не переносим
    // обратное отображение: кадр -> эталон
    const a = pu[0], b = pu[1], c = pu[2], dd = pv[0], ee = pv[1], f = pv[2], det = a * ee - b * dd; if (Math.abs(det) < 1e-6) continue;
    let x0 = N, y0 = N, x1 = 0, y1 = 0; for (const q of part.list) { const x = q % N, y = q / N | 0; const u = a * x + b * y + c, v = dd * x + ee * y + f; x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v); }
    for (let v = Math.max(0, Math.floor(y0) - 1); v <= Math.min(N - 1, Math.ceil(y1) + 1); v++) for (let u = Math.max(0, Math.floor(x0) - 1); u <= Math.min(N - 1, Math.ceil(x1) + 1); u++) {
      const q = v * N + u; if (T.A[q] < MIN_A) continue; const X = (ee * (u - c) - b * (v - f)) / det, Y = (a * (v - f) - dd * (u - c)) / det;
      const xi = Math.round(X), yi = Math.round(Y); if (xi < 0 || yi < 0 || xi >= N || yi >= N) continue; const p = yi * N + xi;
      if (comp[p] !== parts.indexOf(part)) continue; if (e < err[q]) { err[q] = e; out[q] = part.L; } } }
  return out;
}

// Зоны цели по источнику: для пикселя — похожие пиксели источника рядом со сдвинутой точкой (голосование).
// sameColor: сравнивать цвет; иначе только светотень (другая стихия)
function transfer(T, S, Slab, disp, sameColor) {
  const N = T.N, out = new Int8Array(N * N), conf = new Float32Array(N * N), R = 3, SW = sameColor ? 20 : 2.5, KNN = 5, QS = sameColor ? 60 : 1e9;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const q = y * N + x; if (T.A[q] < MIN_A) continue;
    const [dx, dy] = disp(x, y), px = Math.round(x + dx), py = Math.round(y + dy), top = [];
    for (let v = py - R; v <= py + R; v++) for (let u = px - R; u <= px + R; u++) {
      if (u < 0 || v < 0 || u >= N || v >= N) continue; const p = v * N + u; if (!Slab[p] || S.A[p] < MIN_A) continue;
      let c;
      if (sameColor) { c = 0; for (let ch = 0; ch < 3; ch++) c += Math.abs(T.rgb[q * 3 + ch] - S.rgb[p * 3 + ch]); }
      else c = Math.abs(T.hp[q] - S.hp[p]) * 25;
      c += SW * Math.hypot(u - x - dx, v - y - dy);
      top.push(c, Slab[p]);
    }
    if (!top.length) continue;
    const idx = []; for (let j = 0; j < top.length; j += 2) idx.push(j); idx.sort((a, b) => top[a] - top[b]);
    const vote = [0, 0, 0, 0, 0]; for (let j = 0; j < Math.min(KNN, idx.length); j++) vote[top[idx[j] + 1]] += 1 / (1 + top[idx[j]] / 30);
    const tot = vote.reduce((a, b) => a + b, 0), m = vote.indexOf(Math.max(...vote));
    out[q] = m; conf[q] = vote[m] / tot * Math.exp(-top[idx[0]] / QS);
  }
  fillHoles(T, out);
  return { lab: out, conf };
}
// Непрозрачные пиксели без зоны — зоной соседей (волной)
function fillHoles(T, lab) {
  const N = T.N; let front = [];
  for (let q = 0; q < N * N; q++) if (lab[q]) front.push(q);
  while (front.length) { const nx = [];
    for (const q of front) { const x = q % N, y = q / N | 0; for (const p of [x > 0 ? q - 1 : -1, x < N - 1 ? q + 1 : -1, y > 0 ? q - N : -1, y < N - 1 ? q + N : -1]) if (p >= 0 && !lab[p] && T.A[p] >= MIN_A) { lab[p] = lab[q]; nx.push(p); } }
    front = nx; }
}


// Сила тёмной линии на двух масштабах (окна 5x5 и 9x9, берётся большая) + закрытие разрывов (макс., потом мин. 3x3)
function edgeMap(T, es, Tc) {
  if (T.es) { es.set(T.es); return; }
  const N = T.N, n = N * N, op = q => T.A[q] >= 128;
  const S = integral(N, q => op(q) ? T.L[q] : 0), Cn = integral(N, q => op(q) ? 1 : 0);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (!op(q)) continue; let best = 0;
    for (const R of [2, 4]) { const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(N, x + R + 1), y1 = Math.min(N, y + R + 1);
      const m = box(S, N, x0, y0, x1, y1) / Math.max(1, box(Cn, N, x0, y0, x1, y1)); best = Math.max(best, (m - T.L[q]) / Tc); }
    es[q] = Math.min(1, Math.max(0, best)); }
  const f = (src, mx) => { const o = new Float32Array(n); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (!op(q)) continue; let v = src[q];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = x + i, w = y + j; if (u < 0 || w < 0 || u >= N || w >= N || !op(w * N + u)) continue; const t = src[w * N + u]; v = mx ? Math.max(v, t) : Math.min(v, t); } o[q] = v; } return o; };
  if (+(process.env.CLOSE || 0)) es.set(f(f(es, true), false)); T.es = Float32Array.from(es);
}

// Привязка границ к тёмным линиям: в полосе ±B от границы зоны растут от пикселей вне полосы и от «хребта» зоны,
// шаг в тёмную линию дорогой — граница садится на линию
function snap(T, lab, B = 3, EC = 30, Tc = 25) {
  const N = T.N, n = N * N, es = new Float32Array(n);
  if (+(process.env.CONT ?? 1)) edgeMap(T, es, Tc); else
  for (let q = 0; q < n; q++) if (T.A[q] >= 128) es[q] = Math.min(1, Math.max(0, (T.mean[q] - T.L[q]) / Tc));
  const nb = (q, f) => { const x = q % N, y = q / N | 0; if (x > 0) f(q - 1); if (x < N - 1) f(q + 1); if (y > 0) f(q - N); if (y < N - 1) f(q + N); };
  const dist = new Int16Array(n).fill(32767), qu = [];
  for (let q = 0; q < n; q++) { if (!lab[q]) continue; let e = false; nb(q, p => { if (lab[p] && lab[p] !== lab[q]) e = true; }); if (e) { dist[q] = 0; qu.push(q); } }
  for (let h = 0; h < qu.length; h++) { const q = qu[h]; if (dist[q] >= B) continue; nb(q, p => { if (lab[p] && dist[p] > dist[q] + 1) { dist[p] = dist[q] + 1; qu.push(p); } }); }
  const ridge = new Uint8Array(n);
  for (let q = 0; q < n; q++) { if (!lab[q] || dist[q] > B || dist[q] < 1) continue; let top = true; nb(q, p => { if (lab[p] === lab[q] && dist[p] > dist[q]) top = false; }); if (top) ridge[q] = 1; }
  const inBand = q => lab[q] && dist[q] <= B && !ridge[q];
  const cost = new Float32Array(n).fill(Infinity), out = Int8Array.from(lab), buckets = [];
  const push = (q, c) => { const b = Math.round(c); (buckets[b] || (buckets[b] = [])).push(q); };
  for (let q = 0; q < n; q++) { if (!lab[q] || inBand(q)) continue; let adj = false; nb(q, p => { if (inBand(p)) adj = true; }); if (adj) { cost[q] = 0; push(q, 0); } }
  for (let b = 0; b < buckets.length; b++) { const bk = buckets[b]; if (!bk) continue;
    for (let h = 0; h < bk.length; h++) { const q = bk[h]; if (Math.round(cost[q]) !== b) continue;
      nb(q, p => { if (!inBand(p)) return; const c = cost[q] + 1 + EC * Math.max(0, es[p] - es[q] * 0.5); if (c < cost[p]) { cost[p] = c; out[p] = out[q]; push(p, c); } }); } }
  return out;
}
// Островки меньше MIN px — соседям
function islands(T, lab, MIN) {
  const N = T.N, seen = new Uint8Array(N * N);
  for (let s = 0; s < N * N; s++) { if (!lab[s] || seen[s]) continue; const L0 = lab[s], comp = [s], cnt = [0, 0, 0, 0, 0]; seen[s] = 1;
    for (let h = 0; h < comp.length; h++) { const q = comp[h], x = q % N, y = q / N | 0;
      for (const p of [x > 0 ? q - 1 : -1, x < N - 1 ? q + 1 : -1, y > 0 ? q - N : -1, y < N - 1 ? q + N : -1]) { if (p < 0 || !lab[p]) continue; if (lab[p] !== L0) { cnt[lab[p]]++; continue; } if (!seen[p]) { seen[p] = 1; comp.push(p); } } }
    if (comp.length < MIN && cnt.some(v => v)) { const to = cnt.indexOf(Math.max(...cnt)); for (const q of comp) lab[q] = to; } }
}
// Голос соседних кадров (±W) с поправкой на движение: поля между соседями считаются прямо
function temporal(Fs, labs, W, cyclic) {
  const FB = +(process.env.FB || 0);
  const K = Fs.length, out = [], probs = [];
  const fl = new Map(), getFlow = (a, b) => { const key = a + '>' + b; if (!fl.has(key)) fl.set(key, denseFlow(Fs[a], Fs[b], 12)); return fl.get(key); };
  for (let k = 0; k < K; k++) {
    const N = Fs[k].N, res = Int8Array.from(labs[k]), pr = new Float32Array(N * N * 5);
    const chains = [];
    for (let t = 1; t <= W; t++) for (const sg of [-1, 1]) {
      let j = k + sg * t; if (cyclic) j = (j + K) % K; else if (j < 0 || j >= K) continue;
      const steps = [], back = []; let a = k; for (let i = 0; i < t; i++) { let b = a + sg; if (cyclic) b = (b + K) % K; steps.push(getFlow(a, b)); if (FB) back.unshift(getFlow(b, a)); a = b; }
      chains.push({ j, t, steps, back }); }
    for (let q = 0; q < N * N; q++) { if (!labs[k][q]) continue; const v = [0, 0, 0, 0, 0]; v[labs[k][q]] += 2;
      for (const { j, t, steps, back } of chains) { let x = q % N, y = q / N | 0; for (const st of steps) { const [dx, dy] = st(x, y); x += dx; y += dy; }
        let wgt = 1 / t;
        if (FB && back) { let bx = x, by = y; for (const st of back) { const [dx, dy] = st(bx, by); bx += dx; by += dy; } const err = Math.hypot(bx - q % N, by - (q / N | 0)); wgt *= Math.exp(-err * err / 4); }
        const u = Math.round(x), w = Math.round(y); if (u < 0 || w < 0 || u >= N || w >= N) continue; const l = labs[j][w * N + u]; if (l) v[l] += wgt; }
      const tot = v[1] + v[2] + v[3] + v[4]; for (let l = 1; l <= 4; l++) pr[q * 5 + l] = v[l] / tot;
      res[q] = v.indexOf(Math.max(...v)); }
    out.push(res); probs.push(pr);
  }
  out.probs = probs;
  return out;
}

// Мягкая маска: доли зон = SOFT_T * голоса соседних кадров (там, где они согласны с итоговой зоной — не трогают её)
// + SOFT_S * сглаживание 3x3 итоговых зон + остальное — итоговая зона
function makeSoft(F, lab, pr) {
  const N = F.N, n = N * N, out = new Float32Array(n * 5), ST = +(process.env.SOFT_T ?? 0.5), SS = +(process.env.SOFT_S ?? 0.3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x, l = lab[q]; if (!l) continue;
    const loc = [0, 0, 0, 0, 0]; let c = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = x + i, v = y + j; if (u < 0 || v < 0 || u >= N || v >= N) continue; const m = lab[v * N + u]; if (!m) continue; loc[m]++; c++; }
    for (let z = 1; z <= 4; z++) { const tp = pr ? pr[q * 5 + z] : (z === l ? 1 : 0); out[q * 5 + z] = (1 - ST - SS) * (z === l ? 1 : 0) + ST * tp + SS * loc[z] / c; } }
  return out;
}


// Усреднение мягких масок по соседним кадрам (±W) с поправкой на движение; свой кадр весит SELF
function softTemporal(Fs, softs, W, cyclic, SELF) {
  const K = Fs.length, out = [], fl = new Map(), getFlow = (a, b) => { const key = a + '>' + b; if (!fl.has(key)) fl.set(key, denseFlow(Fs[a], Fs[b], 12)); return fl.get(key); };
  for (let k = 0; k < K; k++) {
    const N = Fs[k].N, res = new Float32Array(N * N * 5), chains = [];
    for (let t = 1; t <= W; t++) for (const sg of [-1, 1]) { let j = k + sg * t; if (cyclic) j = (j + K) % K; else if (j < 0 || j >= K) continue;
      const steps = []; let a = k; for (let i = 0; i < t; i++) { let b = a + sg; if (cyclic) b = (b + K) % K; steps.push(getFlow(a, b)); a = b; } chains.push({ j, t, steps }); }
    for (let q = 0; q < N * N; q++) { const own = softs[k]; if (own[q * 5 + 1] + own[q * 5 + 2] + own[q * 5 + 3] + own[q * 5 + 4] === 0) continue;
      const acc = [0, 0, 0, 0, 0]; let wsum = SELF; for (let z = 1; z <= 4; z++) acc[z] = SELF * own[q * 5 + z];
      for (const { j, t, steps } of chains) { let x = q % N, y = q / N | 0; for (const st of steps) { const [dx, dy] = st(x, y); x += dx; y += dy; }
        const u = Math.round(x), w = Math.round(y); if (u < 0 || w < 0 || u >= N || w >= N) continue; const o = softs[j], p = w * N + u;
        if (o[p * 5 + 1] + o[p * 5 + 2] + o[p * 5 + 3] + o[p * 5 + 4] === 0) continue; const wt = 1 / t; wsum += wt; for (let z = 1; z <= 4; z++) acc[z] += wt * o[p * 5 + z]; }
      for (let z = 1; z <= 4; z++) res[q * 5 + z] = acc[z] / wsum; }
    out.push(res);
  }
  return out;
}


// Отчёт по листу: дрожание (изменение долей зон в одной точке тела между соседними кадрами, поток — плотный)
// и доля границы зон на тёмных линиях рисунка
const report = [];
function quality(name, Fs, labs, softs, cyclic) {
  const K = Fs.length; let diff = 0, cnt = 0, on = 0, bnd = 0;
  const val = (k, q) => softs ? [softs[k][q * 5 + 1], softs[k][q * 5 + 2], softs[k][q * 5 + 4], softs[k][q * 5 + 3]] : [labs[k][q] === 1 ? 1 : 0, labs[k][q] === 2 ? 1 : 0, labs[k][q] === 4 ? 1 : 0, labs[k][q] === 3 ? 1 : 0];
  for (let k = 0; k < K; k++) { const F = Fs[k], N = F.N, j = k + 1; if (j >= K && !cyclic) continue; const jj = j % K, d = denseFlow(F, Fs[jj], 12);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const q = y * N + x; if (F.A[q] < 128 || !labs[k][q]) continue; const [dx, dy] = d(x, y), u = Math.round(x + dx), v = Math.round(y + dy);
      if (u < 0 || v < 0 || u >= N || v >= N) continue; const p = v * N + u; if (Fs[jj].A[p] < 128 || !labs[jj][p]) continue;
      const a = val(k, q), b = val(jj, p); diff += (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) + Math.abs(a[3] - b[3])) / 2; cnt++;
      if (x < N - 1 && labs[k][q + 1] && labs[k][q + 1] !== labs[k][q] && F.A[q + 1] >= 128) { bnd++; if (F.mean[q] - F.L[q] > 10 || F.mean[q + 1] - F.L[q + 1] > 10) on++; } } }
  const r = { name, flicker: 100 * diff / cnt, onLine: 100 * on / Math.max(1, bnd) }; report.push(r);
  return r;
}
function printReport() {
  console.log('\nлист'.padEnd(34), 'дрожание', 'граница на линиях');
  for (const r of [...report].sort((a, b) => b.flicker - a.flicker)) console.log(r.name.padEnd(33), `${r.flicker.toFixed(2)}%`.padStart(8), `${r.onLine.toFixed(1)}%`.padStart(10));
}

function writeMask(sh, labs, file, softs) {
  const out = Buffer.alloc(sh.img.width * sh.img.height * 4), COL = { 1: [255, 0, 0], 2: [0, 255, 0], 3: [0, 0, 0], 4: [0, 0, 255] };
  const done = new Set();
  sh.frames.forEach((f, k) => { const key = `${f.x},${f.y}`; if (done.has(key)) return; done.add(key);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) { const cx = x + f.ox, cy = y + f.oy; if (cx < 0 || cy < 0 || cx >= sh.N || cy >= sh.N) continue;
      const q = cy * sh.N + cx, l = labs[k][q], i = ((f.y + y) * sh.img.width + f.x + x) * 4; if (!l) continue;
      if (softs) { const p = softs[k]; out.set([Math.round(255 * p[q * 5 + 1]), Math.round(255 * p[q * 5 + 2]), Math.round(255 * p[q * 5 + 4]), 255], i); } else out.set([...COL[l], 255], i); } });
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${sh.img.width}x${sh.img.height}`, '-i', '-', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-frames:v', '1', file], { input: out, maxBuffer: 2 ** 30 });
}
function readLabels(sh, file, k) {
  const m = decode(file), N = sh.N, lab = new Int8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = atIdx(sh, k, x, y); if (i < 0 || sh.img.data[i + 3] < MIN_A) continue; const d = m.data, v = [0, d[i], d[i + 1], 255 - d[i] - d[i + 1] - d[i + 2], d[i + 2]]; let b = 1; for (let z = 2; z <= 4; z++) if (v[z] > v[b]) b = z; lab[y * N + x] = b; }
  return lab;
}

// ---------- узнавание по виду (наивный Байес по трём признакам) ----------
// Признаки пикселя: цвет (5 бит на канал), средний цвет окна 9x9 (4 бита), [светотень, яркость, разброс окна] (по 8 уровней)
const NB_BINS = [32768, 4096, 512];
function feats(F) {
  const N = F.N, n = N * N, R = 4;
  const op = q => F.A[q] >= 128;
  const Ir = integral(N, q => op(q) ? F.rgb[q * 3] : 0), Ig = integral(N, q => op(q) ? F.rgb[q * 3 + 1] : 0), Ib = integral(N, q => op(q) ? F.rgb[q * 3 + 2] : 0), Ic = integral(N, q => op(q) ? 1 : 0);
  const S = integral(N, q => op(q) ? F.L[q] : 0), S2 = integral(N, q => op(q) ? F.L[q] * F.L[q] : 0);
  const f1 = new Uint32Array(n), f2 = new Uint32Array(n), f3 = new Uint32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const q = y * N + x; if (F.A[q] < MIN_A) continue;
    const r = F.rgb[q * 3], g = F.rgb[q * 3 + 1], b = F.rgb[q * 3 + 2];
    f1[q] = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const x0 = Math.max(0, x - R), y0 = Math.max(0, y - R), x1 = Math.min(N, x + R + 1), y1 = Math.min(N, y + R + 1), c = Math.max(1, box(Ic, N, x0, y0, x1, y1));
    const mr = box(Ir, N, x0, y0, x1, y1) / c, mg = box(Ig, N, x0, y0, x1, y1) / c, mb = box(Ib, N, x0, y0, x1, y1) / c;
    f2[q] = ((Math.min(255, mr) >> 4) << 8) | ((Math.min(255, mg) >> 4) << 4) | (Math.min(255, mb) >> 4);
    const m = box(S, N, x0, y0, x1, y1) / c, sd = Math.sqrt(Math.max(0, box(S2, N, x0, y0, x1, y1) / c - m * m));
    const h = Math.min(7, Math.max(0, Math.round((F.hp[q] + 2) * 1.75))), l = Math.min(7, F.L[q] >> 5), v = Math.min(7, sd / 8 | 0);
    f3[q] = (h << 6) | (l << 3) | v;
  }
  return [f1, f2, f3];
}
function nbTrain(list) { // list: [{F, lab}]
  const T = NB_BINS.map(b => new Float32Array(b * 5)), prior = new Float64Array(5);
  for (const { F, lab } of list) { const fs3 = feats(F); for (let q = 0; q < lab.length; q++) { const l = lab[q]; if (!l || F.A[q] < 128) continue; prior[l]++; for (let t = 0; t < 3; t++) T[t][fs3[t][q] * 5 + l]++; } }
  const tot = [0, 0, 0, 0, 0]; for (let l = 1; l <= 4; l++) tot[l] = prior[l];
  return { T, prior, tot };
}
// лог-вероятности зон 1..4 для каждого пикселя (Float32 n*5)
function nbPredict(model, F) {
  const fs3 = feats(F), n = F.N * F.N, out = new Float32Array(n * 5), all = model.prior.reduce((a, b) => a + b, 0);
  for (let q = 0; q < n; q++) { if (F.A[q] < MIN_A) continue;
    for (let l = 1; l <= 4; l++) { if (!model.prior[l]) { out[q * 5 + l] = -1e9; continue; }
      let s = Math.log(model.prior[l] / all);
      for (let t = 0; t < 3; t++) s += Math.log((model.T[t][fs3[t][q] * 5 + l] + 0.5) / (model.tot[l] + 0.5 * NB_BINS[t]));
      out[q * 5 + l] = s; } }
  return out;
}
// Решение по областям между тёмными линиями: в области складываются очки зон, область целиком — победителю.
// score: Float32 n*5 (лог-шкала); большие области (протекли через разрывы линий) — попиксельно
function decideRegions(F, score, MAXR) {
  const N = F.N, n = N * N, edge = new Uint8Array(n), lab = new Int8Array(n);
  for (let q = 0; q < n; q++) if (F.A[q] >= 128 && F.mean[q] - F.L[q] > 14) edge[q] = 1;
  const best = q => { let m = 1; for (let l = 2; l <= 4; l++) if (score[q * 5 + l] > score[q * 5 + m]) m = l; return m; };
  const seen = new Uint8Array(n);
  for (let s0 = 0; s0 < n; s0++) { if (F.A[s0] < MIN_A || edge[s0] || seen[s0]) continue; const comp = [s0]; seen[s0] = 1;
    for (let h = 0; h < comp.length; h++) { const q = comp[h], x = q % N, y = q / N | 0;
      for (const p of [x > 0 ? q - 1 : -1, x < N - 1 ? q + 1 : -1, y > 0 ? q - N : -1, y < N - 1 ? q + N : -1]) if (p >= 0 && !seen[p] && !edge[p] && F.A[p] >= MIN_A) { seen[p] = 1; comp.push(p); } }
    if (comp.length > MAXR) { for (const q of comp) lab[q] = best(q); continue; }
    const sum = [0, 0, 0, 0, 0]; for (const q of comp) for (let l = 1; l <= 4; l++) sum[l] += Math.max(-30, score[q * 5 + l]);
    let m = 1; for (let l = 2; l <= 4; l++) if (sum[l] > sum[m]) m = l; for (const q of comp) lab[q] = m; }
  for (let q = 0; q < n; q++) if (edge[q]) lab[q] = 0;
  fillHoles(F, lab);
  return lab;
}
// Очки: узнавание + перенос (уверенный перенос перевешивает)
function combine(nbScore, props, WP) {
  const out = Float32Array.from(nbScore);
  for (const { lab, conf, w } of props) for (let q = 0; q < lab.length; q++) if (lab[q]) out[q * 5 + lab[q]] += WP * w * conf[q];
  return out;
}

// Чистка кадра: островки, привязка, ещё раз островки
const polish = (F, lab, minIsland) => { islands(F, lab, minIsland); const s = snap(F, lab); islands(F, s, minIsland); return s; };

// ---------- прогон ----------
fs.mkdirSync(OUT, { recursive: true });
const t0 = Date.now(), log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
// Эталоны: tools/mask-refs/refs.json — { лист синего: [кадры] }, разметка — tools/mask-refs/<лист>.webp (если нет —
// маска листа). Без refs.json — один эталон: кадр REF_FRAME синего idle
const REFS_DIR = path.join(__dirname, 'mask-refs'), REFS_JSON = path.join(REFS_DIR, 'refs.json');
const REFS = fs.existsSync(REFS_JSON) ? JSON.parse(fs.readFileSync(REFS_JSON, 'utf8')) : {};
if (!REFS[REF_SHEET]?.length) REFS[REF_SHEET] = [REF_FRAME];
const blueRefs = new Map();
// эталоны листа синего: [{ frame, F, lab }] (разметка прижата к линиям)
function refsOf(name) {
  if (blueRefs.has(name)) return blueRefs.get(name);
  const frames = REFS[name] || [], file = path.join(REFS_DIR, name + '.webp'), src = fs.existsSync(file) ? file : path.join(OUT, name + '.webp');
  let list = [];
  if (frames.length && META[name + '.png'] && fs.existsSync(src)) {
    const sh = sheet(name);
    list = frames.filter(k => k >= 0 && k < sh.frames.length).map(k => {
      const F = grab(sh, k), l = readLabels(sh, src, k); islands(F, l, 12); const sn = snap(F, l, 4, 40, 18); islands(F, sn, 12);
      return { frame: k, F, lab: sn };
    });
  }
  blueRefs.set(name, list);
  return list;
}
// эталоны листа этого цвета: у синего — свои, у остальных — эталоны того же листа синего, перенесённые на тот же кадр
// по светотени (поза та же, цвет другой)
function colorRefs(name, color) {
  if (color === 'blue') return refsOf(name);
  const blue = name.replace(`_lvl4_${color}_`, '_lvl4_blue_'), sh = sheet(name);
  return refsOf(blue).filter(r => r.frame < sh.frames.length).map(r => {
    const T = grab(sh, r.frame), a = silhouette(T), b = silhouette(r.F), sc = Math.sqrt(a.n / b.n);
    const src = remap(r.F, r.lab, sh.N, sc, a.cx - b.cx * sc, a.cy - b.cy * sc);
    return { frame: r.frame, F: T, lab: polish(T, transfer(T, src.F, src.lab, flow(T, src.F, 24), false).lab, 12) };
  });
}
const idleRefs = new Map(); // цвет -> { F, lab } эталонный кадр idle

function doSheet(name, init) {
  const sh = sheet(name), K = sh.frames.length, Fs = sh.frames.map((_, k) => grab(sh, k));
  const walk = name.includes('_walk_'), minIsland = walk ? 4 : init.mode === 'ref' ? 12 : +(process.env.ISL || 30);
  let labs = new Array(K);
  const refs = init.refs || [], isRef = new Set(refs.map(r => r.frame));
  for (const r of refs) labs[r.frame] = r.lab;
  if (init.mode === 'ref') {
    // от эталонных кадров того же листа ко всем кадрам (малое движение — idle); при нескольких эталонах пиксель
    // берёт зону того, с которым совпал увереннее
    for (let k = 0; k < K; k++) {
      if (isRef.has(k)) continue;
      const ts = refs.map(r => transfer(Fs[k], Fs[r.frame], r.lab, denseFlow(Fs[k], Fs[r.frame], 12), true));
      let t = ts[0].lab;
      if (ts.length > 1) { t = Int8Array.from(t); for (let q = 0; q < t.length; q++) { let bi = 0; for (let i = 1; i < ts.length; i++) if (ts[i].conf[q] > ts[bi].conf[q]) bi = i; t[q] = ts[bi].lab[q]; } }
      labs[k] = +(process.env.RIGID || 0) && refs.length === 1 ? rigidTransfer(Fs[k], Fs[refs[0].frame], refs[0].lab, t) : t;
    }
  } else {
    // узнавание по виду (обучено на idle этого цвета) + перенос: кадр 0 — от idle (масштаб/сдвиг по силуэту),
    // дальше — от предыдущего кадра; решение по областям между линиями
    const WP = +(process.env.WP || 9), MAXR = walk ? 300 : 1200;
    const b = silhouette(init.F);
    const NBW = walk ? 0.4 : 1;
    const idleSrc = k => { const a = silhouette(Fs[k]), sc = Math.sqrt(a.n / b.n); return remap(init.F, init.lab, sh.N, sc, a.cx - b.cx * sc, a.cy - b.cy * sc); };
    const WR = +(process.env.WR || 1.5);
    for (let k = 0; k < K; k++) {
      if (isRef.has(k)) continue; // эталонный кадр — как нарисован
      const si = idleSrc(k), props = [{ ...transfer(Fs[k], si.F, si.lab, flow(Fs[k], si.F, 24), true), w: 1 }];
      if (k > 0) props.push({ ...transfer(Fs[k], Fs[k - 1], labs[k - 1], flow(Fs[k], Fs[k - 1], 24), true), w: 1 });
      for (const r of refs) props.push({ ...transfer(Fs[k], Fs[r.frame], r.lab, flow(Fs[k], Fs[r.frame], 24), true), w: WR });
      const nb = nbPredict(init.model, Fs[k]); if (NBW !== 1) for (let i = 0; i < nb.length; i++) nb[i] *= NBW;
      labs[k] = polish(Fs[k], decideRegions(Fs[k], combine(nb, props, WP), MAXR), minIsland);
    }
  }
  labs = temporal(Fs, labs, init.mode === 'ref' ? +(process.env.TWR || 4) : +(process.env.TW || 3), !/_(attack|victory)_/.test(name));
  const probs = labs.probs;
  labs = labs.map((l, k) => polish(Fs[k], l, minIsland));
  let softs = +(process.env.SOFT ?? 1) ? labs.map((l, k) => makeSoft(Fs[k], l, probs[k])) : null;
  if (softs && +(process.env.STW ?? 2)) softs = softTemporal(Fs, softs, +(process.env.STW ?? 2), !/_(attack|victory)_/.test(name), +(process.env.SELF || 2));
  writeMask(sh, labs, path.join(OUT, name + '.webp'), softs);
  if (+(process.env.REPORT ?? 1)) { const r = quality(name, Fs, labs, softs, !/_(attack|victory)_/.test(name)); log(`${name}: дрожание ${r.flicker.toFixed(2)}%, граница на линиях ${r.onLine.toFixed(1)}%`); }
  return { Fs, labs };
}

// Главный процесс: по цвету на дочерний процесс (не больше JOBS одновременно), отчёты собираются в общую таблицу
const os = require('os');
const JOBS = Math.max(1, +(process.env.JOBS || Math.min(4, os.cpus().length - 1, Math.floor(os.totalmem() / 2 ** 30 / 2))));
const colorsToRun = COLORS.filter(c => META[`dwarf_idle_lvl4_${c}_1.png`] && Object.keys(META).some(k => new RegExp(`^dwarf_[a-z]+_lvl4_${c}_\\d\\.png$`).test(k) && k.includes(FILTER)));
if (!process.env.MASKS4_CHILD && JOBS > 1 && colorsToRun.length > 1) {
  const { spawn } = require('child_process');
  const queue = [...colorsToRun], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'masks4-'));
  log(`цвета: ${colorsToRun.join(', ')}; процессов: ${JOBS}`);
  const runOne = () => { const color = queue.shift(); if (!color) return Promise.resolve();
    return new Promise(resolve => {
      const child = spawn(process.execPath, [__filename, FILTER], { env: { ...process.env, MASKS4_CHILD: '1', COLORS: color, REPORT_JSON: path.join(tmp, color + '.json') } });
      const pipe = stream => { let buf = ''; stream.on('data', d => { buf += d; const lines = buf.split('\n'); buf = lines.pop(); for (const l of lines) if (l.trim() && !/Truncating packet|^лист|^\s*$/.test(l) && !/%\s+\d+\.\d%$/.test(l)) console.log(`[${color}] ${l.replace(/^\[\d+s\] /, '')}`); }); };
      pipe(child.stdout); pipe(child.stderr);
      child.on('close', code => { if (code) console.log(`[${color}] ошибка, код ${code}`); resolve(); });
    }).then(runOne); };
  Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, runOne)).then(() => {
    for (const c of colorsToRun) { const f = path.join(tmp, c + '.json'); if (fs.existsSync(f)) report.push(...JSON.parse(fs.readFileSync(f, 'utf8'))); }
    fs.rmSync(tmp, { recursive: true, force: true });
    printReport(); log('готово');
  });
} else runColors();

function runColors() {
for (const color of COLORS) {
  const idle = `dwarf_idle_lvl4_${color}_1`;
  if (!META[idle + '.png']) continue;
  const names = Object.keys(META).map(k => k.replace(/\.png$/, '')).filter(k => new RegExp(`^dwarf_[a-z]+_lvl4_${color}_\\d$`).test(k) && k.includes(FILTER));
  if (!names.length && !idle.includes(FILTER)) continue;
  const res = doSheet(idle, { mode: 'ref', refs: colorRefs(idle, color) });
  log(idle);
  idleRefs.set(color, { F: res.Fs[0], lab: res.labs[0], model: nbTrain(res.Fs.map((F, k) => ({ F, lab: res.labs[k] }))) });
  for (const name of names.filter(n => n !== idle)) { doSheet(name, { mode: 'chain', ...idleRefs.get(color), refs: colorRefs(name, color) }); log(name); }
}
if (process.env.REPORT_JSON) fs.writeFileSync(process.env.REPORT_JSON, JSON.stringify(report)); else printReport();
log('готово');
}
