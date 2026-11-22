import { Mesh, MeshGeometry, Shader, Texture, type TextureSource } from 'pixi.js';

// Перекраска героя по зонам (окрасы дворфов). Юнит рисуется мешем со своим шейдером: атлас и маска зон читаются
// по одним и тем же UV — маска (tools/sprite-masks.js) лежит в тех же координатах, что и атлас.
// Маска: красный канал — зона A (борода, кристаллы), зелёный — зона B (броня), синий — зона C (отделка: плащ, пояс,
// кант, руны; есть только в маске, рисуется руками); её можно поправить руками.
// Листа без маски зоны ищутся на лету по оттенку, насыщенности и яркости (ZoneKey) — так же, как маску строит скрипт.
// Окрас красит зону сдвигом оттенка или градиентной картой (тёмные пиксели — первый цвет, светлые — последний).
// Если пиксель в обеих зонах, его берёт A. Ещё одна «зона» — всё остальное непрозрачное (кожа, золото): её красят негативы

export interface ZoneKey {
  name: string;
  // Центр оттенка 0..360 и полуширина диапазона в градусах (180 — любой оттенок)
  hue: number;
  width: number;
  // Насыщенность и яркость 0..1
  satMin: number;
  satMax: number;
  valMin: number;
  valMax: number;
  // Мягкость краёв диапазонов (доля 0..1, у оттенка — в долях круга)
  soft: number;
  // Зона выключена у листа: не красится никаким окрасом
  off?: boolean;
}

export type RecolorMode = 'keep' | 'shift' | 'gradient';

export interface ZoneRecolor {
  mode: RecolorMode;
  // Сила перекраски 0..1
  strength: number;
  // shift: сдвиг оттенка в градусах, множители насыщенности и яркости
  hueShift: number;
  sat: number;
  val: number;
  // gradient: четыре цвета от тени к блику и какой диапазон яркости зоны растягивается на градиент
  stops: [string, string, string, string];
  lo: number;
  hi: number;
}

const vertex = /* glsl */ `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
out vec4 vColor;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;

void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
  vColor = uColor;
}
`;

