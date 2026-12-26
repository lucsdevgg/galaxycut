// Fase 1 — mapa de tempo: identidade sem curva (fórmula antiga), integral
// da curva, inverso, reverso, freeze, split de curva e validação.
import { describe, expect, it } from "vitest";
import {
  MAX_CURVE_POINTS,
  canLeadClock,
  curveSpeedAtU,
  durationFor,
  isFreezeClip,
  normalSpeedForCurve,
  rateAutomationKnots,
  relAtSource,
  snapCurveSpeed,
  sortedCurve,
  sourceTimeAt,
  speedAt,
  trimmedTimeMap,
  trimBoundsRel,
  trimPartsPreserveTimeMap,
  type TimeMapClip,
} from "./timeMap";
import { extractedAudioTimeMap } from "./store";
import { audibleClipsForTranscription, transcriptionClipPlan } from "./subtitles";
import { cloneClip, makeClip, sliceClip } from "./types";
import { validateProjectSnapshot } from "./projectValidation";
import { spansToTimeline } from "./silence";
import { useProject } from "./store";

const base = (patch: Partial<TimeMapClip> = {}): TimeMapClip => ({
  inPoint: 2,
  outPoint: 12, // 10s de fonte
  duration: 10,
  speed: 1,
  ...patch,
});

describe("identidade sem curva = fórmula antiga", () => {
  it("sourceTimeAt = inPoint + rel*speed", () => {
    const c = base({ speed: 2, duration: 5 });
    for (const rel of [0, 1, 2.5, 5]) {
      expect(sourceTimeAt(c, rel)).toBeCloseTo(2 + rel * 2);
    }
    expect(speedAt(c, 1)).toBe(2);
    expect(durationFor(c)).toBeCloseTo(5);
  });

  it("relAtSource inverte sourceTimeAt", () => {
    const c = base({ speed: 0.5, duration: 20 });
    for (const rel of [0, 3, 7.5, 20]) {
      expect(relAtSource(c, sourceTimeAt(c, rel))).toBeCloseTo(rel, 6);
    }
  });

  it("rel fora do clipe clampa nas pontas da fonte", () => {
    const c = base();
    expect(sourceTimeAt(c, -5)).toBe(2);
    expect(sourceTimeAt(c, 999)).toBe(12);
  });
});

describe("curva de velocidade (speed ramp)", () => {
  const flat = base({
    speedCurve: [
      { u: 0, speed: 2 },
      { u: 1, speed: 2 },
    ],
    duration: 5,
  });

  it("curva constante 2× = speed 2 (duração e mapa)", () => {
    expect(durationFor(flat)).toBeCloseTo(5, 6);
    expect(sourceTimeAt(flat, 2.5)).toBeCloseTo(7, 4);
    expect(speedAt(flat, 1)).toBeCloseTo(2, 6);
  });

  it("duração é a integral ds/speed(s): metade a 1×, metade a 2×", () => {
    // 5s de fonte a 1× = 5s; 5s a 2× = 2.5s; total 7.5s (degrau no meio)
    const c = base({
      speedCurve: [
        { u: 0, speed: 1 },
        { u: 0.5, speed: 1 },
        { u: 0.5001, speed: 2 },
        { u: 1, speed: 2 },
      ],
    });
    expect(durationFor(c)).toBeCloseTo(7.5, 2);
  });

  it("rampa linear 1×→3×: integral analítica confere", () => {
    // integral_0^10 ds/(1+0.2s) = 5*ln(3)
    const c = base({
      inPoint: 0,
      outPoint: 10,
      speedCurve: [
        { u: 0, speed: 1 },
        { u: 1, speed: 3 },
      ],
    });
    expect(durationFor(c)).toBeCloseTo(5 * Math.log(3), 3);
  });

  it("sourceTimeAt/relAtSource são inversos com curva", () => {
    const c = base({
      speedCurve: [
        { u: 0, speed: 3, easing: "easeInOut" },
        { u: 0.5, speed: 0.25, easing: "easeInOut" },
        { u: 1, speed: 2 },
      ],
    });
    c.duration = durationFor(c);
    for (const rel of [0, 0.7, 2, 5, c.duration]) {
      expect(relAtSource(c, sourceTimeAt(c, rel))).toBeCloseTo(rel, 3);
    }
    expect(sourceTimeAt(c, 0)).toBeCloseTo(2, 6);
    expect(sourceTimeAt(c, c.duration)).toBeCloseTo(12, 6);
  });

  it("trecho lento ocupa mais timeline que o rápido", () => {
    const c = base({
      inPoint: 0,
      outPoint: 10,
      speedCurve: [
        { u: 0, speed: 0.25 },
        { u: 0.5, speed: 0.25 },
        { u: 0.5001, speed: 4 },
        { u: 1, speed: 4 },
      ],
    });
    c.duration = durationFor(c); // 20s + 1.25s
    expect(c.duration).toBeCloseTo(21.25, 1);
    // na metade da timeline ainda está na metade lenta da fonte
    expect(sourceTimeAt(c, c.duration / 2)).toBeLessThan(5);
    expect(speedAt(c, 1)).toBeCloseTo(0.25, 2);
    expect(speedAt(c, c.duration - 0.5)).toBeCloseTo(4, 1);
  });
});

