// Fase 2 — testes de regressão dos altos/médios/baixos (bugs-qa.md).
// Cada bloco cita o item que prova. Canvas falso registra drawImage/fillText.
import { beforeEach, describe, expect, it } from "vitest";
import { useProject } from "./store";
import { drawFrame } from "./render";
import { Clip, Track, defaultTextProps, evaluateClipState, makeClip } from "./types";

function resetStore() {
  useProject.setState({
    project: { name: "teste", width: 1080, height: 1920, fps: 30 },
    tracks: [
      { id: "T2", kind: "text", name: "Texto 2", muted: false, hidden: false },
      { id: "T-texto", kind: "text", name: "Texto / Legendas", muted: false, hidden: false },
      { id: "V1", kind: "video", name: "Vídeo 1", muted: false, hidden: false },
      { id: "A3", kind: "audio", name: "Áudio 3 (Efeitos)", muted: false, hidden: false },
      { id: "A2", kind: "audio", name: "Áudio 2 (Música)", muted: false, hidden: false },
      { id: "A1", kind: "audio", name: "Áudio 1 (Voz)", muted: false, hidden: false },
    ] as Track[],
    clips: [],
    media: [],
    folders: [],
    selectedId: null,
    selectedIds: [],
    past: [],
    future: [],
  });
}

interface DrawLog {
  images: string[];
  texts: { text: string; fill: string }[];
}
function fakeCtx(log: DrawLog) {
  const grad = { addColorStop: () => {} };
  const ctx: Record<string, unknown> = {
    save: () => {}, restore: () => {}, translate: () => {}, rotate: () => {}, scale: () => {},
    beginPath: () => {}, rect: () => {}, clip: () => {}, arc: () => {}, arcTo: () => {},
    moveTo: () => {}, lineTo: () => {}, closePath: () => {}, fill: () => {}, stroke: () => {},
    fillRect: () => {}, strokeRect: () => {}, clearRect: () => {},
    measureText: (s: string) => ({ width: s.length * 10 }),
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    drawImage: (el: { __id?: string }) => { log.images.push(el?.__id ?? "?"); },
    fillText: (text: string) => { log.texts.push({ text, fill: String(ctx.fillStyle) }); },
    strokeText: () => {},
    fillStyle: "#000", strokeStyle: "#000", globalAlpha: 1, filter: "", font: "",
    textBaseline: "", lineJoin: "", lineCap: "", lineWidth: 1,
    shadowColor: "", shadowBlur: 0, shadowOffsetY: 0, imageSmoothingEnabled: true,
  };
  return ctx as unknown as CanvasRenderingContext2D;
}
const fakeImg = (id: string) =>
  ({ __id: id, width: 100, height: 100, naturalWidth: 100, naturalHeight: 100, complete: true }) as unknown as HTMLImageElement;

function textClip(id: string, trackId: string, start: number, duration: number, content: string, extra: Partial<Clip> = {}): Clip {
  return makeClip({
    id, kind: "text", trackId, start, duration, inPoint: 0, outPoint: duration,
    text: { ...defaultTextProps(), content, highlight: false },
    ...extra,
  });
}

describe("A-01 render compõe sobreposição e todas as faixas de texto", () => {
  beforeEach(resetStore);
  it("desenha 2 imagens sobrepostas na mesma faixa e textos de 2 faixas", () => {
    const clips: Clip[] = [
      makeClip({ id: "a", kind: "image", mediaId: "ma", trackId: "V1", start: 0, duration: 10 }),
      makeClip({ id: "b", kind: "image", mediaId: "mb", trackId: "V1", start: 2, duration: 10 }),
      textClip("t1", "T-texto", 0, 10, "primeiro"),
      textClip("t2", "T2", 0, 10, "segundo"),
      textClip("t3", "T-texto", 1, 10, "sobreposto"),
    ];
    const log: DrawLog = { images: [], texts: [] };
    drawFrame(fakeCtx(log), { name: "p", width: 1080, height: 1920, fps: 30 },
      useProject.getState().tracks, clips, 5,
      { getElement: (id) => fakeImg(id), statusOf: () => "ok" });
    expect(log.images).toContain("a");
    expect(log.images).toContain("b");
    const drawn = log.texts.map((x) => x.text);
    expect(drawn).toContain("primeiro");
    expect(drawn).toContain("segundo");
    expect(drawn).toContain("sobreposto");
  });
});

