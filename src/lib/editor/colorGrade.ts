// GalaxyCut — cor profissional por pixel (Fase 3): temperatura/tint,
// exposição, vibrance, HSL seletivo por faixa e LUT .cube (trilinear).
// Funções puras sobre RGBA — oráculo testável do estágio de pixel do
// render compartilhado preview/export.
export type HslRange = "red" | "orange" | "yellow" | "green" | "aqua" | "blue" | "purple" | "magenta";
export const HSL_RANGES: HslRange[] = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"];
const RANGE_CENTER: Record<HslRange, number> = {
  red: 0, orange: 30, yellow: 60, green: 120, aqua: 180, blue: 240, purple: 275, magenta: 320,
};

export interface HslAdjust { h: number; s: number; l: number } // -100..100
export interface LutData { name: string; size: number; data: number[] } // size^3 * 3, 0..1
export interface ColorGrade {
  temperature?: number; // -100..100 (negativo frio, positivo quente)
  tint?: number; // -100..100 (negativo verde, positivo magenta)
  exposure?: number; // -2..2 EV
  vibrance?: number; // -100..100
  hsl?: Partial<Record<HslRange, HslAdjust>>;
  lut?: LutData;
  lutIntensity?: number; // 0..1
}

export function hasColorGrade(c: ColorGrade): boolean {
  if (c.temperature || c.tint || c.exposure || c.vibrance) return true;
  if (c.lut && (c.lutIntensity ?? 1) > 0) return true;
  if (c.hsl && Object.values(c.hsl).some((a) => a && (a.h || a.s || a.l))) return true;
  return false;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [h, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const seg = Math.floor(h / 60) % 6;
  const rgb: [number, number, number][] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]];
  const [r, g, b] = rgb[seg];
  return [r + m, g + m, b + m];
}

/** Peso suave da faixa HSL pra um matiz (0..1, cai com a distância). */
export function hslRangeWeight(range: HslRange, hue: number): number {
  let d = Math.abs(hue - RANGE_CENTER[range]) % 360;
  if (d > 180) d = 360 - d;
  return clamp(1 - d / 60, 0, 1);
}

/** Parse .cube (LUT_3D_SIZE + linhas RGB). Downsample pra no máx. 17³
 *  pro snapshot do projeto não explodir. Lança em arquivo inválido. */
export function parseCube(text: string, name = "LUT"): LutData {
  let size = 0;
  const values: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const up = line.toUpperCase();
    if (up.startsWith("LUT_3D_SIZE")) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (up.startsWith("TITLE") || up.startsWith("DOMAIN") || up.startsWith("LUT_1D")) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) values.push(parts[0], parts[1], parts[2]);
  }
  if (!size || size < 2 || size > 64) throw new Error("LUT_3D_SIZE inválido");
  if (values.length < size * size * size * 3) throw new Error("LUT incompleta");
  const src = values.slice(0, size * size * size * 3);
  const target = Math.min(size, 17);
  if (target === size) return { name, size, data: src.map((v) => Math.round(clamp(v, 0, 1) * 1000) / 1000) };
  const out: number[] = [];
  const at = (r: number, g: number, b: number, ch: number) =>
    src[((b * size + g) * size + r) * 3 + ch];
  for (let b = 0; b < target; b++) for (let g = 0; g < target; g++) for (let r = 0; r < target; r++) {
    const sr = Math.round((r / (target - 1)) * (size - 1));
    const sg = Math.round((g / (target - 1)) * (size - 1));
    const sb = Math.round((b / (target - 1)) * (size - 1));
    for (let ch = 0; ch < 3; ch++) out.push(Math.round(clamp(at(sr, sg, sb, ch), 0, 1) * 1000) / 1000);
  }
  return { name, size: target, data: out };
}

/** Amostra trilinear da LUT. r/g/b 0..1 → [r,g,b] 0..1. */
export function sampleLut(lut: LutData, r: number, g: number, b: number): [number, number, number] {
  const n = lut.size;
  const pos = (v: number) => clamp(v, 0, 1) * (n - 1);
  const x = pos(r), y = pos(g), z = pos(b);
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const x1 = Math.min(n - 1, x0 + 1), y1 = Math.min(n - 1, y0 + 1), z1 = Math.min(n - 1, z0 + 1);
  const fx = x - x0, fy = y - y0, fz = z - z0;
  const at = (xx: number, yy: number, zz: number, ch: number) => lut.data[((zz * n + yy) * n + xx) * 3 + ch] ?? 0;
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c00 = at(x0, y0, z0, ch) * (1 - fx) + at(x1, y0, z0, ch) * fx;
    const c10 = at(x0, y1, z0, ch) * (1 - fx) + at(x1, y1, z0, ch) * fx;
    const c01 = at(x0, y0, z1, ch) * (1 - fx) + at(x1, y0, z1, ch) * fx;
    const c11 = at(x0, y1, z1, ch) * (1 - fx) + at(x1, y1, z1, ch) * fx;
    out[ch] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
  }
  return out;
}

/** Aplica o grade inteiro sobre RGBA in-place. Alfa intacto. */
export function applyColorGrade(rgba: Uint8ClampedArray, grade: ColorGrade): Uint8ClampedArray {
  const temp = clamp(grade.temperature ?? 0, -100, 100) / 100;
  const tint = clamp(grade.tint ?? 0, -100, 100) / 100;
  const expMul = Math.pow(2, clamp(grade.exposure ?? 0, -2, 2));
  const vib = clamp(grade.vibrance ?? 0, -100, 100) / 100;
  const lut = grade.lut && grade.lut.data.length >= grade.lut.size ** 3 * 3 ? grade.lut : null;
  const lutK = clamp(grade.lutIntensity ?? 1, 0, 1);
  const hslEntries = grade.hsl
    ? (Object.entries(grade.hsl) as [HslRange, HslAdjust][]).filter(([, a]) => a && (a.h || a.s || a.l))
    : [];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    let r = rgba[i] / 255, g = rgba[i + 1] / 255, b = rgba[i + 2] / 255;
    // exposição + temperatura/tint (ganhos por canal)
    r *= expMul * (1 + temp * 0.18);
    g *= expMul * (1 - Math.abs(temp) * 0.04 - tint * 0.12);
    b *= expMul * (1 - temp * 0.18);
    r *= 1 + tint * 0.08; b *= 1 + tint * 0.08;
    // vibrance: satura mais onde já é pouco saturado
    if (vib !== 0 || hslEntries.length) {
      let [h, s, l] = rgbToHsl(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1));
      if (vib !== 0) s = clamp(s + vib * (1 - s) * 0.6, 0, 1);
      for (const [range, adj] of hslEntries) {
        const w = hslRangeWeight(range, h) * clamp(s * 2, 0, 1);
        if (w <= 0) continue;
        h += (adj.h / 100) * 30 * w;
        s = clamp(s + (adj.s / 100) * 0.5 * w, 0, 1);
        l = clamp(l + (adj.l / 100) * 0.25 * w, 0, 1);
      }
      [r, g, b] = hslToRgb(h, s, l);
    }
    if (lut && lutK > 0) {
      const [lr, lg, lb] = sampleLut(lut, r, g, b);
      r += (lr - r) * lutK; g += (lg - g) * lutK; b += (lb - b) * lutK;
    }
    rgba[i] = Math.round(clamp(r, 0, 1) * 255);
    rgba[i + 1] = Math.round(clamp(g, 0, 1) * 255);
    rgba[i + 2] = Math.round(clamp(b, 0, 1) * 255);
  }
  return rgba;
}