describe("reverso", () => {
  it("anda de outPoint pra inPoint, in<out intactos", () => {
    const c = base({ reversed: true, speed: 2, duration: 5 });
    expect(sourceTimeAt(c, 0)).toBe(12);
    expect(sourceTimeAt(c, 2.5)).toBeCloseTo(7);
    expect(sourceTimeAt(c, 5)).toBe(2);
    expect(speedAt(c, 1)).toBe(2); // magnitude
    expect(relAtSource(c, 7)).toBeCloseTo(2.5);
    expect(durationFor(c)).toBeCloseTo(5);
  });

  it("reverso com curva: u é progresso da reprodução", () => {
    const c = base({
      reversed: true,
      speedCurve: [
        { u: 0, speed: 4 },
        { u: 0.5, speed: 4 },
        { u: 0.5001, speed: 0.5 },
        { u: 1, speed: 0.5 },
      ],
    });
    c.duration = durationFor(c); // 1.25s rápido + 10s lento
    expect(sourceTimeAt(c, 0)).toBeCloseTo(12, 6);
    expect(sourceTimeAt(c, c.duration)).toBeCloseTo(2, 6);
    // começo rápido: em 1.25s já desceu metade da fonte
    expect(sourceTimeAt(c, 1.25)).toBeCloseTo(7, 1);
    expect(relAtSource(c, sourceTimeAt(c, 3))).toBeCloseTo(3, 3);
  });
});

describe("freeze frame", () => {
  const freeze = base({ inPoint: 6, outPoint: 6, speed: 0, duration: 2 });

  it("quadro parado, speedAt 0, duração é a armazenada", () => {
    expect(isFreezeClip(freeze)).toBe(true);
    expect(sourceTimeAt(freeze, 0)).toBe(6);
    expect(sourceTimeAt(freeze, 1.9)).toBe(6);
    expect(speedAt(freeze, 1)).toBe(0);
    expect(durationFor(freeze)).toBe(2);
    expect(relAtSource(freeze, 6)).toBe(0);
  });

  it("trim de freeze só muda a duração (in===out fica)", () => {
    const tm = trimmedTimeMap(freeze, -1, 5);
    expect(tm).toEqual({ inPoint: 6, outPoint: 6, duration: 6, speedCurve: undefined });
    expect(trimBoundsRel(freeze, 60)).toEqual({ minRel: -Infinity, maxRel: Infinity });
  });
});

