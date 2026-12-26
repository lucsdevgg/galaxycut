// GaláxiaCut — detector de trechos sem áudio (análise local de energia, 100% no navegador)
"use client";

import { decodeAudioOf } from "./wav";
import { isFreezeClip, relAtSource, type SpeedCurvePoint } from "./timeMap";

export interface SilenceSpan {
  start: number; // segundos NO ARQUIVO de origem
  end: number;
}

export interface SilenceOptions {
  /** janelas abaixo deste nível (dBFS) contam como silêncio. -45 = só quase zero · -30 = agressivo */
  thresholdDb: number;
  /** duração mínima de um trecho pra ser considerado cena sem som (s) */
  minDuration: number;
}

export const SENSITIVITY_PRESETS: { id: string; label: string; opts: SilenceOptions; hint: string }[] = [
  { id: "suave", label: "Só o mudo total", opts: { thresholdDb: -45, minDuration: 0.6 }, hint: "pega só silêncio quase absoluto" },
  { id: "normal", label: "Normal", opts: { thresholdDb: -37, minDuration: 0.45 }, hint: "ignora chiado de fundo, acha pausas de verdade" },
  { id: "agressivo", label: "Agressivo", opts: { thresholdDb: -28, minDuration: 0.3 }, hint: "pega até pausas curtas e fala baixinha" },
  // pedido do dono: "não cortou TODO o silêncio" — sobrou trecho com ruído de fundo
  { id: "tudo", label: "Tudo", opts: { thresholdDb: -22, minDuration: 0.25 }, hint: "corta até respiro e fundo com ruído" },
];

/**
 * Decodifica o áudio da mídia e devolve os trechos em que ninguém fala.
 * Roda local (WebAudio) — não usa IA, não pesa o PC, não sai do navegador.
 *
 * C-02: se a decodificação falhar, o AudioDecodeError SOBE pra UI avisar.
 * Antes o erro era engolido aqui (return []) e, pior, o decodificador
 * devolvia silêncio inventado — o detector marcava o arquivo inteiro como
 * silêncio e oferecia excluir a mídia toda. Falha de decodificação nunca
 * vira trecho sugerido pra apagar.
 *
 * `durationHint` = duração esperada da mídia (a captura de fallback roda
 * em tempo real e precisa saber quanto esperar).
 */
export async function detectSilence(
  blob: Blob,
  opts: SilenceOptions,
  durationHint?: number
): Promise<SilenceSpan[]> {
  const buf = await decodeAudioOf(blob, durationHint);
  const channels: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
  return analyzeSilence(channels, buf.sampleRate, opts);
}

/**
 * Núcleo puro do detector (testável sem WebAudio).
 * M-10: energia por CANAL (estéreo fora de fase não cancela na média mono
 * e não vira "silêncio"), histerese (entra em silêncio no limiar, sai só
 * 6dB acima) e padding de 60ms nas bordas pra não comer respiro nem o
 * ataque da primeira palavra nos presets agressivos.
 */
export function analyzeSilence(
  channels: Float32Array[],
  sr: number,
  opts: SilenceOptions
): SilenceSpan[] {
  const len = channels[0]?.length ?? 0;
  const win = Math.max(1, Math.round(sr * 0.03)); // janelas de 30ms
  const nWin = Math.floor(len / win);
  const silent: boolean[] = new Array(nWin);
  const th = Math.pow(10, opts.thresholdDb / 20); // dB → amplitude
  const floor = 0.0012; // quase zero absoluto (~-58dB)
  const enterTh = Math.max(th, floor);
  const exitTh = enterTh * 2; // histerese +6dB pra sair do silêncio
  let inSilence = false;
  for (let w = 0; w < nWin; w++) {
    let sum = 0;
    const from = w * win;
    const to = from + win;
    for (const ch of channels) {
      for (let i = from; i < to; i++) sum += ch[i] * ch[i];
    }
    const rms = Math.sqrt(sum / (win * Math.max(1, channels.length)));
    if (inSilence) {
      if (rms >= exitTh) inSilence = false;
    } else if (rms < enterTh) {
      inSilence = true;
    }
    silent[w] = inSilence;
  }
  const pad = 0.06;
  const spans: SilenceSpan[] = [];
  let s = -1;
  for (let w = 0; w <= nWin; w++) {
    const sil = w < nWin && silent[w];
    if (sil && s < 0) s = w;
    if (!sil && s >= 0) {
      const rawA = (s * win) / sr;
      const rawB = (w * win) / sr;
      if (rawB - rawA >= opts.minDuration) {
        const a = rawA > 0 ? rawA + pad : rawA;
        const b = rawB < len / sr - 0.001 ? rawB - pad : rawB;
        if (b - a >= Math.min(opts.minDuration, 0.1)) spans.push({ start: a, end: b });
      }
      s = -1;
    }
  }
  return spans;
}

/** Converte trechos (tempo do ARQUIVO) → tempo da TIMELINE dentro de um clipe. */
export function spansToTimeline(
  spans: SilenceSpan[],
  clip: {
    start: number;
    duration: number;
    inPoint: number;
    outPoint?: number;
    speed: number;
    speedCurve?: SpeedCurvePoint[];
    reversed?: boolean;
  }
): { a: number; b: number }[] {
  // Fase 1: freeze não consome fonte — nenhum trecho de silêncio mora nele
  if (isFreezeClip({ speed: clip.speed, inPoint: clip.inPoint, outPoint: clip.outPoint ?? clip.inPoint })) return [];
  const full = {
    inPoint: clip.inPoint,
    // clipe antigo sem outPoint: trecho = duration*speed (fórmula antiga)
    outPoint: clip.outPoint && clip.outPoint > clip.inPoint ? clip.outPoint : clip.inPoint + clip.duration * (clip.speed || 1),
    duration: clip.duration,
    speed: clip.speed,
    speedCurve: clip.speedCurve,
    reversed: clip.reversed,
  };
  const out: { a: number; b: number }[] = [];
  for (const sp of spans) {
    const a = Math.max(full.inPoint, sp.start);
    const b = Math.min(full.outPoint, sp.end);
    if (b <= a) continue;
    // mapa de tempo decide onde o trecho cai (curva estica/encolhe,
    // reverso inverte a ordem das pontas)
    const ra = relAtSource(full, a);
    const rb = relAtSource(full, b);
    const lo = Math.min(ra, rb);
    const hi = Math.max(ra, rb);
    // M-10: o limiar é no tempo da TIMELINE — trecho curto na fonte com
    // speed baixa é longo na tela e não pode sumir
    if (hi - lo < 0.08) continue;
    out.push({ a: clip.start + lo, b: clip.start + hi });
  }
  return out.sort((x, y) => x.a - y.a);
}
