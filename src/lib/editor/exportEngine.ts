// GalaxyCut — motor de exportação OFFLINE (quadro a quadro, mais rápido que
// tempo real). Substituiu a gravação em tempo real (MediaRecorder) do v6:
//  - 30s de vídeo NÃO leva mais 30s: o app renderiza cada quadro no canvas e
//    codifica com a GPU/plataforma (WebCodecs) na velocidade que o PC aguentar;
//  - NADA de "mídia não carregada" queimado no vídeo final: cada quadro só é
//    codificado DEPOIS do seek do vídeo terminar de verdade;
//  - a proporção do projeto é respeitada em QUALQUER resolução de saída
//    (o espaço do projeto é escalado pro canvas de exportação);
//  - dá pra cancelar, mostra quadro atual + tempo estimado e não trava a UI
//    (cede o fôlego pro navegador entre lotes de quadros).
// Fallback: se o navegador não tiver WebCodecs (raro — Chrome 94+/Electron
// têm), o Exporter cai no caminho antigo de tempo real.
"use client";

import { ChunkCollector, GalaxyMuxer, type MuxerAudioCodec, type MuxerVideoCodec } from "./muxer";
export { ChunkCollector } from "./muxer";
import type { WebCodecsHost } from "./webcodecs";
import { useProject, computeEffectiveDuration } from "./store";
import { registry } from "./media";
import { drawFrame } from "./render";
import { flattenClips } from "./compound";
import { Clip, clipEnd, DEFAULT_AUDIO_FILTERS, obsParamsFor, volumeAt, fadeEnvelope } from "./types";
import type { AudioFilterConfig } from "./types";
import { buildVoiceChain, ensureVoicePitch } from "./voiceFx";
import { createGateNode, ensureGateModule } from "./gateWorklet";
import { hasSpeedCurve, isFreezeClip, rateAutomationKnots, sourceLength, sourceTimeAt } from "./timeMap";

export interface OfflineProgressInfo {
  stage: "prepare" | "render" | "finish";
  frame?: number;
  frames?: number;
  etaSec?: number;
  speed?: number; // × tempo real (1 = mesma velocidade de assistir)
}

export interface OfflineOptions {
  shortSide: number;
  fps: number;
  bitrate: number;
  format: "mp4" | "webm9" | "webm8";
  includeAudio?: boolean;
  duration?: number;
  onProgress: (p: number, info?: OfflineProgressInfo) => void;
  /** objeto vivo: setar cancelled=true aborta o render o quanto antes */
  cancel?: { cancelled: boolean };
  /** avisos honestos (bypass de efeito, codec reserva) — UI mostra toast */
  onWarn?: (code: string) => void;
}

export interface OfflineResult {
  blob: Blob;
  ext: string;
  mime: string;
  /** vídeo saiu sem faixa de áudio (codificador de áudio indisponível) */
  noAudio?: boolean;
}


const WC = (typeof window !== "undefined" ? window : {}) as unknown as WebCodecsHost;

/** WebCodecs existe neste navegador? */
export function offlineSupported(): boolean {
  return !!(WC.VideoEncoder && WC.VideoFrame && typeof WC.VideoEncoder === "function");
}

// ---------- dimensões de saída (mesma regra do exporter: qualidade = menor lado) ----------

export function offlineOutputSize(project: { width: number; height: number }, shortSide: number) {
  const aspect = project.width / project.height;
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2); // M-08: lado ímpar quebra H.264
  let W: number;
  let H: number;
  if (aspect >= 1) {
    H = even(shortSide);
    W = even(H * aspect);
  } else {
    W = even(shortSide);
    H = even(W / aspect);
  }
  return { W, H };
}

// ---------- codecs: escada de candidatos (o primeiro suportado vence) ----------

interface VideoCodecPick {
  webcodecs: string; // string pro VideoEncoder
  muxer: string; // codec pro muxer ("avc" | "vp9" | "vp8")
}

/** M-08: nível H.264 por macroblocos E taxa (MB/s) — 1080p60 e
 *  2160×3840@60 pedem nível maior que o mesmo quadro a 30fps; nível
 *  curto fazia o codec recusar e cair pra VP9-em-MP4/tempo real calado. */