describe("split/trim de curva (sliceClip)", () => {
  const clip = {
    ...makeClip({ kind: "video", trackId: "V1", start: 0, duration: 0 }),
    inPoint: 0,
    outPoint: 10,
    speedCurve: [
      { u: 0, speed: 1, easing: "easeInOut" as const },
      { u: 0.5, speed: 0.25, easing: "easeInOut" as const },
      { u: 1, speed: 2 },
    ],
  };
  clip.duration = durationFor(clip);

  it("os dois pedaços somam a duração e emendam na fonte", () => {
    const rel = clip.duration / 3;
    const left = sliceClip(clip, 0, rel);
    const right = sliceClip(clip, rel, clip.duration);
    expect(left.duration + right.duration).toBeCloseTo(clip.duration, 6);
    expect(left.outPoint).toBeCloseTo(right.inPoint, 6);
    expect(left.inPoint).toBeCloseTo(0, 6);
    expect(right.outPoint).toBeCloseTo(10, 6);
    // mapa contínuo na emenda
    expect(sourceTimeAt(left, left.duration)).toBeCloseTo(sourceTimeAt(clip, rel), 4);
    expect(sourceTimeAt(right, 0)).toBeCloseTo(sourceTimeAt(clip, rel), 4);
    // curva remapeada continua válida (u crescente 0..1)
    for (const piece of [left, right]) {
      const pts = piece.speedCurve!;
      expect(pts[0].u).toBe(0);
      expect(pts[pts.length - 1].u).toBe(1);
      for (let i = 1; i < pts.length; i++) expect(pts[i].u).toBeGreaterThan(pts[i - 1].u);
    }
  });

  it("split de reverso mantém direção e emenda", () => {
    const rev = { ...clip, speedCurve: undefined, speed: 1, duration: 10, reversed: true };
    const left = sliceClip(rev, 0, 4);
    const right = sliceClip(rev, 4, 10);
    expect(left.reversed).toBe(true);
    // esquerda exibe 10→6, direita 6→0 (in<out nos dois)
    expect([left.inPoint, left.outPoint]).toEqual([6, 10]);
    expect([right.inPoint, right.outPoint]).toEqual([0, 6]);
    expect(sourceTimeAt(left, 0)).toBe(10);
    expect(sourceTimeAt(right, right.duration)).toBe(0);
  });

  it("cloneClip copia curva/reverso sem compartilhar", () => {
    const copy = cloneClip(clip);
    copy.speedCurve![0].speed = 8;
    expect(clip.speedCurve[0].speed).toBe(1);
  });

  it("trim estendendo usa a velocidade da ponta e respeita a fonte", () => {
    const c = base({ speed: 2, duration: 5 }); // fonte 2..12 a 2×
    expect(trimBoundsRel(c, 20)).toEqual({ minRel: -1, maxRel: 9 });
    const tm = trimmedTimeMap(c, -1, 9);
    expect(tm.inPoint).toBeCloseTo(0);
    expect(tm.outPoint).toBeCloseTo(20);
    const rev = base({ speed: 2, duration: 5, reversed: true });
    // reverso: estender o começo consome fonte DEPOIS do outPoint
    expect(trimBoundsRel(rev, 20)).toEqual({ minRel: -4, maxRel: 6 });
  });
});

describe("silêncio pelo mapa de tempo", () => {
  it("reverso inverte onde o trecho cai; freeze não tem trecho", () => {
    const rev = { start: 100, duration: 10, inPoint: 0, outPoint: 10, speed: 1, reversed: true };
    const out = spansToTimeline([{ start: 1, end: 3 }], rev);
    expect(out).toEqual([{ a: 107, b: 109 }]);
    const freeze = { start: 0, duration: 2, inPoint: 5, outPoint: 5, speed: 0 };
    expect(spansToTimeline([{ start: 4, end: 6 }], freeze)).toEqual([]);
  });
});

