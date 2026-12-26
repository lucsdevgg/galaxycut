// GalaxyCut — edição por transcrição (Fase 6): palavras clicáveis das
// legendas automáticas; selecionar + apagar corta o trecho (ripple),
// duplo clique corrige a palavra mantendo o timestamp.
"use client";

import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useProject, usePlayback } from "@/lib/editor/store";
import { engine } from "@/lib/editor/playback";
import { buildSrt, transcriptWords } from "@/lib/editor/transcript";
import { useT } from "@/lib/editor/i18n";

export function TranscriptDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const t = useT();
  const clips = useProject((s) => s.clips);
  const playhead = usePlayback((s) => s.playhead);
  const [sel, setSel] = useState<[number, number] | null>(null); // índices [a,b]
  const words = useMemo(() => transcriptWords(clips), [clips]);

  const range = sel ? [Math.min(sel[0], sel[1]), Math.max(sel[0], sel[1])] as const : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] w-[min(640px,94vw)] overflow-hidden">
        <DialogHeader>
          <DialogTitle>{t("tr.title")}</DialogTitle>
        </DialogHeader>
        <p className="text-[11px] leading-relaxed text-zinc-500">{t("tr.hint")}</p>
        {!words.length ? (
          <p className="rounded-lg border border-[#232d3d] bg-[#121722] p-3 text-xs text-zinc-400">{t("tr.empty")}</p>
        ) : (
          <div className="max-h-[50dvh] overflow-y-auto rounded-lg border border-[#232d3d] bg-[#0e1320] p-3 leading-7">
            {words.map((w, i) => {
              const active = playhead >= w.start && playhead < w.end;
              const selected = range && i >= range[0] && i <= range[1];
              return (
                <button
                  key={`${w.clipId}-${w.wordIndex}-${i}`}
                  type="button"
                  className={`rounded px-0.5 text-sm transition ${selected ? "bg-red-500/30 text-red-100" : active ? "bg-[var(--gc-accent-25)] text-white" : "text-zinc-300 hover:bg-[#1c2430]"}`}
                  onClick={(e) => {
                    if (e.shiftKey && sel) setSel([sel[0], i]);
                    else { setSel([i, i]); engine.seek(w.start); }
                  }}
                  onDoubleClick={() => {
                    const next = window.prompt(t("tr.correct"), w.text);
                    if (next?.trim()) {
                      useProject.getState().correctTranscriptWord(w.clipId, w.wordIndex, next.trim());
                      engine.markDirty();
                    }
                  }}
                >
                  {w.text}{" "}
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            className="h-8 flex-1 bg-red-500/90 text-xs font-semibold text-white hover:bg-red-500"
            disabled={!range}
            onClick={() => {
              if (!range) return;
              useProject.getState().deleteTranscriptRange(words[range[0]].start, words[range[1]].end);
              setSel(null);
              engine.markDirty();
            }}
          >
            {t("tr.deleteRange")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            disabled={!words.length}
            onClick={() => {
              const blob = new Blob([buildSrt(useProject.getState().clips)], { type: "text/plain" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = "legendas.srt";
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            {t("tr.exportSrt")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
