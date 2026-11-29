<template>
  <div class="me">
    <div class="me-head">
      <b>Редактор маски</b> <span class="me-hint">{{ loadedSheet ?? sheet ?? '—' }}</span>
      <span v-if="canRef" class="me-ref">{{ refFrames.length ? `эталоны: ${refFrames.join(', ')}` : 'эталонов нет' }}</span>
      <span v-if="dirty" class="me-dirty">не сохранено</span>
      <span v-if="refsDirty" class="me-dirty">список эталонов не сохранён</span>
    </div>
    <div v-if="error" class="me-error">{{ error }}</div>
    <template v-else>
      <div class="me-row">
        <span class="me-caption">Кадр</span>
        <button :disabled="playing" @click="step(-1)">◀</button>
        <input v-model.number="frame" type="range" :min="0" :max="frameCount - 1" :disabled="playing" class="me-range" />
        <button :disabled="playing" @click="step(1)">▶</button>
        <span class="me-num">{{ frame }}<template v-if="refFrames.includes(frame)"> · эталон</template></span>
        <button :class="{ active: playing }" @click="togglePlay">{{ playing ? '⏸ Стоп' : '▷ Играть' }}</button>
        <button v-for="r in refFrames" :key="r" :disabled="playing" :class="{ active: frame === r }" :title="`К эталонному кадру ${r}`" @click="frame = r">★ {{ r }}</button>
      </div>
      <div class="me-row">
        <span class="me-caption">Зона</span>
        <button v-for="z in ZONES" :key="z.key" :class="{ active: zone === z.key }" :title="`${z.title} (клавиша ${z.hotkey})`" @click="zone = z.key">
          <i class="me-dot" :style="{ background: z.css }"></i>{{ z.title }}
        </button>
      </div>
      <div class="me-row">
        <span class="me-caption">Инструмент</span>
        <button :class="{ active: tool === 'brush' }" title="Кисть (B)" @click="tool = 'brush'">🖌 Кисть</button>
        <button :class="{ active: tool === 'fill' && fillMode === 'lines' }" title="Залить область между тёмными линиями (F)" @click="tool = 'fill'; fillMode = 'lines'">🪣 До линий</button>
        <button :class="{ active: tool === 'fill' && fillMode === 'same' }" title="Залить всю связную область той же зоны (G)" @click="tool = 'fill'; fillMode = 'same'">🪣 Та же зона</button>
        <label class="me-slider">Кисть {{ brush }} px <input v-model.number="brush" type="range" min="1" max="40" /></label>
        <label class="me-check" title="Кисть и заливка красят только непрозрачные пиксели рисунка"><input v-model="onlyDrawn" type="checkbox" /> только по рисунку</label>
      </div>
      <div class="me-row">
        <span class="me-caption">Вид</span>
        <label class="me-slider">Маска {{ Math.round(overlay * 100) }}% <input v-model.number="overlay" type="range" min="0" max="1" step="0.05" /></label>
        <label class="me-check" title="Границы зон соседнего кадра поверх текущего"><input v-model="onion" type="checkbox" /> соседний кадр</label>
        <select v-model.number="onionOffset" :disabled="!onion">
          <option :value="-1">предыдущий</option>
          <option :value="1">следующий</option>
        </select>
        <button v-for="z in [1, 2, 3, 4]" :key="z" :class="{ active: zoom === z }" @click="zoom = z">{{ z }}×</button>
      </div>
      <div ref="wrapRef" class="me-canvas" :class="{ busy: !ready }">
        <canvas ref="canvasRef" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointerleave="onLeave" @contextmenu.prevent></canvas>
        <div v-if="!ready" class="me-loading">Загрузка…</div>
      </div>
      <div class="me-row">
        <button :disabled="!undoStack.length || playing" title="Отменить (Ctrl+Z)" @click="undo">↶ Отменить</button>
        <button :disabled="playing" :title="`Скопировать разметку кадра ${neighbour(-1)} в этот`" @click="copyFrom(-1)">⧉ Из предыдущего</button>
        <button :disabled="playing" :title="`Скопировать разметку кадра ${neighbour(1)} в этот`" @click="copyFrom(1)">⧉ Из следующего</button>
        <button class="primary" :disabled="!dirty || saving" @click="save(false)">{{ saving ? 'Сохраняю…' : '💾 Сохранить маску' }}</button>
        <button :disabled="saving" @click="reload">⟲ Перечитать с диска</button>
      </div>
      <div v-if="canRef" class="me-row">
        <span class="me-caption">Эталоны</span>
        <button :disabled="playing || (refFrames.length === 1 && refFrames[0] === frame && isIdleRef)" :title="refFrames.includes(frame) ? 'Этот кадр больше не эталон' : 'Сделать этот кадр эталоном: скрипт возьмёт его разметку для этой анимации у всех стихий'" @click="toggleRef">
          {{ refFrames.includes(frame) ? '☆ Убрать кадр из эталонов' : '★ Сделать кадр эталоном' }}
        </button>
        <button class="primary" :disabled="saving || rebuildState.running" title="Сохранить маску, записать её эталоном (tools/mask-refs), сохранить список эталонных кадров и пересобрать маски 4 уровня" @click="saveRefAndRebuild">
          ⚙ Эталоны → пересобрать 4 ур.
        </button>
        <select v-model="rebuildColors" :disabled="rebuildState.running">
          <option value="">все цвета (~17 мин)</option>
          <option value="blue">только синий (~3 мин)</option>
          <option value="blue,red,green">синий, красный, зелёный</option>
        </select>
      </div>
      <div v-if="rebuildState.running || rebuildState.log.length" class="me-log">
        <div class="me-log-head">{{ rebuildState.running ? 'Пересборка идёт…' : rebuildState.code === 0 ? 'Пересборка готова' : `Пересборка: ошибка (код ${rebuildState.code})` }}</div>
        <pre>{{ rebuildState.log.slice(-14).join('\n') }}</pre>
      </div>
      <div v-if="message" class="me-msg">{{ message }}</div>
      <p class="me-hint me-help">
        Красный — A (кристаллы, борода, меч, корона), зелёный — B (броня), синий — отделка (канты), чёрный — не красится.
        Клавиши: 1–4 зона, B кисть, F заливка до линий, G заливка той же зоны, [ ] размер кисти, ←/→ кадр, Ctrl+Z отмена.
        Правый клик — взять зону пипеткой. Маска сохраняется в src/assets/sprite-masks (WebP без потерь).
        Эталоны (только листы синего 4 уровня): отметьте кадры ★, поправьте их и нажмите «Эталоны → пересобрать» — скрипт
        возьмёт их разметку для этой анимации у всех стихий; остальные кадры листа при пересборке перезапишутся.
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { getSpriteAtlas } from '@/battle/sprites';

