<template>
  <div class="dp">
    <header class="dp-head">
      <h1>Окрасы дворфов <span>лаборатория</span></h1>
      <p>
        Зоны (борода, броня) берутся из масок, нарисованных заранее в координатах атласа (их можно править руками),
        и шейдер перекрашивает только их: сдвигом оттенка или градиентной картой из четырёх цветов.
        У 2-го и 3-го ранга красятся только борода и кристаллы.
        Правки сохраняются в этом браузере; «Скопировать JSON» — чтобы перенести окрасы в игру.
      </p>
    </header>

    <div class="dp-body">
      <section class="dp-stage">
        <div class="dp-row top">
          <button :class="{ active: view === 'element' }" @click="view = 'element'">Окрасы стихии</button>
          <button :class="{ active: view === 'negative' }" @click="view = 'negative'">Негативы 4 ур.</button>
          <button :class="{ active: view === 'concept' }" title="Одна картинка с маской: окрасы градиентами по стихиям (src/battle/conceptLooks.json) на серой основе" @click="view = 'concept'">Картинка</button>
        </div>
        <div class="dp-canvas-wrap" :style="{ aspectRatio: `${W} / ${layout.height}` }">
          <canvas ref="canvasRef"></canvas>
          <div v-for="label in layout.labels" :key="label.key" class="dp-label" :class="label.kind"
               :style="{ left: `${(label.x / W) * 100}%`, top: `${(label.y / layout.height) * 100}%`, color: label.color }">
            {{ label.text }}
          </div>
          <div v-if="loading" class="dp-loading">Загрузка листов…</div>
        </div>
        <div v-if="view === 'concept'" class="dp-row">
          <span class="dp-caption">Концепт</span>
          <button v-for="item in CONCEPT_ANIMS" :key="item.key" :class="{ active: conceptAnim === item.key }" :title="item.hint" @click="conceptAnim = item.key">{{ item.title }}</button>
          <span class="dp-caption">Кадр {{ shownFrame }}</span>
          <button :class="{ active: paused }" title="Остановить анимацию, чтобы разглядеть маску" @click="paused = !paused">{{ paused ? '▶ Пуск' : '⏸ Пауза' }}</button>
          <button title="Кадр назад" @click="stepFrame(-1)">◀</button>
          <button title="Кадр вперёд" @click="stepFrame(1)">▶</button>
        </div>
        <div class="dp-row">
          <span class="dp-caption">Анимация</span>
          <button v-for="item in ANIMATIONS" :key="item.key" :class="{ active: animKey === item.key }" @click="animKey = item.key">{{ item.title }}</button>
          <label class="dp-check"><input v-model="showMask" type="checkbox" /> Показать зоны (розовая A, голубая B)</label>
          <label class="dp-check" title="Выключить — зоны ищутся по цвету, как без масок (ползунки «Зоны листа»)"><input v-model="useMasks" type="checkbox" /> Маски зон</label>
          <button v-if="view === 'element' && editLevel !== 4" :class="{ active: editMask }" title="Править маску зон текущего листа (стихия, ранг, анимация) прямо здесь" @click="editMask = !editMask">✏️ Править маску</button>
        </div>
        <MaskEditor v-if="editMask && view === 'element' && editLevel !== 4 && editSheetUrl" :sheet-url="editSheetUrl" @saved="onMaskSaved" @rebuilt="onMasksRebuilt" />
        <div v-if="view === 'element'" class="dp-row">
          <button class="primary" @click="rollCrowd">🎲 Нароллить толпу</button>
          <button @click="simulate">Симуляция 1000 роллов</button>
          <span v-if="simulation" class="dp-sim">
            <span v-for="row in simulation" :key="row.level" class="dp-sim-row">
              <b>{{ row.level }} ур.:</b>
              <span v-for="item in row.items" :key="item.id" :style="{ color: rarityColor(item.rarity) }">{{ item.name }} {{ item.count }}</span>
            </span>
          </span>
        </div>
      </section>

      <aside class="dp-panel">
        <div class="dp-row">
          <button v-for="item in ELEMENTS" :key="item.color" :class="{ active: elementColor === item.color }" @click="elementColor = item.color">{{ item.title }}</button>
        </div>
        <div class="dp-row">
          <span class="dp-caption">Ранг</span>
          <button v-for="p in elementPalettes" :key="p.level" :class="{ active: editLevel === p.level }" @click="editLevel = p.level">{{ p.level }} ур.</button>
        </div>

        <details class="dp-block">
          <summary>Зоны листа: где красить</summary>
          <p class="dp-hint dp-note">
            У дворфов зоны берутся из масок (src/assets/sprite-masks, правятся руками). Ползунки ниже — зоны по цвету:
            по ним маски строятся заново и ими красятся листы без маски. Видно их при выключенных «Маски зон».
            Пересобрать маски по ползункам: «Скопировать зоны» → src/battle/patternZones.json → npm run sprites:masks -- --force
          </p>
          <div v-for="(key, i) in palette.keys" :key="i" class="dp-zone">
            <div class="dp-zone-title"><i :class="i === 0 ? 'zone-a' : 'zone-b'"></i>{{ i === 0 ? 'A' : 'B' }} · <input v-model="key.name" class="dp-name" /></div>
            <template v-if="!key.off">
              <Slider v-model="key.hue" label="Оттенок" :min="0" :max="360" :step="1" suffix="°" hue />
              <Slider v-model="key.width" label="Ширина оттенка" :min="0" :max="180" :step="1" suffix="°" />
              <Slider v-model="key.satMin" label="Насыщ. от" :min="0" :max="1" :step="0.01" />
              <Slider v-model="key.satMax" label="Насыщ. до" :min="0" :max="1" :step="0.01" />
              <Slider v-model="key.valMin" label="Яркость от" :min="0" :max="1" :step="0.01" />
              <Slider v-model="key.valMax" label="Яркость до" :min="0" :max="1" :step="0.01" />
              <Slider v-model="key.soft" label="Мягкость краёв" :min="0" :max="0.3" :step="0.01" />
            </template>
            <div v-else class="dp-hint">Зона выключена у этого листа</div>
          </div>
        </details>

        <div class="dp-block">
          <div class="dp-block-title">
            Окрасы <span class="dp-hint">сумма весов {{ totalWeight }}</span>
          </div>
          <div v-for="pattern in palette.patterns" :key="pattern.id" class="dp-pattern" :class="{ active: pattern.id === selectedId }" @click="select(pattern.id)">
            <span class="dp-swatches">
              <i v-for="(color, s) in swatches(pattern)" :key="s" :style="{ background: color }"></i>
            </span>
            <span class="dp-pattern-name">{{ pattern.name }}</span>
            <span class="dp-rarity" :style="{ color: rarityColor(pattern.rarity), borderColor: rarityColor(pattern.rarity) }">{{ RARITY_NAMES[pattern.rarity] }}</span>
            <span class="dp-chance" :title="pattern.weight > 0 ? undefined : 'Вес 0: в роллах не выпадает'">{{ chance(pattern) }}</span>
          </div>
          <div class="dp-row">
            <button @click="addRandom">+ Случайный окрас</button>
            <button :disabled="!selected" @click="duplicate">Дублировать</button>
            <button :disabled="!selected || palette.patterns.length <= 1" @click="remove">Удалить</button>
          </div>
        </div>

        <div v-if="selected" class="dp-block">
          <div class="dp-block-title">Окрас</div>
          <div class="dp-field"><span>Название</span><input v-model="selected.name" class="dp-name" /></div>
          <div class="dp-field">
            <span>Редкость</span>
            <select v-model="selected.rarity">
              <option v-for="(name, rarity) in RARITY_NAMES" :key="rarity" :value="rarity">{{ name }}</option>
            </select>
          </div>
          <Slider v-model="selected.weight" label="Вес" :min="0" :max="100" :step="1" :suffix="` · ${chance(selected)}`" />

          <div v-for="item in editableZones" :key="item.key" class="dp-zone">
            <div class="dp-zone-title"><i :class="item.dot"></i>{{ item.title }}</div>
            <div v-if="item.trimLikeArmor" class="dp-row tight">
              <span class="dp-hint">Красится как броня</span>
              <button @click="splitTrim">Настроить отдельно</button>
            </div>
            <template v-else>
            <div v-if="item.key === 'c'" class="dp-row tight">
              <button @click="trimAsArmor">Как броня</button>
            </div>
            <div class="dp-row tight">
              <button v-for="mode in MODES" :key="mode.key" :class="{ active: item.zone.mode === mode.key }" @click="setMode(item.key, mode.key)">{{ mode.title }}</button>
            </div>
            <template v-if="item.zone.mode !== 'keep'">
              <Slider v-model="item.zone.strength" label="Сила" :min="0" :max="1" :step="0.01" />
            </template>
            <template v-if="item.zone.mode === 'shift'">
              <Slider v-model="item.zone.hueShift" label="Сдвиг оттенка" :min="-180" :max="180" :step="1" suffix="°" />
              <Slider v-model="item.zone.sat" label="Насыщенность ×" :min="0" :max="2" :step="0.01" />
              <Slider v-model="item.zone.val" label="Яркость ×" :min="0" :max="2" :step="0.01" />
            </template>
            <template v-if="item.zone.mode === 'gradient'">
              <div class="dp-stops">
                <div class="dp-ramp" :style="{ background: `linear-gradient(90deg, ${item.zone.stops.join(', ')})` }"></div>
                <label v-for="(stop, s) in item.zone.stops" :key="s" class="dp-stop">
                  <input v-model="item.zone.stops[s]" type="color" />
                  <span>{{ STOP_NAMES[s] }}</span>
                </label>
              </div>
              <Slider v-model="item.zone.lo" label="Тень с яркости" :min="0" :max="1" :step="0.01" />
              <Slider v-model="item.zone.hi" label="Блик с яркости" :min="0" :max="1" :step="0.01" />
            </template>
            </template>
          </div>
        </div>

        <div class="dp-row">
          <button @click="copyJson">{{ copied ? 'Скопировано ✓' : 'Скопировать JSON' }}</button>
          <button @click="copyZones">{{ copiedZones ? 'Скопировано ✓' : 'Скопировать зоны' }}</button>
          <button @click="reset">Сбросить к исходным</button>
        </div>
      </aside>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { computed, defineComponent, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Application, Container, Graphics, ImageSource, Rectangle, Sprite, Texture, type TextureSource } from 'pixi.js';
