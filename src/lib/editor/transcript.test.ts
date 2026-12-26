import { describe, expect, it } from "vitest";
import { buildSrt, correctWord, deleteRangeRipple, transcriptWords } from "./transcript";
import { defaultTextProps, makeClip } from "./types";

const cap = (start: number, words: { w: string; s: number; e: number }[]) =>
  makeClip({ kind: "text", trackId: "T-texto", start, duration: 3, isCaption: true,
    text: { ...defaultTextProps(), content: words.map((w) => w.w).join(" "), words } });
const vid = (start: number, duration: number) =>
  makeClip({ kind: "video", trackId: "V1", start, duration, inPoint: 0, outPoint: duration, mediaId: "m1" });

describe("edição por transcrição (Fase 6)", () => {
  it("palavras com tempo absoluto em ordem", () => {
    const words = transcriptWords([cap(5, [{ w: "olá", s: 0.1, e: 0.5 }, { w: "mundo", s: 0.6, e: 1 }])]);
    expect(words.map((w) => w.text)).toEqual(["olá", "mundo"]);
    expect(words[1].start).toBeCloseTo(5.6);
  });
  it("corrigir palavra preserva timestamp e reconstrói texto", () => {
    const c = cap(0, [{ w: "galaxia", s: 0, e: 0.5 }, { w: "top", s: 0.5, e: 1 }]);
    const out = correctWord([c], c.id, 0, "galáxia");
    expect(out[0].text!.words![0]).toEqual({ w: "galáxia", s: 0, e: 0.5 });
    expect(out[0].text!.content).toBe("galáxia top");
  });
  it("apagar trecho corta todas as faixas e puxa o resto", () => {
    const clips = [vid(0, 10), cap(0, [{ w: "a", s: 0, e: 1 }]), vid(10, 5)];
    const res = deleteRangeRipple(clips, [{ id: "m", time: 12 }], 3, 5);
    const vids = res.clips.filter((c) => c.kind === "video").sort((a, b) => a.start - b.start);
    expect(vids.map((v) => [v.start, v.duration])).toEqual([[0, 3], [3, 5], [8, 5]]);
    expect(res.markers[0].time).toBe(10);
  });
  it("SRT numerado com timecode", () => {
    const srt = buildSrt([cap(1.5, [{ w: "oi", s: 0, e: 1 }])]);
    expect(srt).toContain("1\n00:00:01,500 -->");
    expect(srt).toContain("oi");
  });
});
