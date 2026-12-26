// GaláxiaCut — inspetor de propriedades do clipe selecionado
"use client";

import { t as tr } from "@/lib/editor/i18n";
import { ReactNode, useEffect, useRef, useState, type CSSProperties } from "react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useProject, usePlayback } from "@/lib/editor/store";
import { useSettings } from "@/lib/editor/settings";
import { Clip, FONTS, TextProps, TRANSITIONS, TransitionType, clipEnd, BLEND_MODES, normalizeCrop, effectiveMask, normalizeMask, type BlendMode, type MaskShape } from "@/lib/editor/types";
import { FxTile } from "./FxTile";
import { AlignLeft, AlignCenter, AlignRight, Bold, Italic, RotateCcw, Wand2, ArrowRightFromLine, Paintbrush, Pin, Sliders, Play, Ear, VenetianMask, Gauge, Spline, Rewind, Snowflake, VolumeX } from "lucide-react";
import { engine } from "@/lib/editor/playback";
import { toast } from "sonner";
import { useT } from "@/lib/editor/i18n";
import { KeyframeInspector } from "./KeyframeInspector";
import { AnimationInspector } from "./AnimationInspector";
import { EffectsInspector } from "./EffectsInspector";
import { AudioFiltersDialog } from "./AudioFiltersDialog";
import { VOICE_FX, PITCH_FX, type VoiceFxId, type VoiceFxParams } from "@/lib/editor/voiceFx";
import { DEFAULT_CHROMA, normalizeChroma } from "@/lib/editor/chromaKey";
import { HSL_RANGES, parseCube, type ColorGrade, type HslRange } from "@/lib/editor/colorGrade";
import { SpeedCurveInspector } from "./SpeedCurveInspector";
import { durationFor, hasSpeedCurve, isFreezeClip, normalSpeedForCurve, trimBoundsRel, trimmedTimeMap, type SpeedCurvePoint } from "@/lib/editor/timeMap";

export function Inspector() {
  const t = useT();
  const selectedId = useProject((s) => s.selectedId);
  const clip = useProject((s) => s.clips.find((c) => c.id === s.selectedId) ?? null);
  const duration = usePlayback((s) => s.duration);
  const project = useProject((s) => s.project);
  const clipCount = useProject((s) => s.clips.length);
  const resetInspectorOnSelect = useSettings((s) => s.resetInspectorOnSelect ?? true);

  const scrollRef = useRef<HTMLDivElement>(null);

  // Sempre que mudar a seleção de clipe, reseta a rolagem pro topo
  useEffect(() => {
    if (resetInspectorOnSelect && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [selectedId, resetInspectorOnSelect]);

  return (
    <div className="flex h-full flex-col bg-[#0c1017]">
      <div className="flex h-9 shrink-0 items-center border-b border-[#1c2430] bg-[#10151d] px-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          {clip ? t("ins.props") : t("ins.project")}
        </h2>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-3 timeline-scroll">
        {!clip ? (
          <div className="space-y-3">
            <InfoRow label={t("ins.format")}>{project.width}×{project.height}</InfoRow>
            <InfoRow label={t("ins.fps")}>{project.fps}</InfoRow>
            <InfoRow label={t("ins.duration")}>{clipCount > 0 ? `${(Math.round(duration * 10) / 10).toFixed(1)}s` : "—"}</InfoRow>
            <InfoRow label={t("ins.clips")}>{clipCount}</InfoRow>
            <p className="rounded-lg border border-[#232d3d] bg-[#121722] p-3 text-[11px] leading-relaxed text-zinc-500">
              {t("ins.hint")}
            </p>
          </div>
        ) : (
          <ClipInspector key={clip.id} clip={clip} />
        )}
      </div>
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-[#232d3d] bg-[#121722] px-3 py-2">
      <span className="text-xs text-zinc-500">{label}</span>
      <span className="text-xs font-medium text-zinc-200">{children}</span>
    </div>
  );
}

function Section({ title, children, onReset }: { title: string; children: ReactNode; onReset?: () => void }) {
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center justify-between">
        <h3 className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
        {onReset && (
          <button onClick={onReset} className="flex items-center gap-1 text-[10px] text-zinc-500 transition hover:text-[var(--gc-accent)]" title="Restaurar padrão">
            <RotateCcw className="h-3 w-3" /> resetar
          </button>
        )}
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

/** caixa de número com setinhas: clicar soma/subtrai 1 passo; SEGURAR acelera sozinho */
function NumStepper({
  label, value, min, max, step, onChange, fmt,
}: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string;
}) {
  const t = useT();
  const [text, setText] = useState<string | null>(null); // null = mostra o valor real
  const clamp = (v: number) => Math.max(min, Math.min(max, v));

  // valor atual sempre fresco (o "segurar" lê daqui)
  const valueRef = useRef(value);
  valueRef.current = value;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 1 clique = 1 passo; segurando = repete e acelera (60ms no ritmo máximo) */
  const press = (dir: 1 | -1) => {
    useProject.getState().pushHistory();
    onChange(clamp(Math.round((valueRef.current + dir * step) / step) * step));
    let reps = 1;
    let delay = 450;
    const fire = () => {
      const step2 = reps > 14 ? step * 5 : reps > 6 ? step * 2 : step; // acelera conforme segura
      onChange(clamp(Math.round((valueRef.current + dir * step2) / step) * step));
      reps++;
      delay = Math.max(45, delay * 0.86);
      timerRef.current = setTimeout(fire, delay);
    };
    timerRef.current = setTimeout(fire, 450);
  };
  const release = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  useEffect(() => release, []);

  const commitText = () => {
    if (text == null) return;
    const n = parseFloat(text.replace(",", "."));
    if (isFinite(n)) onChange(clamp(n));
    setText(null);
  };

  return (
    <span className="flex items-stretch overflow-hidden rounded-md border border-[#2a3546] bg-[#0e1320]">
      <input
        value={text ?? (fmt ? fmt(value) : String(Math.round(value * 100) / 100))}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => {
          useProject.getState().pushHistory();
          setText(String(Math.round(value * 100) / 100));
        }}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitText();
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === "Escape") setText(null);
          e.stopPropagation();
        }}
        inputMode="decimal"
        className="w-14 bg-transparent px-1.5 py-0.5 text-right font-mono text-[10px] tabular-nums text-zinc-300 outline-none"
        aria-label={`${label} (${t("ins.value")})`}
      />
      <span className="flex flex-col border-l border-[#2a3546]">
        {([1, -1] as const).map((dir) => (
          <button
            key={dir}
            type="button"
            aria-label={dir === 1 ? `${label} +` : `${label} \u2212`}
            title={t("ins.stepperHint")}
            className={`flex h-[13px] w-4 items-center justify-center text-zinc-500 transition select-none hover:bg-[var(--gc-accent-15)] hover:text-[var(--gc-accent)] ${
              dir === -1 ? "border-t border-[#2a3546]" : ""
            }`}
            onPointerDown={(e) => {
              e.preventDefault();
              press(dir);
            }}
            onPointerUp={release}
            onPointerLeave={release}
          >
            {dir === 1 ? <span className="text-[7px] leading-none">▲</span> : <span className="text-[7px] leading-none">▼</span>}
          </button>
        ))}
      </span>
    </span>
  );
}