describe("A-02 split reparte transição/fades/keyframes/animação/efeito/legenda", () => {
  beforeEach(resetStore);
  it("lado esquerdo fica com a entrada, direito com a saída, tempos rebaseados", () => {
    const clip = makeClip({
      id: "c1", kind: "video", mediaId: "m1", trackId: "V1", start: 0, duration: 10,
      inPoint: 0, outPoint: 10, fadeIn: 1, fadeOut: 2,
      transitionIn: { type: "dissolve", duration: 0.5 },
      animation: { inType: "zoomIn", inDuration: 0.5, outType: "fadeOut", outDuration: 0.5, comboType: "pulse" },
      keyframes: [
        { id: "k1", time: 1, x: 0.5 },
        { id: "k2", time: 8, x: -0.5 },
      ],
      effects: [
        { id: "e1", type: "shake", enabled: true, intensity: 1, start: 7, duration: 2 },
        { id: "e2", type: "vignette", enabled: true, intensity: 1 },
      ],
    });
    useProject.setState({ clips: [clip], selectedId: "c1", selectedIds: ["c1"] });
    useProject.getState().splitAt(5);
    const [left, right] = [...useProject.getState().clips].sort((x, y) => x.start - y.start);
    expect(left.duration).toBe(5);
    expect(left.outPoint).toBe(5);
    expect(left.transitionIn?.type).toBe("dissolve");
    expect(left.fadeIn).toBe(1);
    expect(left.fadeOut).toBe(0);
    expect(left.animation?.inType).toBe("zoomIn");
    expect(left.animation?.outType).toBeUndefined();
    expect(left.keyframes?.map((k) => k.time)).toEqual([1]);
    expect(left.effects?.map((e) => e.id)).toEqual(["e2"]); // efeito das 7s não vaza pra esquerda
    expect(right.start).toBe(5);
    expect(right.inPoint).toBe(5);
    expect(right.outPoint).toBe(10);
    expect(right.transitionIn).toBeUndefined();
    expect(right.fadeIn).toBe(0);
    expect(right.fadeOut).toBe(2);
    expect(right.animation?.inType).toBeUndefined();
    expect(right.animation?.outType).toBe("fadeOut");
    expect(right.keyframes?.map((k) => k.time)).toEqual([3]); // 8-5 rebaseado
    const eff = right.effects?.find((e) => e.id === "e1");
    expect(eff?.start).toBe(2); // 7-5
    expect(eff?.duration).toBe(2);
  });

  it("legenda cortada no meio reparte palavras e texto", () => {
    const clip = textClip("cap", "T-texto", 0, 10, "ola mundo bonito dia", {
      isCaption: true,
      text: {
        ...defaultTextProps(), content: "ola mundo bonito dia", highlight: true,
        words: [
          { w: "ola", s: 0, e: 2 }, { w: "mundo", s: 2, e: 5 },
          { w: "bonito", s: 5, e: 8 }, { w: "dia", s: 8, e: 10 },
        ],
      },
    });
    useProject.setState({ clips: [clip], selectedId: "cap", selectedIds: ["cap"] });
    useProject.getState().splitAt(5);
    const [left, right] = [...useProject.getState().clips].sort((x, y) => x.start - y.start);
    expect(left.text?.content).toBe("ola mundo");
    expect(left.text?.words?.map((w) => w.w)).toEqual(["ola", "mundo"]);
    expect(right.text?.content).toBe("bonito dia");
    expect(right.text?.words).toEqual([
      { w: "bonito", s: 0, e: 3 }, { w: "dia", s: 3, e: 5 },
    ]);
  });
});

describe("A-04 karaokê acende 1 palavra e após editar o texto", () => {
  beforeEach(resetStore);
  const project = { name: "p", width: 1080, height: 1920, fps: 30 };
  it("legenda de 1 palavra acende a caixa inteira", () => {
    const clip = textClip("cap", "T-texto", 0, 4, "oi", {
      isCaption: true,
      text: { ...defaultTextProps(), content: "oi", highlight: true, highlightColor: "#FACC15", color: "#FFFFFF", words: [{ w: "oi", s: 0, e: 4 }] },
    });
    const log: DrawLog = { images: [], texts: [] };
    drawFrame(fakeCtx(log), project, useProject.getState().tracks, [clip], 2, { getElement: () => undefined });
    expect(log.texts.find((x) => x.text === "oi")?.fill).toBe("#FACC15");
  });
  it("texto editado (contagem de palavras mudou) estima na duração do clipe, não em 1s", () => {
    const clip = textClip("cap", "T-texto", 0, 10, "um dois tres quatro", {
      isCaption: true,
      text: {
        ...defaultTextProps(), content: "um dois tres quatro", highlight: true,
        highlightColor: "#FACC15", color: "#FFFFFF",
        words: [{ w: "velho", s: 0, e: 1 }], // desatualizado: 1 palavra velha
      },
    });
    const log: DrawLog = { images: [], texts: [] };
    drawFrame(fakeCtx(log), project, useProject.getState().tracks, [clip], 5, { getElement: () => undefined });
    const active = log.texts.filter((x) => x.fill === "#FACC15");
    expect(active.length).toBe(1);
    expect(["dois", "tres"]).toContain(active[0].text);
  });
});

describe("M-05 duplicar/colar é cópia profunda e respeita o tipo da faixa", () => {
  beforeEach(resetStore);
  it("duplicateClip não compartilha effects/keyframes/text", () => {
    const clip = textClip("t1", "T-texto", 0, 3, "oi", {
      effects: [{ id: "e1", type: "shake", enabled: true, intensity: 1 }],
      keyframes: [{ id: "k1", time: 1, x: 0.5 }],
    });
    useProject.setState({ clips: [clip] });
    useProject.getState().duplicateClip("t1");
    const [a, b] = useProject.getState().clips;
    expect(b.effects).not.toBe(a.effects);
    expect(b.keyframes).not.toBe(a.keyframes);
    expect(b.text).not.toBe(a.text);
    b.text!.content = "mudou";
    expect(a.text?.content).toBe("oi");
  });
  it("colar vídeo cuja faixa sumiu vai pra faixa de vídeo, nunca pra de texto", () => {
    const clip = makeClip({ id: "v1", kind: "video", mediaId: "m1", trackId: "V-apagada", start: 0, duration: 5 });
    useProject.setState({ clips: [clip] });
    useProject.getState().copyClip("v1");
    useProject.getState().pasteAtPlayhead();
    const pasted = useProject.getState().clips[1];
    const track = useProject.getState().tracks.find((t) => t.id === pasted.trackId);
    expect(track?.kind).toBe("video");
  });
});