export function h264Level(W: number, H: number, fps = 30): string {
  const mbs = Math.ceil(W / 16) * Math.ceil(H / 16);
  const rate = mbs * fps;
  // [nível, maxMBs por quadro, maxMBs por segundo]
  const levels: [string, number, number][] = [
    ["avc1.64001f", 3600, 108000], // 3.1
    ["avc1.640028", 8192, 245760], // 4.0
    ["avc1.64002a", 8704, 522240], // 4.2
    ["avc1.640032", 22080, 589824], // 5.0
    ["avc1.640033", 36864, 983040], // 5.1
    ["avc1.640034", 36864, 2073600], // 5.2
  ];
  for (const [codec, maxMbs, maxRate] of levels) {
    if (mbs <= maxMbs && rate <= maxRate) return codec;
  }
  return "avc1.640034";
}

function videoCodecCandidates(format: OfflineOptions["format"], W: number, H: number, fps = 30): VideoCodecPick[] {
  if (format === "mp4") {
    const l = h264Level(W, H, fps);
    return [
      { webcodecs: l, muxer: "avc" },
      { webcodecs: l.replace("6400", "4d00"), muxer: "avc" }, // Main
      { webcodecs: "avc1.420028", muxer: "avc" }, // Baseline
      { webcodecs: "avc1.42001f", muxer: "avc" }, // Baseline 3.1
      { webcodecs: "vp09.00.10.08", muxer: "vp9" }, // último recurso: VP9 dentro de MP4
    ];
  }
  if (format === "webm9") return [{ webcodecs: "vp09.00.10.08", muxer: "vp9" }];
  return [{ webcodecs: "vp8", muxer: "vp8" }];
}

async function pickVideoCodec(format: OfflineOptions["format"], W: number, H: number, fps: number, bitrate: number): Promise<VideoCodecPick | null> {
  for (const cand of videoCodecCandidates(format, W, H, fps)) {
    try {
      const base = { codec: cand.webcodecs, width: W, height: H, bitrate, framerate: fps };
      // sonda JÁ com prefer-hardware (a config real também usa): sem isso
      // o navegador podia aprovar no software e codificar lento no celular
      let support = await WC.VideoEncoder.isConfigSupported({
        ...base,
        hardwareAcceleration: "prefer-hardware",
      } as VideoEncoderConfig);
      if (!support?.supported) {
        // aparelho sem encoder de hardware: não perde o export offline,
        // só cai pro software (preferência, não exigência)
        support = await WC.VideoEncoder.isConfigSupported(base);
      }
      if (support?.supported) return cand;
    } catch {
      /* tenta o próximo */
    }
  }
  return null;
}

// ---------- mix de áudio offline (determinístico, sem tempo real) ----------