describe("validação de snapshot (Fase 1)", () => {
  const snap = (clipPatch: Record<string, unknown>) => ({
    version: 1,
    project: { name: "x", width: 1080, height: 1920, fps: 30 },
    tracks: [{ id: "V1", kind: "video", name: "V", muted: false, hidden: false }],
    media: [{ id: "m1", name: "a.mp4", kind: "video", duration: 10, width: 100, height: 100 }],
    clips: [
      {
        id: "c1", kind: "video", mediaId: "m1", trackId: "V1",
        start: 0, duration: 5, inPoint: 0, outPoint: 10, speed: 1,
        ...clipPatch,
      },
    ],
    folders: [],
  });

  it("aceita curva válida, reverso e freeze (speed 0, in===out)", () => {
    expect(validateProjectSnapshot(snap({
      speedCurve: [{ u: 0, speed: 1 }, { u: 1, speed: 3, easing: "linear" }],
      reversed: true,
      duration: 5.49, // integral da curva (10s de fonte, 1×→3×)
    })).ok).toBe(true);
    expect(validateProjectSnapshot(snap({ speed: 0, inPoint: 4, outPoint: 4, duration: 2 })).ok).toBe(true);
  });

  it("recusa curva fora da forma com erro nomeando o campo", () => {
    const bad = validateProjectSnapshot(snap({
      speedCurve: [{ u: 0.5, speed: 1 }, { u: 0.2, speed: 99 }],
    }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.some((e) => e.includes("speedCurve[1].u"))).toBe(true);
      expect(bad.errors.some((e) => e.includes("speedCurve[1].speed"))).toBe(true);
    }
    expect(validateProjectSnapshot(snap({ speedCurve: "rampa" })).ok).toBe(false);
    expect(validateProjectSnapshot(snap({ speedCurve: [{ u: 2, speed: 1 }] })).ok).toBe(false);
    expect(validateProjectSnapshot(snap({ speedCurve: [{ u: 0, speed: 1, easing: "bounce" }] })).ok).toBe(false);
    expect(validateProjectSnapshot(snap({ reversed: "sim" })).ok).toBe(false);
  });
});

describe("insertFreezeFrame (store)", () => {
  it("corta no playhead, insere 2s de quadro parado e empurra a faixa", () => {
    const a = { ...makeClip({ kind: "video", trackId: "V1", start: 0, duration: 10 }), inPoint: 5, outPoint: 15 };
    const b = { ...makeClip({ kind: "video", trackId: "V1", start: 10, duration: 4 }), inPoint: 0, outPoint: 4 };
    const other = { ...makeClip({ kind: "video", trackId: "V2", start: 10, duration: 4 }), inPoint: 0, outPoint: 4 };
    useProject.setState({ clips: [a, b, other], selectedId: a.id, selectedIds: [a.id], past: [], future: [] });
    expect(useProject.getState().insertFreezeFrame(a.id, 4)).toBe(true);
    const clips = useProject.getState().clips;
    const freeze = clips.find((c) => c.speed === 0)!;
    expect(freeze.start).toBe(4);
    expect(freeze.duration).toBe(2);
    expect(freeze.inPoint).toBe(9); // fonte do playhead: 5 + 4*1
    expect(freeze.outPoint).toBe(9);
    expect(freeze.muted).toBe(true);
    // esquerda fica, direita e seguinte da MESMA faixa empurram 2s
    const sorted = clips.filter((c) => c.trackId === "V1").sort((x, y) => x.start - y.start);
    expect(sorted.map((c) => [c.start, c.duration])).toEqual([[0, 4], [4, 2], [6, 6], [12, 4]]);
    expect(clips.find((c) => c.id === other.id)!.start).toBe(10); // outra faixa não mexe
    // playhead fora do clipe: recusa sem mexer
    expect(useProject.getState().insertFreezeFrame(a.id, 999)).toBe(false);
  });
});

// ---------- REVISAMENTO Fase 1: correções 1–8, 11, 12 ----------
describe("revisamento #1: líder do relógio", () => {
  it("mudo/freeze/reverso não contam como mídia ativa (sem congelar 2,5s)", () => {
    expect(canLeadClock(base())).toBe(true);
    expect(canLeadClock({ ...base(), muted: true })).toBe(false);
    expect(canLeadClock(base({ reversed: true }))).toBe(false);
    expect(canLeadClock(base({ speed: 0, inPoint: 5, outPoint: 5 }))).toBe(false);
    expect(canLeadClock(base({ speedCurve: [{ u: 0, speed: 2 }, { u: 1, speed: 0.5 }] }))).toBe(true);
  });
});