const props = defineProps<{ sheetUrl: string }>();
const emit = defineEmits<{ (e: 'saved', sheet: string): void; (e: 'rebuilt'): void }>();

// Эталон масок 4 уровня (tools/sprite-masks-lvl4.js): кадр 10 синего idle
const REF_SHEET = 'dwarf_idle_lvl4_blue_1';

type Zone = 1 | 2 | 3 | 4;
const ZONES: { key: Zone; title: string; css: string; rgb: [number, number, number]; hotkey: string }[] = [
  { key: 1, title: 'A кристаллы', css: '#ff3030', rgb: [255, 0, 0], hotkey: '1' },
  { key: 2, title: 'B броня', css: '#30ff30', rgb: [0, 255, 0], hotkey: '2' },
  { key: 4, title: 'Отделка', css: '#3060ff', rgb: [0, 0, 255], hotkey: '3' },
  { key: 3, title: 'Не красится', css: '#000', rgb: [0, 0, 0], hotkey: '4' },
];
const rgbOf = (z: Zone): [number, number, number] => ZONES.find(x => x.key === z)?.rgb ?? [0, 0, 0];

const canvasRef = ref<HTMLCanvasElement | null>(null);
const wrapRef = ref<HTMLDivElement | null>(null);
const ready = ref(false);
const error = ref('');
const message = ref('');
const dirty = ref(false);
const saving = ref(false);
const frame = ref(0);
const zone = ref<Zone>(1);
const tool = ref<'brush' | 'fill'>('brush');
const fillMode = ref<'lines' | 'same'>('lines');
const brush = ref(4);
const onlyDrawn = ref(true);
const overlay = ref(0.55);
const onion = ref(false);
const onionOffset = ref(-1);
const zoom = ref(2);
const playing = ref(false);
const undoStack = ref<{ frame: number; data: ImageData }[]>([]);
const rebuildColors = ref('');
const rebuildState = ref<{ running: boolean; code: number | null; log: string[] }>({ running: false, code: null, log: [] });

