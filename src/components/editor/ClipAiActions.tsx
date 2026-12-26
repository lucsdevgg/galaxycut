// GalaxyCut — ações de IA no clipe selecionado (Fase 4):
// remover fundo (MODNet local) e auto-reframe (rosto/saliência).
// Escuta os eventos da paleta Ctrl+K e do menu do clipe.
"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { useProject, usePlayback } from "@/lib/editor/store";
import { registry } from "@/lib/editor/media";
import { engine } from "@/lib/editor/playback";
import { makeClip } from "@/lib/editor/types";
import { removeBackground } from "@/lib/editor/bgRemove";
import { bakeBackgroundRemovedVideo } from "@/lib/editor/bgVideo";
import { buildCorrections, estimateShift, suggestedZoom } from "@/lib/editor/stabilize";
import { sourceTimeAt } from "@/lib/editor/timeMap";
import { reframeTransform, saliencyCenter, type SubjectBox } from "@/lib/editor/reframe";
import { t as tr } from "@/lib/editor/i18n";

async function frameBlobOf(clipId: string): Promise<Blob | null> {
  const st = useProject.getState();
  const clip = st.clips.find((c) => c.id === clipId);
  if (!clip?.mediaId) return null;
  if (clip.kind === "image") return registry.getBlob(clip.mediaId) ?? null;
  if (clip.kind !== "video") return null;
  const el = engine.getElement(clip.id);
  if (!(el instanceof HTMLVideoElement) || !el.videoWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = el.videoWidth;
  canvas.height = el.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(el, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

async function doBgRemove() {
  const st = useProject.getState();
  const clip = st.clips.find((c) => c.id === st.selectedId);
  if (!clip || (clip.kind !== "image" && clip.kind !== "video")) {
    toast.info(tr("bg.needImage"));
    return;
  }
  const src = await frameBlobOf(clip.id);
  if (!src) {
    toast.error(tr("bg.fail"));
    return;
  }
  const tid = toast.loading(tr("bg.working"));
  try {
    const cut = await removeBackground(src, (pct) => {
      if (pct < 1) toast.loading(tr("bg.downloading", { pct: Math.round(pct * 100) }), { id: tid });
    });
    const meta = await registry.importFile(cut, `recorte-${Date.now()}.png`);
    const cur = useProject.getState();
    cur.addMedia(meta);
    const trackId =
      cur.tracks.find((x) => x.id === "V3")?.id ??
      cur.tracks.find((x) => x.kind === "video")?.id;
    if (trackId) {
      cur.addClip(
        makeClip({
          kind: "image",
          mediaId: meta.id,
          trackId,
          start: clip.start,
          duration: clip.duration,
          inPoint: 0,
          outPoint: clip.duration,
          x: clip.x,
          y: clip.y,
          scale: clip.scale,
        })
      );
    }
    engine.markDirty();
    toast.success(tr("bg.done"), {
      id: tid,
      description: clip.kind === "video" ? tr("bg.videoFrame") : undefined,
    });
  } catch (e) {
    toast.error(tr("bg.fail"), { id: tid, description: String((e as Error)?.message ?? e) });
  }
}

async function doBgRemoveVideo() {
  const st = useProject.getState();
  const clip = st.clips.find((c) => c.id === st.selectedId);
  if (!clip || clip.kind !== "video" || !clip.mediaId) {
    toast.info(tr("bg.needImage"));
    return;
  }
  const blob = registry.getBlob(clip.mediaId);
  if (!blob) { toast.error(tr("bg.fail")); return; }
  const tid = toast.loading(tr("bg.videoWorking", { pct: 0 }));
  try {
    const cut = await bakeBackgroundRemovedVideo(clip, blob, {
      fps: Math.min(30, st.project.fps || 30),
      onProgress: (pct) => toast.loading(tr("bg.videoWorking", { pct: Math.round(pct * 100) }), { id: tid }),
    });
    const meta = await registry.importFile(cut, `recorte-video-${Date.now()}.webm`);
    const cur = useProject.getState();
    cur.addMedia(meta);
    const trackId = cur.tracks.find((x) => x.id === "V3")?.id ?? cur.tracks.find((x) => x.kind === "video")?.id;
    if (trackId) {
      // original vira só áudio; recorte com alfa entra por cima (1 undo
      // do addClip cobre a entrada; videoHidden sem histórico extra)
      cur.updateClip(clip.id, { videoHidden: true }, { history: false });
      cur.addClip(makeClip({
        kind: "video", mediaId: meta.id, trackId,
        start: clip.start, duration: clip.duration,
        inPoint: 0, outPoint: clip.duration,
        x: clip.x, y: clip.y, scale: clip.scale, rotation: clip.rotation,
        muted: true, volume: 0,
      }));
    }
    engine.markDirty();
    toast.success(tr("bg.videoDone"), { id: tid });
  } catch (e) {
    toast.error(tr("bg.fail"), { id: tid, description: String((e as Error)?.message ?? e) });
  }
}

async function doStabilize() {
  const st = useProject.getState();
  const clip = st.clips.find((c) => c.id === st.selectedId);
  if (!clip || clip.kind !== "video" || !clip.mediaId) { toast.info(tr("stab.needVideo")); return; }
  const blob = registry.getBlob(clip.mediaId);
  if (!blob) { toast.error(tr("stab.fail")); return; }
  const tid = toast.loading(tr("stab.working", { pct: 0 }));
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("open"));
    });
    const W = 96;
    const H = Math.max(16, Math.round((96 * video.videoHeight) / Math.max(1, video.videoWidth)));
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas");
    const fps = 10;
    const total = Math.max(2, Math.round(clip.duration * fps));
    const times: number[] = [];
    const shifts: { dx: number; dy: number }[] = [];
    let prev: Uint8Array | null = null;
    for (let i = 0; i < total; i++) {
      const rel = i / fps;
      times.push(rel);
      await new Promise<void>((resolve) => {
        const done = () => { video.removeEventListener("seeked", done); resolve(); };
        video.addEventListener("seeked", done);
        video.currentTime = Math.max(0, sourceTimeAt(clip, rel));
      });
      ctx.drawImage(video, 0, 0, W, H);
      const data = ctx.getImageData(0, 0, W, H).data;
      const gray = new Uint8Array(W * H);
      for (let pxI = 0; pxI < W * H; pxI++)
        gray[pxI] = Math.round(data[pxI * 4] * 0.299 + data[pxI * 4 + 1] * 0.587 + data[pxI * 4 + 2] * 0.114);
      if (prev) {
        const sh = estimateShift(prev, gray, W, H, 8);
        // conteúdo deslocou +dx => correção da câmera é o inverso acumulado
        shifts.push({ dx: -sh.dx / W, dy: -sh.dy / H });
      }
      prev = gray;
      if (i % 10 === 9) {
        toast.loading(tr("stab.working", { pct: Math.round(((i + 1) / total) * 100) }), { id: tid });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const points = buildCorrections(shifts, times, 9);
    useProject.getState().updateClip(clip.id, {
      stabilize: { points, strength: 1, zoom: suggestedZoom(points) },
    });
    engine.markDirty();
    toast.success(tr("stab.done"), { id: tid });
  } catch (e) {
    toast.error(tr("stab.fail"), { id: tid, description: String((e as Error)?.message ?? e) });
  } finally {
    video.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

async function detectSubject(clipId: string): Promise<SubjectBox | null> {
  const el = engine.getElement(clipId);
  const drawable =
    el instanceof HTMLVideoElement || el instanceof HTMLImageElement ? el : null;
  if (!drawable) return null;
  const sw = drawable instanceof HTMLVideoElement ? drawable.videoWidth : drawable.naturalWidth;
  const sh = drawable instanceof HTMLVideoElement ? drawable.videoHeight : drawable.naturalHeight;
  if (!sw || !sh) return null;

  // 1) FaceDetector nativo (Chrome) quando existe
  const FaceDetectorCtor = (
    window as unknown as {
      FaceDetector?: new (opts?: object) => {
        detect: (src: CanvasImageSource) => Promise<{ boundingBox: DOMRectReadOnly }[]>;
      };
    }
  ).FaceDetector;
  if (FaceDetectorCtor) {
    try {
      const faces = await new FaceDetectorCtor({ fastMode: true }).detect(drawable);
      if (faces.length) {
        const b = faces[0].boundingBox;
        return {
          cx: (b.x + b.width / 2) / sw,
          cy: (b.y + b.height / 2) / sh,
          w: b.width / sw,
          h: b.height / sh,
          source: "face",
        };
      }
    } catch {
      /* cai pra saliência */
    }
  }
  // 2) saliência simples em grade reduzida (leve)
  const W = 96;
  const H = Math.max(16, Math.round((96 * sh) / sw));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(drawable, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H);
  return saliencyCenter(data.data, W, H);
}

async function doReframe() {
  const st = useProject.getState();
  const clip = st.clips.find((c) => c.id === st.selectedId);
  if (!clip || (clip.kind !== "video" && clip.kind !== "image") || !clip.mediaId) {
    toast.info(tr("rf.needClip"));
    return;
  }
  const meta = st.media.find((m) => m.id === clip.mediaId);
  if (!meta?.width || !meta?.height) {
    toast.error(tr("rf.fail"));
    return;
  }
  // garante o quadro certo na tela antes de analisar
  const pb = usePlayback.getState();
  if (pb.playhead < clip.start || pb.playhead >= clip.start + clip.duration) {
    engine.seek(clip.start + Math.min(0.5, clip.duration / 2));
  }
  const subject = await detectSubject(clip.id).catch(() => null);
  if (!subject) {
    toast.error(tr("rf.fail"));
    return;
  }
  const { project } = useProject.getState();
  const r = reframeTransform(subject, meta.width, meta.height, project.width, project.height, {
    targetCy: subject.source === "face" ? 0.42 : 0.5,
  });
  useProject.getState().updateClip(clip.id, { x: r.x, y: r.y, scale: r.scale });
  engine.markDirty();
  const srcKey = subject.source === "face" ? "rf.face" : subject.source === "saliency" ? "rf.saliency" : "rf.center";
  toast.success(tr("rf.done", { src: tr(srcKey) }));
}

export function ClipAiActions() {
  useEffect(() => {
    const onBg = () => void doBgRemove();
    const onRf = () => void doReframe();
    const onBgVideo = () => void doBgRemoveVideo();
    const onStab = () => void doStabilize();
    window.addEventListener("galaxycut:bgremove", onBg);
    window.addEventListener("galaxycut:reframe", onRf);
    window.addEventListener("galaxycut:bgremove-video", onBgVideo);
    window.addEventListener("galaxycut:stabilize", onStab);
    return () => {
      window.removeEventListener("galaxycut:bgremove", onBg);
      window.removeEventListener("galaxycut:reframe", onRf);
      window.removeEventListener("galaxycut:bgremove-video", onBgVideo);
      window.removeEventListener("galaxycut:stabilize", onStab);
    };
  }, []);
  return null;
}