/** Mistura TODOS os clipes com som numa OfflineAudioContext e devolve o buffer. */
export async function renderAudioMix(duration: number, onProgress?: (p: number) => void, onWarn?: (code: "pitch-bypass" | "gate-bypass") => void): Promise<AudioBuffer | null> {
  const { tracks } = useProject.getState();
  const clips = flattenClips(useProject.getState().clips);
  const withSound = clips.filter((c) => c.kind === "video" || c.kind === "audio");
  const audible = withSound.filter((c) => {
    const track = tracks.find((t) => t.id === c.trackId);
    // Fase 1: reverso e freeze são mudos na v1 — mesma regra do preview
    return !c.muted && !track?.muted && (c.volume ?? 1) > 0.001 && !c.reversed && !isFreezeClip(c);
  });
  if (!audible.length) return null;

  const AC: typeof AudioContext = window.AudioContext;
  const probe = new AC();
  const OAC: typeof OfflineAudioContext = window.OfflineAudioContext;
  const off = new OAC(2, Math.max(1, Math.ceil(duration * 48000)), 48000);
  // v9.4: carrega o worklet de pitch no contexto offline ANTES de montar as
  // vias — sem isso os efeitos de altura (aguda/grave/personagens) exportariam
  // em bypass (sem pitch) sem ninguém perceber.
  const pitchOk = await ensureVoicePitch(off).catch(() => false);
  // M-10: bypass nunca calado — quem chama avisa o usuário
  if (!pitchOk && audible.some((c) => c.voiceFx)) onWarn?.("pitch-bypass");
  // v9.4.3: o portão de ruído também é worklet — carrega no contexto offline
  // ANTES de montar as vias, senão a exportação sai sem portão (bypass).
  const gateOk = await ensureGateModule(off).catch(() => false);
  if (!gateOk && audible.some((c) => c.audioFilters?.enabled && c.audioFilters.noiseGateEnabled)) onWarn?.("gate-bypass");
  const decoded = new Map<string, AudioBuffer | null>();

  const uniqueIds = [...new Set(audible.map((c) => c.mediaId).filter(Boolean))] as string[];
  let done = 0;
  for (const mediaId of uniqueIds) {
    const blob = registry.getBlob(mediaId);
    if (!blob) {
      decoded.set(mediaId, null);
      continue;
    }
    try {
      const arr = await blob.slice(0).arrayBuffer();
      const buf = await probe.decodeAudioData(arr);
      decoded.set(mediaId, buf);
    } catch {
      // Fallback: se for vídeo e decodeAudioData direto falhar em containers complexos, tenta extrair via elemento de mídia
      try {
        const url = registry.getUrl(mediaId);
        if (url) {
          const resp = await fetch(url);
          const buf = await probe.decodeAudioData(await resp.arrayBuffer());
          decoded.set(mediaId, buf);
        } else {
          decoded.set(mediaId, null);
        }
      } catch {
        decoded.set(mediaId, null);
      }
    }
    done++;
    onProgress?.(done / uniqueIds.length);
  }
  void probe.close();

  for (const c of audible) {
    const buf = c.mediaId ? decoded.get(c.mediaId) : null;
    if (!buf) continue;
    const src = off.createBufferSource();
    src.buffer = buf;
    const speed = Math.max(0.0625, Math.min(16, c.speed || 1));
    if (hasSpeedCurve(c)) {
      // Fase 1: rampa de velocidade no áudio — nós adaptativos com taxa
      // corrigida pela integral (rateAutomationKnots): amostrar a taxa
      // verdadeira em rampa linear consumia a fonte cedo demais em curva
      // íngreme e o áudio terminava até ~128ms antes do fim do clipe.
      const knots = rateAutomationKnots(c);
      const t0 = Math.max(0, c.start);
      src.playbackRate.setValueAtTime(Math.max(0.0625, knots[0].rate), t0);
      for (const knot of knots.slice(1)) {
        src.playbackRate.linearRampToValueAtTime(Math.max(0.0625, knot.rate), t0 + knot.rel);
      }
    } else {
      src.playbackRate.value = speed;
    }
    const gain = off.createGain();
    const g0 = Math.max(0.0001, c.volume ?? 1);
    const start = Math.max(0, c.start);
    const end = clipEnd(c);
    // M-08: fadeIn+fadeOut maior que o clipe escala proporcional — o
    // fadeOut não sobrescreve o fadeIn no meio do caminho
    const fadeTotal = c.fadeIn + c.fadeOut;
    const fadeScale = fadeTotal > c.duration && fadeTotal > 0 ? c.duration / fadeTotal : 1;
    const fi = c.fadeIn * fadeScale;
    const fo = c.fadeOut * fadeScale;
    if (c.volumeEnvelope?.length || c.duckUnderVoice) {
      const voice = audible.filter((o) => o.id !== c.id && !o.duckUnderVoice);
      for (let tt = start; tt <= end; tt += 0.1) {
        const duck = c.duckUnderVoice && voice.some((o) => o.start <= tt && clipEnd(o) > tt) ? 0.25 : 1;
        const v = Math.max(0.0001, volumeAt(c, tt) * fadeEnvelope(c, tt) * duck);
        if (tt === start) gain.gain.setValueAtTime(v, tt); else gain.gain.linearRampToValueAtTime(v, tt);
      }
    } else {
      gain.gain.setValueAtTime(fi > 0 ? 0.0001 : g0, start);
      if (fi > 0) gain.gain.linearRampToValueAtTime(g0, start + fi);
      if (fo > 0) {
        gain.gain.setValueAtTime(g0, Math.max(start + fi, end - fo));
        gain.gain.linearRampToValueAtTime(0.0001, end);
      }
    }

    // v9.4: cadeia OBS também no mix offline — antes "Melhorar áudio" e os
    // filtros de compressor/limitador só existiam na prévia (a exportação
    // saía seca). Agora prévia = exportação de verdade.
    const filters: AudioFilterConfig | undefined =
      c.audioFilters && c.audioFilters.enabled
        ? c.audioFilters
        : c.enhance
          ? { ...DEFAULT_AUDIO_FILTERS, enabled: true }
          : undefined;

    if (c.voiceFx) {
      // efeito de voz: o MESMO grafo do preview, agora no mix offline
      // (paridade preview=exportação por construção). only= monta só a via
      // necessária — 30 vias por clipe seria peso à toa.
      const lane = buildVoiceChain(off, { only: c.voiceFx });
      lane.setFx(c.voiceFx, 0, c.voiceFxParams ?? { intensity: 1, pitch: 0 });
      src.connect(gain);
      let tail: AudioNode = lane.output;
      if (filters) {
        tail = buildObsChain(off, filters);
        lane.output.connect(tail);
      }
      gain.connect(lane.input);
      tail.connect(off.destination);
    } else if (filters) {
      const obs = buildObsChain(off, filters);
      src.connect(gain);
      gain.connect(obs);
      obs.connect(off.destination);
    } else {
      src.connect(gain).connect(off.destination);
    }
    const offsetInBuf = Math.max(0, Math.min(buf.duration - 0.01, c.inPoint || 0));
    const durInBuf = Math.max(0.01, Math.min(buf.duration - offsetInBuf, hasSpeedCurve(c) ? sourceLength(c) : c.duration * speed));
    src.start(start, offsetInBuf, durInBuf);
  }
  return off.startRendering();
}

