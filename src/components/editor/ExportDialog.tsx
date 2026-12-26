// GalaxyCut — diálogo de exportação (vídeo + GIF + WAV + PNG/JPG + SRT)
// v7.6: Layout compacto sem rolagem desnecessária, aviso claro sobre abas em segundo plano,
// corte inteligente de áudio e garantia de áudio sem travamentos.
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useProject, usePlayback } from "@/lib/editor/store";
import {
  buildSrt, canExport, exportVideo, exportGif, exportWav, exportPng, exportJpg,
  listVideoFormats, outputSize, sanitizeName, suggestBitrate, VideoFormat, ExportProgress,
} from "@/lib/editor/exporter";
import { deliverExport, askExportDestination, isDesktopBuild } from "@/lib/editor/desktop";
import { downloadBlob } from "@/lib/editor/download";
import { useT } from "@/lib/editor/i18n";
import { toast } from "sonner";
import {
  Download, Loader2, CheckCircle2, FileText, MonitorPlay, FolderOpen,
  Image as ImageIcon, Music4, XCircle, Volume2, VolumeX, Film, Camera, Clock, AlertTriangle,
  ChevronDown, ChevronUp,
} from "lucide-react";
import { clipEnd } from "@/lib/editor/types";
import { computeEffectiveDuration } from "@/lib/editor/store";

