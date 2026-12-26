import { describe, expect, it } from "vitest";
import { buildCorrections, estimateShift, sampleCorrection, suggestedZoom } from "./stabilize";
import { evaluateClipState, makeClip } from "./types";

function frame(w: number, h: number, ox: number, oy: number): Uint8Array {
  const f = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    f[y * w + x] = ((x + ox) * 7 + (y + oy) * 13) % 251;
  return f;
}

describe("estabilização (Fase 4)", () => {
  it("estimateShift acha o deslocamento entre quadros", () => {
    const a = frame(64, 48, 0, 0);
    const b = frame(64, 48, 3, -2); // conteúdo andou -3,+2 na tela
    const sh = estimateShift(a, b, 64, 48, 8);
    expect(sh.dx).toBe(-3);
    expect(sh.dy).toBe(2);
  });
  it("correção suaviza tremor alternado e clampa", () => {
    const shifts = Array.from({ length: 20 }, (_, i) => ({ dx: i % 2 ? -0.02 : 0.02, dy: 0 }));
    const times = Array.from({ length: 21 }, (_, i) => i / 10);
    const pts = buildCorrections(shifts, times, 9);
    expect(pts).toHaveLength(21);
    expect(Math.max(...pts.map((p) => Math.abs(p.dx)))).toBeLessThanOrEqual(0.08);
    expect(suggestedZoom(pts)).toBeGreaterThan(0);
  });
  it("sampleCorrection interpola e aplica força", () => {
    const data = { points: [{ t: 0, dx: 0, dy: 0 }, { t: 1, dx: 0.04, dy: -0.02 }], strength: 0.5, zoom: 0.05 };
    const mid = sampleCorrection(data, 0.5);
    expect(mid.dx).toBeCloseTo(0.01);
    expect(mid.dy).toBeCloseTo(-0.005);
  });
  it("evaluateClipState aplica correção + zoom", () => {
    const c = makeClip({ kind: "video", trackId: "V1", start: 0, duration: 2,
      stabilize: { points: [{ t: 0, dx: 0.02, dy: 0 }, { t: 2, dx: 0.02, dy: 0 }], strength: 1, zoom: 0.1 } });
    const st = evaluateClipState(c, 1);
    expect(st.extraDx).toBeCloseTo(0.04);
    expect(st.extraScale).toBeCloseTo(1.1);
  });
});