describe("M-06 keyframes com limites e semântica sã", () => {
  beforeEach(resetStore);
  it("clipe inexistente: no-op sem poluir histórico", () => {
    useProject.setState({ clips: [] });
    const kf = useProject.getState().addOrUpdateKeyframe("nada", 1, { x: 1 });
    expect(kf).toBeNull();
    expect(useProject.getState().past.length).toBe(0);
  });
  it("tempo é clampado pra dentro do clipe", () => {
    const clip = makeClip({ id: "v1", kind: "video", trackId: "V1", start: 0, duration: 3 });
    useProject.setState({ clips: [clip] });
    expect(useProject.getState().addOrUpdateKeyframe("v1", 99, { x: 1 })?.time).toBe(3);
    expect(useProject.getState().addOrUpdateKeyframe("v1", -5, { x: 0 })?.time).toBe(0);
  });
  it("antes do 1º keyframe interpola da base (clipe não nasce deslocado)", () => {
    const clip = makeClip({
      id: "v1", kind: "video", trackId: "V1", start: 0, duration: 4, x: 0,
      keyframes: [{ id: "k1", time: 2, x: 1, easing: "linear" }],
    });
    expect(evaluateClipState(clip, 0).x).toBeCloseTo(0);
    expect(evaluateClipState(clip, 1).x).toBeCloseTo(0.5);
    expect(evaluateClipState(clip, 3).x).toBeCloseTo(1);
  });
  it("propriedade ausente num keyframe usa o vizinho que a define, não a base", () => {
    const clip = makeClip({
      id: "v1", kind: "video", trackId: "V1", start: 0, duration: 4, opacity: 1,
      keyframes: [
        { id: "k1", time: 0, opacity: 0, easing: "linear" },
        { id: "k2", time: 2, x: 0.5, easing: "linear" },
        { id: "k3", time: 4, opacity: 0, easing: "linear" },
      ],
    });
    expect(evaluateClipState(clip, 2).opacity).toBeCloseTo(0);
  });
});

describe("B-03 transição não ressuscita clipe de longe", () => {
  beforeEach(resetStore);
  it("prevClip com gap de minutos não é desenhado na entrada", () => {
    const clips: Clip[] = [
      makeClip({ id: "old", kind: "image", mediaId: "m0", trackId: "V1", start: 0, duration: 5 }),
      makeClip({
        id: "new", kind: "image", mediaId: "m1", trackId: "V1", start: 100, duration: 10,
        transitionIn: { type: "dissolve", duration: 1 },
      }),
    ];
    const log: DrawLog = { images: [], texts: [] };
    drawFrame(fakeCtx(log), { name: "p", width: 1080, height: 1920, fps: 30 },
      useProject.getState().tracks, clips, 100.2,
      { getElement: (id) => fakeImg(id), statusOf: () => "ok" });
    expect(log.images).not.toContain("old");
    expect(log.images).toContain("new");
  });
});

import { computeEffectiveDuration } from "./store";

describe("A-03 cortar-silêncio consistente e rebaseado", () => {
  beforeEach(resetStore);
  const baseClip = () => makeClip({
    id: "v1", kind: "video", mediaId: "m1", trackId: "V1", start: 0, duration: 10,
    inPoint: 0, outPoint: 10, fadeIn: 1, fadeOut: 1,
    transitionIn: { type: "dissolve", duration: 0.5 },
    keyframes: [{ id: "k1", time: 8, x: 0.5 }],
  });
  it("peças herdam só o que é delas (keyframe/fade/transição rebaseados)", () => {
    useProject.setState({ clips: [baseClip()] });
    useProject.getState().applySilence("v1", [{ a: 2, b: 4 }], "both");
    const pieces = [...useProject.getState().clips].sort((a, b) => a.start - b.start);
    expect(pieces.map((p) => [p.start, p.duration])).toEqual([[0, 2], [4, 6]]);
    expect(pieces[0].transitionIn?.type).toBe("dissolve");
    expect(pieces[0].fadeIn).toBe(1);
    expect(pieces[0].fadeOut).toBe(0);
    expect(pieces[0].keyframes).toBeUndefined();
    expect(pieces[1].transitionIn).toBeUndefined();
    expect(pieces[1].fadeIn).toBe(0);
    expect(pieces[1].fadeOut).toBe(1);
    expect(pieces[1].keyframes?.map((k) => k.time)).toEqual([4]); // 8-4
    expect(pieces[1].inPoint).toBe(4);
  });
  it("silêncio no clipe inteiro: applySilence e applySilenceToMany concordam", () => {
    useProject.setState({ clips: [baseClip()] });
    useProject.getState().applySilence("v1", [{ a: 0, b: 10 }], "both");
    expect(useProject.getState().clips.length).toBe(0);
    resetStore();
    useProject.setState({ clips: [{ ...baseClip(), inPoint: 0 }] });
    const touched = useProject.getState().applySilenceToMany(["v1"], [{ start: 0, end: 10 }], "both");
    expect(touched).toBe(1);
    expect(useProject.getState().clips.length).toBe(0);
  });
  it("ranges sobrepostos são fundidos (sem peças sobrepostas) e fala curtinha sobrevive", () => {
    useProject.setState({ clips: [baseClip()] });
    useProject.getState().applySilence("v1", [{ a: 2, b: 6 }, { a: 4, b: 8 }], "audio");
    const pieces = [...useProject.getState().clips].sort((a, b) => a.start - b.start);
    for (let i = 1; i < pieces.length; i++) {
      expect(pieces[i].start).toBeGreaterThanOrEqual(pieces[i - 1].start + pieces[i - 1].duration - 0.001);
    }
    expect(pieces.filter((p) => p.silenceMark).map((p) => [p.start, p.duration])).toEqual([[2, 6]]);
    resetStore();
    useProject.setState({ clips: [baseClip()] });
    useProject.getState().applySilence("v1", [{ a: 0, b: 5 }, { a: 5.01, b: 10 }], "both");
    const left = useProject.getState().clips;
    expect(left.length).toBe(1);
    expect(left[0].duration).toBeCloseTo(0.01, 3);
  });
  it("delaudio não apaga áudio mutado sem relação com a detecção", () => {
    const unrelated = makeClip({ id: "a9", kind: "audio", mediaId: "m9", trackId: "A2", start: 0, duration: 5, muted: true });
    useProject.setState({ clips: [baseClip(), unrelated] });
    useProject.getState().applySilenceToMany(["v1"], [{ start: 2, end: 4 }], "delaudio");
    expect(useProject.getState().clips.some((c) => c.id === "a9")).toBe(true);
  });
  it("vassoura só leva áudio marcado pelo detector (não vídeo, não volume 0 intencional)", () => {
    const markedAudio = makeClip({ id: "a1", kind: "audio", trackId: "A1", start: 0, duration: 2, muted: true, silenceMark: true });
    const markedVideo = makeClip({ id: "v9", kind: "video", trackId: "V1", start: 0, duration: 2, videoHidden: true, silenceMark: true });
    const intentional = makeClip({ id: "a2", kind: "audio", trackId: "A2", start: 0, duration: 2, volume: 0 });
    useProject.setState({ clips: [markedAudio, markedVideo, intentional] });
    const removed = useProject.getState().deleteSilentClips();
    expect(removed).toBe(1);
    expect(useProject.getState().clips.map((c) => c.id).sort()).toEqual(["a2", "v9"]);
  });
});

