import type { Rarity } from '@/models/types/Inventory';
import type { SpriteColor } from '@/battle/sprites';
import type { ZoneKey, ZoneRecolor } from '@/services/pixiFx/units/recolor';
import ZONES from './patternZones.json';

// Окрасы дворфов (черновик для лаборатории /dwarf-patterns): у каждого листа (цвет стихии + ранг) свои зоны —
// где на спрайте борода, где броня, — и набор окрасов с весами выпадения. Окрас красит зоны, не трогая остальное
// (или красит и остальное — так сделаны негативы). Выпадать окрас будет на сервере, как дроп сундуков.
// У 2-го и 3-го ранга броня серая: её маска мигает между кадрами из-за шума сжатия, поэтому там красятся
// только борода и кристаллы (зона B выключена)

export interface ColorPattern {
  id: string;
  name: string;
  rarity: Rarity;
  // Относительный вес: шанс = вес / сумма весов листа. 0 — не выпадает (окрасы только для лаборатории)
  weight: number;
  zones: [ZoneRecolor, ZoneRecolor];
  // Зона C — отделка (плащ, пояс, кант, руны): есть только в маске (синий канал); нет — красится как броня (зона B)
  trim?: ZoneRecolor;
  // Всё, что не попало в зоны (кожа, золото, глаза); нет — не трогать
  rest?: ZoneRecolor;
}

export interface SheetPalette {
  color: SpriteColor;
  level: number;
  keys: [ZoneKey, ZoneKey];
  patterns: ColorPattern[];
}

type Stops = [string, string, string, string];

const KEEP: ZoneRecolor = { mode: 'keep', strength: 1, hueShift: 0, sat: 1, val: 1, stops: ['#000000', '#555555', '#aaaaaa', '#ffffff'], lo: 0.1, hi: 0.9 };

export const keep = (): ZoneRecolor => ({ ...KEEP, stops: [...KEEP.stops] as Stops });

export const shift = (hueShift: number, sat = 1, val = 1, strength = 1): ZoneRecolor => ({ ...keep(), mode: 'shift', hueShift, sat, val, strength });

export const gradient = (stops: Stops, lo = 0.1, hi = 0.9, strength = 1): ZoneRecolor =>
  ({ ...keep(), mode: 'gradient', stops: [...stops] as Stops, lo, hi, strength });

// Цвет темнее в k раз (для брони 4-го ранга из цветов бороды)
const darken = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * k).toString(16).padStart(2, '0'));
  return `#${c.join('')}`;
};
const armorOf = (stops: Stops): Stops => [darken(stops[0], 0.5), darken(stops[0], 0.9), darken(stops[1], 0.6), darken(stops[2], 0.55)];

// ----- Зоны листов -----

// Зоны каждого листа — общие с tools/sprite-masks.js: по ним строятся маски зон, а лист без маски красится по ним на лету.
// Ключ — "{цвет}-{ранг}". У 4-го ранга весь дворф в цвете стихии: светлое — борода и пламя, тёмное — броня.
// У 2-го и 3-го ранга зона брони выключена (off)
const keysOf = (color: SpriteColor, level: number): [ZoneKey, ZoneKey] => {
  const keys = (ZONES as Record<string, ZoneKey[]>)[`${color}-${level}`];
  return [{ ...keys[0] }, { ...keys[1] }];
};

// ----- Окрасы -----

// Тема стихии: окрас бороды; броню 4-го ранга окрас сдвига красит тем же сдвигом, градиент — его тёмной версией
interface Theme {
  id: string;
  name: string;
  rarity: Rarity;
  weight: number;
  beard: ZoneRecolor;
}