describe("revisamento #2: cortar curva easeInOut preserva o ritmo", () => {
  const curves: TimeMapClip["speedCurve"][] = [
    [
      { u: 0, speed: 3, easing: "easeInOut" },
      { u: 0.5, speed: 0.25, easing: "easeInOut" },
      { u: 1, speed: 2 },
    ],
    [
      { u: 0, speed: 0.1, easing: "easeInOut" },
      { u: 1, speed: 8 },
    ],
    [
      { u: 0, speed: 8, easing: "easeInOut" },
      { u: 0.3, speed: 0.1, easing: "easeInOut" },
      { u: 0.7, speed: 0.1, easing: "easeInOut" },
      { u: 1, speed: 8 },
    ],
  ];
  it("peças somam a duração (natural <5ms) e o interior não deriva", () => {
    for (const speedCurve of curves) {
      const c = base({ inPoint: 0, outPoint: 10, speedCurve });
      c.duration = durationFor(c);
      for (const frac of [0.2, 1 / 3, 0.5, 0.7, 0.85]) {
        const rel = c.duration * frac;
        const left = { ...c, ...trimmedTimeMap(c, 0, rel) };
        const right = { ...c, ...trimmedTimeMap(c, rel, c.duration) };
        // soma das durações naturais ≈ original (<5ms)
        expect(Math.abs(durationFor(left) + durationFor(right) - c.duration)).toBeLessThan(0.005);
        expect(left.duration + right.duration).toBeCloseTo(c.duration, 9);
        // ritmo interior: mesmo quadro da fonte no mesmo tempo relativo
        for (const r of [0.1, 0.37, 0.63, 0.9]) {
          const tL = rel * r;
          expect(Math.abs(relAtSource(left, sourceTimeAt(c, tL)) - tL)).toBeLessThan(0.005);
          const tR = rel + (c.duration - rel) * r;
          expect(Math.abs(rel + relAtSource(right, sourceTimeAt(c, tR)) - tR)).toBeLessThan(0.005);
        }
        // teto de pontos respeitado nas peças
        expect(left.speedCurve!.length).toBeLessThanOrEqual(MAX_CURVE_POINTS);
        expect(right.speedCurve!.length).toBeLessThanOrEqual(MAX_CURVE_POINTS);
      }
    }
  });

  it("trim dentro de um único segmento easeInOut (pior deriva antiga)", () => {
    const c = base({
      inPoint: 0,
      outPoint: 10,
      speedCurve: [
        { u: 0, speed: 0.1, easing: "easeInOut" },
        { u: 1, speed: 8 },
      ],
    });
    c.duration = durationFor(c);
    const a = c.duration * 0.3;
    const b = c.duration * 0.75;
    const piece = { ...c, ...trimmedTimeMap(c, a, b) };
    expect(Math.abs(durationFor(piece) - (b - a))).toBeLessThan(0.005);
    for (const r of [0.05, 0.25, 0.5, 0.75, 0.95]) {
      const t = a + (b - a) * r;
      expect(Math.abs(a + relAtSource(piece, sourceTimeAt(c, t)) - t)).toBeLessThan(0.005);
    }
  });
});

describe("revisamento #3: teto de pontos da curva", () => {
  it("sortedCurve limita a 32 preservando as pontas (curva forjada não trava)", () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ u: i / 4999, speed: 1 + (i % 7) }));
    const clean = sortedCurve(many);
    expect(clean.length).toBe(MAX_CURVE_POINTS);
    expect(clean[0].u).toBe(0);
    expect(clean[clean.length - 1].u).toBe(1);
    // tabela/integral com a curva gigante termina e fica sã
    const c = base({ speedCurve: many });
    expect(Number.isFinite(durationFor(c))).toBe(true);
    expect(curveSpeedAtU(many, 0.5)).toBeGreaterThan(0);
  });
});

