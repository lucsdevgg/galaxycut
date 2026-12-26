// GalaxyCut — casca do editor: layout, atalhos (editáveis!), autosave, mídia persistente
"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useIsMobile } from "@/hooks/use-mobile";
import { useProject, usePlayback, saveToStorage, currentSnapshot } from "@/lib/editor/store";
import { downloadProjectBackup } from "@/lib/editor/projects";
import { engine } from "@/lib/editor/playback";
import { actionForEvent } from "@/lib/editor/shortcuts";
import { useSubtitleJob } from "@/lib/editor/subtitles";
import { useSettings } from "@/lib/editor/settings";
import { saveToDisk } from "@/lib/editor/diskProjects";
import { isDesktopBuild } from "@/lib/editor/desktop";
import { toast } from "sonner";
import { useT, t as tr } from "@/lib/editor/i18n";
import { Loader2, Maximize2, Clapperboard, SlidersHorizontal, X, Film } from "lucide-react";
import dynamic from "next/dynamic";
import { TopBar } from "./TopBar";
import { MediaPanel } from "./MediaPanel";
import { PreviewStage } from "./PreviewStage";
import { Inspector } from "./Inspector";
import { Timeline } from "./Timeline";
import { CommandPalette } from "./CommandPalette";
import { ClipAiActions } from "./ClipAiActions";
import { TutorialOverlay } from "@/components/tutorial/TutorialOverlay";
import { shuttleLabel } from "@/lib/editor/shuttle";

// Fase 3 (code-splitting): diálogos pesados só baixam quando abrem —
// o editor abre sem carregar exportador/transformação/busca de legenda.
const ExportDialog = dynamic(() => import("./ExportDialog").then((m) => m.ExportDialog), { ssr: false });
const TransformVoiceDialog = dynamic(() => import("./TransformVoiceDialog").then((m) => m.TransformVoiceDialog), { ssr: false });
const TrimDialog = dynamic(() => import("./TrimDialog").then((m) => m.TrimDialog), { ssr: false });
const CaptionSearchDialog = dynamic(() => import("./CaptionSearchDialog").then((m) => m.CaptionSearchDialog), { ssr: false });
const GuidedShort = dynamic(() => import("./GuidedShort").then((m) => m.GuidedShort), { ssr: false });
const TemplatesDialog = dynamic(() => import("./TemplatesDialog").then((m) => m.TemplatesDialog), { ssr: false });
const TtsDialog = dynamic(() => import("./TtsDialog").then((m) => m.TtsDialog), { ssr: false });
const BeatSyncDialog = dynamic(() => import("./BeatSyncDialog").then((m) => m.BeatSyncDialog), { ssr: false });