import { getSpriteAtlas, getSpriteMask, getSpriteUrl, getSpriteZoom, type SpriteAnimation, type SpriteAtlas, type SpriteColor } from '@/battle/sprites';
import MaskEditor from '@/components/lab/MaskEditor.vue';
import { DWARF_PALETTES, gradient, keep, paletteKey, rollPattern, type ColorPattern, type SheetPalette } from '@/battle/colorPatterns';
import { RecolorSprite, type RecolorMode, type ZoneKey, type ZoneRecolor } from '@/services/pixiFx/units/recolor';
import { RARITY_COLORS } from '@/components/inventory/lootStyles';
import type { Rarity } from '@/models/types/Inventory';
import conceptUrl from '@/assets/pattern-concepts/dwarf_concept_red.webp';
import conceptMaskUrl from '@/assets/pattern-concepts/dwarf_concept_red_mask.webp';
import conceptGreyUrl from '@/assets/pattern-concepts/dwarf_concept_red_grey.webp';
import CONCEPT_LOOKS from '@/battle/conceptLooks.json';
import CONCEPT_ANIM_META from '@/assets/pattern-concepts/anim/concept-anim.json';

// ----- Ползунок -----

const Slider = defineComponent({
  props: {
    modelValue: { type: Number, required: true },
    label: { type: String, required: true },
    min: { type: Number, required: true },
    max: { type: Number, required: true },
    step: { type: Number, default: 0.01 },
    suffix: { type: String, default: '' },
    hue: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('label', { class: ['dp-slider', { hue: props.hue }] }, [
      h('span', { class: 'dp-slider-label' }, props.label),
      h('input', {
        type: 'range', min: props.min, max: props.max, step: props.step, value: props.modelValue,
        onInput: (e: Event) => emit('update:modelValue', Number((e.target as HTMLInputElement).value)),
      }),
      h('span', { class: 'dp-slider-value' }, `${Number.isInteger(props.step) ? props.modelValue : props.modelValue.toFixed(2)}${props.suffix}`),
    ]);
  },
});

// ----- Данные -----

// v2: окрасы всех дворфов (в v1 были только огненные 3-го и 4-го ранга)
const STORAGE_KEY = 'dwarf-patterns-lab-v2';
const RARITY_NAMES: Record<Rarity, string> = {
  Common: 'Обычный', Uncommon: 'Необычный', Rare: 'Редкий', Mythic: 'Мифический', Legendary: 'Легендарный', Artifact: 'Артефакт',
};
const ELEMENTS: { color: SpriteColor; title: string }[] = [
  { color: 'red', title: 'Огонь' },
  { color: 'blue', title: 'Лёд' },
  { color: 'yellow', title: 'Молния' },
  { color: 'green', title: 'Природа' },
  { color: 'purple', title: 'Тьма' },
  { color: 'white', title: 'Сияние' },
  { color: 'violet', title: 'Кровь' },
  { color: 'basic', title: 'Без стихии' },
  { color: 'rainbow', title: 'Радужный' },
];
const elementTitle = (color: string) => ELEMENTS.find(e => e.color === color)?.title ?? color;
const MODES: { key: RecolorMode; title: string }[] = [
  { key: 'keep', title: 'Не трогать' },
  { key: 'shift', title: 'Сдвиг оттенка' },
  { key: 'gradient', title: 'Градиент' },
];
const STOP_NAMES = ['тень', 'полутон', 'свет', 'блик'];
const ANIMATIONS: { key: string; title: string; animation: SpriteAnimation; variant: number }[] = [
  { key: 'idle', title: 'Покой', animation: 'idle', variant: 1 },
  { key: 'walk', title: 'Ходьба', animation: 'walk', variant: 1 },
  { key: 'attack1', title: 'Атака 1', animation: 'attack', variant: 1 },
  { key: 'attack2', title: 'Атака 2', animation: 'attack', variant: 2 },
  { key: 'attack3', title: 'Атака 3', animation: 'attack', variant: 3 },
  { key: 'victory', title: 'Победа', animation: 'victory', variant: 1 },
];
const NEGATIVE_IDS = ['negative-moon', 'negative-ash', 'negative-void'];