describe("revisamento #4: automação de taxa do áudio termina no lugar", () => {
  const steep: TimeMapClip["speedCurve"][] = [
    [
      { u: 0, speed: 8, easing: "easeInOut" },
      { u: 0.05, speed: 0.1, easing: "easeInOut" },
      { u: 0.95, speed: 0.1, easing: "easeInOut" },
      { u: 1, speed: 8 },
    ],
    [
      { u: 0, speed: 0.1, easing: "easeInOut" },
      { u: 1, speed: 8 },
    ],
    [
      { u: 0, speed: 8, easing: "easeInOut" },
      { u: 0.02, speed: 0.1, easing: "easeInOut" },
      { u: 1, speed: 0.1 },
    ],
  ];
  it("integral das rampas = fonte consumida em cada nó; fim <5ms", () => {
    for (const speedCurve of steep) {
      const c = base({ inPoint: 0, outPoint: 10, speedCurve });
      c.duration = durationFor(c);
      const knots = rateAutomationKnots(c);
      expect(knots[0].rel).toBe(0);
      expect(knots[knots.length - 1].rel).toBeCloseTo(c.duration, 9);
      let consumed = 0;
      for (let i = 0; i < knots.length - 1; i++) {
        expect(knots[i].rate).toBeGreaterThan(0);
        consumed += ((knots[i].rate + knots[i + 1].rate) / 2) * (knots[i + 1].rel - knots[i].rel);
        // em cada nó, a fonte consumida bate com o mapa de tempo
        expect(Math.abs(consumed - sourceTimeAt(c, knots[i + 1].rel))).toBeLessThan(0.001);
      }
      // fim: consumiu os 10s de fonte exatamente no fim do clipe —
      // o instante em que a integral atinge 10s é a duração (<5ms)
      expect(Math.abs(consumed - 10)).toBeLessThan(0.005 * knots[knots.length - 1].rate);
    }
  });
});

describe("revisamento #5: transcrição pelo mapa de tempo", () => {
  const mk = (patch: Record<string, unknown>) =>
    ({
      ...makeClip({ kind: "video", trackId: "V1", start: 0, duration: 10, mediaId: "m1" }),
      inPoint: 0,
      outPoint: 10,
      ...patch,
    }) as ReturnType<typeof makeClip>;
  const tracks = [{ id: "V1", kind: "video" as const, name: "V", muted: false, hidden: false }];

  it("freeze/reverso fora dos audíveis (silêncio v1, sem áudio errado)", () => {
    const voice = mk({});
    const rev = mk({ reversed: true });
    const freeze = mk({ speed: 0, inPoint: 5, outPoint: 5, duration: 2 });
    const got = audibleClipsForTranscription([voice, rev, freeze], tracks).map((c) => c.id);
    expect(got).toEqual([voice.id]);
    expect(audibleClipsForTranscription([rev], tracks, rev.id)).toEqual([]);
    expect(transcriptionClipPlan(rev, 10).silent).toBe(true);
    expect(transcriptionClipPlan(freeze, 10).silent).toBe(true);
  });

  it("curva vira nós de taxa (não velocidade constante) e consome a fonte toda", () => {
    const c = mk({
      speedCurve: [
        { u: 0, speed: 0.25, easing: "easeInOut" },
        { u: 1, speed: 4 },
      ],
    });
    c.duration = durationFor(c);
    const plan = transcriptionClipPlan(c, 10);
    expect(plan.silent).toBe(false);
    expect(plan.knots.length).toBeGreaterThan(2);
    expect(plan.sourceDuration).toBeCloseTo(10, 9);
    expect(plan.relEnd).toBeCloseTo(c.duration, 9);
    // buffer curto: cobre só até onde a fonte existe, pelo mapa
    const short = transcriptionClipPlan(c, 5);
    expect(short.sourceDuration).toBeCloseTo(5, 9);
    expect(short.relEnd).toBeCloseTo(relAtSource(c, 5), 6);
    expect(short.relEnd).toBeLessThan(c.duration);
  });
});