export function EditorShell({ onExit }: { onExit: () => void }) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [transformOpen, setTransformOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [captionSearchOpen, setCaptionSearchOpen] = useState(false);
  const [guidedOpen, setGuidedOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [ttsOpen, setTtsOpen] = useState(false);
  const [beatOpen, setBeatOpen] = useState(false);
  const hasClip = useProject((s) => !!s.selectedId);
  const projectName = useProject((s) => s.project.name);
  const isMobile = useIsMobile();
  // o projeto (e as mídias do IndexedDB) já foi carregado pela home antes de chegar aqui

  // autosave com debounce (navegador/IndexedDB)
  // C-03: falha de cota avisa UMA vez por episódio (com caminho de
  // recuperação), em vez de silêncio — o indicador da TopBar fica em erro
  // até um salvamento de verdade acontecer.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let warned = false;
    const run = () => {
      const res = saveToStorage();
      if (res && !res.ok && !warned) {
        warned = true;
        toast.error(tr(res.reason === "invalid" ? "ed.saveInvalid" : "ed.saveError"), {
          description: tr("ed.saveErrorDesc"),
          duration: 12000,
          action: {
            label: tr("ed.exportBackup"),
            onClick: () => downloadProjectBackup(currentSnapshot()),
          },
        });
      } else if (res?.ok) {
        warned = false;
      }
    };
    // P-01: só agenda quando o PROJETO muda (seleção/playhead não
    // disparam stringify completo); o debounce já empurra pra depois do
    // arraste, então o autosave não roda no meio do drag
    let lastRefs = useProject.getState();
    const unsub = useProject.subscribe((state) => {
      if (
        state.clips === lastRefs.clips &&
        state.tracks === lastRefs.tracks &&
        state.project === lastRefs.project &&
        state.media === lastRefs.media &&
        state.folders === lastRefs.folders
      ) return;
      lastRefs = state;
      clearTimeout(timer);
      timer = setTimeout(run, 800);
    });
    return () => {
      unsub();
      clearTimeout(timer);
      saveToStorage();
    };
  }, []);

  // autosave em DISCO (app de desktop): a cada N minutos (Configurações → Geral)
  // + na saída/beforeunload — sobrevive a crash, energia caindo, o que for.
  const autosaveMin = useSettings((s) => s.autosaveMin);
  useEffect(() => {
    if (!isDesktopBuild() || !autosaveMin) return;
    const iv = setInterval(() => {
      void saveToDisk(true);
    }, autosaveMin * 60_000);
    const onUnload = () => {
      void saveToDisk(true);
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      clearInterval(iv);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [autosaveMin]);

  // abrir diálogo de exportação por evento
  useEffect(() => {
    const openExport = () => setExportOpen(true);
    window.addEventListener("galaxycut:openexport", openExport);
    return () => window.removeEventListener("galaxycut:openexport", openExport);
  }, []);

  // Fase 3: executa um comando da paleta Ctrl+K (e dos eventos globais)
  const runCommand = (id: string) => {
    const st = useProject.getState();
    const pb = usePlayback.getState();
    const fire = (name: string, detail?: unknown) =>
      window.dispatchEvent(new CustomEvent(name, { detail }));
    switch (id) {
      case "guidedShort": setGuidedOpen(true); break;
      case "templates": setTemplatesOpen(true); break;
      case "tts": setTtsOpen(true); break;
      case "bgRemove": fire("galaxycut:bgremove"); break;
      case "subtitles": useSubtitleJob.getState().setOpen(true); break;
      case "captionSearch": setCaptionSearchOpen(true); break;
      case "exportSrt":
      case "exportVtt": {
        void (async () => {
          const [{ buildSrt, sanitizeName }, { downloadBlob }, { buildVtt }] = await Promise.all([
            import("@/lib/editor/exporter"),
            import("@/lib/editor/download"),
            import("@/lib/editor/captionTools"),
          ]);
          const isVtt = id === "exportVtt";
          const body = isVtt ? buildVtt(st.clips) : buildSrt(st.project, st.clips);
          if (!body.trim()) { toast.info(tr("ex.srtEmpty")); return; }
          downloadBlob(
            new Blob([body], { type: "text/plain;charset=utf-8" }),
            `${sanitizeName(st.project.name)}.${isVtt ? "vtt" : "srt"}`
          );
          toast.success(tr(isVtt ? "cap.vttDone" : "ex.srtDone"));
        })();
        break;
      }
      case "split": st.splitAt(pb.playhead); engine.markDirty(); break;
      case "duplicate": if (st.selectedId) st.duplicateClip(st.selectedId); break;
      case "delete": if (st.selectedId) { st.deleteClip(st.selectedId); engine.markDirty(); } break;
      case "silence": fire("galaxycut:opensilence"); break;
      case "beatSync": setBeatOpen(true); break;
      case "autoReframe": fire("galaxycut:reframe"); break;
      case "undo": st.undo(); break;
      case "redo": st.redo(); break;
      case "playPause": engine.toggle(); break;
      case "shuttleFwd": { const r = engine.shuttle(1); if (r) toast.info(tr("cp.shuttle", { r: shuttleLabel(r) })); break; }
      case "shuttleBack": { const r = engine.shuttle(-1); if (r) toast.info(tr("cp.shuttle", { r: shuttleLabel(r) })); break; }
      case "goHome": engine.seek(0); break;
      case "goEnd": engine.seek(pb.duration); break;
      case "export": setExportOpen(true); break;
      case "save": { const res = saveToStorage(); if (!res || res.ok) toast.success(tr("ed.saved")); break; }
      case "settings": fire("galaxycut:opensettings"); break;
    }
  };

  // eventos globais que abrem as ferramentas da Fase 3/4/5
  useEffect(() => {
    const map: Record<string, () => void> = {
      "galaxycut:openpalette": () => setPaletteOpen(true),
      "galaxycut:openguided": () => setGuidedOpen(true),
      "galaxycut:opentemplates": () => setTemplatesOpen(true),
      "galaxycut:opentts": () => setTtsOpen(true),
      "galaxycut:openbeatsync": () => setBeatOpen(true),
      "galaxycut:opencaptionsearch": () => setCaptionSearchOpen(true),
    };
    for (const [name, fn] of Object.entries(map)) window.addEventListener(name, fn);
    return () => { for (const [name, fn] of Object.entries(map)) window.removeEventListener(name, fn); };
  }, []);

  // atalhos de teclado — EDITÁVEIS nas Configurações → Atalhos
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) {
        // exceção: Ctrl+K abre a paleta de qualquer lugar (padrão universal)
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !e.shiftKey) {
          e.preventDefault();
          setPaletteOpen(true);
        }
        return;
      }
      // M-13: espaço com botão focado é clique do botão, não play/pause
      if ((e.key === " " || e.key === "Enter") && el && (el.tagName === "BUTTON" || el.getAttribute("role") === "button")) return;
      const action = actionForEvent(e);
      if (!action) return;
      const st = useProject.getState();
      const pb = usePlayback.getState();
      e.preventDefault();
      switch (action) {
        case "undo":
          if (e.shiftKey) st.redo();
          else st.undo();
          break;
        case "redo":
          st.redo();
          break;
        case "copy":
          if (st.selectedId) {
            st.copyClip(st.selectedId);
            toast.success(t("ed.copied"));
          }
          break;
        case "cut":
          if (st.selectedId) {
            st.cutClip(st.selectedId);
            toast.success(t("ed.cut"));
          }
          break;
        case "paste":
          st.pasteAtPlayhead();
          break;
        case "duplicate":
          if (st.selectedId) st.duplicateClip(st.selectedId);
          break;
        case "save": {
          // C-03: só diz "salvo" se salvou de verdade
          const res = saveToStorage();
          if (!res || res.ok) {
            if (res?.ok && res.degraded) toast.warning(t("ed.saveDegraded"), { description: t("ed.saveDegradedDesc") });
            else toast.success(t("ed.saved"));
          } else {
            toast.error(t(res.reason === "invalid" ? "ed.saveInvalid" : "ed.saveError"), {
              description: t("ed.saveErrorDesc"),
              duration: 12000,
              action: {
                label: t("ed.exportBackup"),
                onClick: () => downloadProjectBackup(currentSnapshot()),
              },
            });
          }
          break;
        }
        case "export":
          setExportOpen(true);
          break;
        case "playPause":
          engine.toggle();
          break;
        case "split":
          st.splitAt(pb.playhead);
          engine.markDirty();
          break;
        case "mute": {
          const c = st.clips.find((x) => x.id === st.selectedId);
          if (c && (c.kind === "video" || c.kind === "audio")) st.updateClip(c.id, { muted: !c.muted });
          break;
        }
        case "delete":
          if (st.selectedIds.length) {
            const n = st.deleteSelected();
            if (n > 1) toast.info(t("ed.deletedN", { n }));
          } else {
            // sem clipe selecionado → apaga a MÍDIA selecionada no painel
            window.dispatchEvent(new CustomEvent("galaxycut:delmedia"));
          }
          break;
        case "deleteClose":
          if (st.selectedId) {
            st.deleteClip(st.selectedId, true);
            engine.markDirty();
            toast.info(t("ed.deletedAndClosed"));
          }
          break;
        case "closeGap":
          if (st.selectedId) {
            st.closeGapBefore(st.selectedId);
            engine.markDirty();
            toast.success(t("ed.gapClosed"));
          }
          break;
        case "closeAllGaps": {
          const moved = st.closeAllGaps();
          engine.markDirty();
          if (moved > 0) toast.success(t("ed.allGapsClosed", { n: moved }));
          break;
        }
        case "broom": {
          const n = st.deleteSilentClips();
          engine.markDirty();
          if (n > 0) toast.success(t("tl.broomDone", { n }));
          break;
        }
        case "snapToggle": {
          const nextSnap = !useSettings.getState().snapEnabled;
          useSettings.getState().set({ snapEnabled: nextSnap });
          toast.info(nextSnap ? t("ed.snapOn") : t("ed.snapOff"));
          break;
        }
        case "silence":
          window.dispatchEvent(new CustomEvent("galaxycut:opensilence"));
          break;
        case "settings":
          window.dispatchEvent(new CustomEvent("galaxycut:opensettings"));
          break;
        case "commandPalette":
        case "help":
          setPaletteOpen(true);
          break;
        case "shuttleFwd": {
          const r = engine.shuttle(1);
          if (r) toast.info(t("cp.shuttle", { r: shuttleLabel(r) }));
          break;
        }
        case "shuttleBack": {
          const r = engine.shuttle(-1);
          if (r) toast.info(t("cp.shuttle", { r: shuttleLabel(r) }));
          break;
        }
        case "shuttleStop":
          engine.shuttleStop();
          break;
        case "selectAll":
          if (st.clips.length) {
            st.selectAll();
            toast.info(t("ed.allSelected", { n: st.clips.length }));
          }
          break;
        case "deselect":
          st.deselectAll();
          break;
        case "frameBack":
          engine.nudgeFrames(e.shiftKey ? -10 : -1);
          break;
        case "frameFwd":
          engine.nudgeFrames(e.shiftKey ? 10 : 1);
          break;
        case "goHome":
          engine.seek(0);
          break;
        case "goEnd":
          engine.seek(pb.duration);
          break;
        case "escape":
          if (st.batchMode) st.setBatchMode(false);
          st.deselectAll();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [t]);

  // fontes de legenda entram ao abrir o editor (fora do caminho crítico
  // da home/intro); quando chegam, redesenha pra legenda trocar de fonte
  useEffect(() => {
    void import("@/lib/editor/captionFonts")
      .then(({ loadCaptionFonts }) => loadCaptionFonts())
      .then(() => engine.markDirty())
      .catch(() => undefined);
  }, []);

  const editor = isMobile ? (
    <MobileLayout canvasRef={canvasRef} />
  ) : (
    <div className="flex h-full min-h-0 min-h-0 flex-col">
      <ResizablePanelGroup direction="vertical" className="min-h-0">
        <ResizablePanel defaultSize={58} minSize={38}>
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={21} minSize={15} maxSize={34} className="min-h-0">
              <div className="gc-panel-in h-full" data-tutorial="media" role="region" aria-label={t("mp.media")}><MediaPanel /></div>
            </ResizablePanel>
            <ResizableHandle className="bg-[#1c2430]" />
            <ResizablePanel defaultSize={51} minSize={30} className="min-h-0">
              <div className="gc-panel-in h-full" data-tutorial="preview" role="region" aria-label={t("pv.preview")} style={{ "--gc-delay": "60ms" } as CSSProperties}><PreviewStage canvasRef={canvasRef} /></div>
            </ResizablePanel>
            <ResizableHandle className="bg-[#1c2430]" />
            <ResizablePanel defaultSize={28} minSize={18} maxSize={40} className="min-h-0">
              <div className="gc-panel-in h-full" data-tutorial="inspector" role="region" aria-label={t("ed.props")} style={{ "--gc-delay": "120ms" } as CSSProperties}><Inspector /></div>
            </ResizablePanel>
          </ResizablePanelGroup>
        </ResizablePanel>
        <ResizableHandle className="bg-[#1c2430]" />
        <ResizablePanel defaultSize={42} minSize={18} className="min-h-0">
          <div className="gc-panel-in h-full" data-tutorial="timeline" role="region" aria-label={t("tl.timeline")} style={{ "--gc-delay": "180ms" } as CSSProperties}><Timeline /></div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );

  return (
    <div className="gc-editor gc-fade-in flex gc-h-dvh flex-col overflow-hidden bg-[#080b11] text-zinc-200">
      <h1 className="sr-only">{projectName ? `GalaxyCut — ${projectName}` : "GalaxyCut"}</h1>
      <TopBar onExport={() => setExportOpen(true)} onExit={onExit} />
      <main className="min-h-0 flex-1">{editor}</main>
      {/* perf: fechado NÃO monta — ele assina o playhead e re-renderizava
          a cada frame do play mesmo invisível (e o chunk só baixa ao abrir) */}
      {exportOpen && <ExportDialog open={exportOpen} onOpenChange={setExportOpen} />}
      <TransformVoiceDialog open={transformOpen} onOpenChange={setTransformOpen} />
      <TrimDialog />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onRun={runCommand} hasClip={hasClip} />
      {captionSearchOpen && <CaptionSearchDialog open={captionSearchOpen} onClose={() => setCaptionSearchOpen(false)} />}
      {guidedOpen && <GuidedShort open={guidedOpen} onClose={() => setGuidedOpen(false)} />}
      {templatesOpen && <TemplatesDialog open={templatesOpen} onClose={() => setTemplatesOpen(false)} />}
      {ttsOpen && <TtsDialog open={ttsOpen} onClose={() => setTtsOpen(false)} />}
      {beatOpen && <BeatSyncDialog open={beatOpen} onClose={() => setBeatOpen(false)} />}
      <ClipAiActions />
      <SubtitleMiniBar />
      <TutorialOverlay />
    </div>
  );
}