// Анимации концепта (tools/concept-anim.js): атлас, маска и серая основа на анимацию; 'still' — одна картинка
interface ConceptAnimMeta { title: string; anim: string; zoom: number; cell: number; width: number; height: number; frames: (number[] | null)[] }
const conceptAnimSheets = (CONCEPT_ANIM_META as unknown as { sheets: Record<string, ConceptAnimMeta> }).sheets;
const conceptAnimContext = require.context('../assets/pattern-concepts/anim', false, /\.webp$/);
const conceptAnimUrls = new Map(conceptAnimContext.keys().map(key => [key.split('/').pop() ?? '', conceptAnimContext(key) as string]));
// Рамка всех кадров анимации концепта в долях места юнита (slot.size) от его центра; null — картинка.
// Кадр рисуется в клетке size * zoom с центром в точке юнита (см. drawFrame)
const conceptBox = (anim: string) => {
  const m = conceptAnimSheets[anim];
  if (!m) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of m.frames) {
    if (!f) continue;
    x0 = Math.min(x0, f[4]); y0 = Math.min(y0, f[5]);
    x1 = Math.max(x1, f[4] + f[2]); y1 = Math.max(y1, f[5] + f[3]);
  }
  const u = (v: number) => (v / m.cell - 0.5) * m.zoom;
  return { cx: (u(x0) + u(x1)) / 2, cy: (u(y0) + u(y1)) / 2, w: u(x1) - u(x0), h: u(y1) - u(y0) };
};
// По idle считается место юнита для всех анимаций концепта; idle занимает такую долю подложки (остальное — под шлейфы)
const CONCEPT_IDLE = 'concept_idle_1';
const CONCEPT_FILL = 0.8;
// Дворфы концепта по стихиям: свои покой и шаг (concept_{анимация}_{вариант}); у остальных стихий и в остальных
// анимациях — dark (вариант '1')
const CONCEPT_VARIANTS: Partial<Record<SpriteColor, { variant: string; title: string }>> = {
  red: { variant: 'fire', title: 'огненный' },
  blue: { variant: 'frost', title: 'ледяной' },
  purple: { variant: '1', title: 'тёмный' },
  violet: { variant: 'blood', title: 'кровавый' },
};
const conceptVariantOf = (color: string) => CONCEPT_VARIANTS[color as SpriteColor]?.variant ?? '1';
// Лист анимации key (из dark) для дворфа варианта variant, если у него есть свой
const conceptSheetFor = (key: string, variant: string) => {
  const m = conceptAnimSheets[key];
  const own = m && `concept_${m.anim}_${variant}`;
  return own && variant !== '1' && conceptAnimSheets[own] ? own : key;
};
// Кнопки анимаций — листы dark и удары; листы стихий подставляются по ряду (conceptSheetFor)
const CONCEPT_ANIMS = [
  { key: 'still', title: 'Картинка', hint: 'Исходная картинка концепта с маской, нарисованной по оттенку' },
  ...Object.entries(conceptAnimSheets).filter(([key]) => /_\d+$/.test(key))
    .map(([key, m]) => ({ key, title: m.title, hint: `${key}: маска по кадрам (tools/concept-anim.js); у огня, льда и крови покой и шаг свои` })),
];

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

// Сохранённые правки поверх исходных: лист берётся из сохранённого, новые листы — из исходных
const loadPalettes = (): SheetPalette[] => {
  const defaults = clone(DWARF_PALETTES);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as SheetPalette[]) : [];
    if (!Array.isArray(saved)) return defaults;
    return defaults.map(p => saved.find(s => paletteKey(s) === paletteKey(p)) ?? p);
  } catch {
    return defaults;
  }
};

const palettes = reactive<SheetPalette[]>(loadPalettes());
const view = ref<'element' | 'negative' | 'concept'>('element');
const elementColor = ref<SpriteColor>('red');
const elementPalettes = computed(() => palettes.filter(p => p.color === elementColor.value).sort((a, b) => a.level - b.level));
const editLevel = ref(4);
const palette = computed(() => elementPalettes.value.find(p => p.level === editLevel.value) ?? elementPalettes.value[elementPalettes.value.length - 1]);
watch(elementColor, () => {
  if (!elementPalettes.value.some(p => p.level === editLevel.value)) editLevel.value = elementPalettes.value[elementPalettes.value.length - 1].level;
});

// Выбранный окрас каждого листа — он стоит справа от оригинала
const defaultSelected = (p: SheetPalette) => p.patterns[1]?.id ?? p.patterns[0].id;
const selectedByKey = reactive<Record<string, string>>(Object.fromEntries(palettes.map(p => [paletteKey(p), defaultSelected(p)])));
const selectedId = computed(() => selectedByKey[paletteKey(palette.value)]);
const selected = computed(() => palette.value.patterns.find(p => p.id === selectedId.value) ?? null);
const animKey = ref('idle');
const conceptAnim = ref('still');
// Пауза и шаг по кадрам (вид «Картинка»)
const paused = ref(false);
const shownFrame = ref(0);
// Редактор маски текущего листа (стихия и ранг панели, анимация сцены)
const editMask = ref(false);
const editSheetUrl = computed(() => { const a = ANIMATIONS.find(x => x.key === animKey.value) ?? ANIMATIONS[0]; return getSpriteUrl(a.animation, palette.value.color, palette.value.level, a.variant); });
const showMask = ref(false);
const useMasks = ref(true);
const copiedZones = ref(false);
const loading = ref(true);
const copied = ref(false);
const simulation = ref<{ level: number; items: { id: string; name: string; rarity: Rarity; count: number }[] }[] | null>(null);

const paletteOf = (color: string, level: number) => palettes.find(p => p.color === color && p.level === level);
const totalWeight = computed(() => palette.value.patterns.reduce((sum, p) => sum + Math.max(p.weight, 0), 0));
const chance = (pattern: ColorPattern) => {
  const total = totalWeight.value;
  if (pattern.weight <= 0) return '—';
  return total > 0 ? `${((pattern.weight / total) * 100).toFixed(1)}%` : '—';
};
const rarityColor = (rarity: Rarity) => RARITY_COLORS[rarity] ?? '#ccc';

watch(palettes, value => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Хранилище недоступно — правки живут до перезагрузки
  }
}, { deep: true });

// Какие зоны окраса можно править: выключенные у листа не показываем, «остальное» — всегда
const editableZones = computed(() => {
  const pattern = selected.value;
  if (!pattern) return [];
  const list: { key: ZoneSlot; title: string; dot: string; zone: ZoneRecolor; trimLikeArmor?: boolean }[] = [];
  palette.value.keys.forEach((key, i) => {
    if (!key.off) list.push({ key: i === 0 ? 'a' : 'b', title: key.name, dot: i === 0 ? 'zone-a' : 'zone-b', zone: pattern.zones[i] });
  });
  // Отделка — только по маске (синий канал); пока не настроена отдельно, красится как броня
  list.push({ key: 'c', title: 'Отделка (плащ, пояс, кант — синий в маске)', dot: 'zone-c', zone: pattern.trim ?? pattern.zones[1], trimLikeArmor: !pattern.trim });
  list.push({ key: 'rest', title: 'Всё остальное (кожа, золото)', dot: 'zone-rest', zone: pattern.rest ?? keep() });
  return list;
});

type ZoneSlot = 'a' | 'b' | 'c' | 'rest';