const sheet = computed(() => /(dwarf_[a-z]+_lvl\d+_[a-z]+_\d+)/.exec(props.sheetUrl)?.[1] ?? null);
// Лист, чья маска сейчас в редакторе (сохраняется всегда в него, даже если в сцене уже выбран другой)
const loadedSheet = ref<string | null>(null);
// Эталоны масок 4 уровня рисуются на листах синего (tools/mask-refs/refs.json): обязателен эталон idle, остальные
// анимации — по желанию. Другие стихии берут эталоны синего
const canRef = computed(() => /^dwarf_[a-z]+_lvl4_blue_\d$/.test(loadedSheet.value ?? ''));
const isIdleRef = computed(() => loadedSheet.value === REF_SHEET);
const refFrames = ref<number[]>([]);
const refsDirty = ref(false);
function toggleRef() {
  const has = refFrames.value.includes(frame.value);
  refFrames.value = has ? refFrames.value.filter(f => f !== frame.value) : [...refFrames.value, frame.value].sort((a, b) => a - b);
  refsDirty.value = true;
}
const atlas = computed(() => getSpriteAtlas(props.sheetUrl));
const frameCount = computed(() => atlas.value?.frames.length ?? 1);

// Пиксели атласа и маски (вся картинка), кадры в пикселях картинки атласа
let img: ImageData | null = null;
let mask: ImageData | null = null;
let scale = 1;
let cell = 1;
interface Frame { x: number; y: number; w: number; h: number; ox: number; oy: number }
let frames: (Frame | null)[] = [];
const view = document.createElement('canvas');

const neighbour = (d: number) => (frame.value + d + frameCount.value) % frameCount.value;