const fragment = /* glsl */ `
in vec2 vUV;
in vec4 vColor;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform sampler2D uMask;

uniform vec4 uHueA;
uniform vec4 uSvA;
uniform vec4 uModeA;
uniform vec4 uLevelsA;
uniform vec3 uStopA0;
uniform vec3 uStopA1;
uniform vec3 uStopA2;
uniform vec3 uStopA3;

uniform vec4 uHueB;
uniform vec4 uSvB;
uniform vec4 uModeB;
uniform vec4 uLevelsB;
uniform vec3 uStopB0;
uniform vec3 uStopB1;
uniform vec3 uStopB2;
uniform vec3 uStopB3;

uniform vec4 uModeC;
uniform vec4 uLevelsC;
uniform vec3 uStopC0;
uniform vec3 uStopC1;
uniform vec3 uStopC2;
uniform vec3 uStopC3;

uniform vec4 uModeR;
uniform vec4 uLevelsR;
uniform vec3 uStopR0;
uniform vec3 uStopR1;
uniform vec3 uStopR2;
uniform vec3 uStopR3;

uniform vec4 uMisc;

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float band(float x, float lo, float hi, float soft) {
  return smoothstep(lo - soft, lo, x) * (1.0 - smoothstep(hi, hi + soft, x));
}

// hue: центр (0..1), полуширина (0..0.5), мягкость, включена; sv: насыщенность min/max, яркость min/max
float zoneMask(vec3 hsv, vec4 hue, vec4 sv) {
  if (hue.w < 0.5) return 0.0;
  float d = abs(fract(hsv.x - hue.x + 0.5) - 0.5);
  float mh = hue.y >= 0.5 ? 1.0 : 1.0 - smoothstep(hue.y, hue.y + hue.z, d);
  return mh * band(hsv.y, sv.x, sv.y, hue.z) * band(hsv.z, sv.z, sv.w, hue.z);
}

vec3 gradient4(float t, vec3 s0, vec3 s1, vec3 s2, vec3 s3) {
  t = clamp(t, 0.0, 1.0) * 3.0;
  if (t < 1.0) return mix(s0, s1, t);
  if (t < 2.0) return mix(s1, s2, t - 1.0);
  return mix(s2, s3, t - 2.0);
}

// mode: вид (0 — сдвиг, 1 — градиент), сила, сдвиг оттенка (0..1), множитель насыщенности;
// levels: множитель яркости, нижняя и верхняя граница яркости для градиента
vec3 recolor(vec3 c, vec3 hsv, vec4 mode, vec4 levels, vec3 s0, vec3 s1, vec3 s2, vec3 s3) {
  if (mode.x < 0.5) {
    return hsv2rgb(vec3(fract(hsv.x + mode.z), clamp(hsv.y * mode.w, 0.0, 1.0), clamp(hsv.z * levels.x, 0.0, 1.0)));
  }
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  return gradient4((l - levels.y) / max(levels.z - levels.y, 0.001), s0, s1, s2, s3);
}

void main(void) {
  vec4 tex = texture(uTexture, vUV);
  if (tex.a <= 0.0) {
    finalColor = vec4(0.0);
    return;
  }
  vec3 c = tex.rgb / tex.a;
  vec3 hsv = rgb2hsv(c);
  // Доли зон пикселя (в сумме не больше 1). Маска может быть мягкой (доли на границах зон) — зоны тогда смешиваются
  // сложением долей; доля выключенной зоны остаётся как есть. mr — «всё остальное» (кожа, золото)
  float ma;
  float mb;
  float mc = 0.0;
  float mr;
  if (uMisc.y > 0.5) {
    vec4 m = texture(uMask, vUV);
    ma = m.r * step(0.5, uHueA.w);
    mb = m.g * step(0.5, uHueB.w);
    mc = m.b * step(0.5, uMisc.z);
    mr = clamp(1.0 - m.r - m.g - m.b, 0.0, 1.0);
  } else {
    ma = zoneMask(hsv, uHueA, uSvA);
    mb = zoneMask(hsv, uHueB, uSvB) * (1.0 - ma);
    mr = 1.0 - ma - mb;
  }
  vec3 outc = c;
  if (uMisc.x > 0.5) {
    // Отладка: зона A — розовым, зона B — голубым, остальное притушено
    outc = mix(c * 0.3, vec3(1.0, 0.25, 0.8), ma);
    outc = mix(outc, vec3(0.2, 0.85, 1.0), mb);
    outc = mix(outc, vec3(1.0, 0.82, 0.25), mc);
  } else {
    vec3 acc = vec3(0.0);
    float used = 0.0;
    if (ma > 0.0) { acc += (uModeA.y > 0.0 ? mix(c, recolor(c, hsv, uModeA, uLevelsA, uStopA0, uStopA1, uStopA2, uStopA3), uModeA.y) : c) * ma; used += ma; }
    if (mb > 0.0) { acc += (uModeB.y > 0.0 ? mix(c, recolor(c, hsv, uModeB, uLevelsB, uStopB0, uStopB1, uStopB2, uStopB3), uModeB.y) : c) * mb; used += mb; }
    if (mc > 0.0) { acc += (uModeC.y > 0.0 ? mix(c, recolor(c, hsv, uModeC, uLevelsC, uStopC0, uStopC1, uStopC2, uStopC3), uModeC.y) : c) * mc; used += mc; }
    if (mr > 0.0) { acc += (uModeR.y > 0.0 ? mix(c, recolor(c, hsv, uModeR, uLevelsR, uStopR0, uStopR1, uStopR2, uStopR3), uModeR.y) : c) * mr; used += mr; }
    outc = acc + c * max(0.0, 1.0 - used);
  }
  finalColor = vec4(outc * tex.a, tex.a) * vColor;
}
`;

const vec4 = () => ({ value: new Float32Array(4), type: 'vec4<f32>' as const });
const vec3 = () => ({ value: new Float32Array(3), type: 'vec3<f32>' as const });

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', ''), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const KEEP_REST: ZoneRecolor = { mode: 'keep', strength: 0, hueShift: 0, sat: 1, val: 1, stops: ['#000000', '#555555', '#aaaaaa', '#ffffff'], lo: 0, hi: 1 };

// Кадр атласа, перекрашенный по зонам. Позиция и размер — как у Sprite (левый верхний угол, ширина, высота)
export class RecolorSprite extends Mesh<MeshGeometry, Shader> {
  private readonly quad: MeshGeometry;
  private readonly look: Shader;
  private hasMask = false;

