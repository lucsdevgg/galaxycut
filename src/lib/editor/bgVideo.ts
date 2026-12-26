// GalaxyCut — remover fundo IA do VÍDEO INTEIRO (Fase 2).
// A drawFrame é síncrona (preview=export), então inferência por quadro
// não entra no render: assamos (bake) o resultado numa mídia nova
// WebM VP9 com alfa (WebCodecs alpha:"keep" + muxer Mediabunny), que
// depois flui pelo preview/export sem tocar no motor. O clipe original
// ganha videoHidden (áudio continua), o recorte entra na faixa acima.
// Limites honestos: MODNet é pessoa/retrato; 1 thread WASM = lento em
// vídeo longo; teto de 1280px no lado maior e 30fps no bake.
"use client";

import { removeBackground } from "./bgRemove";
import { ChunkCollector, GalaxyMuxer } from "./muxer";
import { sourceTimeAt } from "./timeMap";
import type { Clip } from "./types";

export interface BgVideoOpts {
  fps?: number;
  maxSide?: number;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error("seek falhou")); };
    const cleanup = () => {
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", fail);
    };
    video.addEventListener("seeked", done);
    video.addEventListener("error", fail);
    video.currentTime = Math.max(0, t);
  });
}

/** Dimensões do bake: teto no lado maior, pares (VP9 exige). Pura/testável. */
export function bakeSize(sw: number, sh: number, maxSide = 1280): { w: number; h: number } {
  const k = Math.min(1, maxSide / Math.max(sw, sh, 1));
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return { w: even(sw * k), h: even(sh * k) };
}

export async function bakeBackgroundRemovedVideo(
  clip: Clip,
  sourceBlob: Blob,
  opts: BgVideoOpts = {}
): Promise<Blob> {
  const WC = window as unknown as {
    VideoEncoder?: typeof VideoEncoder;
    VideoFrame?: typeof VideoFrame;
  };
  if (!WC.VideoEncoder || !WC.VideoFrame) throw new Error("WebCodecs indisponível neste navegador");
  const fps = Math.max(1, Math.min(30, opts.fps ?? 30));
  const url = URL.createObjectURL(sourceBlob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("não consegui abrir o vídeo"));
    });
    const { w, h } = bakeSize(video.videoWidth, video.videoHeight, opts.maxSide ?? 1280);
    const config: VideoEncoderConfig = {
      codec: "vp09.00.10.08",
      width: w,
      height: h,
      bitrate: Math.round(w * h * fps * 0.12),
      framerate: fps,
      alpha: "keep",
    } as VideoEncoderConfig;
    const support = await WC.VideoEncoder.isConfigSupported(config);
    if (!support.supported) throw new Error("VP9 com alfa não suportado neste navegador");

    const collector = new ChunkCollector();
    const muxer = new GalaxyMuxer({
      format: "webm",
      videoCodec: "vp9",
      frameRate: fps,
      audioCodec: null,
      onData: collector.onData,
    });
    let encodeError: unknown = null;
    const encoder = new WC.VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encodeError = e; },
    });
    encoder.configure(config);
    await muxer.start();

    const frameCanvas = document.createElement("canvas");
    frameCanvas.width = w; frameCanvas.height = h;
    const fctx = frameCanvas.getContext("2d");
    if (!fctx) throw new Error("canvas indisponível");

    const total = Math.max(1, Math.round(clip.duration * fps));
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new Error("cancelado");
      if (encodeError) throw encodeError instanceof Error ? encodeError : new Error(String(encodeError));
      const rel = i / fps;
      await seekTo(video, sourceTimeAt(clip, rel));
      fctx.clearRect(0, 0, w, h);
      fctx.drawImage(video, 0, 0, w, h);
      const frameBlob = await new Promise<Blob | null>((r) => frameCanvas.toBlob(r, "image/png"));
      if (!frameBlob) throw new Error("não consegui capturar o quadro");
      const cutBlob = await removeBackground(frameBlob);
      const bmp = await createImageBitmap(cutBlob);
      fctx.clearRect(0, 0, w, h);
      fctx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      const frame = new WC.VideoFrame(frameCanvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
        alpha: "keep",
      } as VideoFrameInit);
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      // backpressure: não empilha quadros na fila do encoder (memória
      // de GPU/CPU no aparelho fraco) — espera drenar abaixo do teto
      let guard = 0;
      while (encoder.encodeQueueSize > 4 && guard++ < 20000) {
        if (opts.signal?.aborted) throw new Error("cancelado");
        if (encodeError) throw encodeError instanceof Error ? encodeError : new Error(String(encodeError));
        await new Promise((r) => setTimeout(r, 12));
      }
      opts.onProgress?.((i + 1) / total);
      // respiro pra UI não congelar no notebook fraco
      if (i % 5 === 4) await new Promise((r) => setTimeout(r, 0));
    }
    await encoder.flush();
    encoder.close();
    await muxer.finalize();
    return collector.toBlob("video/webm");
  } finally {
    video.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}