async function loadImage(src: string): Promise<ImageData> {
  const im = new Image();
  im.src = src;
  await im.decode();
  const c = document.createElement('canvas');
  c.width = im.naturalWidth;
  c.height = im.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('canvas');
  g.drawImage(im, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

async function load() {
  ready.value = false;
  loadedSheet.value = null;
  error.value = '';
  message.value = '';
  dirty.value = false;
  undoStack.value = [];
  const a = atlas.value;
  if (!a || !sheet.value) { error.value = 'У этого листа нет атласа'; return; }
  try {
    img = await loadImage(a.url);
  } catch {
    error.value = 'Не удалось загрузить атлас';
    return;
  }
  scale = img.width / a.width;
  cell = Math.ceil(a.cell * scale);
  frames = a.frames.map(f => (f ? { x: Math.round(f[0] * scale), y: Math.round(f[1] * scale), w: Math.round(f[2] * scale), h: Math.round(f[3] * scale), ox: Math.round(f[4] * scale), oy: Math.round(f[5] * scale) } : null));
  const res = await fetch(`/__masks/file?sheet=${sheet.value}&t=${Date.now()}`).catch(() => null);
  if (!res || !res.headers.get('x-mask-editor')) {
    error.value = 'Редактор масок работает только с dev-сервером, запущенным после его добавления: остановите npm run serve и запустите заново (нужны ручки из vue.config.js)';
    return;
  }
  if (res.ok && res.headers.get('content-type')?.includes('image/webp')) {
    const url = URL.createObjectURL(await res.blob());
    try { mask = await loadImage(url); } finally { URL.revokeObjectURL(url); }
    if (mask.width !== img.width || mask.height !== img.height) { error.value = `Размер маски ${mask.width}x${mask.height} не совпадает с атласом ${img.width}x${img.height}`; return; }
  } else if (res.status === 404) {
    mask = new ImageData(img.width, img.height);
    message.value = 'Маски у листа ещё нет — начинаем с пустой';
  } else {
    error.value = `Маска не загрузилась: ${res.status} ${await res.text()}`;
    return;
  }
  loadedSheet.value = sheet.value;
  refFrames.value = [];
  refsDirty.value = false;
  if (canRef.value) {
    const all = await fetch('/__masks/refs').then(r => r.json()).catch(() => ({}));
    refFrames.value = all[loadedSheet.value ?? ''] ?? [];
    if (refFrames.value.length) frame.value = refFrames.value[0];
  }
  frame.value = Math.min(frame.value, frameCount.value - 1);
  ready.value = true;
  layout();
  render();
}

// ----- рисование кадра -----

const zoneAt = (d: Uint8ClampedArray, i: number): Zone => {
  const r = d[i], g = d[i + 1], b = d[i + 2], k = 255 - r - g - b;
  if (r >= g && r >= b && r >= k) return 1;
  if (g >= b && g >= k) return 2;
  return b >= k ? 4 : 3;
};

function layout() {
  const c = canvasRef.value;
  const wrap = wrapRef.value;
  if (!c || !wrap) return;
  const fit = Math.max(1, Math.floor(Math.min(wrap.clientWidth || 600, 900) / cell * 100) / 100);
  const k = Math.max(1, fit * zoom.value / 2);
  c.width = Math.round(cell * k);
  c.height = Math.round(cell * k);
  view.width = cell;
  view.height = cell;
}

function render() {
  const c = canvasRef.value;
  const f = frames[frame.value];
  if (!c || !img || !mask || !f) return;
  const out = new ImageData(cell, cell);
  const o = out.data, a = img.data, m = mask.data, W = img.width;
  for (let i = 0; i < o.length; i += 4) { o[i] = 22; o[i + 1] = 24; o[i + 2] = 30; o[i + 3] = 255; }
  const al = overlay.value;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const cx = x + f.ox, cy = y + f.oy;
    if (cx < 0 || cy < 0 || cx >= cell || cy >= cell) continue;
    const i = ((f.y + y) * W + f.x + x) * 4, q = (cy * cell + cx) * 4, A = a[i + 3] / 255;
    let r = a[i] * A + 22 * (1 - A), g = a[i + 1] * A + 24 * (1 - A), b = a[i + 2] * A + 30 * (1 - A);
    if (a[i + 3] >= 8 && m[i + 3] > 0) { r = r * (1 - al) + m[i] * al; g = g * (1 - al) + m[i + 1] * al; b = b * (1 - al) + m[i + 2] * al; }
    o[q] = r; o[q + 1] = g; o[q + 2] = b;
  }
  if (onion.value) {
    const nf = frames[neighbour(onionOffset.value)];
    if (nf) {
      const lab = new Int8Array(cell * cell);
      for (let y = 0; y < nf.h; y++) for (let x = 0; x < nf.w; x++) {
        const cx = x + nf.ox, cy = y + nf.oy; if (cx < 0 || cy < 0 || cx >= cell || cy >= cell) continue;
        const i = ((nf.y + y) * W + nf.x + x) * 4; if (a[i + 3] < 64) continue; lab[cy * cell + cx] = zoneAt(m, i);
      }
      for (let y = 1; y < cell - 1; y++) for (let x = 1; x < cell - 1; x++) {
        const p = y * cell + x, l = lab[p]; if (!l) continue;
        if ((lab[p + 1] && lab[p + 1] !== l) || (lab[p + cell] && lab[p + cell] !== l)) { const q = p * 4; o[q] = 255; o[q + 1] = 255; o[q + 2] = 255; }
      }
    }
  }
  view.getContext('2d')?.putImageData(out, 0, 0);
  const g = c.getContext('2d');
  if (!g) return;
  g.imageSmoothingEnabled = false;
  g.drawImage(view, 0, 0, c.width, c.height);
  if (cursor && tool.value === 'brush' && !playing.value) {
    const k = c.width / cell;
    g.strokeStyle = '#fff';
    g.lineWidth = 1;
    g.beginPath();
    g.arc((cursor.x + 0.5) * k, (cursor.y + 0.5) * k, Math.max(0.5, brush.value / 2) * k, 0, Math.PI * 2);
    g.stroke();
  }
}

// ----- правка -----

let cursor: { x: number; y: number } | null = null;
let drawing = false;
let last: { x: number; y: number } | null = null;

const toCell = (e: PointerEvent) => {
  const r = canvasRef.value?.getBoundingClientRect() ?? new DOMRect(0, 0, 1, 1);
  return { x: Math.floor(((e.clientX - r.left) / r.width) * cell), y: Math.floor(((e.clientY - r.top) / r.height) * cell) };
};

function snapshot() {
  const f = frames[frame.value];
  if (!f || !mask) return;
  const data = new ImageData(f.w, f.h);
  for (let y = 0; y < f.h; y++) data.data.set(mask.data.subarray(((f.y + y) * mask.width + f.x) * 4, ((f.y + y) * mask.width + f.x + f.w) * 4), y * f.w * 4);
  undoStack.value.push({ frame: frame.value, data });
  if (undoStack.value.length > 40) undoStack.value.shift();
}

function undo() {
  const u = undoStack.value.pop();
  if (!u || !mask) return;
  const f = frames[u.frame];
  if (!f) return;
  for (let y = 0; y < f.h; y++) mask.data.set(u.data.data.subarray(y * f.w * 4, (y + 1) * f.w * 4), ((f.y + y) * mask.width + f.x) * 4);
  frame.value = u.frame;
  dirty.value = true;
  render();
}

// пиксель клетки -> индекс в атласе текущего кадра или -1
const idx = (cx: number, cy: number) => {
  const f = frames[frame.value];
  if (!f || !img) return -1;
  const x = cx - f.ox, y = cy - f.oy;
  if (x < 0 || y < 0 || x >= f.w || y >= f.h) return -1;
  return ((f.y + y) * img.width + f.x + x) * 4;
};

function setPixel(i: number) {
  if (i < 0 || !img || !mask) return;
  if (onlyDrawn.value && img.data[i + 3] < 8) return;
  const [r, g, b] = rgbOf(zone.value);
  mask.data[i] = r; mask.data[i + 1] = g; mask.data[i + 2] = b; mask.data[i + 3] = 255;
}

function dab(cx: number, cy: number) {
  const rad = brush.value / 2;
  const r = Math.ceil(rad);
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= rad * rad + 0.25 || brush.value === 1) setPixel(idx(cx + x, cy + y));
}