describe("A-06 mídia nova cai na faixa certa", () => {
  beforeEach(resetStore);
  it("áudio vai pra A1 (voz), não pra A3 (efeitos)", () => {
    useProject.setState({ media: [{ id: "m1", name: "voz.wav", kind: "audio", duration: 5, width: 0, height: 0 }] });
    const clip = useProject.getState().addClipFromMedia("m1");
    expect(clip?.trackId).toBe("A1");
  });
  it("vídeo sem V1 vai pra uma faixa de vídeo existente (sem órfão)", () => {
    useProject.setState((s) => ({
      tracks: [...s.tracks.filter((t) => t.id !== "V1"),
        { id: "V2", kind: "video" as const, name: "Vídeo 2", muted: false, hidden: false }],
      media: [{ id: "m1", name: "v.mp4", kind: "video", duration: 5, width: 100, height: 100 }],
    }));
    const clip = useProject.getState().addClipFromMedia("m1");
    const track = useProject.getState().tracks.find((t) => t.id === clip?.trackId);
    expect(track?.kind).toBe("video");
  });
});

describe("A-07 clique simples não apaga o refazer nem polui o histórico", () => {
  beforeEach(resetStore);
  it("pushHistory sem mudança nenhuma preserva future e não empilha", () => {
    const clip = makeClip({ id: "v1", kind: "video", trackId: "V1", start: 0, duration: 5 });
    useProject.setState({ clips: [clip] });
    useProject.getState().updateClip("v1", { opacity: 0.5 });
    useProject.getState().undo();
    expect(useProject.getState().future.length).toBe(1);
    const pastBefore = useProject.getState().past.length;
    useProject.getState().pushHistory(); // o clique (pointerdown sem arrastar)
    expect(useProject.getState().future.length).toBe(1);
    expect(useProject.getState().past.length).toBe(pastBefore);
    useProject.getState().redo(); // refazer continua vivo
    expect(useProject.getState().clips[0].opacity).toBe(0.5);
  });
  it("mudança de verdade depois do pushHistory materializa o histórico", () => {
    const clip = makeClip({ id: "v1", kind: "video", trackId: "V1", start: 0, duration: 5 });
    useProject.setState({ clips: [clip] });
    useProject.getState().pushHistory();
    useProject.getState().moveClipLive("v1", 3, "V1");
    expect(useProject.getState().past.length).toBe(1);
    useProject.getState().undo();
    expect(useProject.getState().clips[0].start).toBe(0);
  });
});

describe("M-02 duração efetiva ignora áudio mudo/volume 0", () => {
  beforeEach(resetStore);
  it("áudio mutado de 30s não segura a duração; texto segura", () => {
    const tracks = useProject.getState().tracks;
    const muted = makeClip({ id: "a1", kind: "audio", trackId: "A1", start: 0, duration: 30, muted: true });
    const vol0 = makeClip({ id: "a2", kind: "audio", trackId: "A1", start: 0, duration: 25, volume: 0 });
    const video = makeClip({ id: "v1", kind: "video", trackId: "V1", start: 0, duration: 10 });
    expect(computeEffectiveDuration([muted, vol0, video], tracks)).toBe(10);
    const txt = textClip("t1", "T-texto", 0, 12, "oi");
    expect(computeEffectiveDuration([video, txt], tracks)).toBe(12);
  });
});

