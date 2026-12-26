// GaláxiaCut — timeline: faixas, clipes, playhead, arraste/corte/trim,
// botão direito, transições nas junções e arrastar mídia pra dentro
"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FloatMenu, MenuItem } from "./ClipMenu";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useProject, usePlayback, findFreeSlot } from "@/lib/editor/store";
import { useSettings, PLAYHEAD_MODES, PlayheadMode } from "@/lib/editor/settings";
import { useComboLabel } from "@/lib/editor/shortcuts";
import { engine } from "@/lib/editor/playback";
import { Clip, Track, TRANSITIONS, TransitionType, aspectDiff, clipEnd, DEFAULT_AUDIO_FILTERS, fmtTime, retimeClipContent, sliceClip } from "@/lib/editor/types";
import { hasSpeedCurve, isFreezeClip, sourceTimeAt, trimBoundsRel, trimmedTimeMap } from "@/lib/editor/timeMap";
import { toast } from "sonner";
import { registry } from "@/lib/editor/media";
import { gcDrag } from "@/lib/editor/dnd";
import { SilenceDialog } from "./SilenceDialog";
import { TranscriptDialog } from "./TranscriptDialog";
import { ToolbarScroll } from "./ToolbarScroll";
import { BatchAudioDialog } from "./BatchAudioDialog";
import { openTrimDialog } from "./TrimDialog";
import { useT, t as tr, useLang } from "@/lib/editor/i18n";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Scissors, Copy, Trash2, Magnet, ZoomIn, ZoomOut, Maximize2,
  Eye, EyeOff, VolumeX, Volume2, Type as TypeIcon, Film, ImageIcon, Music2, TriangleAlert,
  ArrowUpDown, Plus, Scissors as ScissorsIcon, ClipboardPaste, AudioLines, ArrowRightFromLine,
  AudioWaveform, UnfoldHorizontal, ArrowLeftToLine, AudioLines as AudioLinesIcon, Wand2, Eraser,
  Combine, ListChecks, X, MonitorPlay, Sparkles, MoreHorizontal,
  Snowflake, Spline, Rewind,
} from "lucide-react";

const headerW = () =>
  typeof window === "undefined" ? 128 : window.innerWidth < 480 ? 64 : window.innerWidth < 900 ? 84 : 128;
const RULER_H = 28;
const TRACK_H: Record<string, number> = { text: 46, video: 62, audio: 50 };
const MEDIA_DND_TYPE = "application/x-galaxycut-media";

