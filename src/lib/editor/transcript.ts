// GalaxyCut — edição por transcrição (Fase 6): palavras das legendas
// (timestamps reais do Whisper) viram superfície de edição — clicar
// pula, apagar palavras corta o trecho de TODAS as faixas com ripple,
// corrigir palavra preserva o timestamp. Funções puras/testáveis.
import { cloneClip, sliceClip, type Clip, type Marker } from "./types";

export interface TranscriptWord {
  clipId: string;
  wordIndex: number;
  text: string;
  start: number; // absoluto na timeline
  end: number;
}

/** Todas as palavras das legendas, em ordem, com tempo absoluto. */
export function transcriptWords(clips: Clip[]): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  const caps = clips.filter((c) => c.isCaption && c.text?.words?.length)
    .slice().sort((a, b) => a.start - b.start);
  for (const c of caps) {
    c.text!.words!.forEach((w, i) => {
      out.push({ clipId: c.id, wordIndex: i, text: w.w, start: c.start + w.s, end: c.start + w.e });
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Corrige uma palavra mantendo s/e e reconstruindo o texto do clipe. */
export function correctWord(clips: Clip[], clipId: string, wordIndex: number, newText: string): Clip[] {
  return clips.map((c) => {
    if (c.id !== clipId || !c.text?.words?.[wordIndex]) return c;
    const words = c.text.words.map((w, i) => (i === wordIndex ? { ...w, w: newText } : w));
    return { ...c, text: { ...c.text, words, content: words.map((w) => w.w).join(" ") } };
  });
}

/**
 * Apaga o intervalo [from,to] de todas as faixas e puxa o resto pra
 * trás (ripple). Clipe que cruza o corte é fatiado (sliceClip reparte
 * keyframes/efeitos/palavras); marcadores depois do corte andam junto.
 */
export function deleteRangeRipple(
  clips: Clip[], markers: Marker[], from: number, to: number
): { clips: Clip[]; markers: Marker[] } {
  const dur = Math.max(0, to - from);
  if (dur <= 0.001) return { clips, markers };
  const out: Clip[] = [];
  for (const c of clips) {
    const end = c.start + c.duration;
    if (end <= from + 0.001) { out.push(c); continue; }
    if (c.start >= to - 0.001) { out.push(cloneClip(c, { start: c.start - dur })); continue; }
    // cruza o intervalo: pedaço antes e/ou depois
    if (c.start < from - 0.001) out.push(sliceClip(c, 0, from - c.start));
    if (end > to + 0.001) {
      const right = sliceClip(c, to - c.start, c.duration);
      out.push(cloneClip(right, { start: from }));
    }
  }
  const newMarkers = markers
    .filter((m) => m.time < from || m.time >= to)
    .map((m) => (m.time >= to ? { ...m, time: m.time - dur } : m));
  return { clips: out, markers: newMarkers };
}

/** SRT a partir dos clipes de legenda (espelho do buildVtt). */
export function buildSrt(clips: Clip[]): string {
  const caps = clips.filter((c) => c.isCaption && c.text?.content?.trim())
    .slice().sort((a, b) => a.start - b.start);
  const tc = (t: number) => {
    const ms = Math.max(0, Math.round(t * 1000));
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000), milli = ms % 1000;
    const pad = (v: number, n = 2) => String(v).padStart(n, "0");
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
  };
  return caps.map((c, i) => {
    const nextStart = caps[i + 1]?.start ?? Infinity;
    const end = Math.max(c.start + 0.1, Math.min(c.start + c.duration, nextStart));
    return `${i + 1}\n${tc(c.start)} --> ${tc(end)}\n${c.text!.content.replace(/<[^>]+>/g, "").trim()}\n`;
  }).join("\n");
}
