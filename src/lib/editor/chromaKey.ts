// GalaxyCut — chroma key puro (Fase 2): distância de cor em espaço
// normalizado + rampa tolerance→tolerance+smoothness + despill.
// Função pura sobre RGBA: é o oráculo testável do estágio de pixel do
// render (preview e export compartilham a mesma drawFrame).
export interface ChromaKeyParams {
  enabled: boolean;
  color: string; // #rrggbb
  tolerance: number; // 0..1
  smoothness: number; // 0..1
  spill: number; // 0..1
}

export const DEFAULT_CHROMA: ChromaKeyParams = {
  enabled: false,
  color: "#00b140",
  tolerance: 0.35,
  smoothness: 0.25,
  spill: 0.5,
};

export function parseHexColor(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

export function normalizeChroma(c?: Partial<ChromaKeyParams> | null): ChromaKeyParams {
  return {
    enabled: !!c?.enabled,
    color: parseHexColor(c?.color ?? "") ? (c!.color as string) : DEFAULT_CHROMA.color,
    tolerance: clamp01(c?.tolerance ?? DEFAULT_CHROMA.tolerance),
    smoothness: clamp01(c?.smoothness ?? DEFAULT_CHROMA.smoothness),
    spill: clamp01(c?.spill ?? DEFAULT_CHROMA.spill),
  };
}

/**
 * Aplica o chroma sobre RGBA in-place (e devolve o mesmo array).
 * Alfa pré-existente é multiplicado, nunca ressuscitado.
 */
export function keyChroma(rgba: Uint8ClampedArray, params: ChromaKeyParams): Uint8ClampedArray {
  const key = parseHexColor(params.color) ?? [0, 177, 64];
  // distância em unidades 0..255 (equivale à normalizada ×255): compara
  // o QUADRADO fora da banda de transição — sqrt só pra quem está na
  // rampa. Resultado idêntico, sem alocação por pixel no despill.
  const tol = clamp01(params.tolerance) * 0.75 * 255;
  const soft = Math.max(0.001, clamp01(params.smoothness) * 0.75) * 255;
  const tol2 = tol * tol;
  const outer = tol + soft;
  const outer2 = outer * outer;
  const spillAmt = clamp01(params.spill);
  // canal dominante da cor-chave (pro despill)
  const dom = key[0] >= key[1] && key[0] >= key[2] ? 0 : key[1] >= key[2] ? 1 : 2;
  const kr = key[0], kg = key[1], kb = key[2];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a0 = rgba[i + 3];
    if (a0 === 0) continue;
    const dr = rgba[i] - kr;
    const dg = rgba[i + 1] - kg;
    const db = rgba[i + 2] - kb;
    const dist2 = dr * dr + dg * dg + db * db;
    let keep: number;
    if (dist2 <= tol2) keep = 0;
    else if (dist2 >= outer2) keep = 1;
    else keep = (Math.sqrt(dist2) - tol) / soft;
    rgba[i + 3] = Math.round(a0 * keep);
    // despill: puxa o canal dominante pra média dos outros dois,
    // proporcional ao quanto o pixel foi recortado (borda/franja)
    if (spillAmt > 0 && keep < 1) {
      const avg = dom === 0
        ? (rgba[i + 1] + rgba[i + 2]) / 2
        : dom === 1
          ? (rgba[i] + rgba[i + 2]) / 2
          : (rgba[i] + rgba[i + 1]) / 2;
      const excess = rgba[i + dom] - avg;
      if (excess > 0) rgba[i + dom] = Math.round(rgba[i + dom] - excess * spillAmt * (1 - keep));
    }
  }
  return rgba;
}