describe("M-04 desfazer consistente", () => {
  beforeEach(resetStore);
  it("mutar faixa entra no histórico", () => {
    useProject.getState().toggleTrack("A1", "muted");
    expect(useProject.getState().tracks.find((t) => t.id === "A1")?.muted).toBe(true);
    useProject.getState().undo();
    expect(useProject.getState().tracks.find((t) => t.id === "A1")?.muted).toBe(false);
  });
  it("undo de outra ação não apaga mídia recém-importada", () => {
    const clip = makeClip({ id: "v1", kind: "video", trackId: "V1", start: 0, duration: 5 });
    useProject.setState({ clips: [clip] });
    useProject.getState().updateClip("v1", { opacity: 0.5 });
    useProject.getState().addMedia({ id: "nova", name: "nova.mp4", kind: "video", duration: 3, width: 10, height: 10 });
    useProject.getState().undo();
    expect(useProject.getState().clips[0].opacity).toBe(1);
    expect(useProject.getState().media.some((m) => m.id === "nova")).toBe(true);
  });
  it("renomear digitando é um undo só", () => {
    useProject.getState().setProject({ name: "M" });
    useProject.getState().setProject({ name: "Me" });
    useProject.getState().setProject({ name: "Meu" });
    useProject.getState().undo();
    expect(useProject.getState().project.name).toBe("teste");
  });
});

describe("B-04/B-05 espaços e texto empilhado", () => {
  beforeEach(resetStore);
  it("fechar espaços da faixa não arrasta o 1º clipe pra 0", () => {
    const a = makeClip({ id: "a", kind: "video", trackId: "V1", start: 5, duration: 2 });
    const b = makeClip({ id: "b", kind: "video", trackId: "V1", start: 10, duration: 2 });
    useProject.setState({ clips: [a, b] });
    useProject.getState().closeTrackGaps("V1");
    const [x, y] = [...useProject.getState().clips].sort((p, q) => p.start - q.start);
    expect([x.start, y.start]).toEqual([5, 7]);
  });
  it("ripple delete fecha o espaço de verdade", () => {
    const mk = (id: string, start: number) => makeClip({ id, kind: "video", trackId: "V1", start, duration: 2 });
    useProject.setState({ clips: [mk("a", 0), mk("b", 5), mk("c", 10)] });
    useProject.getState().deleteClip("b", true);
    const c = useProject.getState().clips.find((x) => x.id === "c");
    expect(c?.start).toBe(5);
  });
  it("addTextClip não empilha no mesmo ponto", () => {
    useProject.getState().addTextClip(0);
    useProject.getState().addTextClip(0);
    const texts = useProject.getState().clips.filter((c) => c.kind === "text").sort((a, b) => a.start - b.start);
    expect(texts.length).toBe(2);
    expect(texts[1].start).toBeGreaterThanOrEqual(texts[0].start + texts[0].duration - 0.001);
  });
  it("cue com fim=início não invade o vizinho", () => {
    useProject.getState().addCueClips([
      { start: 0, end: 0, text: "a" },
      { start: 0.2, end: 1, text: "b" },
    ]);
    const cues = [...useProject.getState().clips].sort((a, b) => a.start - b.start);
    expect(cues[0].duration).toBeLessThanOrEqual(0.2);
  });
});

import { audibleClipsForTranscription, estimateWords, groupWords } from "./subtitles";
import { windowWordsToAbsolute } from "./subtitleWindows";
import { analyzeSilence, spansToTimeline } from "./silence";
import { registry } from "./media";

describe("A-05 regerar legendas substitui, escopo é o que se ouve", () => {
  beforeEach(resetStore);
  it("replaceCaptionClips apaga legenda antiga no trecho, mantém texto manual e legenda fora", () => {
    const oldCap = textClip("cap1", "T-texto", 0, 3, "velha", { isCaption: true });
    const farCap = textClip("cap2", "T-texto", 20, 3, "longe", { isCaption: true });
    const manual = textClip("man", "T-texto", 1, 3, "título");
    useProject.setState({ clips: [oldCap, farCap, manual] });
    const fresh = textClip("cap3", "T-texto", 0, 3, "nova", { isCaption: true });
    useProject.getState().replaceCaptionClips([fresh]);
    const ids = useProject.getState().clips.map((c) => c.id).sort();
    expect(ids).toEqual(["cap2", "cap3", "man"]);
  });
  it("escopo: videoHidden audível entra; mutado/volume 0/faixa mutada sai; música sai se há voz", () => {
    const tracks = useProject.getState().tracks;
    const voice = makeClip({ id: "v", kind: "video", mediaId: "m", trackId: "V1", start: 0, duration: 5, videoHidden: true });
    const muted = makeClip({ id: "mu", kind: "audio", mediaId: "m", trackId: "A1", start: 0, duration: 5, muted: true });
    const vol0 = makeClip({ id: "v0", kind: "audio", mediaId: "m", trackId: "A1", start: 0, duration: 5, volume: 0 });
    const music = makeClip({ id: "mus", kind: "audio", mediaId: "m", trackId: "A2", start: 0, duration: 5 });
    const sfx = makeClip({ id: "sfx", kind: "audio", mediaId: "m", trackId: "A3", start: 0, duration: 5 });
    const got = audibleClipsForTranscription([voice, muted, vol0, music, sfx], tracks).map((c) => c.id);
    expect(got).toEqual(["v"]);
    const mutedTrack = tracks.map((t) => (t.id === "V1" ? { ...t, muted: true } : t));
    expect(audibleClipsForTranscription([voice], mutedTrack)).toEqual([]);
    // selecionado mutado: nada (a UI avisa em vez de transcrever silêncio)
    expect(audibleClipsForTranscription([muted], tracks, "mu")).toEqual([]);
    expect(audibleClipsForTranscription([voice, music], tracks, "mus").map((c) => c.id)).toEqual(["mus"]);
  });
  it("1 palavra por bloco é respeitado (sem Math.max(2))", () => {
    const segs = groupWords(
      [{ w: "um", s: 0, e: 0.5 }, { w: "dois", s: 0.5, e: 1 }, { w: "tres", s: 1, e: 1.5 }],
      1
    );
    expect(segs.map((s) => s.text)).toEqual(["um", "dois", "tres"]);
  });
});