/** cadeia OBS offline (gate → highpass → compressor → limitador → makeup),
 *  igual à do preview em audio.ts — usada no mix de exportação */
function buildObsChain(ctx: BaseAudioContext, f: AudioFilterConfig): AudioNode {
  // M-10: parâmetros da fonte única (obsParamsFor) — prévia = exportação
  const p = obsParamsFor(f, false);
  const gateIn = ctx.createGain();
  const gateOut = ctx.createGain();
  const gateNode = createGateNode(ctx);
  if (gateNode) {
    gateNode.parameters.get("enabled")!.value = p.gateOn ? 1 : 0;
    gateNode.parameters.get("threshold")!.value = p.gateThreshold;
    gateIn.connect(gateNode);
    gateNode.connect(gateOut);
  } else {
    gateIn.connect(gateOut); // bypass avisado em renderAudioMix
  }
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = p.hpFreq;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = p.compThreshold;
  comp.ratio.value = p.compRatio;
  comp.attack.value = p.compAttack;
  comp.release.value = p.compRelease;
  comp.knee.value = p.compKnee;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = p.limiterThreshold;
  limiter.ratio.value = p.limiterRatio;
  limiter.attack.value = 0.002;
  limiter.release.value = p.limiterRelease;
  limiter.knee.value = 0;
  const makeup = ctx.createGain();
  makeup.gain.value = p.makeup;
  const out = ctx.createGain();
  if (f.gainDb) out.gain.value = Math.pow(10, f.gainDb / 20);
  gateOut.connect(hp);
  hp.connect(comp).connect(limiter).connect(makeup).connect(out);
  return out;
}

// ---------- pool de elementos DEDICADOS à exportação ----------

/** Elemento de mídia do pool, marcado com a origem (`__gcMedia`) para devolução ao pool certo. */
type ExportEl = (HTMLVideoElement | HTMLImageElement) & { __gcMedia?: string };