/** Barrinha flutuante: legendas sendo geradas em 2º plano (mostra a %). */
function SubtitleMiniBar() {
  const job = useSubtitleJob();
  if (!job.running || !job.minimized) return null;
  const pct = Math.round(job.pct * 100);
  return (
    <button
      onClick={() => {
        job.setMinimized(false);
        job.setOpen(true);
      }}
      className="gc-pop-centered fixed left-1/2 top-14 z-40 flex max-w-[calc(100dvw-1rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--gc-accent-40)] bg-[#121722]/95 px-4 py-1.5 shadow-[0_0_18px_var(--gc-accent-25)] backdrop-blur transition-colors duration-150 hover:border-[var(--gc-accent)]"
      title={tr("sub.miniOpen")}
    >
      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gc-accent)]" />
      <span className="text-[11px] font-medium text-zinc-200">{tr("sub.minimized", { pct })}</span>
      <span className="h-1.5 w-16 overflow-hidden min-[480px]:w-24 rounded-full bg-[#1c2430]">
        <span className="block h-full rounded-full bg-[var(--gc-accent)] transition-[width] duration-200 ease-linear" style={{ width: `${pct}%` }} />
      </span>
      <Maximize2 className="h-3 w-3 text-zinc-500" />
    </button>
  );
}