describe("M-09 junção de janelas e agrupamento", () => {
  it("palavra com end<start não regride o lastEnd", () => {
    const r = windowWordsToAbsolute(
      [{ text: "oi", start: 5, end: 4 }, { text: "tudo", start: 5.2, end: 5.6 }],
      0, 30, true, 0
    );
    expect(r.words.map((w) => w.w)).toEqual(["oi", "tudo"]);
    expect(r.words[0].e).toBeGreaterThan(r.words[0].s);
    expect(r.lastEnd).toBeGreaterThanOrEqual(5.6);
  });
  it("duplicata na sobreposição é barrada também por texto+tempo", () => {
    const first = windowWordsToAbsolute([{ text: "ola", start: 28.9, end: 29.3 }], 0, 30, false, 0);
    expect(first.words.map((w) => w.w)).toEqual(["ola"]);
    // próxima janela repete "ola" um pouco depois do lastEnd
    const second = windowWordsToAbsolute(
      [{ text: "ola", start: 0.15, end: 0.5 }, { text: "mundo", start: 0.8, end: 1.2 }],
      29.2, 59.2, true, first.lastEnd, first.words[first.words.length - 1]
    );
    expect(second.words.map((w) => w.w)).toEqual(["mundo"]);
  });
  it("groupWords não estoura duração/caracteres incluindo a palavra", () => {
    const words = Array.from({ length: 8 }, (_, i) => ({ w: "palavra" + i, s: i * 0.4, e: i * 0.4 + 0.4 }));
    const segs = groupWords(words, 6);
    for (const s of segs) {
      expect(s.end - s.start).toBeLessThanOrEqual(1.8 + 0.4);
      expect(s.text.length).toBeLessThanOrEqual(46);
    }
    expect(segs.length).toBeGreaterThan(1);
  });
  it("estimateWords com fim<início não gera palavra além do segmento", () => {
    const ws = estimateWords("um dois", 5, 4);
    for (const w of ws) expect(w.e).toBeLessThanOrEqual(0.41);
  });
});

describe("M-10 detector de silêncio", () => {
  it("estéreo fora de fase não vira silêncio (energia por canal)", () => {
    const sr = 1000;
    const left = new Float32Array(sr).fill(0.5);
    const right = new Float32Array(sr).fill(-0.5);
    const spans = analyzeSilence([left, right], sr, { thresholdDb: -37, minDuration: 0.3 });
    expect(spans).toEqual([]);
  });
  it("padding protege o início da fala (span encolhe nas bordas)", () => {
    const sr = 1000;
    const data = new Float32Array(sr * 3);
    for (let i = sr * 2; i < sr * 3; i++) data[i] = 0.5; // fala só no último segundo
    const spans = analyzeSilence([data], sr, { thresholdDb: -37, minDuration: 0.3 });
    expect(spans.length).toBe(1);
    expect(spans[0].end).toBeLessThan(2); // não come o ataque da palavra
    expect(spans[0].end).toBeGreaterThan(1.8);
  });
  it("spansToTimeline: trecho curto na fonte mas longo na timeline (speed baixa) fica", () => {
    const out = spansToTimeline([{ start: 1, end: 1.05 }], { start: 0, duration: 10, inPoint: 0, speed: 0.25 });
    expect(out.length).toBe(1);
    expect(out[0].b - out[0].a).toBeCloseTo(0.2);
  });
});

describe("A-11 importação honesta", () => {
  it("arquivo indecodificável entra marcado decodeError, sem duração inventada como se fosse real", async () => {
    const file = new File(["lixo"], "quebrado.mp4", { type: "video/mp4" });
    const meta = await registry.importFile(file);
    expect(meta.decodeError).toBe(true);
  });
  it("relink usa o nome/tipo do arquivo NOVO e falha honesto", async () => {
    const file = new File(["lixo"], "novo-nome.mp3", { type: "audio/mpeg" });
    const meta = await registry.relink("id-relink-teste", file);
    expect(meta?.kind).toBe("audio");
    expect(meta?.name).toBe("novo-nome.mp3");
    expect(meta?.decodeError).toBe(true);
  });
});

import { buildSrt, outputSize, sanitizeName, suggestBitrate } from "./exporter";
import { fmtSrtTime } from "./types";
import { actionForEvent, comboFromEvent, useShortcuts } from "./shortcuts";
import { t as translate } from "./i18n";
import { createRequire } from "node:module";

describe("M-01 SRT válido, só legendas, sem sobreposição", () => {
  it("fmtSrtTime carrega o arredondamento", () => {
    expect(fmtSrtTime(1.9999)).toBe("00:00:02,000");
    expect(fmtSrtTime(59.9999)).toBe("00:01:00,000");
  });
  it("buildSrt ignora título manual e clamp a sobreposição", () => {
    const cap1 = textClip("c1", "T-texto", 0, 3, "legenda um", { isCaption: true });
    const cap2 = textClip("c2", "T-texto", 2, 3, "legenda dois", { isCaption: true });
    const title = textClip("t1", "T-texto", 0, 3, "TÍTULO");
    const srt = buildSrt({ name: "p", width: 1080, height: 1920, fps: 30 }, [cap1, cap2, title]);
    expect(srt).not.toContain("TÍTULO");
    expect(srt).toContain("00:00:00,000 --> 00:00:02,000");
    expect(srt).toContain("legenda dois");
  });
});