describe("revisamento #6: extractAudio limpa reverso/speed 0", () => {
  it("freeze recusa; reverso limpa; curva fica; speed torto volta a 1", () => {
    expect(extractedAudioTimeMap({ speed: 0, inPoint: 5, outPoint: 5 })).toBeNull();
    const curve = [
      { u: 0, speed: 2 },
      { u: 1, speed: 0.5 },
    ];
    const rev = extractedAudioTimeMap({ speed: 1, inPoint: 0, outPoint: 10, reversed: true, speedCurve: curve })!;
    expect(rev.reversed).toBeUndefined();
    expect(rev.speed).toBe(1);
    expect(rev.speedCurve).toEqual(curve);
    expect(rev.speedCurve).not.toBe(curve);
    expect(extractedAudioTimeMap({ speed: -2, inPoint: 0, outPoint: 10 })!.speed).toBe(1);
  });

  it("extractAudio em freeze retorna null sem mexer nos clipes", async () => {
    const freeze = {
      ...makeClip({ kind: "video", trackId: "V1", start: 0, duration: 2, mediaId: "m1" }),
      inPoint: 5,
      outPoint: 5,
      speed: 0,
      muted: true,
    };
    useProject.setState({ clips: [freeze], selectedId: freeze.id, selectedIds: [freeze.id], past: [], future: [] });
    expect(await useProject.getState().extractAudio(freeze.id)).toBeNull();
    expect(useProject.getState().clips).toEqual([freeze]);
  });
});

describe("revisamento #7: applyTrimParts preserva curva/reverso", () => {
  it("predicado: dentro do trecho preserva; fora/freeze não", () => {
    const anchor = base({
      inPoint: 2,
      outPoint: 12,
      speedCurve: [
        { u: 0, speed: 1 },
        { u: 1, speed: 3 },
      ],
    });
    expect(trimPartsPreserveTimeMap(anchor, [{ inPoint: 3, outPoint: 6 }])).toBe(true);
    expect(trimPartsPreserveTimeMap(anchor, [{ inPoint: 0, outPoint: 6 }])).toBe(false);
    expect(trimPartsPreserveTimeMap(base({ speed: 0, inPoint: 5, outPoint: 5 }), [{ inPoint: 5, outPoint: 6 }])).toBe(false);
    expect(trimPartsPreserveTimeMap(base(), [{ inPoint: 0, outPoint: 20 }])).toBe(true); // nada a perder
  });

  it("partes dentro do trecho mantêm curva e reverso, durações pelo mapa", () => {
    const anchor = {
      ...makeClip({ kind: "video", trackId: "V1", start: 0, duration: 0, mediaId: "m1" }),
      inPoint: 0,
      outPoint: 10,
      reversed: true,
      speedCurve: [
        { u: 0, speed: 1, easing: "easeInOut" as const },
        { u: 0.5, speed: 0.25, easing: "easeInOut" as const },
        { u: 1, speed: 2 },
      ],
    };
    anchor.duration = durationFor(anchor);
    useProject.setState({
      clips: [anchor],
      media: [{ id: "m1", name: "a.mp4", kind: "video", duration: 10, width: 100, height: 100 }],
      selectedId: anchor.id,
      selectedIds: [anchor.id],
      past: [],
      future: [],
    });
    const n = useProject.getState().applyTrimParts("m1", [
      { inPoint: 6, outPoint: 10 },
      { inPoint: 0, outPoint: 4 },
    ], anchor.id);
    expect(n).toBe(2);
    const clips = useProject.getState().clips.sort((a, b) => a.start - b.start);
    expect(clips).toHaveLength(2);
    for (const c of clips) {
      expect(c.reversed).toBe(true);
      expect(c.speedCurve && c.speedCurve.length).toBeGreaterThanOrEqual(2);
      expect(Math.abs(durationFor(c) - c.duration)).toBeLessThan(0.005);
    }
    expect([clips[0].inPoint, clips[0].outPoint]).toEqual([6, 10]);
    expect([clips[1].inPoint, clips[1].outPoint]).toEqual([0, 4]);
  });
});