function fmtDur(d: number) {
  if (!isFinite(d)) return "0:00";
  const m = Math.floor(d / 60);
  const s = Math.floor(d % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const PRIMARY_RESOLUTIONS: { id: number; label: string; hint: string }[] = [
  { id: 2160, label: "4K (2160p)", hint: "Ultra HD" },
  { id: 1440, label: "2K (1440p)", hint: "Quad HD" },
  { id: 1080, label: "1080p", hint: "Full HD (Padrão)" },
  { id: 720, label: "720p", hint: "HD Leve" },
  { id: 480, label: "480p", hint: "SD Rápido" },
];

const SECONDARY_RESOLUTIONS: { id: number; label: string; hint: string }[] = [
  { id: 1800, label: "3K (1800p)", hint: "QHD+ / Retina" },
  { id: 1600, label: "1600p", hint: "WQXGA (16:10)" },
  { id: 1200, label: "1200p", hint: "WUXGA (16:10)" },
  { id: 960, label: "960p", hint: "4:3 HD Quad" },
  { id: 900, label: "900p", hint: "HD+ (1600×900)" },
  { id: 768, label: "768p", hint: "WXGA (1366×768)" },
  { id: 576, label: "576p", hint: "PAL / DVD" },
  { id: 540, label: "540p", hint: "qHD (960×540)" },
  { id: 360, label: "360p", hint: "nHD Leve" },
  { id: 240, label: "240p", hint: "Ultra Leve" },
  { id: 144, label: "144p", hint: "Miniatura / Teste" },
];

const FPS_OPTIONS = [24, 25, 30, 50, 60];

type ExportCategory = "video" | "audio" | "gif" | "photo";

export function ExportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const t = useT();
  const project = useProject((s) => s.project);
  const duration = usePlayback((s) => s.duration);
  const playhead = usePlayback((s) => s.playhead);
  const clips = useProject((s) => s.clips);
  const tracks = useProject((s) => s.tracks);

  const [category, setCategory] = useState<ExportCategory>("video");
  const [shortSide, setShortSide] = useState(1080);
  const [fps, setFps] = useState(30);
  // B-01: exportação herda o fps do projeto ao abrir
  useEffect(() => {
    if (open) setFps(project.fps || 30);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [quality, setQuality] = useState<"alta" | "media" | "baixa">("alta");
  const [format, setFormat] = useState<VideoFormat>("mp4");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [photoFormat, setPhotoFormat] = useState<"png" | "jpg">("png");
  const [gifFps, setGifFps] = useState(15); // M-08: GIF tem fps próprio
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progInfo, setProgInfo] = useState<{ frame?: number; frames?: number; etaSec?: number; speed?: number }>({});
  const [result, setResult] = useState<{ blob: Blob; name: string; path?: string | null } | null>(null);
  const [showMoreRes, setShowMoreRes] = useState(false);
  const cancelRef = useRef<{ cancelled: boolean }>({ cancelled: false });

  const videoFormats = useMemo(() => listVideoFormats(), []);
  const supported = canExport();

  const isVideo = category === "video";
  const { W, H } = outputSize(project, shortSide);

  const bitrate = useMemo(() => {
    const base = suggestBitrate(shortSide, project.width / project.height, fps);
    return quality === "alta" ? base : quality === "media" ? Math.round(base * 0.65) : Math.round(base * 0.38);
  }, [shortSide, quality, project, fps]);

  const videoDuration = useMemo(() => {
    // M-02: só o que APARECE (sem texto, sem oculto, sem faixa escondida)
    let maxV = 0;
    for (const c of clips) {
      if ((c.kind === "video" || c.kind === "image") && !c.videoHidden) {
        if (tracks.find((tr) => tr.id === c.trackId)?.hidden) continue;
        maxV = Math.max(maxV, clipEnd(c));
      }
    }
    return maxV;
  }, [clips, tracks]);

  const totalDuration = useMemo(() => {
    return computeEffectiveDuration(clips, tracks);
  }, [clips, tracks]);

  const audioHasExtra = videoDuration > 0 && totalDuration > videoDuration + 0.5;
  const [trimToVideo, setTrimToVideo] = useState(true);

  const finalExportDuration = (isVideo || category === "gif") && trimToVideo && videoDuration > 0 ? videoDuration : (totalDuration > 0 ? totalDuration : duration);

  function fmtEta(s?: number) {
    if (s == null || !isFinite(s) || s <= 0) return "";
    if (s < 60) return `${Math.max(1, Math.round(s))}s`;
    const m = Math.floor(s / 60);
    return `${m}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
  }

  async function run() {
    if (category !== "photo" && duration <= 0) {
      toast.error(t("ex.emptyTimeline"));
      return;
    }

    const now = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const ts = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}-${p(now.getMinutes())}-${p(now.getSeconds())}`;

    let ext = "mp4";
    let resTag = `${shortSide}p`;
    if (category === "photo") {
      ext = photoFormat;
      resTag = `${project.width}x${project.height}`;
    } else if (category === "audio") {
      ext = "wav"; // C-01: só WAV de verdade (MP3 era WAV com extensão trocada)
      resTag = "audio";
    } else if (category === "gif") {
      ext = "gif";
      resTag = `${shortSide}p`;
    } else {
      ext = format === "webm8" || format === "webm9" ? "webm" : "mp4";
    }

    const name = `${sanitizeName(project.name)}_${resTag}_${ts}.${ext}`;

    const dest = await askExportDestination(name);
    if ("canceled" in dest && dest.canceled) return;

    cancelRef.current.cancelled = false;
    setBusy(true);
    setProgress(0);
    setProgInfo({});
    setResult(null);

    const onProg: ExportProgress = (v, info) => {
      setProgress(v);
      if (info?.stage === "render") {
        setProgInfo({ frame: info.frame, frames: info.frames, etaSec: info.etaSec, speed: info.speed });
      } else {
        setProgInfo({});
      }
    };

    try {
      let out: { blob: Blob; ext: string };
      let stage = "";

      if (category === "photo") {
        out = photoFormat === "jpg" ? await exportJpg() : await exportPng();
        stage = photoFormat.toUpperCase();
      } else if (category === "audio") {
        out = await exportWav((v) => setProgress(v));
        stage = "WAV";
      } else if (category === "gif") {
        out = await exportGif({ shortSide, fps: gifFps }, (v) => setProgress(v));
        stage = "GIF";
      } else {
        out = await exportVideo(
          {
            shortSide, fps, bitrate, format, includeAudio, duration: finalExportDuration, cancel: cancelRef.current,
            onWarn: (code) => toast.warning(t(`ex.warn.${code}`)),
          },
          onProg
        );
        stage = out.ext.toUpperCase();
      }

      const path = await deliverExport(out.blob, name, "path" in dest ? dest.path || undefined : undefined);
      setResult({ blob: out.blob, name, path });
      toast.success(
        isDesktopBuild()
          ? t("ex.savedAt", { path: String(path) })
          : t("ex.done"),
        {
          description: isDesktopBuild()
            ? t("ex.savedAtDesc")
            : `${stage} · ${category === "photo" ? `${project.width}×${project.height}` : `${W}×${H}`}${isVideo ? ` · ${fps}fps · ${fmtDur(finalExportDuration)} · ${!includeAudio ? "Mudo" : "Com áudio"}` : ""}`,
        }
      );
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      if (msg.includes("cancel")) toast.info(t("ex.cancelled"));
      else toast.error(t("ex.fail"), { description: msg });
    } finally {
      setBusy(false);
    }
  }

  function downloadVtt() {
    // Fase 3: WebVTT (o formato que player web/YouTube aceita direto)
    void import("@/lib/editor/captionTools").then(({ buildVtt }) => {
      const vtt = buildVtt(clips);
      if (!vtt.trim()) {
        toast.info(t("ex.srtEmpty"));
        return;
      }
      downloadBlob(new Blob([vtt], { type: "text/vtt;charset=utf-8" }), `${sanitizeName(project.name)}.vtt`);
      toast.success(t("cap.vttDone"));
    });
  }

  function downloadSrt() {
    const srt = buildSrt(project, clips);
    if (!srt.trim()) {
      toast.info(t("ex.srtEmpty"));
      return;
    }
    downloadBlob(new Blob([srt], { type: "text/plain;charset=utf-8" }), `${sanitizeName(project.name)}.srt`);
    toast.success(t("ex.srtDone"));
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto border-[#232d3d] bg-[#121722] p-4 text-zinc-200 sm:p-5">
        <DialogHeader className="pb-1">
          <DialogTitle className="flex items-center gap-2 text-base">
            <MonitorPlay className="h-4 w-4 text-[var(--gc-accent)]" /> {t("ex.title")}
          </DialogTitle>
          <DialogDescription className="text-[11px] text-zinc-500">
            {t("ex.descSimple")}
          </DialogDescription>
        </DialogHeader>

        {/* Abas de Categorias */}
        <div className="grid grid-cols-4 gap-1 rounded-lg border border-[#232d3d] bg-[#0c1017] p-1">
          <button
            type="button"
            onClick={() => setCategory("video")}
            disabled={busy}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              category === "video" ? "bg-[var(--gc-accent)] text-black shadow-sm" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Film className="h-3.5 w-3.5" /> {t("ex.catVideo")}
          </button>
          <button
            type="button"
            onClick={() => setCategory("audio")}
            disabled={busy}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              category === "audio" ? "bg-[var(--gc-accent)] text-black shadow-sm" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Music4 className="h-3.5 w-3.5" /> {t("ex.catAudio")}
          </button>
          <button
            type="button"
            onClick={() => setCategory("gif")}
            disabled={busy}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              category === "gif" ? "bg-[var(--gc-accent)] text-black shadow-sm" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" /> GIF
          </button>
          <button
            type="button"
            onClick={() => setCategory("photo")}
            disabled={busy}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              category === "photo" ? "bg-[var(--gc-accent)] text-black shadow-sm" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Camera className="h-3.5 w-3.5" /> {t("ex.catPhoto")}
          </button>
        </div>

        <div className="space-y-3 py-1 text-xs">
          {/* CATEGORIA: VÍDEO */}
          {category === "video" && (
            <>
              {/* Duração & Ajuste Inteligente ao Vídeo */}
              <div className="rounded-lg border border-[#232d3d] bg-[#0e1320] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400 flex items-center gap-1.5 font-medium text-xs">
                    <Clock className="h-3.5 w-3.5 text-emerald-400" />
                    Duração da Exportação:
                  </span>
                  <span className="font-mono text-emerald-300 font-semibold text-xs">
                    {fmtDur(finalExportDuration)} ({finalExportDuration.toFixed(1)}s)
                  </span>
                </div>

                {audioHasExtra && (
                  <div className="pt-1.5 border-t border-[#1c2430] flex items-center justify-between">
                    <label htmlFor="trim-video-opt" className="text-[11px] text-zinc-300 font-medium cursor-pointer flex items-center gap-1.5">
                      <input
                        id="trim-video-opt"
                        type="checkbox"
                        checked={trimToVideo}
                        onChange={(e) => setTrimToVideo(e.target.checked)}
                        className="rounded border-[#2a3546] bg-[#121722] text-emerald-500 focus:ring-0 cursor-pointer h-3.5 w-3.5"
                      />
                      Cortar no fim do vídeo ({videoDuration.toFixed(1)}s)
                    </label>
                    <span className="text-[10px] text-amber-400 font-mono">
                      {trimToVideo ? "Sem tela preta" : `Trilha até ${totalDuration.toFixed(1)}s`}
                    </span>
                  </div>
                )}
              </div>

              {/* Formato e Áudio (Lado a Lado) */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="mb-1 text-[11px] font-medium text-zinc-400">{t("ex.format")}</p>
                  <div className="grid grid-cols-3 gap-1">
                    {videoFormats.slice(0, 3).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setFormat(f.id)}
                        disabled={busy}
                        className={`rounded-md border p-1.5 text-center text-[11px] transition ${
                          format === f.id
                            ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                            : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                        }`}
                      >
                        {f.label.split(" ")[0]}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1 text-[11px] font-medium text-zinc-400">{t("ex.audioTrack")}</p>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => setIncludeAudio(true)}
                      disabled={busy}
                      className={`flex items-center justify-center gap-1 rounded-md border p-1.5 text-[11px] transition ${
                        includeAudio
                          ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                          : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                      }`}
                    >
                      <Volume2 className="h-3 w-3" /> Com som
                    </button>
                    <button
                      type="button"
                      onClick={() => setIncludeAudio(false)}
                      disabled={busy}
                      className={`flex items-center justify-center gap-1 rounded-md border p-1.5 text-[11px] transition ${
                        !includeAudio
                          ? "border-amber-400 bg-amber-400/10 text-amber-300 font-semibold"
                          : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                      }`}
                    >
                      <VolumeX className="h-3 w-3" /> Mudo
                    </button>
                  </div>
                </div>
              </div>

              {/* Resolução */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-[11px] font-medium text-zinc-400">{t("ex.resolution")}</p>
                  <span className="text-[10px] text-zinc-500 font-mono">
                    {W}×{H} ({project.width >= project.height ? (project.width === project.height ? "Quadrado" : "Horizontal") : "Vertical"})
                  </span>
                </div>

                {/* Resoluções Principais */}
                <div className="grid grid-cols-5 gap-1.5">
                  {PRIMARY_RESOLUTIONS.map((r) => {
                    const isSelected = shortSide === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setShortSide(r.id)}
                        disabled={busy}
                        className={`rounded-md border px-1.5 py-1.5 text-center text-xs transition ${
                          isSelected
                            ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold shadow-sm"
                            : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759] hover:text-zinc-200"
                        }`}
                      >
                        <span className="block font-semibold leading-tight text-[11px]">{r.label}</span>
                        <span className="block text-[8.5px] opacity-70 leading-tight">{outputSize(project, r.id).W}×{outputSize(project, r.id).H}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Botão Expandir/Recolher "Ver Mais" */}
                <button
                  type="button"
                  onClick={() => setShowMoreRes(!showMoreRes)}
                  className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-[#2a3546] bg-[#0e1320] py-1 text-[11px] font-medium text-zinc-400 transition hover:border-[var(--gc-accent-60)] hover:text-zinc-200"
                >
                  {showMoreRes ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5 text-[var(--gc-accent)]" />
                      <span>{t("ex.showLessRes")}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5 text-[var(--gc-accent)]" />
                      <span>{t("ex.showMoreRes")} ({SECONDARY_RESOLUTIONS.length} resoluções adicionais)</span>
                    </>
                  )}
                </button>

                {/* Resoluções Secundárias (Expandidas) */}
                {showMoreRes && (
                  <div className="mt-2 rounded-lg border border-[#1e2633] bg-[#0c1017] p-2 animate-in fade-in zoom-in-95 duration-150">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                        Resoluções Secundárias
                      </span>
                      <span className="text-[9px] text-zinc-500">
                        Abaixo de 4K e formatos específicos
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto pr-0.5">
                      {SECONDARY_RESOLUTIONS.map((r) => {
                        const size = outputSize(project, r.id);
                        const isSelected = shortSide === r.id;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setShortSide(r.id)}
                            disabled={busy}
                            className={`rounded-md border p-1.5 text-left text-xs transition ${
                              isSelected
                                ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold shadow-sm"
                                : "border-[#232d3d] bg-[#121722] text-zinc-400 hover:border-[#3a4759] hover:text-zinc-200"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[10.5px] leading-tight">{r.label}</span>
                              <span className="font-mono text-[8.5px] text-zinc-500">{size.W}×{size.H}</span>
                            </div>
                            <span className="mt-0.5 block truncate text-[8.5px] opacity-70">{r.hint}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* FPS & Qualidade (Lado a Lado) */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="mb-1 text-[11px] font-medium text-zinc-400">{t("ex.fps")}</p>
                  <div className="grid grid-cols-5 gap-1">
                    {FPS_OPTIONS.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFps(f)}
                        disabled={busy}
                        className={`rounded-md border py-1 text-center text-[11px] transition ${
                          fps === f
                            ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                            : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1 text-[11px] font-medium text-zinc-400">{t("ex.quality")}</p>
                  <div className="grid grid-cols-3 gap-1">
                    {(["baixa", "media", "alta"] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setQuality(q)}
                        disabled={busy}
                        className={`rounded-md border py-1 text-center text-[11px] capitalize transition ${
                          quality === q
                            ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                            : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                        }`}
                      >
                        {q === "alta" ? "Alta" : q === "media" ? "Média" : "Baixa"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* CATEGORIA: ÁUDIO APENAS */}
          {category === "audio" && (
            <div className="space-y-2.5 rounded-lg border border-[#232d3d] bg-[#0e1320] p-3">
              <div className="flex items-center gap-2 text-zinc-200">
                <Music4 className="h-4 w-4 text-amber-400" />
                <div>
                  <h4 className="text-xs font-semibold">{t("ex.audioTitle")}</h4>
                  <p className="text-[10px] text-zinc-400">{t("ex.wavNote")}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2">
                <div className="rounded-md border border-amber-400 bg-amber-400/10 p-2 text-center text-xs text-amber-300">
                  <span className="block font-semibold">WAV (Lossless)</span>
                  <span className="text-[9px] text-zinc-500">48kHz 16-bit Master</span>
                </div>
              </div>
            </div>
          )}

          {/* CATEGORIA: GIF ANIMADO */}
          {category === "gif" && (
            <div className="space-y-2.5 rounded-lg border border-[#232d3d] bg-[#0e1320] p-3">
              <div className="flex items-center gap-2 text-zinc-200">
                <ImageIcon className="h-4 w-4 text-teal-400" />
                <div>
                  <h4 className="text-xs font-semibold">{t("ex.gifTitle")}</h4>
                  <p className="text-[10px] text-zinc-400">{t("ex.gifNote")}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[240, 360, 480].map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setShortSide(id)}
                    disabled={busy}
                    className={`rounded-md border p-2 text-xs transition ${
                      shortSide === id ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold" : "border-[#2a3546] text-zinc-400"
                    }`}
                  >
                    {id}p
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[10, 15, 20, 25].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setGifFps(f)}
                    disabled={busy}
                    className={`rounded-md border p-1.5 text-[11px] transition ${
                      gifFps === f ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold" : "border-[#2a3546] text-zinc-400"
                    }`}
                  >
                    {f} fps
                  </button>
                ))}
              </div>
              <p className="text-[9px] text-zinc-500">{t("ex.gifCaps")}</p>
            </div>
          )}

          {/* CATEGORIA: FOTO DA CENA */}
          {category === "photo" && (
            <div className="space-y-2.5 rounded-lg border border-[#232d3d] bg-[#0e1320] p-3">
              <div className="flex items-start gap-2 text-zinc-200">
                <Camera className="h-4 w-4 shrink-0 text-[var(--gc-accent)]" />
                <div>
                  <h4 className="text-xs font-semibold">{t("ex.photoTitle")}</h4>
                  <p className="text-[10px] text-zinc-400">
                    Captura o quadro atual ({playhead.toFixed(2)}s) na resolução nativa do projeto ({project.width}×{project.height}).
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPhotoFormat("png")}
                  disabled={busy}
                  className={`rounded-md border p-2 text-xs transition ${
                    photoFormat === "png"
                      ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                      : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                  }`}
                >
                  <span className="block font-semibold">PNG (Sem perdas)</span>
                  <span className="text-[9px] text-zinc-500">Máxima nitidez</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPhotoFormat("jpg")}
                  disabled={busy}
                  className={`rounded-md border p-2 text-xs transition ${
                    photoFormat === "jpg"
                      ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
                      : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                  }`}
                >
                  <span className="block font-semibold">JPG (Compacto)</span>
                  <span className="text-[9px] text-zinc-500">Arquivo leve</span>
                </button>
              </div>
            </div>
          )}

          {/* Aviso sobre Aba em Segundo Plano */}
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-2 text-[10.5px] leading-relaxed text-amber-300/90">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400 mt-0.5" />
            <span>
              <strong>Dica:</strong> Mantenha esta aba aberta durante a exportação. Os navegadores pausam ou reduzem o processamento de quadros se você alternar de aba.
            </span>
          </div>

          {/* Barra de Progresso */}
          {busy && (
            <div className="space-y-2 rounded-lg border border-[var(--gc-accent-30)] bg-[var(--gc-accent-5)] p-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-zinc-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gc-accent)]" />{" "}
                  {category === "gif" ? "Renderizando GIF..." : category === "audio" ? "Processando áudio..." : category === "photo" ? "Capturando foto..." : "Renderizando vídeo..."}
                </span>
                <span className="font-mono text-[var(--gc-accent)] font-semibold">{Math.round(progress * 100)}%</span>
              </div>
              <Progress value={progress * 100} aria-label={t("ex.exporting")} className="h-1.5 bg-[#0a0d14]" />
              <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-500">
                <span>
                  {isVideo && progInfo.frames
                    ? `Quadro ${progInfo.frame ?? 0} de ${progInfo.frames}`
                    : "Processando..."}
                </span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  {progInfo.speed != null && progInfo.speed > 0 && (
                    <span className="text-[var(--gc-accent)]">{progInfo.speed.toFixed(1)}× tempo real</span>
                  )}
                  {progInfo.etaSec != null && progInfo.etaSec > 1 && <span>~{fmtEta(progInfo.etaSec)}</span>}
                </span>
              </div>
              {isVideo && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 w-full gap-1 border-red-500/40 bg-transparent text-[10.5px] text-red-400 hover:bg-red-500/10"
                  onClick={() => {
                    cancelRef.current.cancelled = true;
                  }}
                >
                  <XCircle className="h-3 w-3" /> Cancelar Exportação
                </Button>
              )}
            </div>
          )}

          {/* Resultado */}
          {result && (
            <div className="space-y-2 rounded-lg border border-[var(--gc-accent-40)] bg-[var(--gc-accent-10)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--gc-accent)]" />
                  <span className="truncate">{result.name}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 shrink-0 gap-1 border-[var(--gc-accent-40)] bg-transparent text-[11px] text-[var(--gc-accent)] hover:bg-[var(--gc-accent-10)]"
                  onClick={() => {
                    void deliverExport(result.blob, result.name);
                  }}
                >
                  {result.path ? <FolderOpen className="h-3 w-3" /> : <Download className="h-3 w-3" />}
                  {result.path ? "Abrir" : "Baixar de novo"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 pt-1">
          {category === "video" && (
            <>
            <Button variant="outline" size="sm" onClick={downloadSrt} disabled={busy} className="gap-1.5 border-[#2a3546] bg-transparent text-xs text-zinc-300 hover:bg-[#1c2430]">
              <FileText className="h-3.5 w-3.5" /> Baixar SRT
            </Button>
            <Button variant="outline" size="sm" onClick={downloadVtt} disabled={busy} className="gap-1.5 border-[#2a3546] bg-transparent text-xs text-zinc-300 hover:bg-[#1c2430]">
              <FileText className="h-3.5 w-3.5" /> Baixar VTT
            </Button>
            </>
          )}
          <Button
            size="sm"
            onClick={() => void run()}
            disabled={busy || (isVideo && !supported)}
            className="gap-1.5 bg-[var(--gc-accent)] font-semibold text-xs text-black hover:bg-[var(--gc-accent-hover)]"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            {busy
              ? "Exportando..."
              : category === "photo"
                ? "Capturar Foto"
                : category === "audio"
                  ? "Exportar Áudio"
                  : category === "gif"
                    ? "Exportar GIF"
                    : "Exportar Vídeo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