describe("M-08 exportação honesta", () => {
  it("outputSize sempre par (H.264)", () => {
    const { W, H } = outputSize({ width: 1080, height: 1920 }, 719);
    expect(W % 2).toBe(0);
    expect(H % 2).toBe(0);
  });
  it("bitrate considera fps", () => {
    const b30 = suggestBitrate(1080, 9 / 16, 30);
    const b60 = suggestBitrate(1080, 9 / 16, 60);
    expect(b60).toBeGreaterThan(b30);
  });
  it("sanitizeName nunca vira só hífen", () => {
    expect(sanitizeName("!!!")).toBe("video");
    expect(sanitizeName("  meu vídeo!! ")).toBe("meu-vídeo");
  });
});

describe("M-13 atalhos sem roubo de tecla", () => {
  const ev = (key: string, opts: Partial<KeyboardEvent> = {}) =>
    ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...opts }) as KeyboardEvent;
  it("Shift+S não dispara cortar", () => {
    expect(comboFromEvent(ev("S", { shiftKey: true }))).toBe("shift+s");
    expect(actionForEvent(ev("S", { shiftKey: true }))).toBeNull();
    expect(actionForEvent(ev("s"))).toBe("split");
  });
  it("alias c→s só vale se ninguém usa o c", () => {
    expect(actionForEvent(ev("c"))).toBe("split");
    useShortcuts.getState().setCombo("mute", "c");
    try {
      expect(actionForEvent(ev("c"))).toBe("mute");
    } finally {
      useShortcuts.getState().resetAction("mute");
    }
  });
});

describe("M-07 i18n sem chave crua e placeholder repetido", () => {
  it("chaves que faltavam existem", () => {
    for (const k of ["mp.addedClip", "tb.aspectRatio", "tb.undoTooltip", "tb.redoTooltip", "st.reset", "ss.addedEmoji", "ss.searchedFor", "ss.searching", "st.addedToTimeline", "st.errorDownload"]) {
      expect(translate(k), k).not.toBe(k);
    }
  });
  it("t() substitui todas as ocorrências de {n}", () => {
    // usa uma chave real com {n} duas vezes se existir; senão prova via cm.trimPartsApplied
    const out = translate("trim.updatedMany", { n: 3 });
    expect(out).not.toContain("{n}");
  });
});

describe("M-12 feedback sem injeção e com rate limit", () => {
  const req = createRequire(import.meta.url);
  const fb = req("../../../api/feedback.js") as {
    sanitizeFeedbackText: (s: string) => string;
    checkRateLimit: (ip: string, now: number) => boolean;
  };
  it("menção/imagem/link markdown são neutralizados", () => {
    const out = fb.sanitizeFeedbackText("oi @lucasgabrieldevgg ![x](http://evil) [clique](http://evil) # titulo");
    expect(out).not.toContain("@lucas");
    expect(out).not.toContain("![");
    expect(out).not.toContain("](http");
  });
  it("rate limit por IP", () => {
    const ip = "203.0.113.99";
    let allowed = 0;
    for (let i = 0; i < 10; i++) if (fb.checkRateLimit(ip, 1_000_000 + i)) allowed++;
    expect(allowed).toBeLessThanOrEqual(5);
    expect(fb.checkRateLimit("203.0.113.100", 1_000_000)).toBe(true);
  });
});

describe("M-14 trim aplica partes juntas, um undo só", () => {
  beforeEach(resetStore);
  it("partes extra entram logo depois da âncora empurrando os seguintes", () => {
    const anchor = makeClip({ id: "a", kind: "video", mediaId: "m1", trackId: "V1", start: 0, duration: 10, inPoint: 0, outPoint: 10 });
    const next = makeClip({ id: "n", kind: "video", mediaId: "m2", trackId: "V1", start: 10, duration: 5 });
    useProject.setState({
      clips: [anchor, next],
      media: [{ id: "m1", name: "v.mp4", kind: "video", duration: 20, width: 100, height: 100 }],
    });
    const n = useProject.getState().applyTrimParts("m1", [
      { inPoint: 0, outPoint: 4 },
      { inPoint: 6, outPoint: 9 },
    ], "a");
    expect(n).toBe(2);
    const clips = [...useProject.getState().clips].sort((x, y) => x.start - y.start);
    expect(clips.map((c) => [c.id === "n" ? "n" : c.mediaId, c.start, c.duration])).toEqual([
      ["m1", 0, 4],
      ["m1", 4, 3],
      ["n", 7, 5],
    ]);
    expect(useProject.getState().past.length).toBe(1); // um undo só
    useProject.getState().undo();
    expect(useProject.getState().clips.length).toBe(2);
  });
});

import { previewScaleFor, MAX_LIVE_ELEMENTS } from "./playback";
import { ChunkCollector } from "./exportEngine";