const THEMES: Partial<Record<SpriteColor, Theme[]>> = {
  red: [
    { id: 'sunset', name: 'Закатный', rarity: 'Common', weight: 20, beard: shift(22, 1.05, 1.05) },
    { id: 'amber', name: 'Янтарный', rarity: 'Uncommon', weight: 12, beard: gradient(['#4a1d05', '#c2620c', '#f7b733', '#fff1b8'], 0.15, 0.85) },
    { id: 'crimson', name: 'Малиновый', rarity: 'Rare', weight: 9, beard: shift(-18, 1.05, 0.9) },
    { id: 'ash-ember', name: 'Пепельный жар', rarity: 'Mythic', weight: 6, beard: gradient(['#1a0c0a', '#8f1d0f', '#ff6a1a', '#ffe08a'], 0.15, 0.85) },
    { id: 'white-flame', name: 'Белое пламя', rarity: 'Legendary', weight: 3, beard: gradient(['#28306b', '#6f9cff', '#d8e9ff', '#ffffff'], 0.15, 0.85) },
  ],
  blue: [
    { id: 'turquoise', name: 'Бирюзовый', rarity: 'Common', weight: 20, beard: shift(-25) },
    { id: 'polar', name: 'Полярный', rarity: 'Uncommon', weight: 12, beard: gradient(['#0b1e3a', '#3d7fd9', '#bfe6ff', '#ffffff'], 0.15, 0.9) },
    { id: 'sapphire', name: 'Сапфировый', rarity: 'Rare', weight: 9, beard: shift(15, 1.2, 0.85) },
    { id: 'aurora', name: 'Северное сияние', rarity: 'Mythic', weight: 6, beard: gradient(['#062a2a', '#14a38b', '#7af0c8', '#e8fff6'], 0.15, 0.9) },
    { id: 'black-ice', name: 'Чёрный лёд', rarity: 'Legendary', weight: 3, beard: gradient(['#05060c', '#1d2740', '#56709e', '#d6e4ff'], 0.1, 0.9) },
  ],
  yellow: [
    { id: 'lemon', name: 'Лимонный', rarity: 'Common', weight: 20, beard: shift(10, 1, 1.05) },
    { id: 'copper', name: 'Медный', rarity: 'Uncommon', weight: 12, beard: shift(-18, 1, 0.9) },
    { id: 'storm', name: 'Грозовой', rarity: 'Rare', weight: 9, beard: gradient(['#1a1440', '#5a4fd1', '#b9b3ff', '#ffffff'], 0.15, 0.9) },
    { id: 'electric', name: 'Электрик', rarity: 'Mythic', weight: 6, beard: gradient(['#03202e', '#0aa0d8', '#8ff0ff', '#ffffff'], 0.15, 0.9) },
    { id: 'red-lightning', name: 'Багровая молния', rarity: 'Legendary', weight: 3, beard: gradient(['#2a0505', '#b3121b', '#ff6a5a', '#fff0e8'], 0.15, 0.9) },
  ],
  green: [
    { id: 'spring', name: 'Весенний', rarity: 'Common', weight: 20, beard: shift(-30, 1, 1.05) },
    { id: 'emerald', name: 'Изумрудный', rarity: 'Uncommon', weight: 12, beard: shift(15, 1.15, 0.9) },
    { id: 'autumn', name: 'Осенний', rarity: 'Rare', weight: 9, beard: gradient(['#2a1003', '#a8430f', '#f2a33a', '#fff1c4'], 0.15, 0.9) },
    { id: 'sea', name: 'Морской', rarity: 'Mythic', weight: 6, beard: gradient(['#03202a', '#0d7a8a', '#5fe0d0', '#e8fffb'], 0.15, 0.9) },
    { id: 'sakura', name: 'Сакура', rarity: 'Legendary', weight: 3, beard: gradient(['#3a0a24', '#c2407a', '#ffb3d1', '#fff4fa'], 0.15, 0.9) },
  ],
  purple: [
    { id: 'twilight', name: 'Сумеречный', rarity: 'Common', weight: 20, beard: shift(20) },
    { id: 'indigo', name: 'Индиго', rarity: 'Uncommon', weight: 12, beard: shift(-25) },
    { id: 'abyss', name: 'Бездна', rarity: 'Rare', weight: 9, beard: gradient(['#020208', '#141432', '#3d3d7a', '#9a9ad6'], 0.05, 0.8) },
    { id: 'blood-moon', name: 'Кровавая луна', rarity: 'Mythic', weight: 6, beard: gradient(['#100206', '#5a0a1e', '#c2183a', '#ff9aa8'], 0.05, 0.8) },
    { id: 'venom', name: 'Ядовитая тьма', rarity: 'Legendary', weight: 3, beard: gradient(['#04100a', '#0f5a3a', '#2fd18a', '#c8ffe6'], 0.05, 0.8) },
  ],
  white: [
    { id: 'pearl', name: 'Жемчужный', rarity: 'Common', weight: 20, beard: gradient(['#3a3440', '#a89cb0', '#efe6f2', '#ffffff'], 0.35, 1, 0.85) },
    { id: 'dawn', name: 'Золотой рассвет', rarity: 'Uncommon', weight: 12, beard: gradient(['#3a2406', '#b07a1c', '#f4d27a', '#fffbe8'], 0.35, 1, 0.9) },
    { id: 'moon', name: 'Лунный', rarity: 'Rare', weight: 9, beard: gradient(['#0e1430', '#4a5c9a', '#c4d2ff', '#ffffff'], 0.35, 1, 0.9) },
    { id: 'rose-gold', name: 'Розовое золото', rarity: 'Mythic', weight: 6, beard: gradient(['#3a1a1a', '#b06a62', '#f6c6b8', '#fff6f0'], 0.35, 1, 0.9) },
    { id: 'starry', name: 'Звёздный', rarity: 'Legendary', weight: 3, beard: gradient(['#050818', '#2a2f6e', '#9aa6ff', '#ffffff'], 0.35, 1) },
  ],
  violet: [
    { id: 'magenta', name: 'Пурпурный', rarity: 'Common', weight: 20, beard: shift(20) },
    { id: 'wine', name: 'Винный', rarity: 'Uncommon', weight: 12, beard: shift(45, 1, 0.85) },
    { id: 'bloody', name: 'Кровавый', rarity: 'Rare', weight: 9, beard: gradient(['#14020a', '#6e0a2a', '#d42a5a', '#ffc2d4'], 0.1, 0.9) },
    { id: 'amethyst', name: 'Аметистовый', rarity: 'Mythic', weight: 6, beard: gradient(['#120626', '#5a2aa8', '#c49aff', '#f6eeff'], 0.1, 0.9) },
    { id: 'black-blood', name: 'Чёрная кровь', rarity: 'Legendary', weight: 3, beard: gradient(['#040204', '#2a0a14', '#6e1a32', '#d47a92'], 0.1, 0.9) },
  ],
  basic: [
    { id: 'ginger', name: 'Рыжий', rarity: 'Common', weight: 20, beard: gradient(['#2a0e04', '#9a3a10', '#e07a2a', '#ffd09a'], 0.1, 0.75, 0.9) },
    { id: 'blond', name: 'Светло-русый', rarity: 'Common', weight: 15, beard: gradient(['#2a1e0e', '#8a6a3a', '#d8b878', '#fff0c8'], 0.1, 0.75, 0.9) },
    { id: 'black', name: 'Чёрный', rarity: 'Uncommon', weight: 10, beard: gradient(['#050505', '#1e1a18', '#4a423c', '#9a8e84'], 0.1, 0.75, 0.9) },
    { id: 'grey', name: 'Седой', rarity: 'Rare', weight: 6, beard: gradient(['#2a2a2e', '#7a7a80', '#cfcfd4', '#ffffff'], 0.1, 0.75, 0.9) },
    { id: 'fiery', name: 'Огненно-рыжий', rarity: 'Mythic', weight: 3, beard: gradient(['#3a0404', '#c41a0a', '#ff7a1a', '#ffe08a'], 0.1, 0.75, 0.9) },
  ],
  rainbow: [
    { id: 'tropic', name: 'Тропический', rarity: 'Common', weight: 20, beard: shift(60) },
    { id: 'inverse', name: 'Обратная радуга', rarity: 'Uncommon', weight: 12, beard: shift(180) },
    { id: 'pastel', name: 'Пастельный', rarity: 'Rare', weight: 9, beard: shift(0, 0.45, 1.1) },
    { id: 'opal', name: 'Опаловый', rarity: 'Mythic', weight: 6, beard: gradient(['#2a2a3a', '#9aa0c8', '#e8ecff', '#ffffff'], 0.3, 1) },
    { id: 'gold', name: 'Золотой', rarity: 'Legendary', weight: 3, beard: gradient(['#3a2406', '#b07a1c', '#f4d27a', '#fffbe8'], 0.3, 1) },
  ],
};

