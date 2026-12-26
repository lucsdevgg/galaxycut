// GalaxyCut — estabilização (Fase 4): estimativa de deslocamento entre
// quadros por correlação de blocos (SAD em grade reduzida), trajetória
// acumulada suavizada por média móvel e correção = suavizada − acumulada.
// Funções puras/testáveis; a ação de UI amostra os quadros e grava os
// pontos no clipe, o render só interpola (preview=export).
export interface StabilizePoint { t: number; dx: number; dy: number } // dx/dy fração da largura/altura
export interface StabilizeData {
  points: StabilizePoint[];
  strength: number; // 0..1
  zoom: number; // 0..0.3 margem pra não mostrar borda
}

/** Deslocamento (px na grade) de `next` em relação a `prev` por SAD. */
export function estimateShift(
  prev: Uint8Array, next: Uint8Array, w: number, h: number, maxShift = 8
): { dx: number; dy: number; score: number } {
  let best = { dx: 0, dy: 0, score: Infinity };
  const margin = maxShift + 1;
  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      let sad = 0, n = 0;
      for (let y = margin; y < h - margin; y += 2) {
        for (let x = margin; x < w - margin; x += 2) {
          sad += Math.abs(prev[y * w + x] - next[(y + dy) * w + (x + dx)]);
          n++;
        }
      }
      const score = n ? sad / n : Infinity;
      if (score < best.score) best = { dx, dy, score };
    }
  }
  return best;
}

/**
 * Correções a partir dos deslocamentos entre quadros consecutivos
 * (frações). Trajetória acumulada é suavizada (janela ímpar) e a
 * correção puxa cada quadro pra trajetória suave, clampada.
 */
export function buildCorrections(
  shifts: { dx: number; dy: number }[],
  times: number[],
  window = 9,
  maxCorrection = 0.08
): StabilizePoint[] {
  const n = times.length;
  const cumX = [0], cumY = [0];
  for (let i = 0; i < shifts.length; i++) {
    cumX.push(cumX[i] + shifts[i].dx);
    cumY.push(cumY[i] + shifts[i].dy);
  }
  const half = Math.floor(window / 2);
  const smooth = (arr: number[], i: number) => {
    let sum = 0, count = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(arr.length - 1, i + half); j++) { sum += arr[j]; count++; }
    return sum / count;
  };
  const clamp = (v: number) => Math.max(-maxCorrection, Math.min(maxCorrection, v));
  return times.map((t, i) => ({
    t,
    dx: clamp(smooth(cumX, i) - cumX[i]),
    dy: clamp(smooth(cumY, i) - cumY[i]),
  })).slice(0, n);
}

/** Correção interpolada no tempo relativo t. */
export function sampleCorrection(data: StabilizeData, t: number): { dx: number; dy: number } {
  const pts = data.points;
  if (!pts.length) return { dx: 0, dy: 0 };
  const k = Math.max(0, Math.min(1, data.strength));
  if (t <= pts[0].t) return { dx: pts[0].dx * k, dy: pts[0].dy * k };
  const last = pts[pts.length - 1];
  if (t >= last.t) return { dx: last.dx * k, dy: last.dy * k };
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i].t) {
      const a = pts[i - 1], b = pts[i];
      const f = (t - a.t) / Math.max(0.0001, b.t - a.t);
      return { dx: (a.dx + (b.dx - a.dx) * f) * k, dy: (a.dy + (b.dy - a.dy) * f) * k };
    }
  }
  return { dx: last.dx * k, dy: last.dy * k };
}

/** Zoom de margem sugerido pela maior correção (não mostrar borda). */
export function suggestedZoom(points: StabilizePoint[]): number {
  const m = points.reduce((acc, p) => Math.max(acc, Math.abs(p.dx), Math.abs(p.dy)), 0);
  return Math.min(0.3, Math.round(m * 2.2 * 100) / 100);
}