function strokeTo(p: { x: number; y: number }) {
  const from = last ?? p;
  const n = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y)));
  for (let t = 0; t <= n; t++) dab(Math.round(from.x + ((p.x - from.x) * t) / n), Math.round(from.y + ((p.y - from.y) * t) / n));
  last = p;
}

function fill(p: { x: number; y: number }) {
  const f = frames[frame.value];
  if (!f || !img || !mask) return;
  const a = img.data, m = mask.data, W = img.width, n = f.w * f.h;
  const at = (q: number) => ((f.y + ((q / f.w) | 0)) * W + f.x + (q % f.w)) * 4;
  const sx = p.x - f.ox, sy = p.y - f.oy;
  if (sx < 0 || sy < 0 || sx >= f.w || sy >= f.h) return;
  const start = sy * f.w + sx;
  if (a[at(start) + 3] < 8) return;
  let pass: (q: number) => boolean;
  if (fillMode.value === 'same') {
    const z = zoneAt(m, at(start));
    pass = q => a[at(q) + 3] >= 8 && zoneAt(m, at(q)) === z;
  } else {
    // тёмная линия: пиксель темнее среднего окна 5x5 на 14 и больше
    const L = new Float32Array(n);
    for (let q = 0; q < n; q++) { const i = at(q); L[q] = a[i + 3] >= 128 ? 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2] : -1; }
    const edge = new Uint8Array(n);
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const q = y * f.w + x; if (L[q] < 0) continue; let s = 0, c = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const u = x + i, v = y + j; if (u < 0 || v < 0 || u >= f.w || v >= f.h || L[v * f.w + u] < 0) continue; s += L[v * f.w + u]; c++; }
      if (s / c - L[q] > 14) edge[q] = 1;
    }
    if (edge[start]) return;
    pass = q => L[q] >= 0 && !edge[q];
  }
  const seen = new Uint8Array(n), stack = [start], region: number[] = [];
  seen[start] = 1;
  while (stack.length) {
    const q = stack.pop() as number; region.push(q);
    const x = q % f.w, y = (q / f.w) | 0;
    for (const r of [x > 0 ? q - 1 : -1, x < f.w - 1 ? q + 1 : -1, y > 0 ? q - f.w : -1, y < f.h - 1 ? q + f.w : -1]) if (r >= 0 && !seen[r] && pass(r)) { seen[r] = 1; stack.push(r); }
  }
  if (fillMode.value === 'lines') {
    // и сама линия вокруг области (на 1 px), и полупрозрачный край
    for (const q of [...region]) { const x = q % f.w, y = (q / f.w) | 0;
      for (const r of [x > 0 ? q - 1 : -1, x < f.w - 1 ? q + 1 : -1, y > 0 ? q - f.w : -1, y < f.h - 1 ? q + f.w : -1]) if (r >= 0 && !seen[r] && a[at(r) + 3] >= 8) { seen[r] = 1; region.push(r); } }
  }
  for (const q of region) setPixel(at(q));
}