interface ElPool {
  free: ExportEl[];
  all: ExportEl[];
}

function makeExportEl(kind: string, mediaId: string): ExportEl | null {
  const url = registry.getUrl(mediaId);
  if (!url) return null;
  if (kind === "image") {
    const img = new Image();
    img.src = url;
    return img;
  }
  const v = document.createElement("video");
  v.src = url;
  v.preload = "auto";
  v.muted = true; // o som vem do mix offline — export não toca nada
  v.playsInline = true;
  void v.load();
  return v;
}

function elementReady(el: ExportEl): boolean {
  if (el instanceof HTMLImageElement) return el.complete && el.naturalWidth > 0;
  return el.readyState >= 2 && el.videoWidth > 0;
}

function waitForElement(el: ExportEl, timeoutMs: number): Promise<void> {
  if (elementReady(el)) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      el.removeEventListener("loadeddata", fin);
      el.removeEventListener("error", fin);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(fin, timeoutMs);
    if (el instanceof HTMLImageElement) {
      el.addEventListener("load", fin, { once: true });
      el.addEventListener("error", fin, { once: true });
    } else {
      el.addEventListener("loadeddata", fin, { once: true });
      el.addEventListener("error", fin, { once: true });
    }
  });
}

/** Põe o vídeo EXATAMENTE no tempo pedido (espera o seeked de verdade). */
function seekVideo(v: HTMLVideoElement, time: number): Promise<void> {
  const target = Math.max(0, Math.min((v.duration || time) - 0.001, time));
  if (Math.abs(v.currentTime - target) < 0.002 && v.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      v.removeEventListener("seeked", fin);
      clearTimeout(timer);
      resolve();
    };
    // teto de segurança: PC fraco não pode travar a exportação inteira num seek
    const timer = setTimeout(fin, 4000);
    v.addEventListener("seeked", fin, { once: true });
    try {
      v.currentTime = target;
    } catch {
      fin();
    }
  });
}

// ---------- o motor ----------

