// GalaxyCut — editor de curva de velocidade (speed ramp estilo CapCut).
// Pontos arrastáveis num SVG inline: x = progresso no clipe (u), y =
// velocidade em escala log (0.1×..8× — 1× fica no meio, como no CapCut).
// Toque: o ponto MAIS PRÓXIMO dentro de 28px (alvo efetivo >= 56px em
// qualquer largura de painel) ganha o arraste; tocar longe dos pontos
// adiciona um ponto ali. touch-none: arrastar a curva nunca rouba a
// rolagem do drawer nem o gesto de fechar a folha (que vive na alça).
"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useProject } from "@/lib/editor/store";
import { useT } from "@/lib/editor/i18n";
import type { Clip } from "@/lib/editor/types";
import {
  CURVE_SPEED_MAX,
  CURVE_SPEED_MIN,
  MAX_CURVE_POINTS,
  SPEED_CURVE_PRESETS,
  curveSpeedAtU,
  durationFor,
  snapCurveSpeed,
  sortedCurve,
  type SpeedCurvePoint,
} from "@/lib/editor/timeMap";
import { Plus, Trash2 } from "lucide-react";

const W = 320;
const H = 184;
const PAD = { l: 36, r: 16, t: 16, b: 24 };
const PLOT_W = W - PAD.l - PAD.r;
const PLOT_H = H - PAD.t - PAD.b;
const LOG_MIN = Math.log(CURVE_SPEED_MIN);
const LOG_MAX = Math.log(CURVE_SPEED_MAX);
/** raio de captura do ponto em px REAIS da tela (alvo >= 56px) */
const GRAB_PX = 28;

const xOf = (u: number) => PAD.l + u * PLOT_W;
const yOf = (speed: number) =>
  PAD.t + ((LOG_MAX - Math.log(Math.max(CURVE_SPEED_MIN, Math.min(CURVE_SPEED_MAX, speed)))) / (LOG_MAX - LOG_MIN)) * PLOT_H;
const uOf = (x: number) => Math.max(0, Math.min(1, (x - PAD.l) / PLOT_W));
const speedOf = (y: number) => {
  const k = Math.max(0, Math.min(1, (y - PAD.t) / PLOT_H));
  return Math.exp(LOG_MAX - k * (LOG_MAX - LOG_MIN));
};
/** arredonda pra 0.05× com ímã no 1× (voltar ao normal é fácil);
 *  teclado anda SEM ímã, senão o passo de 0.05 fica preso no 1× */
const snapSpeed = (v: number, magnet = true) => snapCurveSpeed(v, magnet);

const PRESET_LABEL: Record<string, string> = {
  hero: "ins.curvePresetHero",
  bullet: "ins.curvePresetBullet",
  montage: "ins.curvePresetMontage",
  rampUp: "ins.curvePresetRampUp",
  rampDown: "ins.curvePresetRampDown",
};