  constructor() {
    const quad = new MeshGeometry({
      positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    const shader = Shader.from({
      gl: { vertex, fragment, name: 'dwarf-recolor' },
      resources: {
        uTexture: Texture.EMPTY.source,
        uMask: Texture.EMPTY.source,
        recolorUniforms: {
          uHueA: vec4(), uSvA: vec4(), uModeA: vec4(), uLevelsA: vec4(),
          uStopA0: vec3(), uStopA1: vec3(), uStopA2: vec3(), uStopA3: vec3(),
          uHueB: vec4(), uSvB: vec4(), uModeB: vec4(), uLevelsB: vec4(),
          uStopB0: vec3(), uStopB1: vec3(), uStopB2: vec3(), uStopB3: vec3(),
          uModeC: vec4(), uLevelsC: vec4(),
          uStopC0: vec3(), uStopC1: vec3(), uStopC2: vec3(), uStopC3: vec3(),
          uModeR: vec4(), uLevelsR: vec4(),
          uStopR0: vec3(), uStopR1: vec3(), uStopR2: vec3(), uStopR3: vec3(),
          uMisc: vec4(),
        },
      },
    });
    super({ geometry: quad, shader });
    this.quad = quad;
    this.look = shader;
  }

  private get u(): Record<string, Float32Array> {
    return this.look.resources.recolorUniforms.uniforms;
  }

  // Кадр: атлас, его маска (null — зоны по цвету), прямоугольник кадра в пикселях атласа, место на экране
  setFrame(texture: Texture, mask: TextureSource | null, x: number, y: number, width: number, height: number) {
    const source = texture.source;
    const f = texture.frame;
    const u0 = f.x / source.width, v0 = f.y / source.height;
    const u1 = (f.x + f.width) / source.width, v1 = (f.y + f.height) / source.height;
    this.quad.positions = new Float32Array([x, y, x + width, y, x + width, y + height, x, y + height]);
    this.quad.uvs = new Float32Array([u0, v0, u1, v0, u1, v1, u0, v1]);
    const resources = this.look.resources;
    if (resources.uTexture !== source) resources.uTexture = source;
    const maskSource = mask ?? Texture.EMPTY.source;
    if (resources.uMask !== maskSource) resources.uMask = maskSource;
    this.texture = texture;
    this.hasMask = !!mask;
    this.u.uMisc[1] = this.hasMask && this.useMask ? 1 : 0;
    this.u.uMisc[2] = this.hasMask && this.useMask && this.trimOn ? 1 : 0;
  }

  // Маски можно выключить (сравнить с зонами по цвету)
  useMask = true;

  private trimOn = false;

  // Зоны листа и окрас; rest — чем красить всё вне зон (нет — не трогать); trim — зона C (отделка, только по маске),
  // нет — красится как броня
  setLook(keys: [ZoneKey, ZoneKey], zones: [ZoneRecolor, ZoneRecolor], rest: ZoneRecolor | null = null, debugMask = false, trim: ZoneRecolor | null = null) {
    (['A', 'B'] as const).forEach((suffix, i) => {
      const key = keys[i];
      const zone = zones[i];
      // Зону с «не трогать» в обычном режиме не ищем вовсе, а в отладке — показываем, куда она ляжет
      const enabled = !key.off && (debugMask || zone.mode !== 'keep');
      this.u[`uHue${suffix}`].set([(((key.hue % 360) + 360) % 360) / 360, Math.min(key.width, 180) / 360, key.soft, enabled ? 1 : 0]);
      this.u[`uSv${suffix}`].set([key.satMin, key.satMax, key.valMin, key.valMax]);
      this.u[`uMode${suffix}`].set([zone.mode === 'gradient' ? 1 : 0, zone.mode === 'keep' ? 0 : zone.strength, zone.hueShift / 360, zone.sat]);
      this.u[`uLevels${suffix}`].set([zone.val, zone.lo, zone.hi, 0]);
      zone.stops.forEach((stop, s) => this.u[`uStop${suffix}${s}`].set(hexToRgb(stop)));
    });
    const c = trim ?? zones[1];
    this.trimOn = debugMask || c.mode !== 'keep';
    this.u.uModeC.set([c.mode === 'gradient' ? 1 : 0, c.mode === 'keep' ? 0 : c.strength, c.hueShift / 360, c.sat]);
    this.u.uLevelsC.set([c.val, c.lo, c.hi, 0]);
    c.stops.forEach((stop, s) => this.u[`uStopC${s}`].set(hexToRgb(stop)));
    const r = rest ?? KEEP_REST;
    this.u.uModeR.set([r.mode === 'gradient' ? 1 : 0, r.mode === 'keep' || debugMask ? 0 : r.strength, r.hueShift / 360, r.sat]);
    this.u.uLevelsR.set([r.val, r.lo, r.hi, 0]);
    r.stops.forEach((stop, s) => this.u[`uStopR${s}`].set(hexToRgb(stop)));
    this.u.uMisc.set([debugMask ? 1 : 0, this.hasMask && this.useMask ? 1 : 0, this.hasMask && this.useMask && this.trimOn ? 1 : 0, 0]);
  }
}