function SliderRow({
  label, value, min, max, step, onChange, fmt,
}: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; fmt?: (v: number) => string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <Label className="text-[11px] text-zinc-400">{label}</Label>
        <NumStepper label={label} value={value} min={min} max={max} step={step} onChange={onChange} fmt={fmt} />
      </div>
      <Slider
        aria-label={label}
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => onChange(v[0])}
        onPointerDown={() => useProject.getState().pushHistory()}
        className="py-1"
      />
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between">
      <Label className="text-[11px] text-zinc-400">{label}</Label>
      <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={(v) => {
          useProject.getState().pushHistory();
          onChange(v);
        }}
        className="data-[state=checked]:bg-[var(--gc-accent)]"
      />
    </div>
  );
}

function ColorRow({ label, value, onChange, allowNone, swatches }: { label: string; value: string; onChange: (v: string) => void; allowNone?: boolean; swatches?: string[] }) {
  const palette = swatches || ["#FFFFFF", "#FACC15", "#22C55E", "#38BDF8", "#F43F5E", "#FB923C", "#EF4444", "#A855F7", "#000000"];
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <Label className="text-[11px] text-zinc-400">{label}</Label>
        <div className="flex items-center gap-1.5">
          {allowNone && value && (
            <button className="rounded border border-[#2a3546] px-1.5 py-0.5 text-[9px] text-zinc-500 hover:text-red-400" onClick={() => onChange("")}>
              remover
            </button>
          )}
          <input
            type="color"
            value={value ? value.slice(0, 7) : "#000000"}
            onChange={(e) => onChange(e.target.value)}
            onFocus={() => useProject.getState().pushHistory()}
            className="h-5 w-8 cursor-pointer rounded border border-[#2a3546] bg-transparent p-0.5"
            aria-label={label}
          />
        </div>
      </div>
      <div className="flex items-center gap-1 flex-wrap pt-0.5">
        {palette.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => {
              useProject.getState().pushHistory();
              onChange(c);
            }}
            aria-label={`${label}: ${c || "Nenhum"}`}
            aria-pressed={value === c}
            className="flex h-6 w-6 min-h-6 min-w-6 items-center justify-center rounded-sm p-1"
            title={c || "Nenhum"}
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: c || "transparent" }}
              className={`block h-4 w-4 rounded-sm border transition ${value === c ? "border-white ring-1 ring-[var(--gc-accent)] scale-110" : "border-zinc-700 hover:scale-105"}`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- posição das legendas (global compartilhada + trava individual) ----------
function CaptionPosRows({ clip, update }: { clip: Clip; update: (patch: Partial<Clip>, history?: boolean) => void }) {
  const t = useT();
  const captionPos = useSettings((s) => s.captionPos);
  const setSettings = useSettings((s) => s.set);
  const locked = !!clip.posLock;
  // posição efetiva atual (a que aparece na tela)
  const cur = locked ? { x: clip.x, y: clip.y } : captionPos;

  const setPos = (x: number, y: number) => {
    // mantém o clipe sincronizado (evita pulo se travar/destravar depois)
    update({ x, y }, false);
    if (!locked) setSettings({ captionPos: { x, y } });
  };

  return (
    <div className="rounded-lg border border-[#2a3546] bg-[#0e1320] p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <Label className="text-[11px] text-zinc-400">Posição na tela</Label>
        <button
          type="button"
          onClick={() => {
            if (!locked) {
              // trava: esta legenda ganha posição própria (fica onde está agora)
              update({ posLock: true, x: cur.x, y: cur.y });
            } else {
              // destrava: volta a seguir a posição global de todas
              update({ posLock: false });
            }
          }}
          className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] transition ${
            locked ? "border-amber-500/50 bg-amber-500/10 text-amber-300" : "border-[#2a3546] text-zinc-400 hover:text-amber-300"
          }`}
          title={locked ? t("ins.posOwnHint") : t("ins.posAllHint")}
        >
          <Pin className="h-3 w-3" /> {locked ? t("ins.posOwn") : t("ins.posAll")}
        </button>
      </div>
      <SliderRow label={t("ins.positionX")} value={cur.x} min={-1} max={1} step={0.01} onChange={(v) => setPos(v, cur.y)} fmt={(v) => v.toFixed(2)} />
      <SliderRow label={t("ins.positionY")} value={cur.y} min={-1} max={1} step={0.01} onChange={(v) => setPos(cur.x, v)} fmt={(v) => v.toFixed(2)} />
      <p className="mt-1 text-[9px] leading-relaxed text-zinc-600">
        {locked
          ? t("ins.lockedHint")
          : t("ins.posAllHint")}
      </p>
      {locked && (
        <button
          type="button"
          onClick={() => setSettings({ captionPos: { x: clip.x, y: clip.y } })}
          className="mt-1.5 text-[9px] text-[var(--gc-accent)] hover:underline"
        >
          Usar esta posição como padrão de todas
        </button>
      )}
    </div>
  );
}


const MASK_CLIP_PATH: Record<MaskShape, string> = {
  none: "inset(0)",
  circle: "ellipse(50% 50% at 50% 50%)",
  rounded: "inset(0 round 22%)",
  diamond: "polygon(50% 0, 100% 50%, 50% 100%, 0 50%)",
  triangle: "polygon(50% 0, 100% 100%, 0 100%)",
};
const CHECKER: CSSProperties = {
  backgroundImage: "linear-gradient(45deg,#1c2430 25%,transparent 25%),linear-gradient(-45deg,#1c2430 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#1c2430 75%),linear-gradient(-45deg,transparent 75%,#1c2430 75%)",
  backgroundColor: "#0e1320", backgroundSize: "10px 10px", backgroundPosition: "0 0,0 5px,5px -5px,-5px 0",
};
function PreviewFigure({ thumbnail, clipPath, blend }: { thumbnail?: string; clipPath?: string; blend?: BlendMode }) {
  const style: CSSProperties = { clipPath, mixBlendMode: blend === "lighter" ? "plus-lighter" : blend };
  return thumbnail
    ? <img src={thumbnail} alt="" draggable={false} className="h-full w-full object-cover" style={style} />
    : <span aria-hidden className="block h-full w-full bg-[linear-gradient(135deg,#38bdf8,#a855f7_55%,#facc15)]" style={style} />;
}
function MaskBlendPicker({ clip, thumbnail, update }: { clip: Clip; thumbnail?: string; update: (patch: Partial<Clip>) => void }) {
  const t = useT();
  const masks = ["none", "circle", "rounded", "diamond", "triangle"] as MaskShape[];
  const tile = (active: boolean) => `group min-w-0 rounded-lg border p-1 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gc-accent)] ${active ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)]" : "border-[#2a3546] hover:border-[#3a4759]"}`;
  return (
    <div className="space-y-3">
      <div>
        <span className="mb-1.5 block text-xs text-zinc-400">{t("ins.mask")}</span>
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label={t("ins.mask")}>
          {masks.map((m) => (
            <button key={m} type="button" aria-pressed={(clip.maskShape ?? "none") === m} aria-label={`${t("ins.mask")}: ${t(`ins.mask.${m}` as never)}`} title={t(`ins.mask.${m}` as never)} onClick={() => update({ maskShape: m, mask: m === "none" ? undefined : { ...(effectiveMask(clip) ?? normalizeMask({ shape: m })), shape: m } })} className={tile((clip.maskShape ?? "none") === m)}>
              <span className="block aspect-[4/3] overflow-hidden rounded" style={CHECKER}><PreviewFigure thumbnail={thumbnail} clipPath={MASK_CLIP_PATH[m]} /></span>
              <span className="mt-1 block truncate text-[9px] leading-tight text-zinc-300">{t(`ins.mask.${m}` as never)}</span>
            </button>
          ))}
        </div>
      </div>
      {effectiveMask(clip) && (() => { const m = effectiveMask(clip)!; const set = (patch: Partial<typeof m>) => update({ mask: { ...m, ...patch } }); return (
        <div className="space-y-2.5">
          <SliderRow label={t("ins.maskFeather")} value={m.feather} min={0} max={0.5} step={0.01} onChange={(v) => set({ feather: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.maskX")} value={m.x} min={0} max={1} step={0.01} onChange={(v) => set({ x: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.maskY")} value={m.y} min={0} max={1} step={0.01} onChange={(v) => set({ y: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.maskW")} value={m.width} min={0.1} max={2} step={0.02} onChange={(v) => set({ width: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.maskH")} value={m.height} min={0.1} max={2} step={0.02} onChange={(v) => set({ height: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.maskRot")} value={m.rotation} min={-180} max={180} step={1} onChange={(v) => set({ rotation: v })} fmt={(v) => `${v}°`} />
          <ToggleRow label={t("ins.maskInvert")} checked={!!m.invert} onChange={(v) => update({ mask: { ...m, invert: v } })} />
        </div> ); })()}
      <div>
        <span className="mb-1.5 block text-xs text-zinc-400">{t("ins.blend")}</span>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t("ins.blend")}>
          {BLEND_MODES.map((m) => (
            <button key={m} type="button" aria-pressed={(clip.blendMode ?? "normal") === m} aria-label={`${t("ins.blend")}: ${m}`} onClick={() => update({ blendMode: m })} className={tile((clip.blendMode ?? "normal") === m)}>
              <span className="relative block aspect-[4/3] overflow-hidden rounded bg-[linear-gradient(135deg,#f8fafc,#64748b_55%,#0f172a)]">
                <PreviewFigure thumbnail={thumbnail} blend={m} />
              </span>
              <span className="mt-1 block truncate text-[9px] leading-tight text-zinc-300">{m}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const HSL_COLORS: Record<HslRange, string> = { red: "#ef4444", orange: "#f97316", yellow: "#eab308", green: "#22c55e", aqua: "#06b6d4", blue: "#3b82f6", purple: "#a855f7", magenta: "#ec4899" };
function ColorGradeControls({ clip, update }: { clip: Clip; update: (patch: Partial<Clip>, history?: boolean) => void }) {
  const t = useT();
  const [range, setRange] = useState<HslRange>("red");
  const grade: ColorGrade = clip.colorGrade ?? {};
  const set = (patch: Partial<ColorGrade>) => update({ colorGrade: { ...grade, ...patch } }, false);
  const adj = grade.hsl?.[range] ?? { h: 0, s: 0, l: 0 };
  const setAdj = (patch: Partial<typeof adj>) => set({ hsl: { ...grade.hsl, [range]: { ...adj, ...patch } } });
  const pct = (v: number) => `${Math.round(v)}`;
  return (
    <div className="space-y-2.5">
      <SliderRow label={t("ins.temperature")} value={grade.temperature ?? 0} min={-100} max={100} step={1} onChange={(v) => set({ temperature: v })} fmt={pct} />
      <SliderRow label={t("ins.tint")} value={grade.tint ?? 0} min={-100} max={100} step={1} onChange={(v) => set({ tint: v })} fmt={pct} />
      <SliderRow label={t("ins.exposure")} value={grade.exposure ?? 0} min={-2} max={2} step={0.05} onChange={(v) => set({ exposure: v })} fmt={(v) => `${v.toFixed(2)} EV`} />
      <SliderRow label={t("ins.vibrance")} value={grade.vibrance ?? 0} min={-100} max={100} step={1} onChange={(v) => set({ vibrance: v })} fmt={pct} />
      <div>
        <span className="mb-1.5 block text-xs text-zinc-400">{t("ins.hsl")}</span>
        <div className="flex gap-1.5" role="group" aria-label={t("ins.hsl")}>
          {HSL_RANGES.map((r) => (
            <button key={r} type="button" aria-label={r} aria-pressed={range === r} title={r} onClick={() => setRange(r)}
              className={`h-6 flex-1 rounded-md border transition ${range === r ? "border-white ring-1 ring-[var(--gc-accent)]" : "border-zinc-700"}`}
              style={{ backgroundColor: HSL_COLORS[r] }} />
          ))}
        </div>
      </div>
      <SliderRow label={t("ins.hslHue")} value={adj.h} min={-100} max={100} step={1} onChange={(v) => setAdj({ h: v })} fmt={pct} />
      <SliderRow label={t("ins.hslSat")} value={adj.s} min={-100} max={100} step={1} onChange={(v) => setAdj({ s: v })} fmt={pct} />
      <SliderRow label={t("ins.hslLum")} value={adj.l} min={-100} max={100} step={1} onChange={(v) => setAdj({ l: v })} fmt={pct} />
      <label className="flex h-8 w-full cursor-pointer items-center justify-center rounded-md border border-[#2a3546] text-xs text-zinc-300 transition hover:border-[var(--gc-accent)]">
        {grade.lut ? `LUT: ${grade.lut.name}` : t("ins.lutImport")}
        <input type="file" accept=".cube" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          try {
            const lut = parseCube(await f.text(), f.name.replace(/\.cube$/i, ""));
            useProject.getState().pushHistory();
            update({ colorGrade: { ...grade, lut, lutIntensity: grade.lutIntensity ?? 1 } }, false);
            engine.markDirty();
          } catch { toast.error(t("ins.lutFail")); }
        }} />
      </label>
      {grade.lut && (<>
        <SliderRow label={t("ins.lutIntensity")} value={grade.lutIntensity ?? 1} min={0} max={1} step={0.01} onChange={(v) => set({ lutIntensity: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
        <Button size="sm" variant="outline" className="h-8 w-full text-xs" onClick={() => update({ colorGrade: { ...grade, lut: undefined } })}>{t("ins.lutRemove")}</Button>
      </>)}
    </div>
  );
}

function ClipInspector({ clip }: { clip: Clip }) {
  const t = useT();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const update = (patch: Partial<Clip>, history = true) => {
    useProject.getState().updateClip(clip.id, patch, { history });
    engine.markDirty();
  };

  const isAV = clip.kind === "video" || clip.kind === "audio";
  const clips = useProject((s) => s.clips);
  const thumbnail = useProject((s) => s.media.find((m) => m.id === clip.mediaId)?.thumbnail);

  // velocidade muda a duração mantendo o trecho da fonte
  const frozen = isFreezeClip(clip);
  const curveMode = hasSpeedCurve(clip);
  // curva lembrada ao alternar Normal<->Curva (não perde o desenho)
  const lastCurveRef = useRef<SpeedCurvePoint[] | null>(null);
  useEffect(() => {
    if (curveMode) lastCurveRef.current = clip.speedCurve ?? null;
  }, [curveMode, clip.speedCurve]);
  const mediaDuration = useProject((s) => s.media.find((m) => m.id === clip.mediaId)?.duration);
  const setSpeed = (v: number) => {
    if (frozen) return; // slider nunca destrói um freeze frame
    const len = Math.max(0.1, (clip.outPoint - clip.inPoint) / v);
    update({ speed: v, speedCurve: undefined, duration: len }, false);
  };
  const setCurveMode = (on: boolean) => {
    if (frozen) return;
    if (on) {
      const base = Math.max(0.1, Math.min(8, clip.speed || 1));
      const pts = lastCurveRef.current ?? [
        { u: 0, speed: base, easing: "easeInOut" as const },
        { u: 0.5, speed: base, easing: "easeInOut" as const },
        { u: 1, speed: base },
      ];
      update({ speedCurve: pts, duration: Math.max(0.1, durationFor({ ...clip, speedCurve: pts })) });
    } else {
      // volta pro Normal com a velocidade média da curva (duração não
      // salta — média acima de 4× NÃO é clampada no teto do slider,
      // senão a duração dobrava; ver normalSpeedForCurve)
      const { speed, duration } = normalSpeedForCurve(clip);
      update({ speedCurve: undefined, speed, duration });
    }
  };
  const insertFreeze = () => {
    const ph = usePlayback.getState().playhead;
    if (useProject.getState().insertFreezeFrame(clip.id, ph)) {
      engine.markDirty();
      toast.success(t("ins.freezeDone"));
    } else {
      toast.info(t("ins.freezeNeedPlayhead"));
    }
  };

  const applyStyleToAllCaptions = () => {
    const st = useProject.getState();
    const others = st.clips.filter((c) => c.kind === "text" && c.id !== clip.id && c.text);
    if (!others.length) {
      toast.info(t("ins.noOtherCaps"));
      return;
    }
    st.pushHistory();
    const { words: _keep, content: _keep2, ...style } = clip.text!;
    void _keep; void _keep2;
    useProject.setState({
      clips: st.clips.map((c) => (others.includes(c) ? { ...c, text: { ...c.text!, ...style } } : c)),
    });
    toast.success(`Estilo aplicado em ${others.length} legenda(s)`);
  };

  const trans = clip.transitionIn;
  const maxTransDur = Math.min(
    2,
    clip.duration * 0.9,
    (() => {
      const prev = clips
        .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && clipEnd(c) <= clip.start + 0.35)
        .sort((a, b) => clipEnd(b) - clipEnd(a))[0];
      return prev ? prev.duration * 0.9 : 2;
    })()
  );

  return (
    <div>
      {/* ---------- TEXTO ---------- */}
      {clip.kind === "text" && clip.text && (
        <Section title={t("ins.text")}>
          <Textarea
            value={clip.text.content}
            onChange={(e) => update({ text: { ...clip.text!, content: e.target.value } }, false)}
            onFocus={() => useProject.getState().pushHistory()}
            className="min-h-[70px] border-[#2a3546] bg-[#121722] text-xs text-zinc-200"
            placeholder={t("ins.contentPh")}
          />
          {/* seletor de fonte COM preview de como ela é */}
          <Select
            value={clip.text.font}
            onValueChange={(v) => update({ text: { ...clip.text!, font: v } })}
          >
            <SelectTrigger aria-label={t("ins.font")} className="h-9 border-[#2a3546] bg-[#121722] text-sm" style={{ fontFamily: clip.text.font }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72 border-[#232d3d] bg-[#121722] text-zinc-200">
              {FONTS.map((f) => (
                <SelectItem key={f.value} value={f.value} className="py-2 text-sm" style={{ fontFamily: f.value }}>
                  <span className="flex items-center justify-between gap-3">
                    <span>AaBb 123</span>
                    <span className="text-[10px] text-zinc-500">{f.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1.5">
            <ToggleGroup type="multiple" className="gap-1" aria-label={t("ins.styleAlign")}>
              <ToggleGroupItem
                value="bold"
                data-state={clip.text.bold ? "on" : "off"}
                onClick={() => update({ text: { ...clip.text!, bold: !clip.text!.bold } })}
                className="h-7 w-7 border border-[#2a3546] p-0 text-zinc-400 data-[state=on]:border-[var(--gc-accent)] data-[state=on]:text-[var(--gc-accent)]"
                title="Negrito"
              >
                <Bold className="h-3 w-3" />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="italic"
                data-state={clip.text.italic ? "on" : "off"}
                onClick={() => update({ text: { ...clip.text!, italic: !clip.text!.italic } })}
                className="h-7 w-7 border border-[#2a3546] p-0 text-zinc-400 data-[state=on]:border-[var(--gc-accent)] data-[state=on]:text-[var(--gc-accent)]"
                title="Itálico"
              >
                <Italic className="h-3 w-3" />
              </ToggleGroupItem>
            </ToggleGroup>
            <div className="ml-auto">
              <ToggleGroup type="single" value={clip.text.align} className="gap-1" aria-label={t("ins.align")}>
                {([["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight]] as const).map(([v, Icon]) => (
                  <ToggleGroupItem
                    key={v}
                    value={v}
                    onClick={() => update({ text: { ...clip.text!, align: v as TextProps["align"] } })}
                    className="h-7 w-7 border border-[#2a3546] p-0 text-zinc-400 data-[state=on]:border-[var(--gc-accent)] data-[state=on]:text-[var(--gc-accent)]"
                  >
                    <Icon className="h-3 w-3" />
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          </div>
          <SliderRow label={t("ins.size")} value={clip.text.size} min={20} max={220} step={2} onChange={(v) => update({ text: { ...clip.text!, size: v } }, false)} fmt={(v) => `${v}px`} />
          {/* posição: legendas seguem a global (todas juntas) salvo trava própria */}
          {clip.isCaption ? (
            <CaptionPosRows clip={clip} update={update} />
          ) : (
            <>
              <SliderRow label="Posição X" value={clip.x} min={-1} max={1} step={0.01} onChange={(v) => update({ x: v }, false)} fmt={(v) => v.toFixed(2)} />
              <SliderRow label="Posição Y" value={clip.y} min={-1} max={1} step={0.01} onChange={(v) => update({ y: v }, false)} fmt={(v) => v.toFixed(2)} />
            </>
          )}
          <SliderRow label={t("ins.stroke")} value={clip.text.strokeW} min={0} max={24} step={1} onChange={(v) => update({ text: { ...clip.text!, strokeW: v } }, false)} fmt={(v) => `${v}px`} />
          <ColorRow label={t("ins.textColor")} value={clip.text.color} onChange={(v) => update({ text: { ...clip.text!, color: v } }, false)} />
          <ColorRow label={t("ins.strokeColor")} value={clip.text.strokeColor} onChange={(v) => update({ text: { ...clip.text!, strokeColor: v } }, false)} />
          <ColorRow label={t("ins.bgBox")} value={clip.text.bg} onChange={(v) => update({ text: { ...clip.text!, bg: v } }, false)} allowNone />
          <ToggleRow label={t("ins.shadow")} checked={clip.text.shadow} onChange={(v) => update({ text: { ...clip.text!, shadow: v } })} />
          <ToggleRow
            label="Máquina de Escrever (Typewriter)"
            checked={!!clip.text.typewriter}
            onChange={(v) => update({ text: { ...clip.text!, typewriter: v } })}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={applyStyleToAllCaptions}
            className="w-full gap-1.5 border-[#2a3546] bg-transparent text-[11px] text-zinc-300 hover:border-[var(--gc-accent-50)] hover:text-[var(--gc-accent)]"
            title={t("ins.copyStyle")}
          >
            <Paintbrush className="h-3.5 w-3.5" /> Aplicar este estilo a todas as legendas
          </Button>
        </Section>
      )}

      {/* ---------- KARAOKÊ ---------- */}
      {clip.kind === "text" && clip.text && (
        <Section title={t("ins.karaokeTitle")}>
          <ToggleRow
            label={t("ins.highlight")}
            checked={clip.text.highlight}
            onChange={(v) => update({ text: { ...clip.text!, highlight: v } })}
          />
          {clip.text.highlight && (
            <>
              <ColorRow label={t("ins.highlightColor")} value={clip.text.highlightColor} onChange={(v) => update({ text: { ...clip.text!, highlightColor: v } }, false)} />
              <div>
                <Label className="text-[11px] text-zinc-400">Arco-íris (separado por vírgula)</Label>
                <Input
                  value={clip.text.highlightGradient}
                  placeholder="#F87171,#FACC15,#4ADE80"
                  onChange={(e) => update({ text: { ...clip.text!, highlightGradient: e.target.value } }, false)}
                  className="mt-1 h-7 border-[#2a3546] bg-[#121722] text-[11px] text-zinc-200"
                />
              </div>
              <SliderRow label={t("ins.wordPop")} value={clip.text.highlightScale} min={1} max={1.6} step={0.02} onChange={(v) => update({ text: { ...clip.text!, highlightScale: v } }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
              <div>
                <Label className="mb-1 block text-[11px] text-zinc-400">Animação</Label>
                <div className="grid grid-cols-4 gap-1">
                  {(["none", "pop", "bounce", "pulse"] as const).map((a) => (
                    <button
                      key={a}
                      onClick={() => update({ text: { ...clip.text!, highlightAnim: a } })}
                      className={`rounded-md border px-1 py-1.5 text-[10px] transition ${
                        clip.text!.highlightAnim === a
                          ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)]"
                          : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
                      }`}
                    >
                      {a === "none" ? "Nenhuma" : a === "pop" ? "Pop" : a === "bounce" ? "Pulo" : "Pulso"}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[10px] leading-relaxed text-zinc-600">
                {clip.text.words?.length
                  ? `Tempo de cada palavra veio da IA (${clip.text.words.length} palavras).`
                  : "Sem tempos por palavra — eu estimo pela duração. Gere as legendas automáticas pra ficar perfeito."}
              </p>
            </>
          )}
        </Section>
      )}

      {/* ---------- KEYFRAMES (CapCut Quadros-chave ◆) ---------- */}
      {clip.kind !== "audio" && (
        <div className="mb-4">
          <KeyframeInspector clip={clip} />
        </div>
      )}

      {/* ---------- ANIMAÇÕES PRONTAS (CapCut Estilo 1-Clique) ---------- */}
      {clip.kind !== "audio" && (
        <div className="mb-4">
          <AnimationInspector clip={clip} />
        </div>
      )}

      {/* ---------- EFEITOS VISUAIS CONTÍNUOS ---------- */}
      {clip.kind !== "audio" && (
        <div className="mb-4">
          <EffectsInspector clip={clip} />
        </div>
      )}

      {/* ---------- TRANSIÇÃO (só visual: vídeo/imagem/texto — áudio usa FADE) ---------- */}
      {clip.kind !== "audio" && (
      <Section title={t("ins.transition")}>
        <div className="grid grid-cols-5 gap-1">
          {TRANSITIONS.map((tt) => (
            <button
              key={tt.type}
              onClick={() => update({ transitionIn: tt.type === "none" ? undefined : { type: tt.type as TransitionType, duration: trans?.duration ?? 0.5 } })}
              title={t(`trans.${tt.type}`)}
              className={`flex flex-col items-center gap-0.5 rounded-md border px-0.5 py-1 text-[9px] transition ${
                (trans?.type ?? "none") === tt.type
                  ? "border-fuchsia-400 bg-fuchsia-500/10 text-fuchsia-300"
                  : "border-[#2a3546] text-zinc-400 hover:border-[#3a4759]"
              }`}
            >
              <FxTile kind="transition" type={tt.type} size="md" />
              <span className="w-full truncate text-center leading-tight">{t(`trans.${tt.type}`)}</span>
            </button>
          ))}
        </div>
        {trans && trans.type !== "none" && (
          <>
            <SliderRow
              label="Duração"
              value={trans.duration}
              min={0.1}
              max={Math.max(0.2, maxTransDur)}
              step={0.05}
              onChange={(v) => update({ transitionIn: { ...trans, duration: v } }, false)}
              fmt={(v) => `${v.toFixed(2)}s`}
            />
            <p className="flex items-start gap-1.5 rounded-md border border-[#2a3546] bg-[#0e1320] p-2 text-[10px] leading-relaxed text-zinc-500">
              <ArrowRightFromLine className="mt-0.5 h-3 w-3 shrink-0 text-fuchsia-400" />
              A transição acontece na junção com o clipe de antes, na mesma faixa. Aparece também um botãozinho roxo na
              junção, na timeline.
            </p>
          </>
        )}
      </Section>
      )}

      {/* ---------- TRANSFORMAR ---------- */}
      {(clip.kind === "video" || clip.kind === "image") && (
        <Section
          title={t("ins.transform")}
          onReset={() => update({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: undefined, flipH: false, flipV: false, blendMode: "normal", maskShape: "none", mask: undefined, chromaKey: undefined })}
        >
          <SliderRow label="Posição X" value={clip.x} min={-1} max={1} step={0.01} onChange={(v) => update({ x: v }, false)} />
          <SliderRow label="Posição Y" value={clip.y} min={-1} max={1} step={0.01} onChange={(v) => update({ y: v }, false)} />
          <SliderRow label="Escala" value={clip.scale} min={0.1} max={4} step={0.02} onChange={(v) => update({ scale: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label="Rotação" value={clip.rotation} min={-180} max={180} step={1} onChange={(v) => update({ rotation: v }, false)} fmt={(v) => `${v}°`} />
          <SliderRow label="Opacidade" value={clip.opacity} min={0} max={1} step={0.01} onChange={(v) => update({ opacity: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          {(["left","right","top","bottom"] as const).map((side) => (
            <SliderRow key={side} label={t(`ins.crop${side[0].toUpperCase()}${side.slice(1)}` as never)} value={normalizeCrop(clip.crop)[side]} min={0} max={0.45} step={0.01}
              onChange={(v) => update({ crop: { ...normalizeCrop(clip.crop), [side]: v } }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          ))}
          <MaskBlendPicker clip={clip} thumbnail={thumbnail} update={update} />
          <ToggleRow label={t("ins.flipH")} checked={!!clip.flipH} onChange={(v) => update({ flipH: v })} />
          <ToggleRow label={t("ins.flipV")} checked={!!clip.flipV} onChange={(v) => update({ flipV: v })} />
          {clip.kind === "video" && (<>
            <Button size="sm" variant="outline" className="h-8 w-full text-xs" onClick={() => window.dispatchEvent(new CustomEvent("galaxycut:stabilize"))}>{t("ins.stabilize")}</Button>
            {clip.stabilize && (<>
              <SliderRow label={t("ins.stabilizeStrength")} value={clip.stabilize.strength} min={0} max={1} step={0.01}
                onChange={(v) => update({ stabilize: { ...clip.stabilize!, strength: v } }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
              <Button size="sm" variant="outline" className="h-8 w-full text-xs" onClick={() => update({ stabilize: undefined })}>{t("ins.stabilizeRemove")}</Button>
            </>)}
          </>)}

        </Section>
      )}

      {/* ---------- FUNDO: chroma key + remover fundo IA (Fase 2) ---------- */}
      {(clip.kind === "video" || clip.kind === "image") && (() => { const ck = normalizeChroma(clip.chromaKey ?? DEFAULT_CHROMA); const setCk = (patch: Partial<typeof ck>, hist = false) => update({ chromaKey: { ...ck, ...patch } }, hist); return (
        <Section title={t("ins.background")}>
          <ToggleRow label={t("ins.chroma")} checked={ck.enabled} onChange={(v) => setCk({ enabled: v }, true)} />
          {ck.enabled && (<>
            <ColorRow label={t("ins.chromaColor")} value={ck.color} swatches={["#00b140", "#00ff00", "#0000ff", "#0047bb", "#ffffff", "#000000"]} onChange={(v) => setCk({ color: v })} />
            <SliderRow label={t("ins.chromaTol")} value={ck.tolerance} min={0} max={1} step={0.01} onChange={(v) => setCk({ tolerance: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <SliderRow label={t("ins.chromaSoft")} value={ck.smoothness} min={0} max={1} step={0.01} onChange={(v) => setCk({ smoothness: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
            <SliderRow label={t("ins.chromaSpill")} value={ck.spill} min={0} max={1} step={0.01} onChange={(v) => setCk({ spill: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
          </>)}
          <Button size="sm" variant="outline" className="h-8 w-full text-xs" onClick={() => window.dispatchEvent(new CustomEvent("galaxycut:bgremove"))}>{t("bg.removeFrame")}</Button>
          {clip.kind === "video" && <Button size="sm" variant="outline" className="h-8 w-full text-xs" onClick={() => window.dispatchEvent(new CustomEvent("galaxycut:bgremove-video"))}>{t("bg.removeVideo")}</Button>}
          <p className="text-[10px] leading-relaxed text-zinc-500">{t("bg.videoHint")}</p>
        </Section> ); })()}

      {/* ---------- FILTROS ---------- */}
      {(clip.kind === "video" || clip.kind === "image") && (
        <Section
          title={t("ins.filters")}
          onReset={() => update({ brightness: 1, contrast: 1, saturation: 1, blur: 0, hue: 0, sepia: 0, grayscale: 0, colorGrade: undefined })}
        >
          <SliderRow label={t("ins.brightness")} value={clip.brightness} min={0.2} max={2} step={0.02} onChange={(v) => update({ brightness: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.contrast")} value={clip.contrast} min={0.2} max={2} step={0.02} onChange={(v) => update({ contrast: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.saturation")} value={clip.saturation} min={0} max={2} step={0.02} onChange={(v) => update({ saturation: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.blur")} value={clip.blur} min={0} max={24} step={0.5} onChange={(v) => update({ blur: v }, false)} fmt={(v) => `${v}px`} />
          <SliderRow label={t("ins.hue")} value={clip.hue} min={-180} max={180} step={1} onChange={(v) => update({ hue: v }, false)} fmt={(v) => `${v}°`} />
          <SliderRow label={t("ins.sepia")} value={clip.sepia} min={0} max={1} step={0.02} onChange={(v) => update({ sepia: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow label={t("ins.grayscale")} value={clip.grayscale} min={0} max={1} step={0.02} onChange={(v) => update({ grayscale: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <ColorGradeControls clip={clip} update={update} />
        </Section>
      )}

      {/* ---------- ÁUDIO ---------- */}
      {(isAV || (clip.kind === "video")) && (
        <Section title={t("ins.audio")}>
          <SliderRow label={t("ins.volume")} value={clip.volume} min={0} max={2} step={0.02} onChange={(v) => update({ volume: v }, false)} fmt={(v) => `${Math.round(v * 100)}%`} />
          <ToggleRow label={t("ins.mute")} checked={clip.muted} onChange={(v) => update({ muted: v })} />
          <ToggleRow label="Ducking sob voz" checked={!!clip.duckUnderVoice} onChange={(v) => update({ duckUnderVoice: v })} />
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-8 flex-1 text-xs" onClick={() => { const ph = usePlayback.getState().playhead; const rel = Math.max(0, Math.min(clip.duration, ph - clip.start)); update({ volumeEnvelope: [...(clip.volumeEnvelope || []), { time: rel, value: clip.volume }].sort((a,b)=>a.time-b.time) }); }}>+ Ponto de volume ({clip.volumeEnvelope?.length || 0})</Button>
            {!!clip.volumeEnvelope?.length && <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => update({ volumeEnvelope: undefined })}>Limpar</Button>}
          </div>
          
          <div className="rounded-lg border border-[var(--gc-accent)]/30 bg-[var(--gc-accent)]/5 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Wand2 className="h-3.5 w-3.5 text-[var(--gc-accent)]" />
                <div>
                  <p className="text-[11px] font-semibold text-zinc-200">Melhorar áudio</p>
                  <p className="text-[9px] text-zinc-400">Filtros de estúdio estilo OBS Studio</p>
                </div>
              </div>
              <Switch
                aria-label={t("ins.enhance")}
                checked={clip.enhance}
                onCheckedChange={(v) => update({ enhance: v })}
                className="data-[state=checked]:bg-[var(--gc-accent)]"
              />
            </div>

            {/* v9.4: efeitos de voz organizados por categoria (30 efeitos),
                com intensidade, tonalidade, comparação A/B e escuta */}
            <VoiceFxSection clip={clip} update={update} />

            <div className="flex gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFiltersOpen(true)}
                className="h-7 flex-1 text-[11px] font-medium border-[#2c364c] bg-[#121824] hover:bg-[#1a2233] text-zinc-200 flex items-center justify-center gap-1.5"
              >
                <Sliders className="h-3 w-3 text-sky-400" /> Configurar Filtros OBS
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                title={t("vt.openTitle")}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent("galaxycut:opentransformvoice", { detail: { clipId: clip.id } }));
                }}
                className="h-7 flex-1 text-[11px] font-medium border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 text-fuchsia-300 flex items-center justify-center gap-1.5"
              >
                <VenetianMask className="h-3 w-3" /> {t("vt.openBtn")}
              </Button>
            </div>
          </div>

          <p className="text-[9px] leading-relaxed text-zinc-500">
            Processamento de sinal em tempo real (filtro passa-alta + compressor de dinâmica + limitador anti-distorção + ganho).
            {clip.kind === "audio" ? " Para transições de áudio, use os fades de entrada/saída abaixo." : ""}
          </p>

          <AudioFiltersDialog
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            filters={clip.audioFilters}
            onApply={(f) => {
              update({ enhance: true, audioFilters: f });
              toast.success(tr("msg.audioFiltersUpdated"));
            }}
            voiceFx={clip.voiceFx ?? null}
            onVoiceFx={(id) => update({ voiceFx: id ?? undefined })}
            voiceFxParams={clip.voiceFxParams ?? null}
            onVoiceFxParams={(p) => update({ voiceFxParams: p ?? undefined })}
            title="Filtros de Áudio do Clipe (Estilo OBS)"
            description="Personalize o processamento de áudio com as ferramentas clássicas do OBS Studio."
          />
        </Section>
      )}

      {/* ---------- TEMPO ---------- */}
      <Section title={t("ins.time")}>
        {isAV && frozen && (
          <p className="flex items-start gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-2.5 text-xs leading-relaxed text-cyan-100">
            <Snowflake className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden />
            {t("ins.frozenHint")}
          </p>
        )}
        {isAV && !frozen && (
          <>
            {/* Fase 1: abas Normal | Curva (estilo CapCut), alvo >= 44px */}
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#232d3d] bg-[#0d1220] p-1" role="tablist" aria-label={t("ins.speed")}>
              {([false, true] as const).map((curve) => (
                <button
                  key={String(curve)}
                  type="button"
                  role="tab"
                  aria-selected={curveMode === curve}
                  onClick={() => setCurveMode(curve)}
                  className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-md text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gc-accent)] ${
                    curveMode === curve
                      ? "bg-[var(--gc-accent)] font-bold text-black"
                      : "font-medium text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {curve ? <Spline className="h-4 w-4" aria-hidden /> : <Gauge className="h-4 w-4" aria-hidden />}
                  {curve ? t("ins.speedCurve") : t("ins.speedNormal")}
                </button>
              ))}
            </div>
            {curveMode ? (
              <SpeedCurveInspector clip={clip} update={update} />
            ) : (
              <>
                <SliderRow
                  label={t("ins.speed")}
                  value={clip.speed}
                  min={0.25}
                  max={Math.max(4, clip.speed)}
                  step={0.05}
                  onChange={setSpeed}
                  fmt={(v) => `${v.toFixed(2)}×`}
                />
                <p className="text-[12px] tabular-nums text-zinc-300">
                  {t("ins.speedDuration", { d: clip.duration.toFixed(2) })}
                </p>
              </>
            )}
          </>
        )}
        {clip.kind === "video" && !frozen && (
          <>
            {/* linha inteira é o alvo (>= 44px); o Switch é só o visual */}
            <button
              type="button"
              aria-pressed={!!clip.reversed}
              aria-label={t("ins.reverse")}
              onClick={() => update({ reversed: clip.reversed ? undefined : true })}
              className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left transition hover:bg-[#121824] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gc-accent)]"
            >
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                  <Rewind className="h-4 w-4 shrink-0 text-orange-300" aria-hidden />
                  {t("ins.reverse")}
                  {clip.reversed && <VolumeX className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden />}
                </span>
                <span className={`block pt-0.5 text-[11px] leading-relaxed ${clip.reversed ? "text-amber-200/90" : "text-zinc-400"}`}>
                  {t("ins.reverseHint")}
                </span>
              </span>
              <span
                aria-hidden
                className={`flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors ${clip.reversed ? "bg-[var(--gc-accent)]" : "bg-[#2a3546]"}`}
              >
                <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${clip.reversed ? "translate-x-5" : "translate-x-0"}`} />
              </span>
            </button>
            <div>
              <Button type="button" variant="outline" size="sm" onClick={insertFreeze} className="h-11 w-full text-xs">
                <Snowflake className="h-4 w-4 text-cyan-300" aria-hidden /> {t("ins.freezeFrame")}
              </Button>
              <p className="pt-1.5 text-[11px] leading-relaxed text-zinc-400">{t("ins.freezeHint")}</p>
            </div>
          </>
        )}
        <SliderRow label={t("ins.fadeIn")} value={clip.fadeIn} min={0} max={3} step={0.05} onChange={(v) => update({ fadeIn: v }, false)} fmt={(v) => `${v.toFixed(2)}s`} />
        <SliderRow label={t("ins.fadeOut")} value={clip.fadeOut} min={0} max={3} step={0.05} onChange={(v) => update({ fadeOut: v }, false)} fmt={(v) => `${v.toFixed(2)}s`} />
        <div className="flex items-center justify-between pt-1">
          <Label className="text-[11px] text-zinc-400">{t("ins.duration")}</Label>
          <Input
            type="number"
            min={0.1}
            max={600}
            step={0.1}
            value={Math.round(clip.duration * 10) / 10}
            onFocus={() => useProject.getState().pushHistory()}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (isNaN(v) || v <= 0.05) return;
              if (frozen) {
                // freeze: duração é só quanto o quadro fica (fonte não anda)
                update({ duration: v }, false);
                return;
              }
              // M-03/Fase 1: duração manual sincroniza in/out pelo mapa de
              // tempo (curva remapeada, reverso estende pro lado certo),
              // sem passar do fim da fonte
              const maxRel = trimBoundsRel(clip, mediaDuration ?? Infinity).maxRel;
              const tm = trimmedTimeMap(clip, 0, Math.min(v, maxRel));
              update(
                { duration: tm.duration, inPoint: Math.max(0, tm.inPoint), outPoint: Math.max(0, tm.outPoint), speedCurve: tm.speedCurve },
                false
              );
            }}
            className="h-7 w-20 border-[#2a3546] bg-[#121722] text-right text-[11px] text-zinc-200"
          />
        </div>
      </Section>
    </div>
  );
}

// ---------- v9.4: seção de efeitos de voz (30 efeitos, categorias, parâmetros) ----------

const VOICE_FX_GROUPS: { key: string; ids: VoiceFxId[] }[] = [
  {
    key: "vfx.groupClassic",
    ids: ["robot", "radio", "megaphone", "echo", "studio", "underwater", "alien", "telephone", "bass"],
  },
  { key: "vfx.groupPitch", ids: ["aguda", "graveProf", "desenho", "esquilo", "monstro", "crianca", "fantasma", "narrador", "locutor"] },
  { key: "vfx.groupMod", ids: ["vibrato", "chorus", "flanger", "tremolo"] },
  { key: "vfx.groupAmb", ids: ["reverbAmb", "delayFx", "sussurro"] },
  { key: "vfx.groupChar", ids: ["telAntigo", "radioInterf", "gravAntiga", "distorcida"] },
];

function VoiceFxSection({ clip, update }: { clip: Clip; update: (patch: Partial<Clip>, history?: boolean) => void }) {
  const t = useT();
  const [ab, setAb] = useState(false);
  const lastIntensity = useRef(1);
  const params: VoiceFxParams = clip.voiceFxParams ?? { intensity: 1, pitch: 0 };
  const hasPitch = clip.voiceFx ? PITCH_FX.has(clip.voiceFx) : false;
  const fxMeta = VOICE_FX.find((f) => f.id === clip.voiceFx);

  const setParams = (p: Partial<VoiceFxParams>) => update({ voiceFxParams: { ...params, ...p } }, false);

  const toggleAb = (on: boolean) => {
    if (on) {
      lastIntensity.current = params.intensity ?? 1;
      setParams({ intensity: 0 });
    } else {
      setParams({ intensity: lastIntensity.current });
    }
    setAb(on);
  };

  const listen = () => {
    engine.seek(Math.max(0, clip.start));
    engine.play();
  };

  const chip = (active: boolean) =>
    `rounded-full border px-2 py-0.5 text-[10px] transition ${
      active
        ? "border-[var(--gc-accent)] bg-[var(--gc-accent-10)] text-[var(--gc-accent)] font-semibold"
        : "border-[#2c364c] bg-[#121824] text-zinc-400 hover:text-zinc-200"
    }`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500">{t("vfx.title")}</p>
        {clip.voiceFx && (
          <button type="button" onClick={() => update({ voiceFx: undefined, voiceFxParams: undefined })} className="text-[9px] text-zinc-500 underline hover:text-zinc-300">
            {t("vfx.remove")}
          </button>
        )}
      </div>
      <div className="max-h-44 space-y-2 overflow-y-auto rounded-md border border-[#1c2430] bg-[#0a0f18] p-2 timeline-scroll">
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={() => update({ voiceFx: undefined, voiceFxParams: undefined })} className={chip(!clip.voiceFx)}>
            {t("vfx.none")}
          </button>
        </div>
        {VOICE_FX_GROUPS.map((g) => (
          <div key={g.key}>
            <p className="mb-1 text-[8px] font-semibold uppercase tracking-wider text-zinc-600">{t(g.key)}</p>
            <div className="flex flex-wrap gap-1">
              {g.ids.map((id) => {
                const fx = VOICE_FX.find((f) => f.id === id);
                if (!fx) return null;
                return (
                  <button key={id} type="button" title={t(fx.descKey)} onClick={() => update({ voiceFx: id, voiceFxParams: { intensity: params.intensity ?? 1, pitch: params.pitch ?? 0 } })} className={chip(clip.voiceFx === id)}>
                    {t(fx.nameKey)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {clip.voiceFx && (
        <div className="space-y-2 rounded-md border border-[#1c2430] bg-[#0e1320] p-2">
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <span className="font-semibold text-zinc-200">{t(fxMeta?.nameKey ?? "vfx.title")}</span>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => toggleAb(!ab)}
                title={t("vfx.compareDesc")}
                className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] transition ${
                  ab ? "border-amber-500/60 bg-amber-500/15 text-amber-300" : "border-[#2c364c] bg-[#121824] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Ear className="h-3 w-3" /> A/B
              </button>
              <button
                type="button"
                onClick={listen}
                title={t("vfx.listenDesc")}
                className="flex items-center gap-1 rounded border border-[#2c364c] bg-[#121824] px-1.5 py-0.5 text-[9px] text-zinc-400 transition hover:text-zinc-200"
              >
                <Play className="h-3 w-3" /> {t("vfx.listen")}
              </button>
            </div>
          </div>
          <div>
            <div className="flex justify-between text-[9px] text-zinc-400">
              <span>{t("vfx.intensity")}</span>
              <span className="font-mono text-[var(--gc-accent)]">{Math.round((params.intensity ?? 1) * 100)}%</span>
            </div>
            <Slider
              aria-label={t("vfx.intensity")}
              value={[params.intensity ?? 1]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={(v) => {
                setParams({ intensity: v[0] });
                if (v[0] > 0) setAb(false);
              }}
              className="mt-1"
            />
          </div>
          {hasPitch && (
            <div>
              <div className="flex justify-between text-[9px] text-zinc-400">
                <span>{t("vfx.tone")}</span>
                <span className="font-mono text-[var(--gc-accent)]">{(params.pitch ?? 0) > 0 ? "+" : ""}{params.pitch ?? 0} st</span>
              </div>
              <Slider
                aria-label={t("vfx.tone")}
                value={[params.pitch ?? 0]}
                min={-12}
                max={12}
                step={1}
                onValueChange={(v) => setParams({ pitch: v[0] })}
                className="mt-1"
              />
              <p className="mt-0.5 text-[8px] leading-tight text-zinc-600">{t("vfx.toneHint")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