/** miniatura da forma do preset: o desenho explica antes do nome */
function PresetSpark({ points }: { points: SpeedCurvePoint[] }) {
  const d = Array.from({ length: 33 }, (_, i) => {
    const u = i / 32;
    const y = 2 + ((LOG_MAX - Math.log(Math.max(CURVE_SPEED_MIN, Math.min(CURVE_SPEED_MAX, curveSpeedAtU(points, u))))) / (LOG_MAX - LOG_MIN)) * 12;
    return `${i === 0 ? "M" : "L"}${(1 + u * 34).toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <svg viewBox="0 0 36 16" className="h-4 w-9 shrink-0" aria-hidden>
      <line x1={1} x2={35} y1={8} y2={8} stroke="#2c364c" strokeDasharray="2 2" strokeWidth={1} />
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function SpeedCurveInspector({
  clip,
  update,
}: {
  clip: Clip;
  update: (patch: Partial<Clip>, history?: boolean) => void;
}) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<number | null>(null);
  // perf: arraste coalescido por rAF (1 apply/frame — pointermove dispara
  // 60–120×/s no celular e cada apply re-renderiza inspector+timeline+
  // preview) + rect cacheado no pointerdown (sem layout por evento)
  const rectRef = useRef<DOMRect | null>(null);
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const moveRafRef = useRef(0);
  const kbHistoryRef = useRef(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const points = sortedCurve(
    clip.speedCurve && clip.speedCurve.length >= 2
      ? clip.speedCurve
      : [
          { u: 0, speed: Math.max(CURVE_SPEED_MIN, Math.min(CURVE_SPEED_MAX, clip.speed || 1)), easing: "easeInOut" as const },
          { u: 1, speed: Math.max(CURVE_SPEED_MIN, Math.min(CURVE_SPEED_MAX, clip.speed || 1)) },
        ]
  );

  const apply = (pts: SpeedCurvePoint[]) => {
    const clean = sortedCurve(pts);
    update({ speedCurve: clean, duration: Math.max(0.1, durationFor({ ...clip, speedCurve: clean })) }, false);
  };

  const toSvg = (e: React.PointerEvent) => {
    const rect = rectRef.current ?? svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0, rect: null as DOMRect | null };
    return {
      x: ((e.clientX - rect.left) / rect.width) * W,
      y: ((e.clientY - rect.top) / rect.height) * H,
      rect,
    };
  };

  const movePoint = (idx: number, x: number, y: number) => {
    const isEnd = idx === 0 || idx === points.length - 1;
    const lo = idx > 0 ? points[idx - 1].u + 0.02 : 0;
    const hi = idx < points.length - 1 ? points[idx + 1].u - 0.02 : 1;
    // pontas ficam em u=0/1 (como no CapCut): só a velocidade anda
    const u = isEnd ? points[idx].u : Math.round(Math.max(lo, Math.min(hi, uOf(x))) * 1000) / 1000;
    const speed = snapSpeed(speedOf(y));
    // snap não mudou nada: não aplica (apply = store+timeline+preview)
    if (u === points[idx].u && speed === points[idx].speed) return;
    const pts = points.map((p) => ({ ...p }));
    pts[idx] = { ...pts[idx], u, speed };
    apply(pts);
  };

  const onSvgDown = (e: React.PointerEvent) => {
    rectRef.current = svgRef.current?.getBoundingClientRect() ?? null;
    const { x, y, rect } = toSvg(e);
    if (!rect) return;
    // ponto mais próximo em px reais ganha o arraste (alvo grande mesmo
    // no painel desktop estreito, onde o SVG encolhe)
    let best = -1;
    let bestPx = GRAB_PX;
    points.forEach((p, i) => {
      const dx = ((xOf(p.u) - x) / W) * rect.width;
      const dy = ((yOf(p.speed) - y) / H) * rect.height;
      const d = Math.hypot(dx, dy);
      if (d <= bestPx) {
        bestPx = d;
        best = i;
      }
    });
    // teto de pontos: toque longe não adiciona além do limite (sem
    // empurrar histórico à toa)
    if (best < 0 && points.length >= MAX_CURVE_POINTS) return;
    useProject.getState().pushHistory();
    if (best >= 0) {
      setSelected(best);
      dragRef.current = best;
    } else {
      // toque longe dos pontos, dentro da área do gráfico: adiciona ali
      if (x < PAD.l - 8 || x > W - PAD.r + 8 || y < PAD.t - 8 || y > H - PAD.b + 8) return;
      const u = Math.max(0.02, Math.min(0.98, uOf(x)));
      const clean = sortedCurve([...points, { u, speed: snapSpeed(speedOf(y)), easing: "easeInOut" as const }]);
      const idx = clean.findIndex((p) => Math.abs(p.u - u) < 1e-6);
      setSelected(idx);
      dragRef.current = idx;
      apply(clean);
    }
    setDragging(true);
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (dragRef.current == null) return;
    pendingMoveRef.current = toSvg(e);
    if (moveRafRef.current) return; // já tem frame agendado: só o último vale
    moveRafRef.current = requestAnimationFrame(() => {
      moveRafRef.current = 0;
      const pending = pendingMoveRef.current;
      pendingMoveRef.current = null;
      if (pending && dragRef.current != null) movePoint(dragRef.current, pending.x, pending.y);
    });
  };

  const endDrag = () => {
    // flush: a posição final do dedo não se perde esperando o frame
    if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current);
    moveRafRef.current = 0;
    const pending = pendingMoveRef.current;
    pendingMoveRef.current = null;
    if (pending && dragRef.current != null) movePoint(dragRef.current, pending.x, pending.y);
    dragRef.current = null;
    rectRef.current = null;
    setDragging(false);
  };

  useEffect(() => () => {
    if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current);
  }, []);

  const addPoint = () => {
    if (points.length >= MAX_CURVE_POINTS) return;
    useProject.getState().pushHistory();
    // maior vão entre vizinhos ganha o ponto novo (velocidade interpolada)
    let best = 0;
    let bestGap = -1;
    for (let i = 0; i < points.length - 1; i++) {
      const gap = points[i + 1].u - points[i].u;
      if (gap > bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    const u = (points[best].u + points[best + 1].u) / 2;
    const pts = [...points, { u, speed: snapSpeed(curveSpeedAtU(points, u)), easing: "easeInOut" as const }];
    setSelected(sortedCurve(pts).findIndex((p) => Math.abs(p.u - u) < 1e-6));
    apply(pts);
  };

  const removePoint = () => {
    if (selected == null || points.length <= 2) return;
    if (selected === 0 || selected === points.length - 1) return;
    useProject.getState().pushHistory();
    apply(points.filter((_, i) => i !== selected));
    setSelected(null);
  };

  /** teclado: ↑/↓ velocidade, ←/→ posição (um passo de histórico por foco) */
  const onPointKey = (idx: number) => (e: React.KeyboardEvent) => {
    const keys = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    if (!kbHistoryRef.current) {
      useProject.getState().pushHistory();
      kbHistoryRef.current = true;
    }
    setSelected(idx);
    const pts = points.map((p) => ({ ...p }));
    const isEnd = idx === 0 || idx === pts.length - 1;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const step = e.key === "ArrowUp" ? 0.05 : -0.05;
      pts[idx] = { ...pts[idx], speed: snapSpeed(pts[idx].speed + step, false) };
    } else if (!isEnd) {
      const lo = pts[idx - 1].u + 0.02;
      const hi = pts[idx + 1].u - 0.02;
      const step = e.key === "ArrowRight" ? 0.02 : -0.02;
      pts[idx] = { ...pts[idx], u: Math.max(lo, Math.min(hi, pts[idx].u + step)) };
    }
    apply(pts);
  };

  const path = Array.from({ length: 65 }, (_, i) => {
    const u = i / 64;
    return `${i === 0 ? "M" : "L"}${xOf(u).toFixed(1)},${yOf(curveSpeedAtU(points, u)).toFixed(1)}`;
  }).join(" ");
  const area = `${path} L${xOf(1).toFixed(1)},${(H - PAD.b).toFixed(1)} L${xOf(0).toFixed(1)},${(H - PAD.b).toFixed(1)} Z`;

  const gridSpeeds = [0.25, 0.5, 1, 2, 4, 8];
  const sel = selected != null ? points[selected] : null;
  const activePreset = SPEED_CURVE_PRESETS.find(
    (preset) =>
      preset.points.length === points.length &&
      preset.points.every((p, i) => Math.abs(p.u - points[i].u) < 0.001 && Math.abs(p.speed - points[i].speed) < 0.001)
  )?.id;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("ins.speedCurve")}>
        {SPEED_CURVE_PRESETS.map((preset) => {
          const active = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                useProject.getState().pushHistory();
                setSelected(null);
                apply(preset.points.map((p) => ({ ...p })));
              }}
              className={`flex min-h-[44px] flex-1 basis-[30%] flex-col items-center justify-center gap-0.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gc-accent)] ${
                active
                  ? "border-[var(--gc-accent)] bg-[var(--gc-accent-15)] text-zinc-50"
                  : "border-[#2c364c] bg-[#121824] text-zinc-300 hover:border-[var(--gc-accent)] hover:text-zinc-100"
              }`}
            >
              <PresetSpark points={preset.points} />
              {t(PRESET_LABEL[preset.id])}
            </button>
          );
        })}
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className={`w-full touch-none select-none rounded-lg border border-[#232d3d] bg-[#0d1220] ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        role="group"
        aria-label={t("ins.speedCurve")}
        onPointerDown={onSvgDown}
        onPointerMove={onMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {gridSpeeds.map((g) => (
          <g key={g}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={yOf(g)}
              y2={yOf(g)}
              stroke={g === 1 ? "#46587a" : "#1c2638"}
              strokeDasharray={g === 1 ? "" : "3 4"}
              strokeWidth={1}
            />
            <text
              x={PAD.l - 5}
              y={yOf(g) + 4}
              textAnchor="end"
              fontSize={11}
              fontWeight={g === 1 ? 700 : 400}
              fill={g === 1 ? "#aebbd6" : "#7d8aa5"}
            >
              {g}×
            </text>
          </g>
        ))}
        <path d={area} fill="var(--gc-accent)" opacity={0.12} pointerEvents="none" />
        <path d={path} fill="none" stroke="var(--gc-accent)" strokeWidth={2.5} strokeLinejoin="round" pointerEvents="none" />
        {points.map((p, i) => {
          const cx = xOf(p.u);
          const cy = yOf(p.speed);
          const isSel = selected === i;
          const labelY = cy - 26 < PAD.t ? cy + 30 : cy - 18;
          const labelX = Math.max(PAD.l + 24, Math.min(W - PAD.r - 24, cx));
          return (
            <g
              key={i}
              tabIndex={0}
              role="slider"
              aria-label={t("ins.curvePointLabel", { n: i + 1 })}
              aria-valuetext={`${p.speed.toFixed(2)}× · ${Math.round(p.u * 100)}%`}
              aria-valuemin={CURVE_SPEED_MIN}
              aria-valuemax={CURVE_SPEED_MAX}
              aria-valuenow={p.speed}
              className="outline-none"
              onFocus={() => {
                kbHistoryRef.current = false;
                setSelected(i);
              }}
              onKeyDown={onPointKey(i)}
            >
              {isSel && <circle cx={cx} cy={cy} r={dragging ? 17 : 15} fill="var(--gc-accent)" opacity={0.22} pointerEvents="none" />}
              <circle
                cx={cx}
                cy={cy}
                r={isSel ? 9.5 : 7.5}
                fill={isSel ? "var(--gc-accent)" : "#e8eefc"}
                stroke="#0d1220"
                strokeWidth={2}
                pointerEvents="none"
              />
              {isSel && (
                <g pointerEvents="none">
                  <rect x={labelX - 26} y={labelY - 13} width={52} height={18} rx={5} fill="#161f31" stroke="#2c364c" />
                  <text x={labelX} y={labelY} textAnchor="middle" fontSize={12} fontWeight={700} fill="#f2f6ff">
                    {p.speed.toFixed(2)}×
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>

      {/* leitura clara: ponto selecionado + duração resultante */}
      <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-lg border border-[#232d3d] bg-[#0d1220] px-2.5 py-1">
        <span className="text-[12px] font-semibold tabular-nums text-zinc-100">
          {sel
            ? t("ins.curvePointReadout", { speed: sel.speed.toFixed(2), pct: Math.round(sel.u * 100) })
            : t("ins.curveTapPoint")}
        </span>
        <span className="shrink-0 text-[12px] tabular-nums text-zinc-300">
          {t("ins.curveDuration", { d: clip.duration.toFixed(2) })}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" onClick={addPoint} disabled={points.length >= MAX_CURVE_POINTS} className="h-11 flex-1 text-xs">
          <Plus className="h-4 w-4" /> {t("ins.curveAddPoint")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={removePoint}
          disabled={sel == null || points.length <= 2 || selected === 0 || selected === points.length - 1}
          className="h-11 flex-1 text-xs"
        >
          <Trash2 className="h-4 w-4" /> {t("ins.curveRemovePoint")}
        </Button>
      </div>
      <p className="text-[11px] leading-relaxed text-zinc-400">{t("ins.curveHint")}</p>
    </div>
  );
}