function pick(p: { x: number; y: number }) {
  const i = idx(p.x, p.y);
  if (i >= 0 && mask && img && img.data[i + 3] >= 8) zone.value = zoneAt(mask.data, i);
}

function onDown(e: PointerEvent) {
  if (!ready.value || playing.value) return;
  const p = toCell(e);
  if (e.button === 2) { pick(p); return; }
  snapshot();
  dirty.value = true;
  if (tool.value === 'fill') { fill(p); render(); return; }
  drawing = true;
  last = null;
  canvasRef.value?.setPointerCapture(e.pointerId);
  strokeTo(p);
  render();
}
function onMove(e: PointerEvent) {
  if (!ready.value) return;
  cursor = toCell(e);
  if (drawing) strokeTo(cursor);
  render();
}
function onUp() { drawing = false; last = null; }
function onLeave() { cursor = null; if (!drawing) render(); }

function copyFrom(d: number) {
  const src = frames[neighbour(d)], f = frames[frame.value];
  if (!src || !f || !img || !mask) return;
  snapshot();
  const W = img.width, a = img.data, m = mask.data;
  for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
    const i = ((f.y + y) * W + f.x + x) * 4; if (a[i + 3] < 8) continue;
    const sx = x + f.ox - src.ox, sy = y + f.oy - src.oy;
    if (sx < 0 || sy < 0 || sx >= src.w || sy >= src.h) continue;
    const j = ((src.y + sy) * W + src.x + sx) * 4; if (a[j + 3] < 8) continue;
    m[i] = m[j]; m[i + 1] = m[j + 1]; m[i + 2] = m[j + 2]; m[i + 3] = 255;
  }
  dirty.value = true;
  render();
}

// ----- кадры и проигрывание -----

let timer = 0;
const step = (d: number) => { frame.value = neighbour(d); };
function togglePlay() {
  playing.value = !playing.value;
  window.clearInterval(timer);
  if (playing.value) timer = window.setInterval(() => step(1), 1000 / 12);
}

// ----- сохранение и пересборка -----

async function save(ref: boolean): Promise<boolean> {
  if (!mask || !loadedSheet.value) return false;
  saving.value = true;
  message.value = '';
  try {
    const c = document.createElement('canvas');
    c.width = mask.width;
    c.height = mask.height;
    c.getContext('2d')?.putImageData(mask, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('png');
    const res = await fetch(`/__masks/file?sheet=${loadedSheet.value}${ref ? '&ref=1' : ''}`, { method: 'POST', body: blob });
    if (!res.ok) throw new Error(await res.text());
    const { saved } = await res.json();
    dirty.value = false;
    message.value = `Сохранено: ${saved.join(', ')}`;
    emit('saved', loadedSheet.value);
    return true;
  } catch (e) {
    message.value = `Не сохранилось: ${(e as Error).message}`;
    return false;
  } finally {
    saving.value = false;
  }
}

let poll = 0;
async function saveRefAndRebuild() {
  if (!(await save(true))) return;
  const r = await fetch(`/__masks/refs?sheet=${loadedSheet.value}&frames=${refFrames.value.join(',')}`, { method: 'POST' }).catch(() => null);
  if (!r || !r.ok) { message.value = `Эталоны не записались: ${r ? await r.text() : 'нет связи'}`; return; }
  refsDirty.value = false;
  const res = await fetch(`/__masks/rebuild?colors=${rebuildColors.value}`, { method: 'POST' }).catch(() => null);
  if (!res) { message.value = 'Пересборка не запустилась'; return; }
  rebuildState.value = await res.json();
  window.clearInterval(poll);
  poll = window.setInterval(async () => {
    const r = await fetch('/__masks/rebuild').then(x => x.json()).catch(() => null);
    if (!r) return;
    rebuildState.value = r;
    if (!r.running) {
      window.clearInterval(poll);
      if (r.code === 0) { emit('rebuilt'); await load(); message.value = 'Маски пересобраны'; }
    }
  }, 2000);
}

async function reload() {
  if (dirty.value && !window.confirm('Несохранённые правки пропадут. Перечитать маску с диска?')) return;
  await load();
}

function onKey(e: KeyboardEvent) {
  if (!ready.value || (e.target as HTMLElement)?.closest('input, select, textarea')) return;
  const z = ZONES.find(x => x.hotkey === e.key);
  if (z) zone.value = z.key;
  else if (e.key === 'b' || e.key === 'и') tool.value = 'brush';
  else if (e.key === 'f' || e.key === 'а') { tool.value = 'fill'; fillMode.value = 'lines'; }
  else if (e.key === 'g' || e.key === 'п') { tool.value = 'fill'; fillMode.value = 'same'; }
  else if (e.key === '[' || e.key === 'х') brush.value = Math.max(1, brush.value - 1);
  else if (e.key === ']' || e.key === 'ъ') brush.value = Math.min(40, brush.value + 1);
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
  else if ((e.key === 'z' || e.key === 'я') && (e.ctrlKey || e.metaKey)) undo();
  else return;
  e.preventDefault();
  render();
}

watch(() => props.sheetUrl, async (url, old) => {
  if (dirty.value && old && !window.confirm('В маске прошлого листа есть несохранённые правки. Перейти без сохранения?')) return;
  await load();
});
watch([frame, overlay, onion, onionOffset, zone], render);
// Смена размера холста стирает его — после пересчёта размеров сразу перерисовать
const onResize = () => { layout(); render(); };
watch(zoom, onResize);

onMounted(() => {
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onResize);
  window.clearInterval(timer);
  window.clearInterval(poll);
});
</script>

