import { describe, expect, it } from "vitest";
import { flattenClips, groupClips, ungroupClip } from "./compound";
import { makeClip } from "./types";
import { validateProjectSnapshot } from "./projectValidation";

const vid = (start: number, duration: number, trackId = "V1") =>
  makeClip({ kind: "video", trackId, start, duration, inPoint: 0, outPoint: duration, mediaId: "m1" });

describe("compound clip (Fase 5)", () => {
  it("agrupa com tempos relativos e achata de volta igual", () => {
    const a = vid(2, 3), b = vid(5, 2, "V2"), c = vid(10, 1);
    const res = groupClips([a, b, c], [a.id, b.id])!;
    expect(res.compound.kind).toBe("compound");
    expect(res.compound.start).toBe(2);
    expect(res.compound.duration).toBe(5);
    expect(res.compound.children![1].start).toBe(3);
    const flat = flattenClips([...res.rest, res.compound]);
    expect(flat.map((x) => x.start).sort((x, y) => x - y)).toEqual([2, 5, 10]);
  });
  it("transform do compound compõe nos filhos; desagrupar preserva", () => {
    const a = vid(0, 2), b = vid(2, 2);
    const { compound } = groupClips([a, b], [a.id, b.id])!;
    compound.x = 0.2; compound.scale = 1.5; compound.opacity = 0.5;
    const flat = flattenClips([compound]);
    expect(flat[0].x).toBeCloseTo(0.2);
    expect(flat[0].scale).toBeCloseTo(1.5);
    expect(flat[0].opacity).toBeCloseTo(0.5);
    const out = ungroupClip(compound);
    expect(out).toHaveLength(2);
    expect(out[1].start).toBe(2);
  });
  it("recusa agrupar 1 clipe ou compound dentro de compound", () => {
    const a = vid(0, 2), b = vid(2, 2);
    expect(groupClips([a, b], [a.id])).toBeNull();
    const { compound } = groupClips([a, b], [a.id, b.id])!;
    expect(groupClips([compound, vid(5, 1)], [compound.id])).toBeNull();
  });
  it("sem compound, flatten devolve a mesma lista", () => {
    const list = [vid(0, 1)];
    expect(flattenClips(list)).toBe(list);
  });
  it("validação aceita compound+marcadores e recusa aninhado", () => {
    const a = vid(0, 2), b = vid(2, 2);
    const { compound } = groupClips([a, b], [a.id, b.id])!;
    const base = {
      project: { name: "p", width: 1080, height: 1920, fps: 30 },
      tracks: [{ id: "V1", kind: "video", name: "V1", muted: false, hidden: false },
               { id: "V2", kind: "video", name: "V2", muted: false, hidden: false }],
      media: [{ id: "m1", name: "v.mp4", kind: "video", duration: 10, width: 100, height: 100 }],
      markers: [{ id: "mk1", time: 1.5 }],
    };
    expect(validateProjectSnapshot({ ...base, clips: [compound] }).ok).toBe(true);
    const nested = { ...compound, children: [compound] };
    expect(validateProjectSnapshot({ ...base, clips: [nested] }).ok).toBe(false);
    expect(validateProjectSnapshot({ ...base, clips: [], markers: [{ id: "x", time: -1 }] }).ok).toBe(false);
  });
});