/** snap com estado VIVO (usado durante arrastes longos, que sobrevivem a re-renders) */
function snapInfoLive(t: number, excludeId: string, zoom: number): { t: number; hit: boolean } {
  if (!useSettings.getState().snapEnabled) return { t, hit: false };
  const th = 8 / zoom;
  const pts = new Set<number>([0, usePlayback.getState().playhead]);
  for (const c of useProject.getState().clips) {
    if (c.id === excludeId) continue;
    pts.add(c.start);
    pts.add(clipEnd(c));
  }
  let best = t;
  let bestD = th;
  for (const p of pts) {
    const d = Math.abs(t - p);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return { t: best, hit: bestD < th };
}

/** Arraste de clipe com suporte a múltiplos clipes/faixas e auto-scroll suave nas bordas */
function startClipDrag(
  e: React.PointerEvent,
  clip: Clip,
  mode: "move" | "left" | "right",
  zoom: number,
  trackAtY: (clientY: number) => Track | null,
  setSnapX: (v: number | null) => void,
  scrollEl: HTMLDivElement | null
) {
  if (e.button !== 0) return;
  e.stopPropagation();
  // toque: nada de seleção de texto/scroll da página roubando o arraste
  if (e.pointerType === "touch" || e.pointerType === "pen") e.preventDefault();
  try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* sem captura, window ouve */ }
  const clipEl = (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-clip-root]");
  clipEl?.classList.add("gc-clip-dragging");
  // Ctrl+clique: liga/desliga da seleção múltipla (sem arrastar)
  if ((e.ctrlKey || e.metaKey) && mode === "move") {
    useProject.getState().toggleSelect(clip.id);
    return;
  }
  // MODO SELEÇÃO (duplo clique): clique simples marca/desmarca, sem arrastar
  if (useProject.getState().batchMode && mode === "move") {
    useProject.getState().toggleSelect(clip.id);
    return;
  }

  const st = useProject.getState();
  const isMulti = st.selectedIds.includes(clip.id) && st.selectedIds.length > 1;

  if (!isMulti) {
    st.select(clip.id);
  }
  // histórico só quando o arraste realmente anda (toque simples não polui o desfazer)
  let historyPushed = false;

  // Coleta todos os clipes que se moverão juntos
  const currentSelectedIds = isMulti ? st.selectedIds : [clip.id];
  const movingClips = st.clips.filter((c) => currentSelectedIds.includes(c.id));
  const origMap = new Map<string, { start: number; duration: number; inPoint: number; trackId: string }>();
  movingClips.forEach((c) => origMap.set(c.id, { start: c.start, duration: c.duration, inPoint: c.inPoint, trackId: c.trackId }));

  const minStart = Math.min(...movingClips.map((c) => c.start));
  const orig = origMap.get(clip.id) || { ...clip };
  const startX = e.clientX;
  const origClientY = e.clientY;
  const startScrollLeft = scrollEl?.scrollLeft ?? 0;
  const isTouchDrag = e.pointerType === "touch" || e.pointerType === "pen";
  /** deslocamento em px de CONTEÚDO: dedo + rolagem feita no caminho */
  const dragDxPx = () => lastClientX - startX + ((scrollEl?.scrollLeft ?? 0) - startScrollLeft);
  let lastClientX = e.clientX;
  let lastClientY = e.clientY;
  let autoScrollRaf = 0;

  const updatePositions = () => {
    if (!historyPushed && Math.hypot(lastClientX - startX, lastClientY - (origClientY)) > 3) {
      historyPushed = true;
      useProject.getState().pushHistory();
    }
    const pbs = useProject.getState();
    const live = pbs.clips.find((c) => c.id === clip.id);
    if (!live) return;

    if (mode === "move") {
      const dx = dragDxPx() / zoom;
      const effectiveDx = Math.max(-minStart, dx);
      const targetStart = Math.max(0, orig.start + effectiveDx);
      const snapped = snapInfoLive(targetStart, clip.id, zoom);

      let finalDx = effectiveDx;
      if (snapped.hit) {
        finalDx = Math.max(-minStart, snapped.t - orig.start);
        setSnapX(snapped.t * zoom);
      } else {
        setSnapX(null);
      }

      if (isMulti) {
        // Move todos os clipes selecionados juntos em suas respectivas faixas
        const moves = movingClips.map((c) => {
          const o = origMap.get(c.id)!;
          return {
            id: c.id,
            start: Math.max(0, o.start + finalDx),
            trackId: o.trackId,
          };
        });
        useProject.getState().moveClipsLive(moves);
      } else {
        const hit = trackAtY(lastClientY);
        const compatible =
          hit &&
          ((hit.kind === "video" && (clip.kind === "video" || clip.kind === "image")) ||
            (hit.kind === "audio" && clip.kind === "audio") ||
            (hit.kind === "text" && clip.kind === "text"));
        const trackId = compatible && hit ? hit.id : orig.trackId;
        useProject.getState().moveClipLive(clip.id, Math.max(0, orig.start + finalDx), trackId);
      }
    } else if (mode === "left") {
      const dx = dragDxPx() / zoom;
      // Fase 1: limite de fonte pelo mapa de tempo (curva/reverso/freeze —
      // freeze estende livre, reverso estende pro outro lado da fonte)
      const mediaL = pbs.media.find((x) => x.id === clip.mediaId);
      const boundsL = trimBoundsRel(clip, mediaL?.duration ?? Infinity);
      const minStart = clip.kind === "video" || clip.kind === "audio"
        ? Math.max(0, orig.start + boundsL.minRel)
        : 0;
      let ns = Math.min(orig.start + dx, orig.start + orig.duration - 0.1);
      ns = Math.max(ns, minStart);
      ns = Math.max(
        ns,
        ...pbs.clips
          .filter((c) => c.trackId === orig.trackId && c.id !== clip.id && clipEnd(c) <= orig.start + 0.001)
          .map(clipEnd),
        0
      );
      const snappedL = snapInfoLive(ns, clip.id, zoom);
      // M-03: snap DENTRO dos limites — re-clampa depois (vizinho, fonte,
      // mínimo de 0,1s e inPoint ≥ 0 valem mesmo com ímã)
      ns = Math.max(
        Math.min(snappedL.t, orig.start + orig.duration - 0.1),
        minStart,
        ...pbs.clips
          .filter((c) => c.trackId === orig.trackId && c.id !== clip.id && clipEnd(c) <= orig.start + 0.001)
          .map(clipEnd)
      );
      setSnapX(snappedL.hit && Math.abs(ns - snappedL.t) < 0.001 ? ns * zoom : null);
      const d = ns - orig.start;
      const tmL = trimmedTimeMap(clip, d, orig.duration);
      useProject.getState().updateClip(
        clip.id,
        {
          start: ns,
          duration: orig.duration - d,
          inPoint: Math.max(0, tmL.inPoint),
          outPoint: Math.max(0, tmL.outPoint),
          speedCurve: tmL.speedCurve,
          ...retimeClipContent(clip, d),
        },
        { history: false }
      );
    } else {
      const m = pbs.media.find((x) => x.id === clip.mediaId);
      const srcDur = m?.duration ?? Infinity;
      const dx = dragDxPx() / zoom;
      // Fase 1: limite de fonte pelo mapa de tempo (curva/reverso/freeze)
      const boundsR = trimBoundsRel(clip, srcDur);
      const maxEnd = clip.kind === "video" || clip.kind === "audio"
        ? orig.start + boundsR.maxRel
        : Infinity;
      let ne = Math.max(orig.start + orig.duration + dx, orig.start + 0.1);
      ne = Math.min(ne, maxEnd);
      const nextStart = Math.min(
        ...pbs.clips.filter((c) => c.trackId === orig.trackId && c.id !== clip.id && c.start >= (orig.start + orig.duration) - 0.001).map((c) => c.start),
        Infinity
      );
      ne = Math.min(ne, nextStart);
      const snappedR = snapInfoLive(ne, clip.id, zoom);
      // M-03: snap dentro dos limites (vizinho/fonte/mínimo)
      ne = Math.max(orig.start + 0.1, Math.min(snappedR.t, nextStart, maxEnd));
      setSnapX(snappedR.hit && Math.abs(ne - snappedR.t) < 0.001 ? ne * zoom : null);
      const sliced = sliceClip(clip, 0, Math.min(ne - orig.start, orig.duration));
      const tmR = trimmedTimeMap(clip, 0, ne - orig.start);
      useProject.getState().updateClip(
        clip.id,
        {
          duration: ne - orig.start,
          inPoint: Math.max(0, tmR.inPoint),
          outPoint: Math.max(0, tmR.outPoint),
          speedCurve: tmR.speedCurve,
          keyframes: sliced.keyframes,
          effects: sliced.effects,
          text: sliced.text,
          fadeOut: sliced.fadeOut,
          animation: sliced.animation,
        },
        { history: false }
      );
    }
    engine.markDirty();
  };

  // Loop de auto-scroll suave na timeline ao arrastar perto das bordas
  const stepDragAutoScroll = () => {
    if (scrollEl) {
      const viewRect = scrollEl.getBoundingClientRect();
      let scrollDelta = 0;

      const edge = isTouchDrag ? 36 : 70;
      const cap = isTouchDrag ? 14 : 40;
      // Perto da borda direita -> rola a timeline pra frente
      if (lastClientX > viewRect.right - edge) {
        const intensity = Math.min(cap, (lastClientX - (viewRect.right - edge)) * 0.6);
        scrollDelta = Math.max(3, intensity);
      }
      // Perto da borda esquerda -> rola a timeline pra trás
      else if (lastClientX < viewRect.left + headerW() + edge) {
        const intensity = Math.min(cap, (viewRect.left + headerW() + edge - lastClientX) * 0.6);
        scrollDelta = -Math.max(3, intensity);
      }

      if (scrollDelta !== 0) {
        scrollEl.scrollLeft += scrollDelta;
        updatePositions();
      }
    }
    autoScrollRaf = requestAnimationFrame(stepDragAutoScroll);
  };
  autoScrollRaf = requestAnimationFrame(stepDragAutoScroll);

  // coalesce pointermove por rAF: 1 aplicação/frame (o evento dispara
  // 60–120×/s e cada aplicação mexe na store + timeline inteira)
  let moveRaf = 0;
  const onMove = (ev: PointerEvent) => {
    lastClientX = ev.clientX;
    lastClientY = ev.clientY;
    if (moveRaf) return;
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0;
      updatePositions();
    });
  };

  const onUp = () => {
    const hadPendingMove = !!moveRaf;
    if (moveRaf) cancelAnimationFrame(moveRaf);
    moveRaf = 0;
    if (hadPendingMove) updatePositions(); // flush: posição final do dedo vale
    cancelAnimationFrame(autoScrollRaf);
    setSnapX(null);
    clipEl?.classList.remove("gc-clip-dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    if (mode === "move") {
      if (isMulti) {
        movingClips.forEach((c) => useProject.getState().settleOverlaps(c.id));
      } else {
        const pushed = useProject.getState().settleOverlaps(clip.id);
        if (pushed > 0) toast.info(`${pushed} clipe(s) da frente empurrado(s) pra abrir espaço`);
      }
    }
    engine.markDirty();
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

export function Timeline() {
  const tracks = useProject((s) => s.tracks);
  const clips = useProject((s) => s.clips);
  const media = useProject((s) => s.media);
  const selectedId = useProject((s) => s.selectedId);
  const selectedIds = useProject((s) => s.selectedIds);
  const markers = useProject((s) => s.markers);
  const duration = usePlayback((s) => s.duration);
  const playheadMode = useSettings((s) => s.playheadMode);
  const snapOn = useSettings((s) => s.snapEnabled);
  const showWaveOnVideo = useSettings((s) => s.showWaveOnVideo);
  const setSettings = useSettings((s) => s.set);
  const t = useT();

  const [zoom, setZoom] = useState(64);
  const [, setViewportTick] = useState(0);
  useEffect(() => {
    const onResize = () => setViewportTick((v) => v + 1);
    addEventListener("resize", onResize);
    return () => removeEventListener("resize", onResize);
  }, []);
  const [snapX, setSnapX] = useState<number | null>(null); // guia de encaixe (px)
  const [dropHint, setDropHint] = useState<{ t: number; trackId: string; occupied: boolean } | null>(null);
  const [silenceOpen, setSilenceOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [batchAudioOpen, setBatchAudioOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [showTrackTip, setShowTrackTip] = useState(true);
  /** Retângulo de seleção múltipla (estilo área de trabalho do Windows) */
  const [marquee, setMarquee] = useState<{ startX: number; startY: number; currentX: number; currentY: number; clientX: number; clientY: number } | null>(null);
  const marqueeRef = useRef<{ startX: number; startY: number; currentX: number; currentY: number; clientX: number; clientY: number } | null>(null);
  const autoScrollRef = useRef<number | null>(null);
  /** proporção do vídeo difere da do projeto → pergunta se muda o formato */
  const [askAspect, setAskAspect] = useState<{ w: number; h: number; name: string } | null>(null);
  const batchMode = useProject((s) => s.batchMode);
  /** mídias que já perguntaram sobre proporção nesta sessão (não enche o saco) */
  const askedAspects = useRef<Set<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => {
    zoomRef.current = zoom; // leitura em eventos (arraste estável), atualizado após o commit
  }, [zoom]);
  const splitKey = useComboLabel("split");
  const delKey = useComboLabel("delete");
  // quantos clipes de áudio sem som a vassoura encontraria agora
  const silentCount = clips.filter((c) => c.kind === "audio" && (c.muted || (c.volume ?? 1) <= 0.001)).length;

  const contentW = Math.max(duration * zoom + 240, 800);
  const rowTop = useMemo(() => {
    const tops: Record<string, number> = {};
    let y = RULER_H;
    for (const t of tracks) {
      tops[t.id] = y;
      y += TRACK_H[t.kind] ?? 56;
    }
    return tops;
  }, [tracks]);

  // a tela ACOMPANHA a setinha: durante o play E também ao arrastar a seta
  // com o mouse (a visão avança quando chega perto da borda) e nas setas do teclado
  useEffect(() => {
    let lastT = -1;
    const unsub = usePlayback.subscribe((s) => {
      if (s.playhead === lastT) return;
      lastT = s.playhead;
      const el = scrollRef.current;
      if (!el) return;
      const x = s.playhead * zoom;
      const viewL = el.scrollLeft + headerW();
      const viewR = el.scrollLeft + el.clientWidth;
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      if (s.playing) {
        if (x < viewL || x > viewR - 80) el.scrollLeft = Math.min(maxScroll, Math.max(0, x - el.clientWidth * 0.35));
      } else if (x > viewR - 80) {
        // arrastando a seta pra frente: a visão acompanha (seta fica a 60% da largura)
        el.scrollLeft = Math.min(maxScroll, Math.max(0, x - el.clientWidth * 0.6));
      } else if (x < viewL) {
        el.scrollLeft = Math.max(0, x - 60);
      }
    });
    return unsub;
  }, [zoom]);

  // abre o detector de silêncio a pedido de um menu de contexto de clipe
  useEffect(() => {
    const open = () => setSilenceOpen(true);
    const openBatch = () => setBatchAudioOpen(true);
    window.addEventListener("galaxycut:opensilence", open);
    window.addEventListener("galaxycut:openbatchaudio", openBatch);
    return () => {
      window.removeEventListener("galaxycut:opensilence", open);
      window.removeEventListener("galaxycut:openbatchaudio", openBatch);
    };
  }, []);

  // ---------- pontos de encaixe (snap) ----------
  const snapInfo = (t: number, excludeId: string): { t: number; hit: boolean } => snapInfoLive(t, excludeId, zoom);
  const snapTime = (t: number, excludeId: string) => snapInfo(t, excludeId).t;

  // (v4) sem clamp durante o arraste: o clipe anda LIVRE e, ao soltar,
  // o settleOverlaps da store empurra quem ficou por baixo (estilo CapCut)

  const trackAtY = (clientY: number): Track | null => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const y = clientY - rect.top;
    for (const t of tracks) {
      const top = rowTop[t.id];
      const h = TRACK_H[t.kind] ?? 56;
      if (y >= top && y < top + h) return t;
    }
    return null;
  };

  const timeAtX = (clientX: number): number => {
    const r = contentRef.current?.getBoundingClientRect();
    if (!r) return 0;
    // o conteúdo da faixa começa DEPOIS do cabeçalho fixo (128px) — sem descontar
    // isso o clipe caía 128px/zoom NA FRENTE de onde o mouse soltou (o bug do "aparece lá na frente")
    return Math.max(0, (clientX - r.left - headerW()) / zoom);
  };

  /** tempo de soltura com ímã: borda dos clipes, seta e INÍCIO da timeline */
  const dropTimeAt = (clientX: number): number => {
    let t = snapTime(timeAtX(clientX), "@drop");
    if (t > 0 && t < 26 / zoom) t = 0; // perto do começo → gruda no 0
    return t;
  };

  // ---------- scrub (a setinha) — respeita o modo escolhido ----------
  const scrubTo = (clientX: number) => {
    const r = rulerRef.current?.getBoundingClientRect();
    if (!r) return;
    const x = clientX - r.left;
    engine.seek(x / zoom, { mode: playheadMode, magnetTh: 10 / zoom });
  };

  /** Arrastar a agulha: mouse segue o cursor; TOQUE arrasta RELATIVO ao
   *  ponto inicial (o dedo não tampa a agulha e o movimento é 1:1 preciso).
   *  Toque simples (sem arrastar) posiciona a agulha onde tocou. */
  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
    if (isTouch) e.preventDefault();
    const wasPlaying = usePlayback.getState().playing;
    if (wasPlaying) engine.pause();
    const startX = e.clientX;
    const startT = usePlayback.getState().playhead;
    let moved = false;
    if (!isTouch) scrubTo(e.clientX);
    // coalesce por rAF: seek redesenha o preview inteiro — 1/frame basta
    let pendingX: number | null = null;
    let scrubRaf = 0;
    const applyScrub = () => {
      scrubRaf = 0;
      if (pendingX == null) return;
      const x = pendingX;
      pendingX = null;
      if (isTouch) {
        if (moved) engine.seek(Math.max(0, startT + (x - startX) / zoom), { mode: playheadMode, magnetTh: 10 / zoom });
      } else {
        scrubTo(x);
      }
    };
    const move = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 4) moved = true;
      pendingX = ev.clientX;
      if (!scrubRaf) scrubRaf = requestAnimationFrame(applyScrub);
    };
    const cleanup = () => {
      if (scrubRaf) cancelAnimationFrame(scrubRaf);
      scrubRaf = 0;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
    const up = (ev: PointerEvent) => {
      cleanup();
      if (isTouch && !moved) scrubTo(ev.clientX);
      else { pendingX = ev.clientX; applyScrub(); } // flush na posição final
      if (wasPlaying) engine.play();
    };
    const cancel = () => {
      cleanup();
      pendingX = null;
      if (wasPlaying) engine.play();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };

  // ---------- arraste de clipe (estado vivo: sobrevive a re-renders) ----------
  const trackAtYRef = useRef(trackAtY);
  useEffect(() => {
    trackAtYRef.current = trackAtY;
  });
  const onDownStable = useCallback((e: React.PointerEvent, clip: Clip, mode: "move" | "left" | "right") => {
    startClipDrag(e, clip, mode, zoomRef.current, trackAtYRef.current, setSnapX, scrollRef.current);
  }, []);

  // ---------- soltar mídia (arrastada do painel ou do PC) ----------
  async function handleDrop(e: React.DragEvent, track: Track) {
    e.preventDefault();
    setDropHint(null);
    const st = useProject.getState();
    const t = dropTimeAt(e.clientX);

    // se a faixa não combina com o tipo de mídia, redireciona pra faixa certa
    const redirectTrack = (kind: "video" | "image" | "audio"): string => {
      const ok =
        (track.kind === "video" && kind !== "audio") ||
        (track.kind === "audio" && kind === "audio");
      if (ok) return track.id;
      return kind === "audio"
        ? (st.tracks.find((x) => x.kind === "audio")?.id ?? "A1")
        : (st.tracks.find((x) => x.kind === "video")?.id ?? "V1");
    };

    /** solta e avisa se precisou desviar pra um espaço livre */
    const place = (mediaId: string, trackId: string, at: number) => {
      const out = st.dropMediaAt(mediaId, trackId, at);
      if (!out) {
        toast.error(tr("tl.cantDrop"));
        return;
      }
      const trackName = st.tracks.find((x) => x.id === out.clip.trackId)?.name ?? "";
      if (out.redirected) {
        toast.info(tr("tl.dropMoved", { track: trackName, s: out.clip.start.toFixed(1) }), {
          description: tr("tl.dropMovedDesc"),
        });
      } else {
        toast.success(tr("tl.droppedAt", { s: out.clip.start.toFixed(1), track: trackName }));
      }
      // vídeo/imagem de OUTRO formato que o do projeto → pergunta se muda (1× por mídia)
      const meta = st.media.find((m) => m.id === mediaId);
      if (
        meta && (meta.kind === "video" || meta.kind === "image") && meta.width > 0 && meta.height > 0 &&
        aspectDiff(meta.width, meta.height, st.project.width, st.project.height) > 0.08 &&
        !askedAspects.current.has(mediaId)
      ) {
        askedAspects.current.add(mediaId);
        setAskAspect({ w: meta.width, h: meta.height, name: meta.name });
      }
    };

    // 1) mídia do painel
    const mediaId = e.dataTransfer.getData(MEDIA_DND_TYPE) || e.dataTransfer.getData("text/plain");
    if (mediaId && st.media.some((m) => m.id === mediaId)) {
      const meta = st.media.find((m) => m.id === mediaId)!;
      const targetTrack = redirectTrack(meta.kind);
      place(mediaId, targetTrack, t);
      return;
    }
    // 2) arquivos do computador (ou de dentro de uma pasta)
    if (e.dataTransfer.files?.length) {
      const files = Array.from(e.dataTransfer.files).filter(
        (f) =>
          /^(video|audio|image)\//i.test(f.type) ||
          /\.(mp4|m4v|webm|mov|mkv|avi|wmv|flv|f4v|ts|mts|m2ts|vob|ogv|3gp|3g2|mpe?g|mpe|mpv|m2v|mxf|rmvb?|rm|asf|divx|xvid|y4m|nut|png|jpe?g|jfif|jif|jpe|jfi|webp|gif|avif|bmp|dib|svg|svgz|ico|tiff?|tif|heic|heif|raw|cr2|nef|arw|dng|psd|ai|eps|hdr|mp3|wav|ogg|oga|m4a|aac|flac|opus|wma|aiff?|aifc|alac|caf|mka|ac3|dts|amr|midi?|weba)$/i.test(
            f.name
          )
      );
      if (!files.length) return;
      let offset = 0;
      let ok = 0;
      for (const f of files) {
        try {
          const meta = await registry.importFile(f);
          useProject.getState().addMedia(meta);
          const targetTrack = redirectTrack(meta.kind);
          const out = useProject.getState().dropMediaAt(meta.id, targetTrack, t + offset);
          if (out) {
            offset = Math.max(offset, out.clip.start + out.clip.duration - t);
            // arquivo do PC com proporção diferente → também pergunta
            const proj = useProject.getState().project;
            if (
              (meta.kind === "video" || meta.kind === "image") && meta.width > 0 &&
              aspectDiff(meta.width, meta.height, proj.width, proj.height) > 0.08 &&
              !askedAspects.current.has(meta.id)
            ) {
              askedAspects.current.add(meta.id);
              setAskAspect({ w: meta.width, h: meta.height, name: meta.name });
            }
          }
          ok++;
        } catch (err) {
          toast.error(tr("tl.importFail", { name: f.name }), { description: String((err as Error).message ?? err) });
        }
      }
      if (ok > 0) toast.success(tr("tl.importedN", { n: ok }));
    }
  }

  // ---------- Seleção com arrastar do mouse (estilo Windows) + auto-rolagem ----------
  const handleTrackAreaPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    // se clicou num clipe, menu de contexto ou botão, não abre caixa de seleção
    if (target.closest("[role='button']") || target.closest("button") || target.closest(".cursor-context-menu") || target.closest("[data-no-marquee]")) {
      return;
    }
    // Caixa de seleção (quadrado azul): padrão só com mouse — no TOQUE
    // arrastar a área vazia move a agulha (sem quadrado atrapalhando).
    // Configurações → Caixa de seleção: Sempre / Desativada mudam isso.
    const marqueeMode = useSettings.getState().marqueeMode;
    const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
    if (marqueeMode === "never" || (isTouch && marqueeMode !== "always")) {
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) useProject.getState().select(null);
      startScrub(e);
      return;
    }
    e.preventDefault(); // sem seleção de texto durante a caixa

    const contentEl = contentRef.current;
    const scrollEl = scrollRef.current;
    if (!contentEl || !scrollEl) return;

    const cRect = contentEl.getBoundingClientRect();
    const startX = Math.max(0, e.clientX - cRect.left - headerW());
    const startY = Math.max(0, e.clientY - cRect.top);

    const initial = {
      startX,
      startY,
      currentX: startX,
      currentY: startY,
      clientX: e.clientX,
      clientY: e.clientY,
    };
    marqueeRef.current = initial;
    setMarquee(initial);

    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
      useProject.getState().select(null);
    }

    const updateSelection = (curX: number, curY: number) => {
      const m = marqueeRef.current;
      if (!m) return;
      const boxL = Math.min(m.startX, curX);
      const boxR = Math.max(m.startX, curX);
      const boxT = Math.min(m.startY, curY);
      const boxB = Math.max(m.startY, curY);

      if (Math.abs(curX - m.startX) < 4 && Math.abs(curY - m.startY) < 4) return;

      const curClips = useProject.getState().clips;
      const curTracks = useProject.getState().tracks;
      const hitIds: string[] = [];

      for (const c of curClips) {
        const clipL = c.start * zoomRef.current;
        const clipR = (c.start + c.duration) * zoomRef.current;
        const trk = curTracks.find((t) => t.id === c.trackId);
        const trackTop = rowTop[c.trackId] ?? 0;
        const trackH = TRACK_H[trk?.kind ?? "video"] ?? 56;
        const clipT = trackTop;
        const clipB = trackTop + trackH;

        if (clipR >= boxL && clipL <= boxR && clipB >= boxT && clipT <= boxB) {
          hitIds.push(c.id);
        }
      }
      useProject.getState().selectMultiple(hitIds);
    };

    const stepAutoScroll = () => {
      const m = marqueeRef.current;
      const sEl = scrollRef.current;
      const cEl = contentRef.current;
      if (!m || !sEl || !cEl) return;

      const viewRect = sEl.getBoundingClientRect();
      let scrollDelta = 0;

      // Perto da borda direita -> rola suavemente pra frente
      if (m.clientX > viewRect.right - 50) {
        const intensity = Math.min(30, (m.clientX - (viewRect.right - 50)) * 0.5);
        scrollDelta = Math.max(4, intensity);
      }
      // Perto da borda esquerda -> rola suavemente pra trás
      else if (m.clientX < viewRect.left + headerW() + 50) {
        const intensity = Math.min(30, (viewRect.left + headerW() + 50 - m.clientX) * 0.5);
        scrollDelta = -Math.max(4, intensity);
      }

      if (scrollDelta !== 0) {
        sEl.scrollLeft += scrollDelta;
        const newCurX = Math.max(0, m.clientX - cEl.getBoundingClientRect().left - headerW());
        m.currentX = newCurX;
        setMarquee({ ...m });
        updateSelection(newCurX, m.currentY);
      }
      autoScrollRef.current = requestAnimationFrame(stepAutoScroll);
    };

    autoScrollRef.current = requestAnimationFrame(stepAutoScroll);

    // coalesce por rAF: setMarquee+seleção 1×/frame, não por evento
    let pendingEv: { clientX: number; clientY: number } | null = null;
    let marqueeRaf = 0;
    const applyMarquee = () => {
      marqueeRaf = 0;
      const m = marqueeRef.current;
      const cEl = contentRef.current;
      if (!m || !cEl || !pendingEv) return;
      const rect = cEl.getBoundingClientRect();
      const curX = Math.max(0, pendingEv.clientX - rect.left - headerW());
      const curY = Math.max(0, pendingEv.clientY - rect.top);
      m.currentX = curX;
      m.currentY = curY;
      m.clientX = pendingEv.clientX;
      m.clientY = pendingEv.clientY;
      pendingEv = null;
      setMarquee({ ...m });
      updateSelection(curX, curY);
    };
    const onMove = (ev: PointerEvent) => {
      pendingEv = { clientX: ev.clientX, clientY: ev.clientY };
      if (!marqueeRaf) marqueeRaf = requestAnimationFrame(applyMarquee);
    };

    const onUp = (ev: PointerEvent) => {
      const hadPendingMarquee = !!marqueeRaf || !!pendingEv;
      if (marqueeRaf) cancelAnimationFrame(marqueeRaf);
      marqueeRaf = 0;
      if (hadPendingMarquee) {
        pendingEv = { clientX: ev.clientX, clientY: ev.clientY };
        applyMarquee(); // flush: caixa final antes de decidir clique/seleção
      }
      if (autoScrollRef.current) {
        cancelAnimationFrame(autoScrollRef.current);
        autoScrollRef.current = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      const m = marqueeRef.current;
      if (m) {
        if (Math.abs(m.currentX - m.startX) < 4 && Math.abs(m.currentY - m.startY) < 4) {
          useProject.getState().select(null);
          scrubTo(ev.clientX);
        }
      }
      marqueeRef.current = null;
      setMarquee(null);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // ---------- render ----------
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  let step = steps.find((s) => s * zoom >= 64) ?? 600;
  while (duration / step > 380) step *= 2;
  const ticks: number[] = [];
  for (let t = 0; t <= duration + step; t += step) ticks.push(Math.round(t * 1000) / 1000);

  const fmtTick = (t: number) => {
    const m = Math.floor(t / 60);
    const s = t % 60;
    return `${m}:${String(Math.floor(s)).padStart(2, "0")}`;
  };

  return (
    <div className="gc-timeline relative flex h-full min-h-0 select-none flex-col bg-[#0c1017]">
      {/* toolbar */}
      <ToolbarScroll className="flex h-10 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:[&_button]:min-h-[40px] max-[1499px]:[&_kbd]:hidden max-[899px]:h-[52px] max-[899px]:[&_button]:min-h-[44px] max-[899px]:[&_button]:min-w-[44px] max-[899px]:[&_button]:rounded-xl max-[899px]:[&_button]:text-[0px] max-[899px]:[&_kbd]:hidden max-[899px]:[&_svg]:h-[19px] max-[899px]:[&_svg]:w-[19px] items-center gap-1 border-b border-[#1c2430] bg-[#10151d] px-2">
        <TooltipProvider delayDuration={400}>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            aria-label={t("tl.cut")}
            onClick={() => {
              useProject.getState().splitAt(usePlayback.getState().playhead);
              engine.markDirty();
            }}
          >
            <Scissors className="h-3.5 w-3.5 text-[var(--gc-accent)]" /> <span className="max-[1099px]:hidden">{t("tl.cut")}</span> <kbd className="rounded bg-[#1c2430] px-1 text-[9px] text-zinc-500">{splitKey}</kbd>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            disabled={!selectedId}
            title={t("tl.duplicate")}
            aria-label={t("tl.duplicate")}
            onClick={() => selectedId && useProject.getState().duplicateClip(selectedId)}
          >
            <Copy className="h-3.5 w-3.5" /> <span className="max-[1249px]:hidden">{t("tl.duplicate")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            disabled={!selectedId && !selectedIds.length}
            aria-label={t("tl.delete")}
            onClick={() => {
              const st = useProject.getState();
              if (st.selectedIds.length > 1) {
                const n = st.deleteSelected();
                toast.info(tr("tl.deletedN", { n }));
              } else if (st.selectedId) {
                st.deleteClip(st.selectedId);
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" /> <span className="max-[1249px]:hidden">{t("tl.delete")}</span>{" "}
            {selectedIds.length > 1 ? `(${selectedIds.length})` : ""}{" "}
            <kbd className="rounded bg-[#1c2430] px-1 text-[9px] text-zinc-500">{delKey}</kbd>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            aria-label={t("tr.title")}
            onClick={() => setTranscriptOpen(true)}
          >
            <TypeIcon className="h-3.5 w-3.5 text-[var(--gc-accent)]" /> <span className="max-[1249px]:hidden">{t("tr.title")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            aria-label={t("tl.marker")}
            title={t("tl.markerHint")}
            onClick={() => useProject.getState().addMarker(usePlayback.getState().playhead)}
          >
            <span className="block h-2.5 w-2.5 rotate-45 rounded-[2px] bg-amber-400" /> <span className="max-[1249px]:hidden">{t("tl.marker")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            aria-label={t("tl.ungroup")}
            disabled={!clips.find((c) => c.id === selectedId && c.kind === "compound")}
            onClick={() => { if (useProject.getState().ungroupSelected()) engine.markDirty(); }}
          >
            <span className="max-[1249px]:hidden">{t("tl.ungroup")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={`h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]`}
            onClick={() => setSilenceOpen(true)}
            title={t("tl.silenceHint")}
            aria-label={t("tl.silence")}
          >
            <AudioWaveform className="h-3.5 w-3.5 text-[var(--gc-accent)]" /> <span className="max-[1399px]:hidden">{t("tl.silence")}</span>
          </Button>
          {/* Melhorar áudio em lote (estilo OBS Studio em faixas e clipes) */}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            onClick={() => setBatchAudioOpen(true)}
            title={t("a11y.batchAudio")}
            aria-label={t("a11y.batchAudioShort")}
          >
            <Wand2 className="h-3.5 w-3.5 text-[var(--gc-accent)]" /> <span className="max-[1399px]:hidden">{t("a11y.batchAudioShort")}</span>
          </Button>
          {/* vassoura: exclusor de todos os clipes de áudio sem som */}
          <Button
            variant="ghost"
            size="sm"
            disabled={!silentCount}
            className={`h-7 gap-1 px-2 text-xs ${silentCount ? "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25" : "text-zinc-600 hover:bg-[#1c2430]"}`}
            onClick={() => {
              const n = useProject.getState().deleteSilentClips();
              engine.markDirty();
              if (n) toast.success(tr("tl.broomDone", { n }), { description: tr("tl.broomDoneDesc") });
            }}
            title={t("tl.broomHint")}
            aria-label={t("tl.broom")}
          >
            <Eraser className="h-3.5 w-3.5 text-amber-400" /> <span className="max-[1399px]:hidden">{t("tl.broom")}</span>{silentCount ? ` (${silentCount})` : ""}
          </Button>
          {/* juntar clipes: fecha os espaços (pergunta: todas as faixas ou uma) */}
          <Button
            variant="ghost"
            size="sm"
            disabled={!clips.length}
            className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
            onClick={() => setJoinOpen(true)}
            title={t("tl.joinHint")}
            aria-label={t("tl.join")}
          >
            <Combine className="h-3.5 w-3.5 text-sky-400" /> <span className="max-[1399px]:hidden">{t("tl.join")}</span>
          </Button>
          <div className="mx-1 h-4 w-px bg-[#1c2430]" />
          <Button
            variant="ghost"
            size="sm"
            className={`h-7 gap-1 px-2 text-xs ${snapOn ? "bg-[var(--gc-accent-15)] text-[var(--gc-accent)] hover:bg-[var(--gc-accent-25)]" : "text-zinc-400 hover:bg-[#1c2430]"}`}
            title={t("tl.snap")}
            aria-label={t("tl.snap")}
            aria-pressed={snapOn}
            onClick={() => setSettings({ snapEnabled: !snapOn })}
          >
            <Magnet className="h-3.5 w-3.5" /> <span className="max-[1099px]:hidden">{t("tl.snap")}</span>
          </Button>

          {/* modo de movimento da seta */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]"
                title={t("tl.playheadMode")}
                aria-label={t("tl.playheadMode")}
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-amber-400" />
                <span className="max-[1099px]:hidden">{tr(`pm.${PLAYHEAD_MODES.find((m) => m.id === playheadMode)?.id ?? "free"}`)}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="border-[#232d3d] bg-[#121722] text-zinc-200">
              {PLAYHEAD_MODES.map((m) => (
                <DropdownMenuItem
                  key={m.id}
                  onClick={() => setSettings({ playheadMode: m.id as PlayheadMode })}
                  className={`gap-2 text-xs ${playheadMode === m.id ? "text-[var(--gc-accent)]" : ""}`}
                >
                  <span className="w-20 min-[480px]:w-28">{tr(`pm.${m.id}`)}</span>
                  <span className="hidden w-40 truncate min-[560px]:block text-[10px] text-zinc-500">{tr(`pm.${m.id}Hint`)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* adicionar faixa */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t("tl.track")} className="h-7 gap-1 px-2 text-xs text-zinc-300 hover:bg-[#1c2430]">
                <Plus className="h-3.5 w-3.5" /> <span className="max-[1099px]:hidden">{t("tl.track")}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="border-[#232d3d] bg-[#121722] text-zinc-200">
              <DropdownMenuItem onClick={() => useProject.getState().addTrack("video")} className="gap-2 text-xs">
                <Film className="h-3.5 w-3.5 text-emerald-400" /> {t("tl.addVideoTrack")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => useProject.getState().addTrack("audio")} className="gap-2 text-xs">
                <AudioLines className="h-3.5 w-3.5 text-amber-400" /> {t("tl.addAudioTrack")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* botão da dica de faixas */}
          {!showTrackTip && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs text-amber-400 hover:bg-amber-400/10"
              onClick={() => setShowTrackTip(true)}
              title={t("tl.tipTitle")}
              aria-label={t("tl.tipBtn")}
            >
              <Sparkles className="h-3.5 w-3.5" /> <span className="max-[1099px]:hidden">{t("tl.tipBtn")}</span>
            </Button>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1 min-[1100px]:gap-1.5">
            <div className="mx-0.5 h-4 w-px bg-[#1c2430]" />
            <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => setZoom((z) => Math.max(8, z / 1.4))} aria-label={t("tl.zoomOut")}>
              <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <Slider value={[zoom]} min={8} max={240} step={1} onValueChange={(v) => setZoom(v[0])} className="hidden w-14 min-[1100px]:flex min-[1400px]:w-24" aria-label={t("tl.zoomIn")} />
            <Button variant="ghost" size="icon" className="h-7 w-7 text-zinc-400" onClick={() => setZoom((z) => Math.min(240, z * 1.4))} aria-label={t("tl.zoomIn")}>
              <ZoomIn className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-zinc-400"
              aria-label={t("tl.fit")}
              title={t("tl.fit")}
              onClick={() => {
                const el = scrollRef.current;
                if (!el || duration <= 0) return;
                setZoom(Math.max(8, (el.clientWidth - headerW() - 60) / duration));
                el.scrollLeft = 0;
              }}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </TooltipProvider>
      </ToolbarScroll>

      {/* Dica de Organização das Faixas */}
      {showTrackTip && (
        <div className="hidden shrink-0 items-center justify-between border-b border-[#1c2430] bg-[#121824] px-3 py-1.5 text-[11px] text-zinc-300 min-[900px]:flex">
          <div className="flex items-center gap-2 truncate">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">
              <strong className="font-semibold text-amber-300">{t("tl.tipTitle")}:</strong> {t("tl.tipDesc")}
            </span>
          </div>
          <button
            onClick={() => setShowTrackTip(false)}
            className="ml-2 grid h-6 w-6 shrink-0 place-items-center rounded text-zinc-500 hover:bg-[#1c2430] hover:text-zinc-300"
            title={t("tl.closeTip")}
            aria-label={t("tl.closeTip")}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* área de rolagem */}
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-auto timeline-scroll"
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            setZoom((z) => Math.max(8, Math.min(240, z * (e.deltaY < 0 ? 1.12 : 0.89))));
          }
        }}
      >
        <div ref={contentRef} className="relative" style={{ width: contentW + headerW(), minHeight: "100%" }}>
          {/* régua — também aceita soltar mídia (cai na faixa certa) */}
          <div className="sticky top-0 z-40 flex" style={{ height: RULER_H }}>
            <div className="sticky left-0 z-50 flex shrink-0 items-center border-b border-r border-[#1c2430] bg-[#10151d] px-2 text-[9px] font-semibold uppercase tracking-wider text-zinc-600" style={{ width: headerW() }}>
              Timeline
            </div>
            <div
              ref={rulerRef}
              className="relative flex-1 cursor-ew-resize touch-none select-none border-b border-[#1c2430] bg-[#10151d]"
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes(MEDIA_DND_TYPE)) e.preventDefault();
              }}
              onDrop={async (e) => {
                e.preventDefault();
                const st = useProject.getState();
                const mediaId = e.dataTransfer.getData(MEDIA_DND_TYPE) || e.dataTransfer.getData("text/plain");
                if (mediaId && st.media.some((m) => m.id === mediaId)) {
                  const meta = st.media.find((m) => m.id === mediaId)!;
                  const trackId = meta.kind === "audio" ? (st.tracks.find((t) => t.kind === "audio")?.id ?? "A1") : (st.tracks.find((t) => t.kind === "video")?.id ?? "V1");
                  let dt = snapTime(timeAtX(e.clientX), "@drop");
                  if (dt > 0 && dt < 26 / zoom) dt = 0; // ímã no início da timeline
                  const out = st.dropMediaAt(mediaId, trackId, dt);
                  if (out?.redirected) toast.info(tr("tl.dropMoved", { track: "", s: out.clip.start.toFixed(1) }));
                  return;
                }
                if (e.dataTransfer.files?.length) {
                  const fallback = st.tracks.find((t) => t.kind === "video") ?? st.tracks[0];
                  if (fallback) await handleDrop(e, fallback);
                }
              }}
              onPointerDown={startScrub}
            >
              {ticks.map((t) => (
                <div key={t} className="absolute bottom-0 flex flex-col items-start" style={{ left: t * zoom }}>
                  <span className="ml-1 text-[9px] tabular-nums text-zinc-500">{fmtTick(t)}</span>
                  <div className="h-2 w-px bg-[#2a3546]" />
                </div>
              ))}
              {markers.map((m) => (
                <button key={m.id} type="button" title={t("tl.markerHint")} aria-label={`${t("tl.marker")} ${fmtTick(m.time)}`}
                  className="absolute top-0 z-10 flex -translate-x-1/2 flex-col items-center"
                  style={{ left: m.time * zoom }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (e.altKey) useProject.getState().removeMarker(m.id);
                    else engine.seek(m.time);
                  }}>
                  <span className="block h-2.5 w-2.5 rotate-45 rounded-[2px] bg-amber-400" />
                  <span className="h-3 w-px bg-amber-400/70" />
                </button>
              ))}
            </div>
          </div>

          {/* faixas */}
          <div onPointerDown={handleTrackAreaPointerDown} className="relative touch-pan-y select-none">
            {tracks.map((track) => {
              const rowClips = clips.filter((c) => c.trackId === track.id);
              return (
                <div
                  key={track.id}
                  className="flex border-b border-[#141a24]"
                  style={{ height: TRACK_H[track.kind] ?? 56 }}
                >
                  {/* cabeçalho da faixa — com menu de botão direito */}
                  <FloatMenu
                    items={[
                      { label: track.muted ? t("tm.unmute") : t("tm.mute"), icon: <VolumeX className="h-3.5 w-3.5" />, onClick: () => useProject.getState().toggleTrack(track.id, "muted") },
                      ...(track.kind !== "audio"
                        ? [{ label: track.hidden ? t("tm.show") : t("tm.hide"), icon: track.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />, onClick: () => useProject.getState().toggleTrack(track.id, "hidden") }]
                        : []),
                      { type: "sep" },
                      { label: t("tm.addVideo"), icon: <Film className="h-3.5 w-3.5 text-emerald-400" />, onClick: () => useProject.getState().addTrack("video") },
                      { label: t("tm.addAudio"), icon: <AudioLines className="h-3.5 w-3.5 text-amber-400" />, onClick: () => useProject.getState().addTrack("audio") },
                      ...(rowClips.length > 1
                        ? [
                            { type: "sep" },
                            {
                              label: t("tm.closeGaps"),
                              icon: <UnfoldHorizontal className="h-3.5 w-3.5 text-sky-400" />,
                              title: t("tm.closeGapsHint"),
                              onClick: () => {
                                useProject.getState().closeTrackGaps(track.id);
                                engine.markDirty();
                                toast.success(t("tm.gapsClosed"));
                              },
                            },
                          ]
                        : []),
                      ...(!rowClips.length && tracks.filter((x) => x.kind === track.kind).length > 1
                        ? [
                            { type: "sep" },
                            { label: t("tm.remove"), icon: <Trash2 className="h-3.5 w-3.5" />, danger: true, onClick: () => useProject.getState().removeTrack(track.id) },
                          ]
                        : []),
                    ] as MenuItem[]}
                  >
                    <div
                      className="sticky left-0 z-40 flex shrink-0 cursor-context-menu items-center gap-0.5 border-r border-[#1c2430] bg-[#0e1320] px-1"
                      style={{ width: headerW() }}
                      title={t("tm.options")}
                    >
                      <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-zinc-400 max-[479px]:hidden">{track.name}</span>
                      {track.kind !== "text" && (
                        <button
                          type="button"
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded ${track.muted ? "text-amber-500" : "text-zinc-500 hover:text-zinc-300"}`}
                          onClick={() => useProject.getState().toggleTrack(track.id, "muted")}
                          title={track.muted ? t("tm.unmuteShort") : t("tm.muteShort")}
                          aria-label={`${track.muted ? t("tm.unmute") : t("tm.mute")}: ${track.name}`}
                          aria-pressed={!!track.muted}
                        >
                          {track.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                        </button>
                      )}
                      {track.kind !== "audio" && (
                        <button
                          type="button"
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded ${track.hidden ? "text-red-500" : "text-zinc-500 hover:text-zinc-300"}`}
                          onClick={() => useProject.getState().toggleTrack(track.id, "hidden")}
                          title={track.hidden ? t("tm.show") : t("tm.hide")}
                          aria-label={`${track.hidden ? t("tm.show") : t("tm.hide")}: ${track.name}`}
                          aria-pressed={!!track.hidden}
                        >
                          {track.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  </FloatMenu>

                  {/* corpo da faixa — aceita soltar mídia/arquivo/pasta */}
                  <div
                    className={`relative flex-1 transition-colors ${dropHint?.trackId === track.id ? "bg-[var(--gc-accent-7)]" : ""}`}
                    data-empty="1"
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes(MEDIA_DND_TYPE)) {
                        e.preventDefault();
                        const want = dropTimeAt(e.clientX);
                        const st = useProject.getState();
                        const gm = gcDrag.mediaId ? st.media.find((m) => m.id === gcDrag.mediaId) : null;
                        if (gm) {
                          const okTrack =
                            (track.kind === "video" && gm.kind !== "audio") ||
                            (track.kind === "audio" && gm.kind === "audio");
                          const tid = okTrack
                            ? track.id
                            : gm.kind === "audio"
                              ? (st.tracks.find((x) => x.kind === "audio")?.id ?? track.id)
                              : (st.tracks.find((x) => x.kind === "video")?.id ?? track.id);
                          const dur = gm.kind === "image" ? 4.8 : gm.duration;
                          const slot = findFreeSlot(st.clips, tid, want, dur);
                          setDropHint({ t: slot.start, trackId: tid, occupied: slot.moved || Math.abs(slot.start - want) > 0.01 });
                        } else {
                          setDropHint({ t: want, trackId: track.id, occupied: false });
                        }
                      }
                    }}
                    onDragLeave={() => setDropHint((d) => (d?.trackId === track.id ? null : d))}
                    onDrop={(e) => void handleDrop(e, track)}
                  >
                    {rowClips.map((c) => (
                      <ClipBlock
                        key={c.id}
                        clip={c}
                        zoom={zoom}
                        selected={selectedIds.includes(c.id)}
                        missing={!!c.mediaId && !media.some((m) => m.id === c.mediaId && !m.missing)}
                        showWave={track.kind !== "audio" ? showWaveOnVideo : true}
                        onDown={onDownStable}
                      />
                    ))}
                    {/* junções de transição entre clipes encostados */}
                    <Junctions rowClips={rowClips} zoom={zoom} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Retângulo de Seleção em Bloco (Estilo Área de Trabalho do Windows) */}
          {marquee && (
            <div
              data-marquee
              className="pointer-events-none absolute z-30 rounded border border-[var(--gc-accent)] bg-[var(--gc-accent)]/20 shadow-[0_0_12px_var(--gc-accent-25)]"
              style={{
                left: headerW() + Math.min(marquee.startX, marquee.currentX),
                top: Math.min(marquee.startY, marquee.currentY),
                width: Math.max(2, Math.abs(marquee.currentX - marquee.startX)),
                height: Math.max(2, Math.abs(marquee.currentY - marquee.startY)),
              }}
            />
          )}

          {/* guia de encaixe (linha laranja) */}
          {snapX !== null && (
            <div className="pointer-events-none absolute inset-y-0 z-30 w-[2px] -translate-x-1/2 bg-amber-400/80 shadow-[0_0_8px_rgba(251,191,36,0.6)]" style={{ left: headerW() + snapX }} aria-hidden />
          )}
          {/* indicador de soltar — verde = cai onde soltou; âmbar = espaço ocupado,
              mostra o vão livre mais próximo onde o clipe vai entrar */}
          {dropHint && (
            <div
              className={`pointer-events-none absolute bottom-1 z-30 w-[2px] -translate-x-1/2 shadow-[0_0_8px_var(--gc-accent-8)] ${
                dropHint.occupied ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" : "bg-[var(--gc-accent)]"
              }`}
              style={{ left: headerW() + dropHint.t * zoom, top: rowTop[dropHint.trackId] ?? RULER_H, height: TRACK_H[tracks.find((t) => t.id === dropHint.trackId)?.kind ?? "video"] ?? 56 }}
              aria-hidden
            >
              {dropHint.occupied && (
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-amber-400/95 px-1.5 py-0.5 text-[8px] font-bold text-black">
                  ocupado → aqui
                </span>
              )}
            </div>
          )}

          {/* playhead (a setinha) */}
          <PlayheadMarker zoom={zoom} onScrub={startScrub} />
        </div>
      </div>

      {clips.length === 0 && (
        <div className="pointer-events-none absolute bottom-8 right-2 flex justify-center" style={{ left: headerW() + 8 }}>
          <p
            className="w-full min-w-0 flex-1 max-w-xl rounded-2xl border border-[#232d3d] bg-[#121722]/95 px-3 py-2 whitespace-normal break-words text-center text-[11px] leading-snug text-zinc-500 sm:rounded-full sm:px-4"
            dangerouslySetInnerHTML={{
              __html: t("tl.empty").replace("arraste pra cá", "<b class='text-[var(--gc-accent)]'>arraste pra cá</b>").replace(/click on the \+/i, "<b class='text-[var(--gc-accent)]'>click on the +</b>").replace("arrastra aquí", "<b class='text-[var(--gc-accent)]'>arrastra aquí</b>"),
            }}
          />
        </div>
      )}

      {/* barra flutuante do MODO SELEÇÃO (duplo clique num clipe) */}
      {batchMode && (
        <div className="absolute left-1/2 top-2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--gc-accent-50)] bg-[#121722]/95 px-3 py-1.5 shadow-[0_0_20px_var(--gc-accent-25)] backdrop-blur">
          <ListChecks className="h-4 w-4 text-[var(--gc-accent)]" />
          <span className="text-[11px] font-medium text-zinc-200">
            {t("sel.mode")} · {t("sel.count", { n: selectedIds.length })}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-6 gap-1 rounded-full border-[#2a3546] bg-transparent px-2.5 text-[10px] text-zinc-200 hover:bg-[#1c2430]"
            disabled={selectedIds.length < 2}
            onClick={() => { if (useProject.getState().groupSelected()) engine.markDirty(); }}
          >
            {t("tl.group")}
          </Button>
          <Button
            size="sm"
            className="h-6 gap-1 rounded-full bg-red-500/90 px-2.5 text-[10px] font-semibold text-white hover:bg-red-500"
            disabled={!selectedIds.length}
            onClick={() => {
              const st = useProject.getState();
              const n = st.deleteSelected();
              toast.info(t("sel.deletedN", { n }));
              engine.markDirty();
            }}
          >
            <Trash2 className="h-3 w-3" /> {t("sel.delete")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-6 gap-1 rounded-full border-[#2a3546] bg-transparent px-2.5 text-[10px] text-zinc-300 hover:bg-[#1c2430]"
            onClick={() => {
              useProject.getState().setBatchMode(false);
              useProject.getState().deselectAll();
            }}
          >
            <X className="h-3 w-3" /> {t("sel.exit")}
          </Button>
        </div>
      )}

      <SilenceDialog open={silenceOpen} onOpenChange={setSilenceOpen} />
      <TranscriptDialog open={transcriptOpen} onOpenChange={setTranscriptOpen} />
      <BatchAudioDialog open={batchAudioOpen} onOpenChange={setBatchAudioOpen} />

      {/* juntar clipes: todas as faixas ou uma específica */}
      <Dialog open={joinOpen} onOpenChange={setJoinOpen}>
        <DialogContent className="max-w-sm border-[#232d3d] bg-[#121722] text-zinc-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Combine className="h-4 w-4 text-sky-400" /> {t("join.title")}
            </DialogTitle>
            <DialogDescription className="text-zinc-500">{t("join.hint")}</DialogDescription>
          </DialogHeader>
          <div className="max-h-64 space-y-1.5 overflow-y-auto py-1">
            <button
              type="button"
              onClick={() => {
                const n = useProject.getState().closeAllGaps();
                engine.markDirty();
                setJoinOpen(false);
                toast.success(n ? t("join.doneAll", { n }) : t("join.already"));
              }}
              className="flex w-full items-center gap-2 rounded-lg border border-[var(--gc-accent-40)] bg-[var(--gc-accent-10)] px-3 py-2.5 text-left transition hover:bg-[var(--gc-accent-20)]"
            >
              <UnfoldHorizontal className="h-4 w-4 text-[var(--gc-accent)]" />
              <span>
                <span className="block text-xs font-semibold text-[var(--gc-accent)]">{t("join.all")}</span>
                <span className="block text-[10px] text-zinc-500">{t("join.allHint")}</span>
              </span>
            </button>
            {tracks.filter((tr) => clips.some((c) => c.trackId === tr.id)).map((tr) => (
              <button
                key={tr.id}
                type="button"
                onClick={() => {
                  useProject.getState().closeTrackGaps(tr.id);
                  engine.markDirty();
                  setJoinOpen(false);
                  toast.success(t("join.doneTrack", { name: tr.name }));
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-[#2a3546] px-3 py-2 text-left transition hover:border-[#3a4759]"
              >
                {tr.kind === "video" ? <Film className="h-4 w-4 text-emerald-400" /> : tr.kind === "audio" ? <AudioLines className="h-4 w-4 text-amber-400" /> : <TypeIcon className="h-4 w-4 text-zinc-400" />}
                <span>
                  <span className="block text-xs font-medium text-zinc-200">{t("join.track", { name: tr.name })}</span>
                  <span className="block text-[10px] text-zinc-500">{t("join.nClips", { n: clips.filter((c) => c.trackId === tr.id).length })}</span>
                </span>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* formato do vídeo difere do projeto → oferece mudar */}
      <Dialog open={!!askAspect} onOpenChange={(v) => !v && setAskAspect(null)}>
        <DialogContent className="max-w-sm border-[#232d3d] bg-[#121722] text-zinc-200">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MonitorPlay className="h-4 w-4 text-[var(--gc-accent)]" /> {t("ask.title")}
            </DialogTitle>
            <DialogDescription className="text-zinc-500">
              {askAspect && (
                <>
                  {t("ask.question", {
                    name: askAspect.name,
                    w: askAspect.w,
                    h: askAspect.h,
                    orient: askAspect.w > askAspect.h ? t("ex.horizontal") : askAspect.w === askAspect.h ? t("ex.square") : t("ex.vertical"),
                  })}
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2 py-1">
            <button
              type="button"
              onClick={() => {
                if (!askAspect) return;
                // redimensiona mantendo a QUALIDADE do projeto (menor lado atual)
                const p = useProject.getState().project;
                const vertical = askAspect.h > askAspect.w;
                const short = Math.min(p.width, p.height);
                useProject.getState().setProject({
                  width: vertical ? short : Math.round(short * (askAspect.w / askAspect.h) / 2) * 2,
                  height: vertical ? Math.round(short * (askAspect.h / askAspect.w) / 2) * 2 : short,
                });
                engine.markDirty();
                setAskAspect(null);
                toast.success(t("ask.changed"), { description: t("ask.changedDesc") });
              }}
              className="rounded-lg border border-[var(--gc-accent-50)] bg-[var(--gc-accent-10)] px-3 py-2.5 text-xs font-semibold text-[var(--gc-accent)] transition hover:bg-[var(--gc-accent-20)]"
            >
              {t("ask.change", { r: askAspect ? `${askAspect.w}×${askAspect.h}` : "" })}
            </button>
            <button
              type="button"
              onClick={() => setAskAspect(null)}
              className="rounded-lg border border-[#2a3546] px-3 py-2.5 text-xs text-zinc-300 transition hover:bg-[#1c2430]"
            >
              {t("ask.keep", { r: `${useProject.getState().project.width}×${useProject.getState().project.height}` })}
            </button>
          </div>
          <p className="text-[10px] leading-relaxed text-zinc-600">
            {t("ask.keepHint")}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------- junções de transição ----------
function Junctions({ rowClips, zoom }: { rowClips: Clip[]; zoom: number }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const junctions: { left: Clip; right: Clip }[] = [];
  const sorted = [...rowClips].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    // transição só onde faz sentido: vídeo/imagem/texto (áudio ganha FADE, não transição)
    if (sorted[i].kind === "audio" || sorted[i - 1].kind === "audio") continue;
    if (Math.abs(clipEnd(sorted[i - 1]) - sorted[i].start) < 0.06) {
      junctions.push({ left: sorted[i - 1], right: sorted[i] });
    }
  }
  if (!junctions.length) return null;
  return (
    <>
      {junctions.map(({ left, right }) => (
        <TransitionJunction
          key={`j-${left.id}-${right.id}`}
          left={left}
          right={right}
          zoom={zoom}
          open={openId === right.id}
          onOpenChange={(v) => setOpenId(v ? right.id : null)}
        />
      ))}
    </>
  );
}

function TransitionJunction({
  left, right, zoom, open, onOpenChange,
}: {
  left: Clip;
  right: Clip;
  zoom: number;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const trans = right.transitionIn;
  const x = right.start * zoom - 9;
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          className={`absolute top-1/2 z-30 flex h-[18px] w-[18px] -translate-y-1/2 items-center justify-center rounded-full border text-[9px] shadow transition ${
            trans && trans.type !== "none"
              ? "border-fuchsia-400/70 bg-[#2b1a3d] text-fuchsia-300 hover:bg-[#3a2450]"
              : "border-[#3a4759] bg-[#121722] text-zinc-500 opacity-70 hover:opacity-100 hover:text-fuchsia-300"
          }`}
          style={{ left: x }}
          title={tr("cm.transitionMenu")}
          aria-label={tr("cm.transitionMenu")}
        >
          <ArrowRightFromLine className="h-2.5 w-2.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-[min(15rem,calc(100dvw-1rem))] border-[#232d3d] bg-[#121722] text-zinc-200" sideOffset={6}>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{tr("cm.transitionMenu")}</p>
        <p className="mb-2 text-[10px] text-zinc-500">{tr("cm.transitionMenu")}</p>
        <div className="mb-2 grid grid-cols-2 gap-1">
          {TRANSITIONS.map((tt) => (
            <button
              key={tt.type}
              onClick={() => useProject.getState().setTransition(right.id, tt.type === "none" ? undefined : { type: tt.type as TransitionType, duration: trans?.duration ?? 0.5 })}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[10px] transition ${
                (trans?.type ?? "none") === tt.type
                  ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)]"
                  : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
              }`}
            >
              <span className="w-3 text-center">{tt.icon}</span> {tr(`trans.${tt.type}`)}
            </button>
          ))}
        </div>
        {trans && trans.type !== "none" && (
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10px] text-zinc-500">{tr("ins.duration")}</span>
              <span className="font-mono text-[10px] text-[var(--gc-accent)]">{trans.duration.toFixed(2)}s</span>
            </div>
            <Slider
              value={[trans.duration]}
              min={0.1}
              max={Math.min(2, right.duration * 0.9, left.duration * 0.9)}
              step={0.05}
              aria-label={tr("ins.duration")}
              onValueChange={(v) => useProject.getState().updateClip(right.id, { transitionIn: { ...trans, duration: v[0] } }, { history: false })}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function PlayheadMarker({ zoom, onScrub }: { zoom: number; onScrub: (e: React.PointerEvent) => void }) {
  // perf: sem assinatura React do playhead — a posição vai direto pro DOM
  // via transform (compositor) numa assinatura do store. Antes: re-render
  // deste componente a cada frame + `left` (layout) com sombra repintando.
  const hostRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const duration = usePlayback((s) => s.duration);

  useEffect(() => {
    let lastAriaAt = 0;
    const apply = (playhead: number, dur: number) => {
      const el = hostRef.current;
      if (el) el.style.transform = `translate3d(${headerW() + playhead * zoom}px, 0, 0)`;
      // aria a no máximo ~4Hz (leitor de tela não precisa de 30 valores/s)
      const now = performance.now();
      const slider = sliderRef.current;
      if (slider && now - lastAriaAt > 250) {
        lastAriaAt = now;
        slider.setAttribute("aria-valuenow", String(Math.round(Math.min(playhead, dur) * 100) / 100));
        slider.setAttribute("aria-valuetext", `${fmtTime(playhead)} / ${fmtTime(dur)}`);
      }
    };
    const st = usePlayback.getState();
    apply(st.playhead, st.duration);
    const unsub = usePlayback.subscribe((s) => apply(s.playhead, s.duration));
    // headerW() depende da largura da janela — reaplica ao redimensionar
    const onResize = () => {
      const s = usePlayback.getState();
      apply(s.playhead, s.duration);
    };
    addEventListener("resize", onResize);
    return () => {
      unsub();
      removeEventListener("resize", onResize);
    };
  }, [zoom]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const { playhead, duration: dur } = usePlayback.getState();
    const step = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = playhead + step;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = playhead - step;
    else if (e.key === "PageUp") next = playhead + 10;
    else if (e.key === "PageDown") next = playhead - 10;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = dur;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    engine.seek(Math.max(0, Math.min(dur, next)));
  };
  return (
    <div
      ref={hostRef}
      className="pointer-events-none absolute inset-y-0 left-0 z-30 w-0 will-change-transform"
    >
      <div className="absolute inset-y-0 w-[2px] -translate-x-1/2 bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.7)]" aria-hidden />
      <div className="gc-playhead-knob absolute -top-0 left-0 h-3.5 w-3 -translate-x-1/2 rounded-b-[3px] bg-red-500" style={{ clipPath: "polygon(0 0, 100% 0, 100% 45%, 50% 100%, 0 45%)" }} aria-hidden />
      {/* alça invisível grande pra pegar a agulha com o dedo (só no topo,
          não rouba o arraste dos clipes embaixo) */}
      <div
        ref={sliderRef}
        data-no-marquee
        role="slider"
        tabIndex={0}
        aria-label={tr("a11y.playhead")}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 100) / 100}
        aria-valuenow={0}
        aria-valuetext={`${fmtTime(0)} / ${fmtTime(duration)}`}
        className="pointer-events-auto absolute -top-1 left-0 h-12 w-10 -translate-x-1/2 cursor-ew-resize touch-none rounded outline-none focus-visible:outline-2 focus-visible:outline-red-400"
        onPointerDown={(e) => { e.stopPropagation(); onScrub(e); }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

/**
 * Barrinha de som da toolbar: movida pro PreviewStage — virou o medidor
 * horizontal estilo OBS (DbMeter), maior e com os números de decibéis.
 */

interface ClipBlockProps {
  clip: Clip;
  zoom: number;
  selected: boolean;
  missing: boolean;
  showWave: boolean;
  onDown: (e: React.PointerEvent, clip: Clip, mode: "move" | "left" | "right") => void;
}

/** Clipe na timeline — memoizado: mexer UM clipe não re-renderiza todos os outros. */
const ClipBlock = memo(function ClipBlock({ clip, zoom, selected, missing, showWave, onDown }: ClipBlockProps) {
  const media = useProject((s) => s.media.find((m) => m.id === clip.mediaId));
  const batchMode = useProject((s) => s.batchMode);
  // idioma mudou? os itens do menu de botão direito acompanham (memo precisa
  // de um motivo pra re-renderizar)
  const lang = useLang((s) => s.lang);
  void lang;
  const splitKey = useComboLabel("split");
  const delKey = useComboLabel("delete");
  const copyKey = useComboLabel("copy");
  const cutKey = useComboLabel("cut");
  const pasteKey = useComboLabel("paste");
  const dupKey = useComboLabel("duplicate");
  const w = Math.max(10, clip.duration * zoom);
  const left = clip.start * zoom;
  const kindStyle =
    clip.kind === "video"
      ? "border-emerald-500/40 bg-gradient-to-b from-[#0b3b2a] to-[#0a2e21]"
      : clip.kind === "image"
        ? "border-teal-500/40 bg-gradient-to-b from-[#0b363b] to-[#0a2b2f]"
        : clip.kind === "audio"
            ? "border-amber-500/40 bg-gradient-to-b from-[#3b2e0b] to-[#2e250a]"
            : "border-zinc-400/40 bg-gradient-to-b from-[#23272f] to-[#1c2027]";
  const hasTrans = !!clip.transitionIn && clip.transitionIn.type !== "none";

  // ---- itens do menu de botão direito (menu PRÓPRIO: não pisca) ----
  const items: MenuItem[] = [
    {
      label: tr("cm.cutAt"),
      icon: <Scissors className="h-3.5 w-3.5 text-[var(--gc-accent)]" />,
      kbd: splitKey,
      onClick: () => {
        useProject.getState().select(clip.id);
        useProject.getState().splitAt(usePlayback.getState().playhead);
        engine.markDirty();
      },
    },
    { label: tr("cm.copy"), icon: <Copy className="h-3.5 w-3.5" />, kbd: copyKey, onClick: () => useProject.getState().copyClip(clip.id) },
    {
      label: tr("cm.cut"),
      icon: <ScissorsIcon className="h-3.5 w-3.5" />,
      kbd: cutKey,
      onClick: () => {
        useProject.getState().copyClip(clip.id);
        useProject.getState().deleteClip(clip.id);
      },
    },
    {
      label: tr("cm.pasteHere"),
      icon: <ClipboardPaste className="h-3.5 w-3.5" />,
      kbd: pasteKey,
      onClick: () => {
        useProject.getState().select(clip.id);
        useProject.getState().pasteAtPlayhead();
      },
    },
    { label: tr("cm.duplicate"), icon: <Copy className="h-3.5 w-3.5" />, kbd: dupKey, onClick: () => useProject.getState().duplicateClip(clip.id) },
  ];
  if (clip.kind === "video" || clip.kind === "audio") {
    items.push({
      label: clip.muted ? tr("cm.unmute") : tr("cm.mute"),
      icon: clip.muted ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />,
      onClick: () => useProject.getState().updateClip(clip.id, { muted: !clip.muted }),
    });
  }
  if (clip.kind === "video" && clip.videoHidden) {
    items.push({
      label: tr("cm.showScene"),
      icon: <Eye className="h-3.5 w-3.5" />,
      onClick: () => useProject.getState().updateClip(clip.id, { videoHidden: false }),
    });
  }
  if (clip.kind === "video") {
    items.push({
      label: tr("cm.extractAudio"),
      icon: <AudioLinesIcon className="h-3.5 w-3.5 text-amber-400" />,
      onClick: () => {
        const tid = toast.loading(tr("cm.extracting"));
        useProject
          .getState()
          .extractAudio(clip.id)
          .then((audio) => {
            engine.markDirty();
            if (audio) {
              toast.success(tr("cm.extractDone"), {
                id: tid,
                description: tr("cm.extractDoneDesc", { s: audio.start.toFixed(1) }),
              });
            } else {
              toast.error(tr("cm.extractFail"), { id: tid });
            }
          });
      },
    });
  }
  if (clip.kind === "video" || clip.kind === "audio") {
    if (clip.mediaId) {
      items.push({
        label: tr("cm.trimParts"),
        icon: <Scissors className="h-3.5 w-3.5 text-[var(--gc-accent)]" />,
        title: tr("cm.trimPartsHint"),
        onClick: () => {
          // abre o TrimDialog ancorado NESTE clipe (1ª subparte = in/out dele)
          openTrimDialog({ mediaId: clip.mediaId!, clipId: clip.id });
        },
      });
    }
    items.push({
      label: tr("cm.silence"),
      icon: <AudioWaveform className="h-3.5 w-3.5 text-[var(--gc-accent)]" />,
      onClick: () => {
        useProject.getState().select(clip.id);
        window.dispatchEvent(new CustomEvent("galaxycut:opensilence"));
      },
    });
    items.push({
      label: clip.enhance ? "Desativar Melhoria de Áudio" : "Melhorar Áudio (Estilo OBS)",
      icon: <Wand2 className="h-3.5 w-3.5 text-[var(--gc-accent)]" />,
      onClick: () => {
        const nextState = !clip.enhance;
        useProject.getState().updateClip(clip.id, {
          enhance: nextState,
          audioFilters: nextState ? (clip.audioFilters || DEFAULT_AUDIO_FILTERS) : undefined,
        });
        engine.markDirty();
        toast.success(nextState ? "Melhoria de áudio ativada!" : "Melhoria de áudio desativada.");
      },
    });
    items.push({
      label: "Melhorar Áudio em Lote...",
      icon: <Wand2 className="h-3.5 w-3.5 text-sky-400" />,
      onClick: () => {
        window.dispatchEvent(new CustomEvent("galaxycut:openbatchaudio"));
      },
    });
  }
  items.push({ type: "sep" });
  if (clip.kind === "audio") {
    // áudio não tem transição VISUAL — o que faz sentido é FADE (abrir/fechar o som)
    items.push({
      type: "submenu",
      label: tr("cm.fadeMenu"),
      icon: <ArrowRightFromLine className="h-3.5 w-3.5 text-amber-400" />,
      children: [
        ...[0.3, 0.5, 1, 2].map((s) => ({
          label: tr("cm.fadeIn", { s }),
          onClick: () => {
            useProject.getState().updateClip(clip.id, { fadeIn: s });
            engine.markDirty();
          },
        })),
        { type: "sep" as const },
        ...[0.3, 0.5, 1, 2].map((s) => ({
          label: tr("cm.fadeOut", { s }),
          onClick: () => {
            useProject.getState().updateClip(clip.id, { fadeOut: s });
            engine.markDirty();
          },
        })),
        ...((clip.fadeIn > 0 || clip.fadeOut > 0)
          ? [{
              label: tr("cm.removeFades"),
              danger: true,
              onClick: () => {
                useProject.getState().updateClip(clip.id, { fadeIn: 0, fadeOut: 0 });
                engine.markDirty();
              },
            }]
          : []),
      ],
    });
  } else {
    items.push({
      type: "submenu",
      label: tr("cm.transitionMenu"),
      icon: <ArrowRightFromLine className="h-3.5 w-3.5 text-fuchsia-400" />,
      children: TRANSITIONS.map((tt) => ({
        label: tr(`trans.${tt.type}`),
        onClick: () =>
          useProject.getState().setTransition(clip.id, tt.type === "none" ? undefined : { type: tt.type as TransitionType, duration: clip.transitionIn?.duration ?? 0.5 }),
      })),
    });
  }
  items.push(
    { type: "sep" },
    {
      label: tr("cm.closeGap"),
      icon: <ArrowLeftToLine className="h-3.5 w-3.5 text-sky-400" />,
      title: tr("cm.closeGapHint"),
      onClick: () => {
        useProject.getState().closeGapBefore(clip.id);
        engine.markDirty();
      },
    },
    {
      label: tr("cm.delete"),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      kbd: delKey,
      danger: true,
      onClick: () => useProject.getState().deleteClip(clip.id),
    },
    {
      label: tr("cm.deleteClose"),
      icon: <UnfoldHorizontal className="h-3.5 w-3.5" />,
      danger: true,
      title: tr("cm.deleteCloseHint"),
      onClick: () => {
        useProject.getState().deleteClip(clip.id, true);
        engine.markDirty();
      },
    }
  );

  return (
    <FloatMenu items={items}>
      <div
        data-clip-root
        className={`group gc-clip absolute bottom-1 top-1 touch-none select-none overflow-hidden rounded-md border text-[10px] transition-shadow ${kindStyle} ${
          selected
            ? batchMode
              ? "z-20 ring-2 ring-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.4)]"
              : "z-20 ring-2 ring-[var(--gc-accent)] shadow-[0_0_12px_var(--gc-accent-35)]"
            : "hover:brightness-125"
        } ${missing ? "border-red-500/60" : ""}`}
        style={{ left, width: w }}
        onPointerDown={(e) => onDown(e, clip, "move")}
        onDoubleClick={(e) => {
          if (e.button !== 0) return;
          const st = useProject.getState();
          if (!st.batchMode) {
            st.setBatchMode(true);
            st.select(clip.id);
            toast.info(tr("tl.batchOn"), { description: tr("tl.batchOnDesc") });
          } else {
            st.toggleSelect(clip.id);
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={tr("cm.clipLabel", { kind: clip.kind, s: Math.round(clip.duration * 10) / 10 })}
        onKeyDown={(e) => {
          // B-08: teclado de verdade — Enter/Espaço seleciona, setas movem
          const st = useProject.getState();
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            st.select(clip.id);
          } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            // acessibilidade: menu do clipe sem mouse
            e.preventDefault();
            st.select(clip.id);
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            e.currentTarget.dispatchEvent(
              new MouseEvent("contextmenu", { bubbles: true, clientX: r.left + 8, clientY: r.bottom + 4 })
            );
          } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            const step = (e.shiftKey ? 1 : 0.1) * (e.key === "ArrowLeft" ? -1 : 1);
            st.pushHistory();
            st.moveClipLive(clip.id, Math.max(0, clip.start + step), clip.trackId);
          }
        }}
      >
        <ClipContent clip={clip} zoom={zoom} media={media} missing={missing} showWave={showWave} hasTrans={hasTrans} />
        {/* Fase 3: ⋯ VISÍVEL — ninguém precisa adivinhar o botão direito.
            Abre o mesmo menu do contextmenu, ancorado no botão. */}
        {w >= 40 && (
          <button
            type="button"
            aria-label={tr("cp.clipMenu")}
            title={tr("cp.clipMenu")}
            className={`gc-clip-menu absolute right-0.5 top-0.5 z-20 flex h-6 w-6 items-center justify-center rounded-md bg-black/55 text-zinc-100 transition-opacity hover:bg-black/80 focus-visible:opacity-100 ${
              selected ? "opacity-100" : "opacity-60 group-hover:opacity-100"
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              useProject.getState().select(clip.id);
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              e.currentTarget.dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true, clientX: r.right - 218, clientY: r.bottom + 4 })
              );
            }}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </button>
        )}
        {/* alças de trim */}
        <div
          className="gc-trim-handle absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize touch-none bg-white/0 transition group-hover:bg-white/25"
          onPointerDown={(e) => onDown(e, clip, "left")}
          title={tr("cm.trimLeft")}
          aria-label={tr("cm.trimLeft")}
        />
        <div
          className="gc-trim-handle absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize touch-none bg-white/0 transition group-hover:bg-white/25"
          onPointerDown={(e) => onDown(e, clip, "right")}
          title={tr("cm.trimRight")}
          aria-label={tr("cm.trimRight")}
        />
      </div>
    </FloatMenu>
  );
});

function ClipContent({
  clip, zoom, media, missing, showWave, hasTrans,
}: {
  clip: Clip;
  zoom: number;
  media?: { thumbnail?: string; peaks?: number[]; duration: number; name: string };
  missing: boolean;
  showWave: boolean;
  hasTrans: boolean;
}) {
  const showWaveform = (clip.kind === "audio" || clip.kind === "video") && showWave && !clip.muted && !!media?.peaks?.length;
  // v7.3: selo de efeitos visuais aplicados (o dono pediu: aplicou efeito,
  // o clipe mostra que tem efeito)
  const hasFx =
    clip.brightness !== 1 || clip.contrast !== 1 || clip.saturation !== 1 ||
    clip.blur > 0 || clip.hue !== 0 || clip.sepia > 0 || clip.grayscale > 0 ||
    clip.opacity < 1 || clip.rotation !== 0 || clip.scale !== 1;
  return (
    <div className="pointer-events-none absolute inset-0">
      {(clip.kind === "video" || clip.kind === "image") && media?.thumbnail && (
        <div
          className="absolute inset-0 opacity-80"
          style={{ backgroundImage: `url(${media.thumbnail})`, backgroundRepeat: "repeat-x", backgroundSize: "auto 100%" }}
        />
      )}
      {showWaveform ? (
        <>
          <Waveform peaks={media!.peaks!} mediaDuration={media!.duration} clip={clip} color={clip.kind === "audio" ? "rgba(251,191,36,0.75)" : "rgba(52,211,153,0.55)"} />
          {clip.kind === "video" && <div className="absolute inset-0 bg-black/30" />}
        </>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 z-[5] flex items-center gap-1 bg-black/45 px-1 py-[1px] text-[9px] text-zinc-200">
        {clip.kind === "video" ? (
          <Film className="h-2.5 w-2.5 text-emerald-400" />
        ) : clip.kind === "image" ? (
          <ImageIcon className="h-2.5 w-2.5 text-teal-400" />
        ) : clip.kind === "audio" ? (
          <Music2 className="h-2.5 w-2.5 text-amber-400" />
        ) : (
          <TypeIcon className="h-2.5 w-2.5 text-zinc-300" />
        )}
        <span className="min-w-0 truncate">
          {missing ? "mídia ausente" : clip.kind === "compound" ? (clip.compoundName ?? "Compound") : clip.kind === "text" ? (clip.text?.content ?? "Texto") : media?.name}
        </span>
        <span className="ml-auto shrink-0 tabular-nums opacity-70">{(Math.round(clip.duration * 10) / 10).toFixed(1)}s</span>
        {clip.enhance && <Wand2 className="h-2.5 w-2.5 text-[var(--gc-accent)]" />}
        {clip.keyframes && clip.keyframes.length > 0 && (
          <span className="flex items-center gap-0.5 rounded-sm bg-amber-500/25 px-0.5 text-[8px] font-bold leading-none text-amber-300" title={tr("a11y.kfCount", { n: clip.keyframes.length })}>
            <span className="text-[7px]">◆</span>{clip.keyframes.length}
          </span>
        )}
        {clip.animation && (clip.animation.inType || clip.animation.outType || clip.animation.comboType) && (
          <span className="flex items-center gap-0.5 rounded-sm bg-[var(--gc-accent-25)] px-0.5 text-[8px] font-bold leading-none text-[var(--gc-accent-text)]" title={tr("a11y.animActive")}>
            <Wand2 className="h-2 w-2" />anim
          </span>
        )}
        {clip.effects && clip.effects.filter((e) => e.enabled).length > 0 && (
          <span className="flex items-center gap-0.5 rounded-sm bg-emerald-500/25 px-0.5 text-[8px] font-bold leading-none text-emerald-300" title={tr("a11y.fxCount", { n: clip.effects.filter((e) => e.enabled).length })}>
            <Sparkles className="h-2 w-2" />{clip.effects.filter((e) => e.enabled).length}fx
          </span>
        )}
        {hasFx && !clip.effects?.length && !clip.keyframes?.length && (
          <span className="flex items-center gap-0.5 rounded-sm bg-fuchsia-500/20 px-0.5 text-[8px] font-bold leading-none text-fuchsia-300" title={tr("tl.fxBadge")}>
            <Sparkles className="h-2 w-2" />fx
          </span>
        )}
        {isFreezeClip(clip) ? (
          <span className="flex shrink-0 items-center rounded-sm bg-cyan-500/30 px-1 py-[2px] text-cyan-100" title={tr("tl.freezeBadge")}>
            <Snowflake className="h-2.5 w-2.5" aria-hidden />
          </span>
        ) : hasSpeedCurve(clip) ? (
          <span className="flex shrink-0 items-center rounded-sm bg-violet-500/30 px-1 py-[2px] text-violet-100" title={tr("tl.curveBadge")}>
            <Spline className="h-2.5 w-2.5" aria-hidden />
          </span>
        ) : clip.speed !== 1 ? (
          <span className="shrink-0 rounded-sm bg-sky-500/25 px-1 py-[2px] text-[9px] font-bold leading-none text-sky-200" title={tr("tl.speedBadge")}>
            {clip.speed}×
          </span>
        ) : null}
        {clip.reversed && (
          <span className="flex shrink-0 items-center rounded-sm bg-orange-500/30 px-1 py-[2px] text-orange-100" title={tr("tl.reverseBadge")}>
            <Rewind className="h-2.5 w-2.5" aria-hidden />
          </span>
        )}
        {clip.muted && <VolumeX className="h-2.5 w-2.5 text-amber-400" />}
        {clip.videoHidden && <EyeOff className="h-2.5 w-2.5 text-sky-400" />}
        {hasTrans && <ArrowRightFromLine className="h-2.5 w-2.5 text-fuchsia-400" />}
      </div>
      {/* Marcadores visuais dos Losangos (Keyframes ◆) ao longo do clipe */}
      {clip.keyframes && clip.keyframes.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 top-1 z-10">
          {clip.keyframes.map((k) => (
            <div
              key={k.id}
              className="absolute top-0 h-2 w-2 -translate-x-1/2 rotate-45 border border-amber-300 bg-amber-400 shadow-[0_0_4px_#f59e0b]"
              style={{ left: `${(k.time / clip.duration) * 100}%` }}
              title={tr("a11y.kfAt", { s: k.time.toFixed(2) })}
            />
          ))}
        </div>
      )}
      {/* Faixas de tempo de efeitos customizados */}
      {clip.effects && clip.effects.some((e) => e.enabled && (e.start || e.duration !== undefined)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-10 h-1">
          {clip.effects.filter((e) => e.enabled && ((e.start ?? 0) > 0 || e.duration !== undefined)).map((eff) => {
            const effStart = eff.start ?? 0;
            const effDur = eff.duration !== undefined ? eff.duration : (clip.duration - effStart);
            const leftPct = Math.max(0, Math.min(100, (effStart / clip.duration) * 100));
            const widthPct = Math.max(2, Math.min(100 - leftPct, (effDur / clip.duration) * 100));
            return (
              <div
                key={`eff-range-${eff.id}`}
                className="absolute top-0 h-1 rounded-sm bg-emerald-400 shadow-[0_0_4px_#10b981]"
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={tr("a11y.fxRange", { a: effStart.toFixed(1), b: (effStart + effDur).toFixed(1) })}
              />
            );
          })}
        </div>
      )}
      {clip.fadeIn > 0 && <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-white/25 to-transparent" style={{ width: clip.fadeIn * zoom }} />}
      {clip.fadeOut > 0 && <div className="absolute inset-y-0 right-0 bg-gradient-to-l from-white/25 to-transparent" style={{ width: clip.fadeOut * zoom }} />}
      {missing && <TriangleAlert className="absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 text-red-400" />}
    </div>
  );
}

function Waveform({ peaks, mediaDuration, clip, color }: { peaks: number[]; mediaDuration: number; clip: Clip; color?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // deps por CAMPO (não [clip]): arrastar o clipe troca o objeto a cada
  // frame e redesenhava a waveform inteira mesmo sem mudar a forma dela
  const { inPoint, outPoint, duration, speed, speedCurve, reversed } = clip;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    // backing com teto de 1024px e DPR 1: waveform é enfeite de fundo do
    // clipe — em zoom alto/DPR 2 o canvas passava de 4000px de largura
    const w = Math.max(10, Math.min(1024, cv.clientWidth || 10));
    const h = cv.clientHeight || 30;
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color ?? "rgba(251, 191, 36, 0.75)";
    const mid = h / 2;
    const mapClip = { inPoint, outPoint, duration, speed, speedCurve, reversed };
    for (let x = 0; x < w; x++) {
      const t = sourceTimeAt(mapClip, (x / w) * duration);
      const idx = Math.min(peaks.length - 1, Math.max(0, Math.floor((t / mediaDuration) * peaks.length)));
      const amp = peaks[idx] * (h / 2 - 3);
      ctx.fillRect(x, mid - amp, 1, amp * 2 || 1);
    }
  }, [peaks, mediaDuration, inPoint, outPoint, duration, speed, speedCurve, reversed, color]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}
