// GalaxyCut — barra superior (logo + projeto + proporção + desfazer + compartilhar + exportar)
"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Undo2, Redo2, Settings, Settings2, Download, FilePlus2, House, MessageSquareHeart, Share2, FileDown, FileUp, Search, HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { useProject, currentSnapshot, saveToStorage, setActiveProject } from "@/lib/editor/store";
import { useSaveStatus } from "@/lib/editor/saveStatus";
import * as projects from "@/lib/editor/projects";
import { parseProjectBackup } from "@/lib/editor/projectValidation";
import { rehydrateMedia } from "@/lib/editor/media";
import { engine } from "@/lib/editor/playback";
import { ASPECT_CHOICES, aspectKeyOf } from "@/lib/editor/types";
import { SettingsDialog } from "./SettingsDialog";
import { FeedbackDialog } from "./FeedbackDialog";
import { ShareDialog } from "./ShareDialog";
import { BrandLogo } from "./BrandLogo";
import { useT, useLang } from "@/lib/editor/i18n";
import { TUTORIAL_OPEN_EVENT } from "@/lib/editor/tutorial/persistence";
import { TUTORIAL_STRINGS } from "@/lib/editor/tutorial/strings";

export function TopBar({
  onExport,
  onExit,
}: {
  onExport: () => void;
  onExit: () => void;
}) {
  const project = useProject((s) => s.project);
  const setProject = useProject((s) => s.setProject);
  const clearProject = useProject((s) => s.clearProject);
  const undo = useProject((s) => s.undo);
  const redo = useProject((s) => s.redo);
  const canUndo = useProject((s) => s.past.length > 0);
  const canRedo = useProject((s) => s.future.length > 0);
  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const t = useT();
  const tutorialLabel = TUTORIAL_STRINGS[useLang((s) => s.lang)].helpButton;
  // C-03: indicador honesto — reflete o último salvamento REAL
  const saveStatus = useSaveStatus((s) => s.status);
  const savedAt = useSaveStatus((s) => s.savedAt);
  const saveTime = savedAt ? new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

  async function importBackup(file: File) {
    const parsed = parseProjectBackup(await file.text());
    if (!parsed.ok) {
      toast.error(t("ed.importInvalid"), { description: t("ed.importInvalidDesc") });
      return; // projeto atual intacto
    }
    const snap = parsed.snapshot;
    const card = projects.createProject(snap.project.name);
    const saved = projects.saveProjectSnapshot(card.id, snap);
    setActiveProject(card.id);
    if (!useProject.getState().loadSnapshot(snap)) {
      toast.error(t("ed.importInvalid"), { description: t("ed.importInvalidDesc") });
      return;
    }
    const hydrated = await rehydrateMedia(snap.media);
    useProject.setState({ media: hydrated });
    engine.markDirty();
    saveToStorage();
    if (!saved.ok) toast.error(t("ed.saveError"), { description: t("ed.saveErrorDesc"), duration: 12000 });
    else toast.success(t("ed.importOk"));
  }

  // a aba de IA pede pra abrir as configurações (falta de chave etc.)
  useEffect(() => {
    const openSettings = () => setSettingsOpen(true);
    window.addEventListener("galaxycut:opensettings", openSettings);
    return () => window.removeEventListener("galaxycut:opensettings", openSettings);
  }, []);

  return (
    <header className="gc-topbar gc-drop flex h-12 w-full min-w-0 max-w-full shrink-0 items-center gap-1 overflow-hidden sm:gap-1.5 border-b border-[#1c2430] bg-[#07070a] px-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] sm:gap-2 sm:px-3">
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <BrandLogo size={28} />
        <Button
          variant="ghost"
          size="sm"
          className="ml-0.5 h-7 gap-1 px-1.5 text-[11px] sm:ml-1 sm:px-2 text-zinc-400 hover:text-zinc-200"
          onClick={onExit}
          title={t("tb.homeHint")}
          aria-label={t("tb.home")}
        >
          <House className="h-3.5 w-3.5" /> <span className="hidden min-[900px]:inline">{t("tb.home")}</span>
        </Button>
      </div>

      <div className="mx-1 hidden h-5 w-px shrink-0 bg-[#1c2430] min-[900px]:block" />
      <Input
        value={project.name}
        onChange={(e) => useProject.setState({ project: { ...project, name: e.target.value } })}
        className="h-7 w-auto min-w-0 max-w-56 flex-1 basis-0 border-transparent bg-transparent px-1.5 text-sm text-zinc-300 hover:border-[#2a3546] focus-visible:border-[#2a3546] focus-visible:ring-0 min-[900px]:px-2 font-medium"
        aria-label={t("tb.projectName")}
        title={t("tb.projectName")}
      />

      {/* C-03: nunca "salvo" sem salvar — erro fica visível até resolver */}
      <button
        type="button"
        onClick={() => saveStatus === "error" && projects.downloadProjectBackup(currentSnapshot())}
        title={saveStatus === "error" ? `${t("ed.saveErrorDesc")} (${t("ed.exportBackup")})` : undefined}
        className={`${saveStatus === "error" ? "flex" : "hidden min-[1500px]:flex"} shrink-0 items-center gap-1.5 text-[11px] ${
          saveStatus === "error" ? "font-semibold text-red-400" : saveStatus === "degraded" ? "text-amber-400" : "text-zinc-500"
        }`}
        aria-live="polite"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${saveStatus === "error" ? "bg-red-400" : saveStatus === "degraded" ? "bg-amber-400" : "bg-emerald-500"}`} />
        {saveStatus === "error"
          ? t("ed.saveStateError")
          : saveStatus === "degraded"
            ? t("ed.saveStateDegraded", { time: saveTime })
            : saveStatus === "saved"
              ? t("ed.saveStateSaved", { time: saveTime })
              : t("ed.saveStateIdle")}
      </button>

      <div className="hidden shrink-0 items-center gap-0.5 min-[560px]:flex min-[900px]:gap-1">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-zinc-400 disabled:opacity-30"
                onClick={undo}
                disabled={!canUndo}
                aria-label={t("tb.undo")}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs">{t("tb.undoTooltip")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>

        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-zinc-400 disabled:opacity-30"
                onClick={redo}
                disabled={!canRedo}
                aria-label={t("tb.redo")}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="text-xs">{t("tb.redoTooltip")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" aria-label={t("tb.aspectRatio")} title={t("tb.aspectRatio")} className="h-7 shrink-0 gap-1 border-[#232d3d] bg-[#0c1017] px-1.5 text-xs text-zinc-300 hover:bg-[#141a24] min-[900px]:gap-1.5 min-[900px]:px-2.5">
            <Settings2 className="h-3 w-3 text-zinc-400" />
            <span className="hidden min-[380px]:inline">{aspectKeyOf(project.width, project.height) ?? `${project.width}×${project.height}`}<span className="hidden min-[900px]:inline"> · {project.fps}fps</span></span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(16rem,calc(100dvw-1rem))] border-[#232d3d] bg-[#0c1017] p-2 text-zinc-200">
          <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{t("tb.aspectRatio")}</p>
          <div className="space-y-1 max-h-72 overflow-y-auto">
            {ASPECT_CHOICES.map((a) => {
              const isSelected = project.width === a.w && project.height === a.h;
              return (
                <button
                  key={a.key}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setProject({ width: a.w, height: a.h });
                    setOpen(false);
                  }}
                  className={`gc-choice flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs ${
                    isSelected ? "bg-[var(--gc-accent)] text-black font-semibold" : "text-zinc-300 hover:bg-[#141a24]"
                  }`}
                >
                  <div className="flex flex-col text-left">
                    <span className="leading-tight font-medium">{a.label}</span>
                    <span className={`text-[10px] leading-tight ${isSelected ? "text-zinc-900 font-normal" : "text-zinc-400"}`}>{a.hint}</span>
                  </div>
                  <span className={`font-mono text-[10px] ${isSelected ? "text-black font-semibold" : "text-zinc-400"}`}>{a.w}×{a.h}</span>
                </button>
              );
            })}
          </div>
          <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">FPS</p>
          <div className="flex gap-1 px-2 pb-1">
            {[24, 30, 60].map((f) => (
              <button
                key={f}
                aria-pressed={project.fps === f}
                onClick={() => setProject({ fps: f })}
                className={`gc-choice flex-1 rounded-md px-2 py-1.5 text-xs ${
                  project.fps === f ? "bg-[var(--gc-accent)] text-black font-semibold" : "text-zinc-300 hover:bg-[#141a24]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      <div className="ml-auto flex shrink-0 items-center gap-1 min-[900px]:gap-1.5">
        <Button
          variant="outline"
          size="icon"
          className="hidden h-7 w-7 border-[#232d3d] bg-[#0c1017] text-zinc-300 hover:bg-[#141a24] min-[900px]:inline-flex"
          onClick={() => window.dispatchEvent(new CustomEvent("galaxycut:openpalette"))}
          title={t("tb.paletteHint")}
          aria-label={t("tb.paletteHint")}
        >
          <Search className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="hidden h-7 gap-1.5 border-[#232d3d] bg-[#0c1017] px-2.5 text-xs text-zinc-300 hover:bg-[#141a24] min-[1500px]:inline-flex"
          onClick={() => setFeedbackOpen(true)}
          title={t("tb.feedback")}
          aria-label={t("tb.feedback")}
        >
          <MessageSquareHeart className="h-3.5 w-3.5 text-rose-400" />
          <span className="hidden sm:inline">{t("tb.feedback")}</span>
        </Button>

        <Button
          variant="outline"
          size="icon"
          className="hidden h-7 w-7 shrink-0 border-[#232d3d] bg-[#0c1017] text-zinc-300 hover:bg-[#141a24] min-[900px]:inline-flex"
          onClick={() => window.dispatchEvent(new CustomEvent(TUTORIAL_OPEN_EVENT))}
          title={tutorialLabel}
          aria-label={tutorialLabel}
        >
          <HelpCircle className="h-4 w-4" />
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="h-7 shrink-0 gap-1.5 border-[#232d3d] bg-[#0c1017] px-2 text-xs text-zinc-300 hover:bg-[#141a24] min-[900px]:px-2.5"
          onClick={() => setSettingsOpen(true)}
          title={t("tb.settings")}
          aria-label={t("tb.settings")}
        >
          <Settings className="h-3.5 w-3.5 text-zinc-400" />
          <span className="hidden min-[1600px]:inline">{t("tb.settings")}</span>
        </Button>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="hidden h-7 gap-1.5 border-[#232d3d] bg-[#0c1017] px-2.5 text-xs text-zinc-300 hover:bg-[#141a24] min-[1600px]:inline-flex"
              title={t("tb.clear")}
              aria-label={t("tb.clear")}
            >
              <FilePlus2 className="h-3.5 w-3.5 text-zinc-400" />
              <span className="hidden sm:inline">{t("tb.clear")}</span>
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="border-[#232d3d] bg-[#0c1017] text-zinc-200">
            <AlertDialogHeader>
              <AlertDialogTitle>{t("tb.clearTitle")}</AlertDialogTitle>
              <AlertDialogDescription className="text-zinc-400">
                {t("tb.clearDesc")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-[#232d3d] bg-[#141a24] text-zinc-300 hover:bg-[#1c2430]">
                {t("tb.cancel")}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={clearProject}
                className="bg-red-600 text-white hover:bg-red-700"
              >
                {t("tb.clear")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Button
          variant="outline"
          size="icon"
          className="hidden h-7 w-7 border-[#232d3d] bg-[#0c1017] text-zinc-300 hover:bg-[#141a24] min-[1500px]:inline-flex"
          onClick={() => projects.downloadProjectBackup(currentSnapshot())}
          title={t("ed.exportBackup")}
          aria-label={t("ed.exportBackup")}
        >
          <FileDown className="h-3.5 w-3.5" />
        </Button>
        <label
          className="hidden h-7 w-7 cursor-pointer min-[1500px]:flex items-center justify-center rounded-md border border-[#232d3d] bg-[#0c1017] text-zinc-300 hover:bg-[#141a24]"
          title={t("ed.importBackup")}
          aria-label={t("ed.importBackup")}
        >
          <FileUp className="h-3.5 w-3.5" />
          <input
            type="file"
            aria-label={t("ed.importBackup")}
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importBackup(f);
            }}
          />
        </label>

        <Button
          variant="outline"
          size="sm"
          className="hidden h-7 gap-1.5 border-[#232d3d] bg-[#0c1017] px-2.5 text-xs text-zinc-300 hover:bg-[#141a24] min-[1500px]:inline-flex"
          onClick={() => setShareOpen(true)}
          title={t("tb.share")}
          aria-label={t("tb.share")}
        >
          <Share2 className="h-3.5 w-3.5 text-[var(--gc-accent)]" />
          <span className="hidden min-[1600px]:inline">{t("tb.share")}</span>
        </Button>

        <Button
          size="sm"
          data-tutorial="export"
          onClick={onExport}
          className="h-7 shrink-0 gap-1.5 bg-[var(--gc-accent)] px-2 min-[420px]:px-3 text-xs font-semibold text-black hover:bg-[var(--gc-accent-hover)]"
        >
          <Download className="h-3.5 w-3.5" />
          <span>{t("tb.export")}</span>
        </Button>
      </div>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
      <ShareDialog open={shareOpen} onOpenChange={setShareOpen} />
    </header>
  );
}