const classic = (): ColorPattern => ({ id: 'classic', name: 'Классический', rarity: 'Common', weight: 50, zones: [keep(), keep()] });

// Негативы 4-го ранга: светлое — оттенки белого и серого, тёмное — чёрное с синевой, остальное — серое.
// Вес 0: только для лаборатории
const NEGATIVES = (): ColorPattern[] => [
  {
    id: 'negative-moon', name: 'Негатив · лунный', rarity: 'Artifact', weight: 0,
    zones: [gradient(['#5a6070', '#a9b0bf', '#e4e8f0', '#ffffff'], 0.3, 0.95), gradient(['#000000', '#0a0f1c', '#1c2638', '#46526a'], 0.05, 0.6)],
    rest: gradient(['#000000', '#1a1f2a', '#8a909c', '#f2f4f8'], 0.05, 0.95),
  },
  {
    id: 'negative-ash', name: 'Негатив · пепельный', rarity: 'Artifact', weight: 0,
    zones: [gradient(['#4a4a4a', '#9a9a9a', '#dedede', '#ffffff'], 0.3, 0.95), gradient(['#000000', '#111111', '#262626', '#4e4e4e'], 0.05, 0.6)],
    rest: gradient(['#000000', '#222222', '#8c8c8c', '#f0f0f0'], 0.05, 0.95),
  },
  {
    id: 'negative-void', name: 'Негатив · бездна', rarity: 'Artifact', weight: 0,
    zones: [gradient(['#2a3346', '#7d8aa6', '#cdd6e8', '#f6f9ff'], 0.3, 0.95), gradient(['#000000', '#03060f', '#0b1428', '#1c2a48'], 0.05, 0.6)],
    rest: gradient(['#000000', '#0b1020', '#5d6880', '#e6ebf5'], 0.05, 0.95),
  },
];

