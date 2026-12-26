import { describe, expect, it } from "vitest";
import { keyChroma, normalizeChroma, parseHexColor, DEFAULT_CHROMA } from "./chromaKey";
import { cloneClip, effectiveMask, makeClip, normalizeMask } from "./types";

const px = (r: number, g: number, b: number, a = 255) => new Uint8ClampedArray([r, g, b, a]);

describe("chroma key (Fase 2)", () => {
  it("cor exata some, cor distante fica", () => {
    const green = keyChroma(px(0, 177, 64), { ...DEFAULT_CHROMA, enabled: true });
    expect(green[3]).toBe(0);
    const skin = keyChroma(px(220, 170, 140), { ...DEFAULT_CHROMA, enabled: true });
    expect(skin[3]).toBe(255);
  });
  it("rampa de smoothness dá alfa parcial na borda", () => {
    const edge = keyChroma(px(40, 160, 70), { ...DEFAULT_CHROMA, enabled: true, tolerance: 0.1, smoothness: 0.6 });
    expect(edge[3]).toBeGreaterThan(0);
    expect(edge[3]).toBeLessThan(255);
  });
  it("alfa pré-existente é multiplicado, nunca ressuscitado", () => {
    const out = keyChroma(px(220, 170, 140, 100), { ...DEFAULT_CHROMA, enabled: true });
    expect(out[3]).toBe(100);
    const zero = keyChroma(px(0, 177, 64, 0), { ...DEFAULT_CHROMA, enabled: true });
    expect(zero[3]).toBe(0);
  });
  it("despill puxa o canal dominante na franja", () => {
    const out = keyChroma(px(60, 190, 80), { ...DEFAULT_CHROMA, enabled: true, tolerance: 0.05, smoothness: 0.8, spill: 1 });
    expect(out[1]).toBeLessThan(190);
  });
  it("normalize clampa e cor inválida cai no padrão", () => {
    const n = normalizeChroma({ enabled: true, color: "verde", tolerance: 9, smoothness: -1, spill: 2 });
    expect(n.color).toBe(DEFAULT_CHROMA.color);
    expect(n.tolerance).toBe(1);
    expect(n.smoothness).toBe(0);
    expect(parseHexColor("#00b140")).toEqual([0, 177, 64]);
    expect(parseHexColor("nope")).toBeNull();
  });
});

describe("máscara completa (Fase 2)", () => {
  it("legado maskShape sintetiza máscara centrada", () => {
    const m = effectiveMask({ maskShape: "circle" });
    expect(m?.shape).toBe("circle");
    expect(m?.x).toBe(0.5);
    expect(effectiveMask({ maskShape: "none" })).toBeNull();
    expect(effectiveMask({})).toBeNull();
  });
  it("mask novo manda sobre o legado e clampa faixas", () => {
    const m = effectiveMask({ maskShape: "circle", mask: normalizeMask({ shape: "diamond", feather: 9, width: 0 }) });
    expect(m?.shape).toBe("diamond");
    expect(m?.feather).toBe(0.5);
    expect(m?.width).toBe(0.05);
  });
  it("clone é profundo em mask/chromaKey", () => {
    const c = makeClip({ kind: "video", trackId: "V1", start: 0, duration: 2,
      mask: normalizeMask({ shape: "circle", feather: 0.1 }),
      chromaKey: { ...DEFAULT_CHROMA, enabled: true } });
    const copy = cloneClip(c);
    copy.mask!.feather = 0.4;
    copy.chromaKey!.tolerance = 0.9;
    expect(c.mask!.feather).toBe(0.1);
    expect(c.chromaKey!.tolerance).toBe(DEFAULT_CHROMA.tolerance);
  });
});