<style lang="less" scoped>
.me {
  margin-top: 12px;
  background: #1d1f25;
  border-radius: 10px;
  padding: 10px 12px;
}

.me-head {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: baseline;

  b {
    color: #ffcf9a;
  }
}

.me-ref {
  color: #8fd0ff;
  font-size: 12px;
}

.me-dirty {
  color: #ffb35c;
  font-size: 12px;
}

.me-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 8px;
}

.me-caption {
  color: #8c8274;
  margin-right: 2px;
  min-width: 72px;
}

.me-hint {
  color: #8c8274;
  font-size: 12px;
}

.me-help {
  margin: 8px 0 0;
  line-height: 1.45;
}

.me-range {
  width: 220px;
}

.me-num {
  min-width: 70px;
  color: #e9e2d6;
}

.me-slider {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  color: #b7ab9b;

  input {
    width: 110px;
  }
}

.me-check {
  color: #b7ab9b;
  cursor: pointer;
}

.me-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 5px;
  border: 1px solid #555;
  vertical-align: -1px;
}

.me-canvas {
  position: relative;
  margin-top: 10px;
  max-height: 80vh;
  overflow: auto;
  border-radius: 8px;
  background: #0b0c10;
  border: 1px solid #2d2620;

  canvas {
    display: block;
    cursor: crosshair;
    touch-action: none;
  }

  &.busy canvas {
    opacity: 0.3;
  }
}

.me-loading {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #b7ab9b;
}

.me-error {
  margin-top: 8px;
  color: #ff8a7a;
}

.me-msg {
  margin-top: 8px;
  color: #b7ab9b;
}

.me-log {
  margin-top: 8px;
  background: #111216;
  border-radius: 8px;
  padding: 6px 8px;

  pre {
    margin: 4px 0 0;
    font-size: 11px;
    color: #9fb59a;
    white-space: pre-wrap;
    max-height: 220px;
    overflow: auto;
  }
}

.me-log-head {
  color: #ffcf9a;
}

button {
  background: #24262d;
  color: #e9e2d6;
  border: 1px solid #3a3530;
  border-radius: 8px;
  padding: 5px 10px;
  cursor: pointer;
  font: inherit;

  &:hover:not(:disabled) {
    border-color: #ff9d3b;
  }

  &.active {
    background: #5a2e12;
    border-color: #ff9d3b;
    color: #ffd2a1;
  }

  &.primary {
    background: #8a3a10;
    border-color: #ff9d3b;
  }

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
}

select {
  background: #24262d;
  color: #e9e2d6;
  border: 1px solid #3a3530;
  border-radius: 8px;
  padding: 4px 6px;
  font: inherit;
}
</style>
