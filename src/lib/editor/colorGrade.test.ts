import { describe, expect, it } from "vitest";
import { applyColorGrade, applyColorGradeFast, hasColorGrade, hslRangeWeight, parseCube, sampleLut, type ColorGrade } from "./colorGrade";

const px = (r: number, g: number, b: number, a = 255) => new Uint8ClampedArray([r, g, b, a]);
const identityCube = (size: number) => {
  let txt = `LUT_3D_SIZE ${size}\n`;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++)
    txt += `${r / (size - 1)} ${g / (size - 1)} ${b / (size - 1)}\n`;
  return txt;
};

describe("color grade (Fase 3)", () => {
  it("temperatura quente sobe R e desce B; fria o contrário", () => {
    const warm = applyColorGrade(px(128, 128, 128), { temperature: 100 });
    expect(warm[0]).toBeGreaterThan(128); expect(warm[2]).toBeLessThan(128);
    const cold = applyColorGrade(px(128, 128, 128), { temperature: -100 });
    expect(cold[0]).toBeLessThan(128); expect(cold[2]).toBeGreaterThan(128);
  });
  it("exposição +1EV dobra (com clamp) e alfa intacto", () => {
    const out = applyColorGrade(px(60, 60, 60, 90), { exposure: 1 });
    expect(out[0]).toBe(120); expect(out[3]).toBe(90);
  });
  it("HSL seletivo só mexe na faixa do matiz", () => {
    const red = applyColorGrade(px(200, 40, 40), { hsl: { red: { h: 0, s: -100, l: 0 } } });
    const green = applyColorGrade(px(40, 200, 40), { hsl: { red: { h: 0, s: -100, l: 0 } } });
    expect(Math.abs(red[0] - red[1])).toBeLessThan(160); // dessaturou o vermelho
    expect(green[1]).toBeGreaterThan(180); // verde quase intacto
    expect(hslRangeWeight("red", 0)).toBe(1);
    expect(hslRangeWeight("blue", 0)).toBe(0);
  });
  it("LUT identidade preserva a cor; parse rejeita inválida", () => {
    const lut = parseCube(identityCube(4), "id");
    const [r, g, b] = sampleLut(lut, 0.25, 0.5, 0.75);
    expect(r).toBeCloseTo(0.25, 2); expect(g).toBeCloseTo(0.5, 2); expect(b).toBeCloseTo(0.75, 2);
    expect(() => parseCube("nada aqui")).toThrow();
    expect(() => parseCube("LUT_3D_SIZE 4\n0 0 0\n")).toThrow();
  });
  it("LUT grande é downsampled pra 17 e intensidade mistura", () => {
    const lut = parseCube(identityCube(33), "big");
    expect(lut.size).toBe(17);
    const out = applyColorGrade(px(255, 0, 0), { lut: { name: "x", size: 2, data: [0,0,0, 0,0,0, 0,0,0, 0,0,0, 0,0,0, 0,0,0, 0,0,0, 0,0,0] }, lutIntensity: 0.5 });
    expect(out[0]).toBeGreaterThan(100); expect(out[0]).toBeLessThan(160);
  });
  it("caminho rápido: temp/tint/exposição EXATO; HSL/vibrance/LUT dentro da tolerância", () => {
    // grade de cores variadas (determinístico)
    const frame = () => {
      const a = new Uint8ClampedArray(64 * 64 * 4);
      let s = 999;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < a.length; i += 4) {
        a[i] = rnd() * 255; a[i + 1] = rnd() * 255; a[i + 2] = rnd() * 255; a[i + 3] = 255;
      }
      return a;
    };
    const maxDelta = (grade: ColorGrade) => {
      const exact = applyColorGrade(frame(), grade);
      const fast = applyColorGradeFast(frame(), grade);
      let d = 0;
      for (let i = 0; i < exact.length; i++) d = Math.max(d, Math.abs(exact[i] - fast[i]));
      return d;
    };
    // tabelas por canal: mesma conta pré-computada = delta zero
    expect(maxDelta({ temperature: 40, tint: -25, exposure: 0.5 })).toBe(0);
    expect(maxDelta({ temperature: -80, tint: 60, exposure: -1 })).toBe(0);
    // cache quantizado 32³: erro limitado (preview; export usa o exato)
    expect(maxDelta({ vibrance: 40, temperature: 15 })).toBeLessThanOrEqual(6);
    expect(maxDelta({ hsl: { red: { h: 15, s: 25, l: 5 }, blue: { h: -10, s: 30, l: 0 } } })).toBeLessThanOrEqual(6);
    const lut = parseCube(identityCube(17), "id17");
    expect(maxDelta({ lut, lutIntensity: 0.8, temperature: 10 })).toBeLessThanOrEqual(6);
  });
  it("hasColorGrade neutro é falso", () => {
    expect(hasColorGrade({})).toBe(false);
    expect(hasColorGrade({ temperature: 0, hsl: { red: { h: 0, s: 0, l: 0 } } })).toBe(false);
    expect(hasColorGrade({ vibrance: 10 })).toBe(true);
  });
});