export async function exportOffline(opts: OfflineOptions): Promise<OfflineResult> {
  if (!offlineSupported()) throw new Error("WebCodecs indisponível");
  const { project, tracks } = useProject.getState();
  const clips = flattenClips(useProject.getState().clips);
  const effectiveDur = computeEffectiveDuration(clips, tracks);
  const duration = opts.duration && opts.duration > 0 ? opts.duration : effectiveDur;
  if (duration <= 0) throw new Error("Timeline vazia — adicione mídia antes de exportar.");

  const cancelled = () => !!opts.cancel?.cancelled;
  const throwIfCancelled = () => {
    if (cancelled()) throw new Error("exportação cancelada");
  };

  const { W, H } = offlineOutputSize(project, opts.shortSide);
  const fps = opts.fps;

  // ---- 1) codecs ----
  onProgress0(opts, 0.01, { stage: "prepare" });
  const vPick = await pickVideoCodec(opts.format, W, H, fps, opts.bitrate);
  if (!vPick) throw new Error("no-offline-codec"); // exporter cai no tempo real
  // M-08: VP9 dentro de MP4 é reserva — avisa (nem todo player abre)
  if (opts.format === "mp4" && vPick.muxer === "vp9") opts.onWarn?.("vp9-in-mp4");

  // ---- 2) monta o pool de elementos e espera todos carregarem ----
  const pools = new Map<string, ElPool>(); // mediaId
  const bindings = new Map<string, ExportEl>(); // clipId
  const elKind = (c: Clip) => (c.kind === "image" ? "image" : "video");
  const needed = clips.filter((c) => (c.kind === "video" || c.kind === "image") && c.mediaId && !c.videoHidden);

  // mídia ausente/indecodificável → erro ANTES de começar (nada de placeholder no vídeo)
  for (const c of needed) {
    const meta = useProject.getState().media.find((m) => m.id === c.mediaId);
    if (!meta || !registry.hasBlob(c.mediaId!)) {
      throw new Error(`Mídia “${meta?.name ?? c.mediaId}” não está carregada — reimporte o arquivo antes de exportar.`);
    }
  }

  // P-02: teto de elementos de exportação vivos (decodificadores)
  const MAX_EXPORT_ELEMENTS = 16;
  let liveElements = 0;
  const getEl = (c: Clip): ExportEl | null => {
    let bound = bindings.get(c.id);
    if (bound) return bound;
    const pool = pools.get(c.mediaId!) ?? { free: [], all: [] };
    pools.set(c.mediaId!, pool);
    bound = pool.free.pop();
    if (!bound && liveElements >= MAX_EXPORT_ELEMENTS) return null; // placeholder honesto > RAM estourada
    let fresh = false;
    if (!bound) {
      bound = makeExportEl(elKind(c), c.mediaId!) ?? undefined;
      fresh = true;
    }
    if (!bound) return null;
    if (fresh) {
      pool.all.push(bound);
      liveElements++;
      bound.__gcMedia = c.mediaId; // pro retorno ao pool / limpeza
    }
    bindings.set(c.id, bound);
    return bound;
  };

  // pré-carrega 1 elemento por mídia (o resto nasce sob demanda, quando 2 clipes
  // do mesmo arquivo se sobrepõem)
  let prepared = 0;
  const mediaIds = [...new Set(needed.map((c) => c.mediaId!))];
  const metas = useProject.getState().media;
  for (const mediaId of mediaIds) {
    throwIfCancelled();
    const kind = metas.find((m) => m.id === mediaId)?.kind === "image" ? "image" : "video";
    const pool = pools.get(mediaId) ?? { free: [], all: [] };
    pools.set(mediaId, pool);
    const el = pool.all[0] ?? makeExportEl(kind, mediaId);
    if (!el) continue;
    if (!pool.all.includes(el)) {
      pool.all.push(el);
      el.__gcMedia = mediaId;
    }
    await waitForElement(el, 20000);
    prepared++;
    onProgress0(opts, 0.02 + 0.06 * (prepared / Math.max(1, mediaIds.length)), { stage: "prepare" });
  }
  // solta os pré-carregados de volta pra pool livre
  for (const pool of pools.values()) {
    pool.free = [...pool.all];
  }
  bindings.clear();

  // ---- 3) áudio offline (mix determinístico) ----
  onProgress0(opts, 0.09, { stage: "prepare" });
  let audioBuffer: AudioBuffer | null = null;
  const wantAudio = opts.includeAudio !== false;
  if (wantAudio) {
    try {
      audioBuffer = await renderAudioMix(duration, (p) => onProgress0(opts, 0.09 + 0.06 * p, { stage: "prepare" }), opts.onWarn);
    } catch {
      audioBuffer = null;
    }
  }

  // ---- 4) muxer + codificadores ----
  let noAudio = false;
  const isMp4 = opts.format === "mp4";

  let audioEncoder: AudioEncoder | null = null;
  let audioCodecPick: string | null = null;
  let audioEncError: unknown = null;
  let audioChunksCount = 0;

  if (audioBuffer && wantAudio) {
    const candidateAudioCodecs = isMp4 ? ["mp4a.40.2", "mp4a.40.02", "mp4a.67", "opus"] : ["opus", "vorbis"];
    for (const cand of candidateAudioCodecs) {
      try {
        const support = await WC.AudioEncoder.isConfigSupported({
          codec: cand,
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: 160000,
        });
        if (support?.supported) {
          audioCodecPick = cand;
          break;
        }
      } catch {}
    }
  }

  // Se o usuário pediu áudio e há faixas com som, mas o AudioEncoder não suporta na plataforma:
  // lança no-offline-codec para cair no MediaRecorder (exportRealtime) com áudio 100% garantido
  if (wantAudio && audioBuffer && !audioCodecPick) {
    throw new Error("no-offline-codec");
  }

  const collector = new ChunkCollector();
  // Mediabunny (sucessor dos muxers deprecated) via adaptador GalaxyMuxer
  const muxerAudio: MuxerAudioCodec | null = audioCodecPick
    ? audioCodecPick === "opus"
      ? "opus"
      : audioCodecPick === "vorbis"
        ? "vorbis"
        : "aac"
    : null;
  const muxer = new GalaxyMuxer({
    format: isMp4 ? "mp4" : "webm",
    videoCodec: vPick.muxer as MuxerVideoCodec,
    frameRate: fps,
    audioCodec: muxerAudio,
    onData: collector.onData,
  });
  await muxer.start();

  const videoEncoder = new WC.VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      throw new Error(`Codificador de vídeo falhou: ${e?.message ?? e}`);
    },
  });
  videoEncoder.configure({
    codec: vPick.webcodecs,
    width: W,
    height: H,
    bitrate: opts.bitrate,
    framerate: fps,
    latencyMode: "quality",
    hardwareAcceleration: "prefer-hardware",
  } as VideoEncoderConfig);

  if (audioCodecPick && audioBuffer) {
    try {
      audioEncoder = new WC.AudioEncoder({
        output: (chunk, meta) => {
          audioChunksCount++;
          muxer.addAudioChunk(chunk, meta);
        },
        error: (err) => {
          console.error("AudioEncoder error:", err);
          audioEncError = err;
        },
      });
      audioEncoder.configure({
        codec: audioCodecPick,
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 160000,
      });
    } catch {
      audioEncoder = null;
      if (wantAudio) throw new Error("no-offline-codec");
    }
  }
  if (!audioEncoder) noAudio = true;

  // ---- 5) render quadro a quadro ----
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const scaledProject = { ...project, width: W, height: H }; // espaço do projeto → saída
  const total = Math.max(1, Math.ceil(duration * fps));
  const frameDur = 1 / fps;
  const startedAt = performance.now();
  let lastYieldAt = startedAt;
  let encodedFps = 0;

  const activeAt = (t: number) =>
    needed.filter((c) => c.start <= t + 0.0001 && c.start + c.duration > t - 0.0001);

  for (let i = 0; i < total; i++) {
    throwIfCancelled();
    const t = Math.min(duration - 0.0001, i * frameDur);

    // devolve ao pool quem saiu de cena; pega quem entrou
    const active = activeAt(t);
    const activeIds = new Set(active.map((c) => c.id));
    for (const [clipId, el] of bindings) {
      if (!activeIds.has(clipId)) {
        bindings.delete(clipId);
        pools.get(el.__gcMedia ?? "")?.free.push(el);
      }
    }
    for (const c of active) getEl(c); // reserva o elemento de cada clipe ativo

    // coloca cada vídeo no tempo certo e ESPERA o frame de verdade
    const seeks: Promise<void>[] = [];
    for (const c of active) {
      const el = bindings.get(c.id);
      if (!el) continue;
      if (!elementReady(el)) {
        seeks.push(waitForElement(el, 20000)); // nasceu agora (clipe sobreposto): espera carregar
        continue;
      }
      if (el instanceof HTMLVideoElement) {
        const target = sourceTimeAt(c, t - c.start); // Fase 1: curva/reverso/freeze exatos por quadro
        seeks.push(seekVideo(el, target));
      }
    }
    if (seeks.length) await Promise.all(seeks);

    drawFrame(ctx, scaledProject, tracks, clips, t, {
      getElement: (clipId) => bindings.get(clipId),
    });

    const frame = new WC.VideoFrame(canvas, {
      timestamp: Math.round((i * 1e6) / fps),
      duration: Math.round(1e6 / fps),
    });
    videoEncoder.encode(frame, { keyFrame: i % Math.max(1, Math.round(fps * 2)) === 0 });
    frame.close();

    // contrapressão: não empilha quadros demais na GPU/CPU (polling — o evento
    // "dequeue" existe no spec mas nem todo build dispara)
    let guard = 0;
    while (videoEncoder.encodeQueueSize > 6 && guard++ < 20000) {
      await new Promise((r) => setTimeout(r, 12));
      throwIfCancelled();
    }

    // progresso a cada 2 quadros; YIELD por orçamento de tempo (~40ms),
    // não a cada 2 quadros — setTimeout(0) tem piso de ~1–4ms e em
    // export rápido ele virava o gargalo (backpressure acima continua)
    if (i % 2 === 0 || i === total - 1) {
      const nowMs = performance.now();
      const elapsed = (nowMs - startedAt) / 1000;
      encodedFps = elapsed > 0.5 ? i / elapsed : fps;
      const eta = encodedFps > 0 ? (total - 1 - i) / encodedFps : undefined;
      onProgress0(opts, 0.15 + 0.8 * ((i + 1) / total), {
        stage: "render",
        frame: i + 1,
        frames: total,
        etaSec: eta,
        speed: encodedFps / fps,
      });
      if (nowMs - lastYieldAt >= 40) {
        lastYieldAt = nowMs;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  // ---- 6) áudio → codificador ----
  throwIfCancelled();
  if (audioBuffer && audioEncoder) {
    onProgress0(opts, 0.96, { stage: "finish" });
    const CH = 2;
    const sampleRate = 48000;
    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;
    const totalSamples = audioBuffer.length;
    const CHUNK = 1024; // Padrão AAC (1024 amostras por quadro)

    for (let off = 0; off < totalSamples; off += CHUNK) {
      if (audioEncError) break;
      const n = Math.min(CHUNK, totalSamples - off);
      const frameCount = CHUNK;

      // Monta dados intercalados f32 (padrão universal WebCodecs)
      const dataInterleaved = new Float32Array(frameCount * CH);
      for (let j = 0; j < n; j++) {
        dataInterleaved[j * 2] = left[off + j];
        dataInterleaved[j * 2 + 1] = right[off + j];
      }

      try {
        const ad = new WC.AudioData({
          format: "f32",
          sampleRate,
          numberOfFrames: frameCount,
          numberOfChannels: CH,
          timestamp: Math.round((off / sampleRate) * 1e6),
          data: dataInterleaved,
        });
        audioEncoder.encode(ad);
        ad.close();
      } catch {
        // Fallback para f32-planar caso o driver exija planar
        try {
          const dataPlanar = new Float32Array(frameCount * CH);
          dataPlanar.set(left.subarray(off, off + n), 0);
          dataPlanar.set(right.subarray(off, off + n), frameCount);
          const ad = new WC.AudioData({
            format: "f32-planar",
            sampleRate,
            numberOfFrames: frameCount,
            numberOfChannels: CH,
            timestamp: Math.round((off / sampleRate) * 1e6),
            data: dataPlanar,
          });
          audioEncoder.encode(ad);
          ad.close();
        } catch (e2) {
          console.error("Audio encode chunk error:", e2);
          audioEncError = e2;
          break;
        }
      }

      if (off % (CHUNK * 30) === 0) {
        await new Promise((r) => setTimeout(r, 0)); // fôlego pro navegador
      }
    }

    try {
      await audioEncoder?.flush();
    } catch (e) {
      console.warn("AudioEncoder flush warning:", e);
      audioEncError = audioEncError ?? e;
    }
    audioEncoder?.close();

    // Se houve erro grave e nenhum chunk foi gravado, cai no fallback
    if (audioEncError && audioChunksCount === 0 && wantAudio) {
      console.warn("AudioEncoder falhou totalmente, caindo para fallback de gravação.");
      throw new Error("no-offline-codec");
    }
  }

  // ---- 7) finaliza ----
  onProgress0(opts, 0.98, { stage: "finish" });
  await videoEncoder.flush();
  videoEncoder.close();
  await muxer.finalize();
  onProgress0(opts, 1, { stage: "finish" });

  // limpa os elementos dedicados
  for (const pool of pools.values()) {
    for (const el of pool.all) if (el instanceof HTMLVideoElement) el.removeAttribute("src");
  }

  const mime = isMp4 ? "video/mp4" : "video/webm";
  return { blob: collector.toBlob(mime), ext: isMp4 ? "mp4" : "webm", mime, noAudio };
}

function onProgress0(opts: OfflineOptions, p: number, info?: OfflineProgressInfo) {
  opts.onProgress(Math.max(0, Math.min(1, p)), info);
}