// Отделку настроить отдельно от брони (копия окраса брони) или снова красить как броню
const splitTrim = () => {
  const pattern = selected.value;
  if (pattern && !pattern.trim) pattern.trim = clone(pattern.zones[1]);
};
const trimAsArmor = () => {
  if (selected.value) delete selected.value.trim;
};

const setMode = (key: ZoneSlot, mode: RecolorMode) => {
  const pattern = selected.value;
  if (!pattern) return;
  if (key === 'c') {
    const trim = pattern.trim ?? (pattern.trim = clone(pattern.zones[1]));
    trim.mode = mode;
    return;
  }
  if (key === 'rest') {
    if (!pattern.rest) pattern.rest = mode === 'gradient' ? gradient(['#000000', '#3a3a3a', '#9a9a9a', '#ffffff'], 0.05, 0.95) : keep();
    pattern.rest.mode = mode;
    return;
  }
  pattern.zones[key === 'a' ? 0 : 1].mode = mode;
};

// ----- Цвета для образцов -----

const hsvToHex = (h: number, s: number, v: number) => {
  const hue = ((h % 360) + 360) % 360 / 60;
  const c = v * s;
  const x = c * (1 - Math.abs((hue % 2) - 1));
  const [r, g, b] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x];
  const m = v - c;
  return `#${[r, g, b].map(n => Math.round(Math.min(Math.max(n + m, 0), 1) * 255).toString(16).padStart(2, '0')).join('')}`;
};

// Как выглядит зона: средний цвет её диапазона с окрасом поверх
const zoneSwatch = (key: ZoneKey, zone: ZoneRecolor): string[] => {
  if (key.off) return [];
  const s = (key.satMin + key.satMax) / 2;
  const v = Math.max((key.valMin + key.valMax) / 2, 0.45);
  if (zone.mode === 'gradient') return [zone.stops[1], zone.stops[2]];
  if (zone.mode === 'shift') return [hsvToHex(key.hue + zone.hueShift, Math.min(s * zone.sat, 1), Math.min(v * zone.val, 1))];
  return [hsvToHex(key.hue, s, v)];
};
const swatches = (pattern: ColorPattern) => {
  const keys = palette.value.keys;
  return [...zoneSwatch(keys[0], pattern.zones[0]), ...zoneSwatch(keys[1], pattern.zones[1])];
};

// ----- Правка окрасов -----

