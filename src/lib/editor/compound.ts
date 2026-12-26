// GalaxyCut — compound clip (Fase 5): agrupar/desagrupar puros e
// achatamento na entrada do render/áudio/export. Filhos guardam tempo
// relativo ao compound e a faixa original; o transform do compound
// (x/y/escala/rotação/opacidade) compõe sobre os filhos no achatamento.
import { cloneClip, makeClip, uid, type Clip } from "./types";

/** Agrupa clipes selecionados num compound. Null se <2 ou já compound. */
export function groupClips(clips: Clip[], ids: string[]): { compound: Clip; rest: Clip[] } | null {
  const selected = clips.filter((c) => ids.includes(c.id));
  if (selected.length < 2 || selected.some((c) => c.kind === "compound")) return null;
  const start = Math.min(...selected.map((c) => c.start));
  const end = Math.max(...selected.map((c) => c.start + c.duration));
  const children = selected
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((c) => cloneClip(c, { start: c.start - start }));
  const compound = makeClip({
    kind: "compound",
    trackId: selected[0].trackId,
    start,
    duration: Math.max(0.1, end - start),
    inPoint: 0,
    outPoint: Math.max(0.1, end - start),
    children,
    compoundName: `Compound (${children.length})`,
  });
  return { compound, rest: clips.filter((c) => !ids.includes(c.id)) };
}

/** Desagrupa: filhos voltam com tempo absoluto e transform composto. */
export function ungroupClip(compound: Clip): Clip[] {
  if (compound.kind !== "compound" || !compound.children?.length) return [compound];
  return compound.children.map((ch) =>
    cloneClip(ch, {
      id: uid(),
      start: compound.start + ch.start,
      x: ch.x + compound.x,
      y: ch.y + compound.y,
      scale: ch.scale * compound.scale,
      rotation: ch.rotation + compound.rotation,
      opacity: ch.opacity * compound.opacity,
    })
  );
}

/**
 * Achata compounds (recursivo, teto de profundidade) pros caminhos que
 * iteram clipes planos: render, áudio, pools de elementos do export.
 * Sem compound na lista, devolve a MESMA lista (custo zero no caminho quente).
 */
export function flattenClips(clips: Clip[], depth = 0): Clip[] {
  if (depth > 4 || !clips.some((c) => c.kind === "compound")) return clips;
  const out: Clip[] = [];
  for (const c of clips) {
    if (c.kind !== "compound" || !c.children?.length) { out.push(c); continue; }
    // achatamento RASO: só os campos compostos mudam; referências
    // aninhadas (colorGrade, speedCurve, mask…) são compartilhadas —
    // os consumidores (render/áudio/export) são read-only e os caches
    // por identidade (tabela da curva, cache do grade) sobrevivem.
    // cloneClip profundo aqui quebrava esses caches a cada frame.
    const expanded = c.children.map((ch) => ({
      ...ch,
      start: c.start + ch.start,
      duration: Math.min(ch.duration, Math.max(0.001, c.duration - ch.start)),
      x: ch.x + c.x,
      y: ch.y + c.y,
      scale: ch.scale * c.scale,
      rotation: ch.rotation + c.rotation,
      opacity: ch.opacity * c.opacity,
      volume: ch.volume * c.volume,
      muted: ch.muted || c.muted,
    })).filter((ch) => ch.duration > 0.001 && ch.start < c.start + c.duration);
    out.push(...flattenClips(expanded, depth + 1));
  }
  return out;
}