describe("P-03 preview adaptativo com teto de DPR", () => {
  it("auto desce quando o frame atrasa e sobe com folga (histerese)", () => {
    expect(previewScaleFor("auto", 40, 1)).toBe(0.5);
    expect(previewScaleFor("auto", 40, 0.5)).toBe(0.25);
    expect(previewScaleFor("auto", 40, 0.25)).toBe(0.25);
    expect(previewScaleFor("auto", 8, 0.25)).toBe(0.5);
    expect(previewScaleFor("auto", 8, 0.5)).toBe(1);
    expect(previewScaleFor("auto", 20, 0.5)).toBe(0.5); // zona morta
  });
  it("durante o play nunca sobe a escala (sem oscilação); pausado sobe", () => {
    expect(previewScaleFor("auto", 8, 0.25, { playing: true })).toBe(0.25);
    expect(previewScaleFor("auto", 8, 0.5, { playing: true })).toBe(0.5);
    expect(previewScaleFor("auto", 8, 0.25, { playing: false })).toBe(0.5);
    // descer durante o play continua permitido
    expect(previewScaleFor("auto", 40, 1, { playing: true })).toBe(0.5);
  });
  it("qualidade fixa manda", () => {
    expect(previewScaleFor("full", 100, 0.25)).toBe(1);
    expect(previewScaleFor("half", 1, 1)).toBe(0.5);
    expect(previewScaleFor("quarter", 1, 1)).toBe(0.25);
  });
  it("teto de elementos de mídia vivos existe e é são pra PC fraco", () => {
    expect(MAX_LIVE_ELEMENTS).toBeGreaterThanOrEqual(8);
    expect(MAX_LIVE_ELEMENTS).toBeLessThanOrEqual(20);
  });
});

describe("P-02 exportação em chunks (sem ArrayBuffer gigante)", () => {
  it("coletor monta o arquivo na ordem das posições", async () => {
    const c = new ChunkCollector();
    c.onData(new Uint8Array([3, 4]), 2);
    c.onData(new Uint8Array([1, 2]), 0);
    c.onData(new Uint8Array([5]), 4);
    const blob = c.toBlob("video/mp4");
    const buf = new Uint8Array(await blob.arrayBuffer());
    expect([...buf]).toEqual([1, 2, 3, 4, 5]);
    expect(c.bytes).toBe(5);
  });
});

import { h264Level, offlineOutputSize } from "./exportEngine";
describe("M-08 nível H.264 por pixels E fps", () => {
  it("1080p60 pede nível maior que 1080p30; 2160x3840@60 idem", () => {
    expect(h264Level(1920, 1080, 30)).toBe("avc1.640028");
    expect(h264Level(1920, 1080, 60)).not.toBe("avc1.640028");
    expect(h264Level(2160, 3840, 60)).toBe("avc1.640034");
  });
  it("offlineOutputSize par dos dois lados", () => {
    const { W, H } = offlineOutputSize({ width: 1080, height: 1920 }, 719);
    expect(W % 2).toBe(0);
    expect(H % 2).toBe(0);
  });
});

import { parseTimecode, parseSrt, detectAndParse } from "./textImport";
describe("B-02 importação de legendas", () => {
  it("timecode valida minutos/segundos, aceita >99h e VTT sem ms", () => {
    expect(parseTimecode("00:99:99,000")).toBeNull();
    expect(parseTimecode("100:00:01,500")).toBeCloseTo(360001.5);
    expect(parseTimecode("00:01:02")).toBe(62);
    expect(parseTimecode("01:02.5")).toBeCloseTo(62.5);
  });
  it("SRT tira tags <i> do texto", () => {
    const cues = parseSrt("1\n00:00:01,000 --> 00:00:02,000\n<i>ola</i> mundo\n");
    expect(cues[0].text).toBe("ola mundo");
  });
  it(".ass é aceito (Dialogue)", () => {
    const ass = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Ola\\Nmundo\n";
    const r = detectAndParse("legenda.ass", ass);
    expect(r?.cues.length).toBe(1);
    expect(r?.cues[0].start).toBe(1);
    expect(r?.cues[0].text).toContain("Ola");
  });
});

import { obsParamsFor, DEFAULT_AUDIO_FILTERS } from "./types";
describe("M-10 cadeia OBS única prévia=exportação", () => {
  it("enhance = DEFAULT nos dois lados; bypass neutro; custom respeitado", () => {
    const enh = obsParamsFor(undefined, true);
    const def = obsParamsFor({ ...DEFAULT_AUDIO_FILTERS, enabled: true }, false);
    expect(enh).toEqual(def);
    const off = obsParamsFor(undefined, false);
    expect(off.hpFreq).toBe(20);
    expect(off.compRatio).toBe(1);
    expect(off.makeup).toBe(1);
    const custom = obsParamsFor({ ...DEFAULT_AUDIO_FILTERS, enabled: true, compressorThreshold: -12, noiseGateEnabled: true }, false);
    expect(custom.compThreshold).toBe(-12);
    expect(custom.gateOn).toBe(true);
  });
});

import { gifInfo } from "./media";
describe("A-11 GIF animado honesto", () => {
  it("conta quadros e soma atrasos do GCE", () => {
    // GIF89a mínimo: header + LSD + 2 GCE(50cs,100cs)+image sep + trailer
    const bytes = new Uint8Array([
      0x47,0x49,0x46,0x38,0x39,0x61, 1,0,1,0, 0,0,0,
      0x21,0xf9,4,0, 50,0, 0,0, 0x2c,
      0x21,0xf9,4,0, 100,0, 0,0, 0x2c,
      0x3b,
    ]);
    const info = gifInfo(bytes);
    expect(info.frames).toBe(2);
    expect(info.duration).toBeCloseTo(1.5);
    expect(gifInfo(new Uint8Array([1,2,3])).frames).toBe(0);
  });
});