const uid = () => `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const select = (id: string) => {
  selectedByKey[paletteKey(palette.value)] = id;
};

const randomRamp = (saturation: number): [string, string, string, string] => {
  const hue = Math.random() * 360;
  const drift = (Math.random() - 0.5) * 40;
  return [
    hsvToHex(hue, Math.min(saturation + 0.1, 1), 0.14),
    hsvToHex(hue + drift, saturation, 0.5),
    hsvToHex(hue + drift * 2, saturation * 0.85, 0.85),
    hsvToHex(hue + drift * 3, saturation * 0.35, 1),
  ];
};

const addRandom = () => {
  const armor = !palette.value.keys[1].off && Math.random() < 0.6;
  const pattern: ColorPattern = {
    id: uid(),
    name: `Случайный ${palette.value.patterns.length + 1}`,
    rarity: 'Rare',
    weight: 5,
    zones: [gradient(randomRamp(0.85), 0.15, 0.85), armor ? gradient(randomRamp(0.35), 0.05, 0.6) : keep()],
  };
  palette.value.patterns.push(pattern);
  select(pattern.id);
};

const duplicate = () => {
  if (!selected.value) return;
  const copy = { ...clone(selected.value), id: uid(), name: `${selected.value.name} (копия)` };
  palette.value.patterns.push(copy);
  select(copy.id);
};

const remove = () => {
  const list = palette.value.patterns;
  const index = list.findIndex(p => p.id === selectedId.value);
  if (index < 0 || list.length <= 1) return;
  list.splice(index, 1);
  select(list[Math.max(0, index - 1)].id);
};

const reset = () => {
  if (!confirm('Вернуть исходные зоны и окрасы всех дворфов? Ваши правки пропадут.')) return;
  palettes.splice(0, palettes.length, ...clone(DWARF_PALETTES));
  palettes.forEach(p => {
    selectedByKey[paletteKey(p)] = defaultSelected(p);
  });
  rollCrowd();
};

const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
};

// Зоны всех листов в виде src/battle/patternZones.json
const copyZones = async () => {
  await copyText(`${JSON.stringify(Object.fromEntries(palettes.map(p => [paletteKey(p), p.keys])), null, 2)}\n`);
  copiedZones.value = true;
  setTimeout(() => (copiedZones.value = false), 1500);
};

const copyJson = async () => {
  await copyText(JSON.stringify(palettes, null, 2));
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
};

// ----- Раскладка сцены -----

const W = 1200;
const CROWD = 8;
const FPS = 16;
const FRAME_COUNT = 24;
const LVL4_COLORS: SpriteColor[] = ['red', 'blue', 'yellow', 'green', 'purple', 'white', 'violet', 'rainbow'];

// Юнит сцены: какой лист и чем крашен. pattern: null — оригинал, 'selected' — выбранный окрас листа, иначе id окраса
interface Slot {
  key: string;
  color: SpriteColor;
  level: number;
  pattern: string | null;
  x: number;
  y: number;
  size: number;
  phase: number;
  // Картинка-концепт вместо листа анимации: цветная (для маски) или серая основа (для градиентов)
  concept?: 'color' | 'grey';
  // Окрас концепта градиентами (conceptLooks.json): pattern тогда 'look'
  look?: ConceptLook;
  // Дворф концепта (вариант листов: '1' — dark, 'fire', 'frost', 'blood')
  conceptVariant?: string;
  // Рамка, за которую юнит не рисуется (шлейфы атак концепта не налезают на соседей), в координатах сцены
  clip?: { x: number; y: number; w: number; h: number };
}

interface Label {
  key: string;
  x: number;
  y: number;
  text: string;
  color?: string;
  kind: string;
}

interface Plate {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
}

// Толпа: выпавшие окрасы по листам
const crowdIds = ref<Record<string, string[]>>({});
// Сдвиг кадра у каждого места толпы, чтобы не шагали в ногу
const phases = Array.from({ length: 64 }, () => Math.floor(Math.random() * FRAME_COUNT));

const patternById = (color: string, level: number, id: string | null) => {
  const p = paletteOf(color, level);
  if (!p || id === null) return null;
  const real = id === 'selected' || id === 'mask' ? selectedByKey[paletteKey(p)] : id;
  return p.patterns.find(x => x.id === real) ?? null;
};

const layout = computed(() => {
  const slots: Slot[] = [];
  const labels: Label[] = [];
  const plates: Plate[] = [];
  if (view.value === 'element') {
    const levels = elementPalettes.value;
    const n = levels.length;
    const slotW = Math.min(300, W / (2 * n));
    const left = (W - slotW * 2 * n) / 2;
    const big = slotW * 1.45;
    const topY = 20 + big * 0.42;
    const topH = big * 0.84 + 30;
    levels.forEach((p, li) => {
      const ox = left + li * 2 * slotW;
      const pattern = patternById(p.color, p.level, 'selected');
      plates.push({ x: ox + 6, y: 8, w: slotW - 12, h: topH, color: 0x1a1d24 }, { x: ox + slotW + 6, y: 8, w: slotW - 12, h: topH, color: 0x2a1a14 });
      slots.push({ key: `o-${p.level}`, color: p.color, level: p.level, pattern: null, x: ox + slotW / 2, y: topY, size: big, phase: 0 });
      slots.push({ key: `p-${p.level}`, color: p.color, level: p.level, pattern: 'selected', x: ox + slotW * 1.5, y: topY, size: big, phase: 0 });
      labels.push({ key: `o-${p.level}`, x: ox + slotW / 2, y: 16, text: `${p.level} ур. · ${p.level === 4 ? 'концепт' : 'оригинал'}`, kind: 'big' });
      labels.push({ key: `p-${p.level}`, x: ox + slotW * 1.5, y: 16, text: `${p.level} ур. · ${showMask.value ? 'зоны' : pattern?.name ?? '—'}`, color: pattern ? rarityColor(pattern.rarity) : undefined, kind: 'big' });
    });
    const small = 190;
    const rowH = small * 0.92;
    levels.forEach((p, li) => {
      const y = topH + 20 + li * (rowH + 10) + small * 0.42;
      plates.push({ x: 8, y: y - small * 0.42, w: W - 16, h: rowH, color: 0x15171c });
      labels.push({ key: `c-${p.level}`, x: 14, y: y - small * 0.42 + 4, text: `Толпа ${p.level} ур.`, kind: 'row' });
      const ids = crowdIds.value[paletteKey(p)] ?? [];
      for (let i = 0; i < CROWD; i++) {
        const id = ids[i] ?? 'classic';
        const pattern = patternById(p.color, p.level, id);
        const x = (i + 0.5) * (W / CROWD);
        slots.push({ key: `c-${p.level}-${i}`, color: p.color, level: p.level, pattern: id, x, y, size: small, phase: phases[li * CROWD + i] });
        labels.push({ key: `c-${p.level}-${i}`, x, y: y + small * 0.36, text: pattern?.name ?? '—', color: pattern ? rarityColor(pattern.rarity) : undefined, kind: 'small' });
      }
    });
    const height = Math.round(topH + 20 + n * (rowH + 10) + 10);
    return { slots, labels, plates, height };
  }

  // Картинка: сверху оригинал, серая основа, зоны маски и выбранный окрас панели; ниже — по ряду на стихию,
  // в ряду её окрасы градиентами на серой основе (src/battle/conceptLooks.json)
  if (view.value === 'concept') {
    const p = palette.value;
    const pattern = patternById(p.color, p.level, 'selected');
    const colW = W / 4;
    const size = colW * 0.92;
    const cellH = size + 34;
    // Размер и место юнита — по idle для всех анимаций, как на арене: клетка кадра = место юнита * zoom листа
    // (sprite-meta / concept-anim.json), поэтому дворф в ударе того же размера, что в покое, а шлейфы выходят вокруг
    // (за край подложки обрезаются). Картинка — как раньше, на всю клетку. У анимаций верхний блок — сетка 2x2
    // У каждой стихии свой дворф (CONCEPT_VARIANTS): рамка idle у них разная (кровь стекает ниже, пламя шире),
    // поэтому размер юнита общий — по самой крупной рамке, чтобы дворфы во всех рядах были одного роста, а центр — свой
    const still = conceptAnim.value === 'still';
    const boxOf = (variant: string) => (still ? null : conceptBox(conceptSheetFor(CONCEPT_IDLE, variant)));
    const variants = [...new Set(['1', conceptVariantOf(p.color), ...CONCEPT_LOOKS.elements.map(e => conceptVariantOf(e.color))])];
    const boxes = variants.map(boxOf).filter(b => !!b) as NonNullable<ReturnType<typeof conceptBox>>[];
    const span = boxes.length ? { w: Math.max(...boxes.map(b => b.w)), h: Math.max(...boxes.map(b => b.h)) } : null;
    const headCols = span ? 2 : 4;
    const headW = W / headCols;
    const headH = span ? Math.round(headW * 0.62) : cellH;
    // Место юнита и его центр, чтобы рамка кадров встала по центру подложки под подписью
    const place = (middleX: number, top: number, w: number, h: number, variant: string) => {
      const box = boxOf(variant);
      if (!box || !span) return { x: middleX, y: top + 22 + size / 2, size, conceptVariant: variant };
      const unit = Math.min((w - 20) / span.w, (h - 30) / span.h) * CONCEPT_FILL;
      return { x: middleX - box.cx * unit, y: top + 24 + (h - 30) / 2 - box.cy * unit, size: unit, conceptVariant: variant };
    };
    const headVariant = still ? '1' : conceptVariantOf(p.color);
    const headTitle = still ? '' : ` · дворф ${CONCEPT_VARIANTS[p.color]?.title ?? 'тёмный'}`;
    const head: [string, string | null, 'color' | 'grey', string, string | undefined][] = [
      ['o', null, 'color', `Оригинал (для маски)${headTitle}`, undefined],
      ['g', null, 'grey', 'Серая основа', undefined],
      ['m', 'mask', 'color', 'Зоны: A розовая, B голубая, C жёлтая', undefined],
      ['p', 'selected', 'color', `Панель: ${elementTitle(p.color)} ${p.level} ур. · ${pattern?.name ?? '—'}`, pattern ? rarityColor(pattern.rarity) : undefined],
    ];
    head.forEach(([key, id, concept, text, color], i) => {
      const col = i % headCols, row = Math.floor(i / headCols);
      const x = (col + 0.5) * headW;
      const top = 8 + row * (headH + 10);
      const plate = { x: col * headW + 6, y: top, w: headW - 12, h: headH };
      plates.push({ ...plate, color: 0x1a1d24 });
      slots.push({ key: `k-${key}`, color: p.color, level: p.level, pattern: id, ...place(x, top, plate.w, headH, headVariant), phase: 0, concept, clip: plate });
      labels.push({ key: `k-${key}`, x, y: top + 6, text, color, kind: 'small' });
    });
    const headBottom = 8 + (4 / headCols) * (headH + 10) - 10;
    CONCEPT_LOOKS.elements.forEach((element, r) => {
      const top = headBottom + 16 + r * (cellH + 10);
      plates.push({ x: 8, y: top, w: W - 16, h: cellH, color: r % 2 ? 0x15171c : 0x191b21 });
      labels.push({ key: `kr-${r}`, x: 14, y: top + 4, text: element.title, kind: 'row' });
      const variant = still ? '1' : conceptVariantOf(element.color);
      element.looks.forEach((look, i) => {
        const x = (i + 0.5) * colW;
        const clip = { x: i * colW + 8, y: top, w: colW - 8, h: cellH };
        slots.push({ key: `kl-${r}-${i}`, color: p.color, level: p.level, pattern: 'look', ...place(x, top + 4, colW - 12, cellH - 4, variant), phase: 0, concept: 'grey', look: look as ConceptLook, clip });
        labels.push({ key: `kl-${r}-${i}`, x, y: top + 6, text: look.name, kind: 'small' });
      });
    });
    return { slots, labels, plates, height: Math.round(headBottom + 16 + CONCEPT_LOOKS.elements.length * (cellH + 10) + 8) };
  }

  // Негативы: колонки — дворфы 4-го ранга, ряды — оригинал и варианты негатива
  const rows: (string | null)[] = [null, ...NEGATIVE_IDS];
  const colW = W / LVL4_COLORS.length;
  const size = 200;
  const rowH = size * 0.86;
  const head = 28;
  rows.forEach((id, ri) => {
    const y = head + ri * (rowH + 8) + size * 0.4;
    plates.push({ x: 8, y: y - size * 0.4, w: W - 16, h: rowH, color: ri ? 0x15171c : 0x1a1d24 });
    const name = id ? patternById('red', 4, id)?.name ?? id : 'Оригинал';
    labels.push({ key: `r-${ri}`, x: 14, y: y - size * 0.4 + 4, text: name, kind: 'row' });
    LVL4_COLORS.forEach((color, ci) => {
      slots.push({ key: `n-${ri}-${ci}`, color, level: 4, pattern: id, x: (ci + 0.5) * colW, y, size, phase: phases[ri * 8 + ci] });
    });
  });
  LVL4_COLORS.forEach((color, ci) => labels.push({ key: `h-${ci}`, x: (ci + 0.5) * colW, y: 6, text: elementTitle(color), kind: 'big' }));
  return { slots, labels, plates, height: Math.round(head + rows.length * (rowH + 8) + 8) };
});

const rollCrowd = () => {
  const ids: Record<string, string[]> = {};
  for (const p of palettes) ids[paletteKey(p)] = Array.from({ length: CROWD }, () => rollPattern(p).id);
  crowdIds.value = ids;
};

const simulate = () => {
  simulation.value = elementPalettes.value.map(p => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 1000; i++) {
      const id = rollPattern(p).id;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return { level: p.level, items: p.patterns.filter(x => x.weight > 0).map(x => ({ id: x.id, name: x.name, rarity: x.rarity, count: counts.get(x.id) ?? 0 })) };
  });
};
watch(elementColor, () => (simulation.value = null));

// ----- Сцена -----

interface LoadedSheet {
  atlas: SpriteAtlas;
  zoom: number;
  frames: (Texture | null)[];
  // Маска зон в тех же координатах, что атлас; null — у листа маски нет
  mask: TextureSource | null;
}

// Оригинал — обычный спрайт, окрас — RecolorSprite (атлас и маска одним шейдером)
interface LabUnit {
  slot: Slot;
  root: Container;
  sprite: Sprite | null;
  recolor: RecolorSprite | null;
  sheet: LoadedSheet | null;
}

const canvasRef = ref<HTMLCanvasElement | null>(null);
// Обычные массивы: Pixi-объекты в reactive оборачивались бы в прокси
let units: LabUnit[] = [];
let app: Application | null = null;
let scene: Container | null = null;
let plates: Graphics | null = null;
let disposed = false;
let frameClock = 0;
let lastFrameAt = 0;
let sheetToken = 0;
const sheetCache = new Map<string, Promise<LoadedSheet | null>>();
const loadedSources: ImageSource[] = [];

// Маски, поправленные в редакторе (лист -> время правки): до пересборки страницы берутся с диска через dev-сервер
const maskEdits = new Map<string, number>();
const sheetName = (url: string) => /(dwarf_[a-z]+_lvl\d+_[a-z]+_\d+)/.exec(url)?.[1] ?? url;
const onMaskSaved = (sheet: string) => {
  maskEdits.set(sheet, Date.now());
  for (const key of [...sheetCache.keys()]) if (sheetName(key) === sheet) sheetCache.delete(key);
  void assignSheets();
};
const onMasksRebuilt = () => {
  const now = Date.now();
  for (const key of [...sheetCache.keys()]) if (/_lvl4_/.test(key)) { maskEdits.set(sheetName(key), now); sheetCache.delete(key); }
  void assignSheets();
};

const loadSheet = (url: string): Promise<LoadedSheet | null> => {
  let promise = sheetCache.get(url);
  if (promise) return promise;
  promise = (async () => {
    const atlas = getSpriteAtlas(url);
    if (!atlas) return null;
    const image = new Image();
    image.src = atlas.url;
    await image.decode();
    const source = new ImageSource({ resource: image, autoGenerateMipmaps: true, scaleMode: 'linear' });
    loadedSources.push(source);
    const sx = image.naturalWidth / atlas.width;
    const sy = image.naturalHeight / atlas.height;
    const frames = atlas.frames.map(f => (f
      ? new Texture({ source, frame: new Rectangle(f[0] * sx, f[1] * sy, Math.max(1, f[2] * sx), Math.max(1, f[3] * sy)) })
      : null));
    let mask: TextureSource | null = null;
    const edited = maskEdits.get(sheetName(url));
    const maskUrl = edited ? `/__masks/file?sheet=${sheetName(url)}&v=${edited}` : getSpriteMask(url);
    if (maskUrl) {
      const maskImage = new Image();
      maskImage.src = maskUrl;
      await maskImage.decode();
      const maskSource = new ImageSource({ resource: maskImage, autoGenerateMipmaps: true, scaleMode: 'linear' });
      loadedSources.push(maskSource);
      mask = maskSource;
    }
    return { atlas, zoom: getSpriteZoom(url), frames, mask };
  })().catch(() => null);
  sheetCache.set(url, promise);
  return promise;
};

// Картинка-концепт: один кадр на всю клетку, маска того же размера; цветная и серая основа — разные листы
// Анимация концепта: атлас (цветной или серая основа) и маска в тех же координатах, как листы игры
const conceptSheets = new Map<string, Promise<LoadedSheet | null>>();
const decodeSource = async (url: string) => {
  const image = new Image();
  image.src = url;
  await image.decode();
  const source = new ImageSource({ resource: image, autoGenerateMipmaps: true, scaleMode: 'linear' });
  loadedSources.push(source);
  return { image, source };
};
const loadConcept = (kind: 'color' | 'grey', anim: string): Promise<LoadedSheet | null> => {
  const cacheKey = `${kind}:${anim}`;
  const cached = conceptSheets.get(cacheKey);
  if (cached) return cached;
  const meta = conceptAnimSheets[anim];
  const promise = (async () => {
    const decode = decodeSource;
    if (meta) {
      const url = conceptAnimUrls.get(`${anim}${kind === 'grey' ? '_grey' : ''}.webp`);
      const maskUrl = conceptAnimUrls.get(`${anim}_mask.webp`);
      if (!url || !maskUrl) return null;
      const [{ image, source }, mask] = await Promise.all([decode(url), decode(maskUrl)]);
      const sx = image.naturalWidth / meta.width, sy = image.naturalHeight / meta.height;
      const atlas: SpriteAtlas = { url, cell: meta.cell, width: meta.width, height: meta.height, frames: meta.frames as SpriteAtlas['frames'] };
      const frames = meta.frames.map(f => (f
        ? new Texture({ source, frame: new Rectangle(f[0] * sx, f[1] * sy, Math.max(1, f[2] * sx), Math.max(1, f[3] * sy)) })
        : null));
      return { atlas, zoom: meta.zoom, frames, mask: mask.source };
    }
    const url = kind === 'grey' ? conceptGreyUrl : conceptUrl;
    const [{ image, source }, mask] = await Promise.all([decode(url), decode(conceptMaskUrl)]);
    const w = image.naturalWidth, h = image.naturalHeight, cell = Math.max(w, h);
    const atlas: SpriteAtlas = { url, cell, width: w, height: h, frames: [[0, 0, w, h, (cell - w) / 2, (cell - h) / 2]] };
    return { atlas, zoom: 1, frames: [new Texture({ source, frame: new Rectangle(0, 0, w, h) })], mask: mask.source };
  })().catch(() => null);
  conceptSheets.set(cacheKey, promise);
  return promise;
};

// Окрас концепта: градиенты зон A, B, C и общий для «остального» (контуры, ремни). Серая основа уже растянута
// по яркости в каждой зоне (tools/concept-grey.js), поэтому градиент ложится на всю яркость 0..1
interface ConceptLook {
  name: string;
  a: string[];
  b: string[];
  c: string[];
}
type Stops = [string, string, string, string];
// С маской от ключей зон нужно только «зона включена»
const CONCEPT_KEY: ZoneKey = { name: '', hue: 0, width: 180, satMin: 0, satMax: 1, valMin: 0, valMax: 1, soft: 0 };
const lookGradient = (stops: string[]) => gradient(stops as Stops, 0, 1);

const currentAnimation = () => ANIMATIONS.find(a => a.key === animKey.value) ?? ANIMATIONS[0];

// Дворф 4-го ранга в «Окрасах стихии» и «Негативах» — концепт (tools/concept-anim.js) с его атласом и маской:
// у огня, льда, тьмы и крови свои покой и шаг, у остальных и в ударах и победе — dark.
// Листы концепта собраны в масштабе игровых (дворф того же роста, ноги на той же линии), поэтому рисуются как они
const LVL4_CONCEPT = 4;
const lvl4Concept = (color: SpriteColor, anim: (typeof ANIMATIONS)[number]): Promise<LoadedSheet | null> => {
  const key = anim.animation === 'attack' ? `concept_attack_${anim.variant}` : `concept_${anim.animation}_1`;
  return conceptAnimSheets[key] ? loadConcept('color', conceptSheetFor(key, conceptVariantOf(color))) : Promise.resolve(null);
};

const assignSheets = async () => {
  const token = ++sheetToken;
  const anim = currentAnimation();
  loading.value = true;
  await Promise.all(units.map(async unit => {
    const concept = unit.slot.concept;
    const lvl4 = !concept && unit.slot.level === LVL4_CONCEPT;
    const url = concept || lvl4 ? null : getSpriteUrl(anim.animation, unit.slot.color, unit.slot.level, anim.variant);
    const conceptKey = conceptAnim.value === 'still' ? 'still' : conceptSheetFor(conceptAnim.value, unit.slot.conceptVariant ?? '1');
    const sheet = concept ? await loadConcept(concept, conceptKey) : lvl4 ? await lvl4Concept(unit.slot.color, anim) : url ? await loadSheet(url) : null;
    if (token === sheetToken) unit.sheet = sheet;
  }));
  if (token === sheetToken) {
    loading.value = false;
    frameClock = 0;
  }
};

const applyFilters = () => {
  for (const unit of units) {
    if (!unit.recolor) continue;
    const look = unit.slot.look;
    if (look) {
      unit.recolor.useMask = true;
      unit.recolor.setLook([CONCEPT_KEY, CONCEPT_KEY], [lookGradient(look.a), lookGradient(look.b)], lookGradient(CONCEPT_LOOKS.rest), false, lookGradient(look.c));
      continue;
    }
    const { color, level, pattern: id } = unit.slot;
    const p = paletteOf(color, level);
    if (!p) continue;
    const pattern = patternById(color, level, id);
    const zones: [ZoneRecolor, ZoneRecolor] = pattern ? pattern.zones : [keep(), keep()];
    const debug = id === 'mask' || (showMask.value && id === 'selected');
    unit.recolor.useMask = useMasks.value;
    unit.recolor.setLook(p.keys, zones, pattern?.rest ?? null, debug, pattern?.trim ?? null);
  }
};

// Рамка юнита: прямоугольник-маска в его координатах (root стоит в точке юнита)
const setClip = (root: Container, slot: Slot) => {
  const old = root.mask as Graphics | null;
  root.mask = null;
  old?.destroy();
  if (!slot.clip) return;
  const g = new Graphics().rect(slot.clip.x - slot.x, slot.clip.y - slot.y, slot.clip.w, slot.clip.h).fill(0xffffff);
  root.addChild(g);
  root.mask = g;
};

// Пересобрать юнитов и подложки под раскладку; листы общие (кеш), поэтому это дёшево
const rebuild = () => {
  if (!app || !scene || !plates) return;
  const { slots, height } = layout.value;
  if (app.renderer.height !== height) app.renderer.resize(W, height);
  plates.clear();
  for (const p of layout.value.plates) plates.roundRect(p.x, p.y, p.w, p.h, 12).fill({ color: p.color, alpha: 0.9 });
  const old = new Map(units.map(u => [u.slot.key, u]));
  const next: LabUnit[] = [];
  for (const slot of slots) {
    const reuse = old.get(slot.key);
    if (reuse && reuse.slot.color === slot.color && reuse.slot.level === slot.level && reuse.slot.concept === slot.concept && reuse.slot.conceptVariant === slot.conceptVariant && !!reuse.recolor === (slot.pattern !== null)) {
      reuse.slot = slot;
      reuse.root.position.set(slot.x, slot.y);
      setClip(reuse.root, slot);
      old.delete(slot.key);
      next.push(reuse);
      continue;
    }
    const root = new Container();
    const recolor = slot.pattern === null ? null : new RecolorSprite();
    const sprite = recolor ? null : new Sprite();
    root.addChild((recolor ?? sprite) as Container);
    root.position.set(slot.x, slot.y);
    scene.addChild(root);
    setClip(root, slot);
    next.push({ slot, root, sprite, recolor, sheet: null });
  }
  old.forEach(u => u.root.destroy({ children: true }));
  units = next;
  applyFilters();
  void assignSheets();
};

const drawFrame = (unit: LabUnit, frame: number) => {
  const sheet = unit.sheet;
  const count = Math.min(FRAME_COUNT, sheet?.frames.length ?? 0);
  const index = count ? (frame + unit.slot.phase) % count : 0;
  const texture = sheet?.frames[index] ?? null;
  const f = sheet?.atlas.frames[index];
  const view = unit.recolor ?? unit.sprite;
  if (view) view.visible = !!(texture && f);
  if (!sheet || !texture || !f) return;
  // Клетка листа по центру места юнита, кадр там же, где лежал в клетке (как в PixiUnit)
  const cell = unit.slot.size * sheet.zoom;
  const k = cell / sheet.atlas.cell;
  const x = -cell / 2 + f[4] * k, y = -cell / 2 + f[5] * k;
  if (unit.recolor) {
    unit.recolor.setFrame(texture, unit.recolor.useMask ? sheet.mask : null, x, y, f[2] * k, f[3] * k);
    return;
  }
  if (!unit.sprite) return;
  unit.sprite.texture = texture;
  unit.sprite.position.set(x, y);
  unit.sprite.width = f[2] * k;
  unit.sprite.height = f[3] * k;
};

const stepFrame = (delta: number) => {
  paused.value = true;
  frameClock = Math.max(0, frameClock + delta + FRAME_COUNT);
};

const tick = () => {
  const now = performance.now();
  if (now - lastFrameAt >= 1000 / FPS) {
    lastFrameAt = now;
    if (!paused.value) frameClock++;
  }
  const head = units.find(u => u.slot.concept)?.sheet;
  const count = Math.min(FRAME_COUNT, head?.frames.length ?? 0);
  const shown = count ? frameClock % count : 0;
  if (shownFrame.value !== shown) shownFrame.value = shown;
  for (const unit of units) drawFrame(unit, frameClock);
};

onMounted(async () => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const instance = new Application();
  await instance.init({
    canvas,
    width: W,
    height: layout.value.height,
    backgroundAlpha: 0,
    antialias: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: false,
    preference: 'webgl',
  });
  if (disposed) {
    instance.destroy();
    return;
  }
  app = instance;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  scene = new Container();
  plates = new Graphics();
  scene.addChild(plates);
  instance.stage.addChild(scene);
  rollCrowd();
  instance.ticker.add(tick);
  rebuild();
});

// Раскладка поменялась — пересобрать; поменялись только окрасы — перекрасить
// Позиция и рамка юнита ставятся при пересборке, поэтому они тоже в ключе (меняются с анимацией концепта)
const layoutShape = computed(() => layout.value.slots.map(s => `${s.key}:${s.color}:${s.level}:${s.pattern === null}:${s.concept ?? ''}:${s.conceptVariant ?? ''}:${Math.round(s.x)}:${Math.round(s.y)}:${Math.round(s.size)}`).join('|') + layout.value.height);
watch(layoutShape, rebuild);
watch(layout, () => {
  const byKey = new Map(layout.value.slots.map(s => [s.key, s]));
  for (const unit of units) {
    const slot = byKey.get(unit.slot.key);
    if (slot) unit.slot = slot;
  }
  applyFilters();
});
watch(animKey, () => void assignSheets());
watch(conceptAnim, () => void assignSheets());
watch([palettes, selectedByKey, showMask, useMasks], applyFilters, { deep: true });

onBeforeUnmount(() => {
  disposed = true;
  app?.destroy(false, { children: true });
  app = null;
  sheetCache.forEach(p => p.then(sheet => sheet?.frames.forEach(t => t?.destroy(false))));
  loadedSources.forEach(s => s.destroy());
});
</script>

<style lang="less" scoped>
.dp {
  min-height: 100vh;
  background: radial-gradient(ellipse at top, #2a1810 0%, #0f1014 60%) fixed;
  color: #e9e2d6;
  text-align: left;
  padding: 16px 20px 40px;
  box-sizing: border-box;
  font-size: 14px;
}

.dp-head {
  max-width: 1500px;
  margin: 0 auto 14px;

  h1 {
    margin: 0 0 6px;
    font-size: 26px;
    color: #ffb35c;

    span {
      font-size: 14px;
      color: #9b8f80;
      font-weight: normal;
      margin-left: 6px;
    }
  }

  p {
    margin: 0;
    color: #b7ab9b;
    max-width: 900px;
    line-height: 1.45;
  }
}

.dp-body {
  max-width: 1500px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 420px;
  gap: 16px;
  align-items: start;

  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
  }
}

.dp-canvas-wrap {
  position: relative;
  width: 100%;
  border-radius: 14px;
  background: #0b0c10;
  border: 1px solid #2d2620;
  overflow: hidden;

  canvas {
    display: block;
  }
}

.dp-label {
  position: absolute;
  transform: translateX(-50%);
  white-space: nowrap;
  pointer-events: none;
  text-shadow: 0 1px 3px #000;

  &.big {
    font-size: 15px;
    font-weight: 600;
  }

  &.small {
    font-size: 12px;
  }

  &.row {
    transform: none;
    font-size: 12px;
    color: #8c8274;
  }
}

.dp-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
  color: #ffb35c;
}

.dp-panel {
  background: #17181d;
  border: 1px solid #2d2620;
  border-radius: 14px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  position: sticky;
  top: 16px;
}

.dp-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-top: 10px;

  .dp-panel > & {
    margin-top: 0;
  }

  &.tight {
    margin: 4px 0;
  }
}

.dp-note {
  margin: 8px 0 0;
  line-height: 1.4;
}

.dp-row.top {
  margin: 0 0 10px;
}

.dp-caption {
  color: #8c8274;
  margin-right: 4px;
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

.dp-check {
  margin-left: 8px;
  color: #b7ab9b;
  cursor: pointer;
}

.dp-sim {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 12px;
  color: #b7ab9b;

  b {
    color: #e9e2d6;
  }
}

.dp-sim-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  width: 100%;
}

.dp-block {
  background: #1d1f25;
  border-radius: 10px;
  padding: 10px;

  summary {
    cursor: pointer;
    font-weight: 600;
    color: #ffcf9a;
  }
}

.dp-block-title {
  font-weight: 600;
  color: #ffcf9a;
  margin-bottom: 8px;
}

.dp-hint {
  color: #8c8274;
  font-weight: normal;
  font-size: 12px;
  margin-left: 6px;
}

.dp-zone {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid #2b2c33;
}

.dp-zone-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
  color: #d8cfc2;

  i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    display: inline-block;
  }

  .zone-a {
    background: #ff40cc;
  }

  .zone-b {
    background: #33d9ff;
  }

  .zone-c {
    background: #ffd140;
  }

  .zone-rest {
    background: #8c8274;
  }
}

.dp-name {
  background: #111216;
  border: 1px solid #34363e;
  border-radius: 6px;
  color: #e9e2d6;
  padding: 3px 6px;
  font: inherit;
  min-width: 0;
  flex: 1;
}

select {
  background: #111216;
  border: 1px solid #34363e;
  border-radius: 6px;
  color: #e9e2d6;
  padding: 3px 6px;
  font: inherit;
}

.dp-field {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;

  > span {
    width: 120px;
    color: #9b8f80;
    flex: none;
  }
}

.dp-pattern {
  display: grid;
  grid-template-columns: auto 1fr auto 52px;
  gap: 8px;
  align-items: center;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid transparent;

  &:hover {
    background: #25272e;
  }

  &.active {
    background: #2b2018;
    border-color: #7a4520;
  }
}

.dp-swatches {
  display: flex;

  i {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid #000;
    margin-right: -4px;
  }
}

.dp-pattern-name {
  margin-left: 6px;
}

.dp-rarity {
  font-size: 11px;
  border: 1px solid;
  border-radius: 10px;
  padding: 1px 7px;
}

.dp-chance {
  text-align: right;
  color: #b7ab9b;
  font-variant-numeric: tabular-nums;
}

.dp-stops {
  margin: 6px 0;
}

.dp-ramp {
  height: 14px;
  border-radius: 7px;
  margin-bottom: 6px;
  border: 1px solid #000;
}

.dp-stop {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  width: 25%;
  font-size: 11px;
  color: #9b8f80;
  cursor: pointer;

  input {
    width: 40px;
    height: 26px;
    border: none;
    background: none;
    padding: 0;
    cursor: pointer;
  }
}

:deep(.dp-slider) {
  display: grid;
  grid-template-columns: 120px 1fr 64px;
  align-items: center;
  gap: 8px;
  margin: 2px 0;

  .dp-slider-label {
    color: #9b8f80;
  }

  .dp-slider-value {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #d8cfc2;
    font-size: 12px;
  }

  input {
    width: 100%;
    accent-color: #ff9d3b;
  }

  &.hue input {
    appearance: none;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00);
  }
}
</style>