// ---------- layout mobile: editor profissional de bolso ----------
// Mecanismo dos editores mobile pro: preview + timeline sempre visíveis,
// ferramentas numa barra inferior de alvos grandes e painéis sobem como
// folha (sheet) por cima da timeline, sem trocar de tela nem esconder o vídeo.
function MobileLayout({ canvasRef }: { canvasRef: React.RefObject<HTMLCanvasElement | null> }) {
  const t = useT();
  const [panel, setPanel] = useState<"none" | "media" | "inspector">("none");
  // gesto da gaveta: arrastar a alça pra baixo fecha (deitado: pra direita);
  // soltar antes do limiar volta com mola. O conteúdo rola por dentro,
  // o gesto é só na alça/cabeçalho — nunca rouba a rolagem interna.
  const [dragOff, setDragOff] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; landscape: boolean } | null>(null);
  const sheetDrag = {
    onPointerDown: (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest("button")) return;
      dragRef.current = { x: e.clientX, y: e.clientY, landscape: matchMedia("(orientation: landscape)").matches };
      setDragging(true);
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* noop */ }
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const off = d.landscape ? e.clientX - d.x : e.clientY - d.y;
      setDragOff(Math.max(0, off));
    },
    onPointerUp: () => {
      const off = dragOff;
      dragRef.current = null;
      setDragging(false);
      setDragOff(0);
      if (off > 80) setPanel("none");
    },
    onPointerCancel: () => {
      dragRef.current = null;
      setDragging(false);
      setDragOff(0);
    },
  };
  const navBtn = (active: boolean) =>
    `flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition-colors ${
      active ? "bg-[var(--gc-accent-15)] text-[var(--gc-accent)]" : "text-zinc-300 active:bg-[#1c2430]"
    }`;
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col landscape:flex-row">
        <div className="gc-panel-in min-h-0 min-w-0 flex-[5] landscape:flex-[5]" data-tutorial="preview">
          <PreviewStage canvasRef={canvasRef} />
        </div>
        <div className="gc-panel-in min-h-0 min-w-0 flex-[4] border-t border-[#1c2430] landscape:flex-[6] landscape:border-l landscape:border-t-0" data-tutorial="timeline">
          <Timeline />
        </div>
      </div>

      {panel !== "none" && (
        <div
          id="gc-mobile-sheet"
          role="dialog"
          aria-modal="false"
          aria-label={panel === "media" ? t("mp.media") : t("ed.props")}
          data-sheet={panel}
          style={{
            transform: dragOff
              ? `translate${matchMedia("(orientation: landscape)").matches ? "X" : "Y"}(${dragOff}px)`
              : undefined,
            transition: dragging ? "none" : "transform 220ms cubic-bezier(.22,1,.36,1)",
          }}
          className="gc-sheet absolute inset-x-0 bottom-[calc(66px+env(safe-area-inset-bottom))] z-[60] flex h-[86%] max-h-[calc(100%-66px-env(safe-area-inset-bottom))] flex-col rounded-t-2xl border-t border-[#2a3546] bg-[#0d121b] shadow-[0_-18px_50px_rgba(0,0,0,.65)] landscape:left-auto landscape:right-0 landscape:top-0 landscape:h-auto landscape:max-h-none landscape:w-[min(420px,55dvw)] landscape:rounded-none landscape:border-l"
        >
          <div
            {...sheetDrag}
            className="flex shrink-0 cursor-grab touch-none select-none items-center justify-between px-3 py-2 active:cursor-grabbing"
          >
            <span className="mx-auto h-1 w-10 rounded-full bg-[#2a3546] landscape:hidden" aria-hidden />
            <button
              onClick={() => setPanel("none")}
              aria-label={t("misc.close")}
              className="ml-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#1c2430] text-zinc-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div key={panel} className="gc-panel-in min-h-0 w-full min-w-0 flex-1 overflow-hidden [&>*]:w-full [&>*]:min-w-0">
            {panel === "media" ? <MediaPanel /> : <Inspector />}
          </div>
        </div>
      )}

      <nav
        aria-label="Editor"
        className="relative z-[70] flex shrink-0 items-stretch gap-1 border-t border-[#1c2430] bg-[#0a0e15] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5"
      >
        <button onClick={() => setPanel((p) => (p === "media" ? "none" : "media"))} className={navBtn(panel === "media")} aria-expanded={panel === "media"} aria-controls="gc-mobile-sheet" data-tutorial="media">
          <Clapperboard className="h-5 w-5" /> {t("mp.media")}
        </button>
        <button onClick={() => setPanel("none")} className={navBtn(panel === "none")} aria-pressed={panel === "none"}>
          <Film className="h-5 w-5" /> {t("tl.timeline")}
        </button>
        <button onClick={() => setPanel((p) => (p === "inspector" ? "none" : "inspector"))} className={navBtn(panel === "inspector")} aria-expanded={panel === "inspector"} aria-controls="gc-mobile-sheet" data-tutorial="inspector">
          <SlidersHorizontal className="h-5 w-5" /> {t("ed.props")}
        </button>
      </nav>
    </div>
  );
}