describe("revisamento #8: validação recusa combinações quebradas", () => {
  const snap = (clipPatch: Record<string, unknown>) => ({
    version: 1,
    project: { name: "x", width: 1080, height: 1920, fps: 30 },
    tracks: [{ id: "V1", kind: "video", name: "V", muted: false, hidden: false }],
    media: [{ id: "m1", name: "a.mp4", kind: "video", duration: 10, width: 100, height: 100 }],
    clips: [
      {
        id: "c1", kind: "video", mediaId: "m1", trackId: "V1",
        start: 0, duration: 10, inPoint: 0, outPoint: 10, speed: 1,
        ...clipPatch,
      },
    ],
    folders: [],
  });
  const bad = (patch: Record<string, unknown>, field: string) => {
    const r = validateProjectSnapshot(snap(patch));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.includes(field))).toBe(true);
  };

  it("speed negativo/absurdo, freeze torto, curva vazia/1 ponto/enorme", () => {
    bad({ speed: -1 }, "clips[0].speed");
    bad({ speed: 99 }, "clips[0].speed");
    bad({ speed: 0.001 }, "clips[0].speed");
    bad({ speed: 0, inPoint: 2, outPoint: 8 }, "clips[0].speed"); // freeze com in<out
    bad({ speed: 0, inPoint: 4, outPoint: 4, speedCurve: [{ u: 0, speed: 1 }, { u: 1, speed: 1 }] }, "speedCurve");
    bad({ speed: 0, inPoint: 4, outPoint: 4, reversed: true }, "reversed");
    bad({ speedCurve: [] }, "speedCurve");
    bad({ speedCurve: [{ u: 0, speed: 1 }] }, "speedCurve");
    bad(
      { speedCurve: Array.from({ length: 33 }, (_, i) => ({ u: i / 32, speed: 1 })) },
      "speedCurve"
    );
  });

  it("duração incompatível com a curva além da tolerância", () => {
    // curva 1×→3× sobre 10s: natural ≈5,49s; 10s armazenado é corrupção
    bad({ speedCurve: [{ u: 0, speed: 1 }, { u: 1, speed: 3 }], duration: 10 }, "clips[0].duration");
    // dentro da tolerância (split/trim) passa
    expect(
      validateProjectSnapshot(snap({ speedCurve: [{ u: 0, speed: 1 }, { u: 1, speed: 3 }], duration: 5.5 })).ok
    ).toBe(true);
    // freeze válido continua passando
    expect(validateProjectSnapshot(snap({ speed: 0, inPoint: 4, outPoint: 4, duration: 2 })).ok).toBe(true);
  });
});

describe("revisamento #11/#12: curva→normal e ímã do teclado", () => {
  it("#11 média 8× não é clampada em 4× (duração não dobra)", () => {
    const c = base({
      inPoint: 0,
      outPoint: 10,
      speedCurve: [
        { u: 0, speed: 8 },
        { u: 1, speed: 8 },
      ],
    });
    c.duration = durationFor(c); // 1,25s
    const { speed, duration } = normalSpeedForCurve(c);
    expect(speed).toBe(8);
    expect(duration).toBeCloseTo(c.duration, 9);
    const slow = { ...c, speedCurve: [{ u: 0, speed: 0.1 }, { u: 1, speed: 0.1 }] };
    slow.duration = durationFor(slow);
    expect(normalSpeedForCurve(slow).duration).toBeCloseTo(slow.duration, 6);
  });

  it("#12 teclado sai do 1× (sem ímã); arrasto mantém o ímã", () => {
    expect(snapCurveSpeed(1.05, false)).toBe(1.05);
    expect(snapCurveSpeed(0.95, false)).toBe(0.95);
    expect(snapCurveSpeed(1.05, true)).toBe(1);
    expect(snapCurveSpeed(0.95, true)).toBe(1);
    // sequência de teclado a partir do 1× anda de verdade
    let v = 1;
    v = snapCurveSpeed(v + 0.05, false);
    v = snapCurveSpeed(v + 0.05, false);
    expect(v).toBeCloseTo(1.1, 9);
  });
});