// Огонь 4-го ранга подобран вручную в лаборатории
const FIRE_LVL4 = (): ColorPattern[] => [
  classic(),
  { id: 'honey', name: 'Медовый', rarity: 'Common', weight: 20, zones: [shift(18, 1, 1.08), keep()] },
  { id: 'dark-copper', name: 'Тёмная медь', rarity: 'Uncommon', weight: 12, zones: [shift(-10, 0.85, 0.85), shift(0, 0.55, 0.8)] },
  { id: 'ash-ember', name: 'Пепельный жар', rarity: 'Rare', weight: 9, zones: [gradient(['#2a0a05', '#b3260f', '#ff8a1f', '#fff0a0'], 0.25, 0.9), gradient(['#080808', '#221e1c', '#4a4440', '#8a817a'], 0.05, 0.5)] },
  { id: 'magma-gold', name: 'Магма и золото', rarity: 'Mythic', weight: 6, zones: [gradient(['#5a0b02', '#e0300c', '#ff9b2e', '#fff6c8'], 0.25, 0.9), gradient(['#2a1703', '#7a4a0c', '#d39a2c', '#ffe8a0'], 0.05, 0.55)] },
  { id: 'blue-flame', name: 'Синее пламя', rarity: 'Legendary', weight: 3, zones: [gradient(['#06123a', '#1f5bff', '#7fd8ff', '#ffffff'], 0.25, 0.9), gradient(['#05070f', '#141a2c', '#2b3656', '#5f6f99'], 0.05, 0.55)] },
];

const fromTheme = (theme: Theme, level: number, color: SpriteColor): ColorPattern => {
  const beard = { ...theme.beard, stops: [...theme.beard.stops] as Stops };
  let armor = keep();
  if (level >= 4 && color !== 'rainbow') {
    // Броня — тот же сдвиг (у серой брони белых сдвиг ничего не даст — ей тёмный градиент), или тёмный градиент бороды
    if (beard.mode === 'gradient' || color === 'white') {
      const stops = beard.mode === 'gradient' ? beard.stops : ['#202024', '#4a4a52', '#8a8a96', '#d0d0da'] as Stops;
      armor = gradient(armorOf(stops), 0.05, 0.65);
    } else {
      armor = { ...beard, stops: [...beard.stops] as Stops };
    }
  }
  return { id: theme.id, name: theme.name, rarity: theme.rarity, weight: theme.weight, zones: [beard, armor] };
};

// Листы дворфов, у которых есть окрасы: базовый 1-го ранга, стихии 2–4-го, радужный (5-й ранг рисуется листом lvl4_rainbow)
const ELEMENT_COLORS: SpriteColor[] = ['red', 'blue', 'yellow', 'green', 'purple', 'white', 'violet'];

const buildPalettes = (): SheetPalette[] => {
  const sheets: { color: SpriteColor; level: number }[] = [
    { color: 'basic', level: 1 },
    ...ELEMENT_COLORS.flatMap(color => [2, 3, 4].map(level => ({ color, level }))),
    { color: 'rainbow', level: 4 },
  ];
  return sheets.map(({ color, level }) => {
    const themed = color === 'red' && level === 4 ? FIRE_LVL4() : [classic(), ...(THEMES[color] ?? []).map(t => fromTheme(t, level, color))];
    return { color, level, keys: keysOf(color, level), patterns: level >= 4 ? [...themed, ...NEGATIVES()] : themed };
  });
};

export const DWARF_PALETTES: SheetPalette[] = buildPalettes();

export const paletteKey = (palette: { color: string; level: number }) => `${palette.color}-${palette.level}`;

// Окрас по весам; random — для повторяемости (сид героя)
export const rollPattern = (palette: SheetPalette, random: () => number = Math.random): ColorPattern => {
  const pool = palette.patterns.filter(p => p.weight > 0);
  const total = pool.reduce((sum, p) => sum + p.weight, 0);
  let roll = random() * total;
  for (const pattern of pool) {
    roll -= pattern.weight;
    if (roll < 0) return pattern;
  }
  return pool[pool.length - 1] ?? palette.patterns[0];
};
