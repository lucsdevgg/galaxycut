// GaláxiaCut — estado do projeto (zustand) com histórico undo/redo
"use client";

import { create } from "zustand";
import {
  CAPTION_PRESETS,
  Clip,
  ClipAnimation,
  ClipEffect,
  Keyframe,
  MediaClipboard,
  MediaFolder,
  Marker,
  MediaMeta,
  ProjectMeta,
  TextProps,
  Track,
  Transition,
  clipEnd,
  cloneClip,
  defaultTextProps,
  makeClip,
  sliceClip,
  uid,
} from "./types";
import { registry } from "./media";
import { engine } from "./playback";
import { spansToTimeline, SilenceSpan } from "./silence";
import { decodeAudioOf, encodeWav, peaksFromBuffer } from "./wav";
import * as projects from "./projects";
import { validateProjectSnapshot } from "./projectValidation";
import { useSaveStatus } from "./saveStatus";
import { useSettings } from "./settings";
import { t } from "./i18n";
import { groupClips, ungroupClip } from "./compound";
import { correctWord, deleteRangeRipple } from "./transcript";
import { hasSpeedCurve, isFreezeClip, relAtSource, sourceLength, sourceTimeAt, trimmedTimeMap, trimPartsPreserveTimeMap } from "./timeMap";


/**
 * Fase 1: o que o clipe de áudio extraído herda do mapa de tempo.
 * - freeze: RECUSA (null) — quadro parado não tem áudio pra extrair; o
 *   clipe extraído nasceria speed 0/mudo quebrado. A UI já avisa a falha.
 * - reverso: limpa — o áudio extraído toca PRA FRENTE (reverso é mudo na
 *   v1; herdar o flag deixaria o áudio destacado mudo sem explicação).
 * - curva: fica — o áudio destacado segue o mesmo speed ramp do vídeo.
 * - speed 0 fora de freeze (dado torto): volta pra 1, nunca nasce parado.
 */
export function extractedAudioTimeMap(
  clip: Pick<Clip, "speed" | "inPoint" | "outPoint" | "speedCurve" | "reversed">
): { speed: number; reversed: undefined; speedCurve: Clip["speedCurve"] } | null {
  if (isFreezeClip(clip)) return null;
  return {
    speed: clip.speed > 0 ? clip.speed : 1,
    reversed: undefined,
    speedCurve: clip.speedCurve?.map((pt) => ({ ...pt })),
  };
}

interface Snapshot {
  project: ProjectMeta;
  tracks: Track[];
  clips: Clip[];
  media: MediaMeta[];
  folders?: MediaFolder[];
  markers?: Marker[];
}

interface ProjectState extends Snapshot {
  folders: MediaFolder[];
  markers: Marker[];
  selectedId: string | null;
  /** seleção múltipla (Ctrl+clique / Ctrl+A) — selectedId é o principal */
  selectedIds: string[];
  past: Snapshot[];
  future: Snapshot[];
  // histórico
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  // projeto
  setProject: (patch: Partial<ProjectMeta>) => void;
  clearProject: () => void;
  /** A-12: valida antes de entrar; inválido devolve false e o projeto
   *  atual fica intacto (nunca corrompe pra depois crashar no render). */
  loadSnapshot: (s: { project: ProjectMeta; tracks: Track[]; clips: Clip[]; media: MediaMeta[]; folders?: MediaFolder[]; markers?: Marker[]; past?: Snapshot[]; future?: Snapshot[] }) => boolean;
  // pastas de mídia
  currentFolderId: string | null;
  setCurrentFolderId: (id: string | null) => void;
  getOrCreateCategoryFolder: (categoryName: string) => MediaFolder;
  createFolder: (name: string, parentId?: string | null, opts?: { history?: boolean }) => MediaFolder;
  renameFolder: (id: string, name: string) => void;
  deleteFolder: (id: string) => void;
  moveMediaToFolder: (mediaIds: string[], folderId: string | null) => void;
  // clipboard de mídia (recortar/copiar/colar)
  mediaClipboard: MediaClipboard | null;
  cutMedia: (mediaId: string) => void;
  copyMedia: (mediaId: string) => void;
  pasteMedia: (targetFolderId: string | null) => MediaMeta | null;
  clearMediaClipboard: () => void;
  // mídia
  addMedia: (meta: MediaMeta) => void;
  updateMedia: (id: string, patch: Partial<MediaMeta>) => void;
  relinkMedia: (id: string) => void;
  removeMedia: (id: string) => void;
  // clipes
  addClip: (c: Clip) => void;
  addClipFromMedia: (mediaId: string, range?: { inPoint: number; outPoint: number }) => Clip | null;
  /** solta uma mídia em ponto específico. NÃO empilha: se o ponto tá ocupado,
   *  acha o espaço livre mais próximo (em cima/baixo/entre clipes) e devolve
   *  { clip, redirected } — redirected=true quando precisou mover do ponto pedido. */
  dropMediaAt: (mediaId: string, trackId: string, start: number) => { clip: Clip; redirected: boolean } | null;
  /** depois de arrastar livre: empurra os clipes que ficaram por baixo (inserção estilo CapCut). Devolve quantos empurrou. */
  settleOverlaps: (clipId: string) => number;
  addTextClip: (at?: number | Partial<TextProps> | string, preset?: Partial<TextProps>) => Clip | void;
  /** importa legendas (.srt/.vtt) ou texto simples como clipes de legenda na faixa de texto */
  addCueClips: (cues: { start: number; end: number; text: string }[]) => number;
  /** A-05: regerar legendas SUBSTITUI as antigas no trecho coberto
   *  (texto manual e legenda fora do trecho ficam) */
  replaceCaptionClips: (newClips: Clip[]) => void;
  /** M-14: aplica as partes do TrimDialog de uma vez (1 undo); partes
   *  extra entram logo depois da âncora empurrando os seguintes da faixa */
  applyTrimParts: (mediaId: string, parts: { inPoint: number; outPoint: number }[], anchorClipId?: string | null) => number;
  updateClip: (id: string, patch: Partial<Clip>, opts?: { history?: boolean }) => void;
  updateClips: (ids: string[], patch: Partial<Clip>, opts?: { history?: boolean }) => void;
  moveClipLive: (id: string, start: number, trackId: string) => void;
  moveClipsLive: (moves: { id: string; start: number; trackId?: string }[]) => void;
  /** apaga o clipe. ripple=true puxa os da frente pra fechar o espaço junto com o de trás */
  deleteClip: (id: string, ripple?: boolean) => void;
  /** move ESTE clipe pra encostar no de trás (fecha o espaço que ficou) */
  closeGapBefore: (id: string) => void;
  /** fecha todos os espaços da faixa (efeito dominó) */
  closeTrackGaps: (trackId: string) => void;
  /** separa o áudio de um clipe de vídeo em faixa de áudio (e silencia o original).
   *  v5: o áudio destacado vira uma MÍDIA DE ÁUDIO DE VERDADE (arquivo WAV
   *  próprio, salvo no navegador) — aparece na aba Áudio e sobrevive ao F5. */
  extractAudio: (id: string) => Promise<Clip | null>;
  /** aplica os trechos sem som (tempo do ARQUIVO) em TODOS os clipes que usam essa mídia */
  applySilenceToMany: (clipIds: string[], fileSpans: SilenceSpan[], mode: SilenceMode) => number;
  /** vassoura: apaga de uma vez todos os clipes de áudio sem som (mutados/volume 0) */
  deleteSilentClips: () => number;
  /** aplica os trechos sem som: corta/muta/esconde (num clipe só — veja applySilenceToMany) */
  applySilence: (clipId: string, ranges: { a: number; b: number }[], mode: SilenceMode) => void;
  duplicateClip: (id: string) => void;
  splitAt: (t: number) => void;
  /** Fase 1: insere freeze frame (2s, quadro do playhead, mudo) no clipe de
   *  vídeo, cortando nele e empurrando os seguintes da MESMA faixa.
   *  Devolve false se o playhead não está sobre o clipe. 1 undo só. */
  insertFreezeFrame: (clipId: string, at: number) => boolean;
  select: (id: string | null) => void;
  /** Seleciona múltiplos clipes de uma vez (arraste tipo área de trabalho do Windows) */
  selectMultiple: (ids: string[]) => void;
  /** Ctrl+clique: liga/desliga um clipe da seleção múltipla */
  toggleSelect: (id: string) => void;
  /** Ctrl+A: seleciona todas as cenas (áudio e vídeo, inclusive as escondidas) */
  selectAll: () => void;
  deselectAll: () => void;
  /** apaga todos os clipes da seleção múltipla (sem mexer nos da frente) */
  deleteSelected: () => number;
  /** Fase 5: agrupa seleção num compound / desagrupa o selecionado */
  groupSelected: () => boolean;
  ungroupSelected: () => boolean;
  addMarker: (time: number) => void;
  /** Fase 6: apaga trecho pela transcrição (ripple em todas as faixas) */
  deleteTranscriptRange: (from: number, to: number) => void;
  correctTranscriptWord: (clipId: string, wordIndex: number, text: string) => void;
  removeMarker: (id: string) => void;
  /** modo seleção (duplo clique): clicar nos clipes vai marcando/desmarcando */
  batchMode: boolean;
  setBatchMode: (v: boolean) => void;
  /** fecha os espaços de TODAS as faixas de uma vez (efeito dominó) */
  closeAllGaps: () => number;
  setTransition: (clipId: string, trans: Transition | undefined) => void;
  // keyframes & animações & efeitos
  addOrUpdateKeyframe: (clipId: string, time: number, props?: Partial<Keyframe>) => Keyframe | null;
  deleteKeyframe: (clipId: string, keyframeId: string) => void;
  setClipAnimation: (clipId: string, anim: ClipAnimation | undefined) => void;
  addClipEffect: (clipId: string, effect: ClipEffect) => void;
  updateClipEffect: (clipId: string, effectId: string, patch: Partial<ClipEffect>) => void;
  removeClipEffect: (clipId: string, effectId: string) => void;
  // área de transferência
  copyClip: (id: string) => void;
  cutClip: (id: string) => void;
  pasteAtPlayhead: () => void;
  // faixas
  toggleTrack: (id: string, field: "muted" | "hidden") => void;
  addTrack: (kind: Track["kind"]) => void;
  removeTrack: (id: string) => void;
}

/** mídia sem os campos pesados (peaks/thumbnail) — histórico e comparação */
function stripHeavyMedia(media: Snapshot["media"]): Snapshot["media"] {
  return media.map((m) => {
    if (!m.peaks && !m.thumbnail) return m;
    const { peaks: _peaks, thumbnail: _thumb, ...rest } = m;
    return rest;
  });
}

function snapshotJson(s: Snapshot): string {
  // perf: peaks/thumbnail fora da string de comparação — ela roda a cada
  // mudança de estado enquanto há histórico pendente (ex.: durante um
  // arraste) e stringificar 900 números/mídia + dataURL era custo puro.
  return JSON.stringify({ project: s.project, tracks: s.tracks, clips: s.clips, media: stripHeavyMedia(s.media), folders: s.folders ?? [], markers: s.markers ?? [] });
}

function snap(s: ProjectState): Snapshot {
  // P-01 histórico enxuto: peaks (900 números/mídia) e thumbnail (dataURL)
  // ficam fora dos snapshots — 60 cópias deles estouravam a memória do PC
  // fraco. Ao restaurar, undo/redo reanexa peaks/thumbnail da mídia atual
  // quando ela existe; waveform sem peaks é regenerável, projeto não.
  const media = stripHeavyMedia(s.media);
  return JSON.parse(JSON.stringify({ project: s.project, tracks: s.tracks, clips: s.clips, media, folders: s.folders, markers: s.markers })) as Snapshot;
}

/**
 * A-07: histórico ADIADO. pushHistory() só anota o estado atual; ele vira
 * entrada de undo (e mata o refazer) quando algo MUDA de verdade. Clique
 * simples (pointerdown sem arrastar, foco em slider) não polui o histórico
 * nem destrói o Ctrl+Shift+Z. O push mais antigo pendente vence — é o
 * estado de antes da edição inteira.
 */
let pendingHistory: { snapshot: Snapshot; json: string } | null = null;
/** M-04: mídia importada fora do histórico não some num undo alheio */
const mediaAddedOutsideHistory = new Set<string>();
let lastNameEditAt = 0;

/**
 * C-04 — reconcilia os arquivos com o histórico depois de undo/redo/
 * remover/limpar/carregar:
 * - mídia presente no projeto: arquivo é normal (não retido);
 * - mídia só num snapshot de desfazer/refazer: arquivo fica RETIDO
 *   (memória + IndexedDB) pra restauração trazer o clipe COM o arquivo;
 * - arquivo retido que nenhum snapshot referencia mais: liberado de
 *   verdade — a menos que outra edição da biblioteca use o mesmo arquivo
 *   (duplicar compartilha ids; apagar aqui não pode quebrar a cópia).
 */
function reconcileRegistry(s: ProjectState) {
  const current = new Set(s.media.map((m) => m.id));
  const referenced = new Set(current);
  for (const h of [...s.past, ...s.future]) for (const m of h.media ?? []) referenced.add(m.id);
  for (const id of current) registry.unretain(id);
  for (const id of referenced) if (!current.has(id)) registry.retain(id);
  const purge = registry.retainedIds().filter((id) => !referenced.has(id));
  if (!purge.length) return;
  const usedElsewhere = new Set<string>();
  try {
    for (const card of projects.listProjects()) {
      if (card.id === activeProjectId) continue;
      for (const m of projects.loadProject(card.id)?.media ?? []) usedElsewhere.add(m.id);
    }
  } catch {
    /* sem biblioteca legível: libera só o que ninguém referencia aqui */
  }
  for (const id of purge) {
    if (usedElsewhere.has(id)) registry.unretain(id); // outra edição usa: mantém o arquivo
    else registry.drop(id);
  }
}

/**
 * C-04 (outro lado): mídia restaurada cujo arquivo sumiu de verdade é
 * marcada `missing` — a UI explica e oferece reimportar, em vez de clipe
 * "presente" que não toca nem exporta. Se o arquivo ainda estiver no
 * IndexedDB, revincula sozinho e desmarca.
 */
function withHonestMissing(media: MediaMeta[]): MediaMeta[] {
  return media.map((m) => {
    if (registry.hasBlob(m.id)) return m.missing ? { ...m, missing: false } : m;
    void registry.ensureBlob(m.id).then((blob) => {
      if (blob) useProject.getState().updateMedia(m.id, { missing: false });
    });
    return m.missing ? m : { ...m, missing: true };
  });
}

/**
 * M-04/P-01: mídia de um snapshot restaurado ganha de volta peaks/thumbnail
 * da mídia atual (o snapshot enxuto não os guarda) e mídia importada fora
 * do histórico sobrevive ao undo/redo de outra ação.
 */
function restoreMedia(snapshotMedia: MediaMeta[], currentMedia: MediaMeta[]): MediaMeta[] {
  const currentById = new Map(currentMedia.map((m) => [m.id, m]));
  const restored = snapshotMedia.map((m) => {
    const cur = currentById.get(m.id);
    return cur ? { ...m, peaks: m.peaks ?? cur.peaks, thumbnail: m.thumbnail ?? cur.thumbnail } : m;
  });
  const inSnapshot = new Set(snapshotMedia.map((m) => m.id));
  for (const m of currentMedia) {
    if (!inSnapshot.has(m.id) && mediaAddedOutsideHistory.has(m.id)) restored.push(m);
  }
  return withHonestMissing(restored);
}

/** clipboard de clipe (copiar/colar) */
let clipboard: Clip | null = null;

/** Acha o espaço livre mais próximo na faixa que caiba um clipe de `dur` segundos.
 *  Nunca devolve posição em cima de outro clipe — é o ant "só em cima, embaixo
 *  ou entre clipes". Se nada couber, cola no fim da faixa. */
export function findFreeSlot(clips: Clip[], trackId: string, want: number, dur: number): { start: number; moved: boolean } {
  const sorted = clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
  const gaps: { g0: number; g1: number }[] = [];
  let cursor = 0;
  for (const c of sorted) {
    if (c.start > cursor + 0.001) gaps.push({ g0: cursor, g1: c.start });
    cursor = Math.max(cursor, c.start + c.duration);
  }
  gaps.push({ g0: cursor, g1: Infinity }); // espaço após o último
  let best: { start: number; dist: number } | null = null;
  for (const g of gaps) {
    if (g.g1 - g.g0 < dur - 0.001) continue; // não cabe
    const s = Math.max(g.g0, Math.min(want, g.g1 - dur)); // mais perto do pedido DENTRO do vão
    const dist = Math.abs(s - want);
    if (!best || dist < best.dist - 0.001) best = { start: s, dist };
  }
  if (best) return { start: Math.max(0, best.start), moved: Math.abs(best.start - want) > 0.01 };
  // faixa lotada (só com clipes coladíssimos) → fim da faixa
  return { start: cursor, moved: true };
}

/** A-06: faixa padrão por tipo — áudio na de VOZ (A1, a última de áudio
 *  na lista), vídeo na base (V1) se existir, senão a de vídeo mais baixa.
 *  Nunca devolve id órfão de faixa removida/renomeada. */
export function defaultTrackId(tracks: Track[], kind: "audio" | "video" | "text"): string | null {
  if (kind === "audio") {
    const audios = tracks.filter((t) => t.kind === "audio");
    return (audios.find((t) => t.id === "A1") ?? audios[audios.length - 1])?.id ?? null;
  }
  if (kind === "video") {
    const videos = tracks.filter((t) => t.kind === "video");
    return (videos.find((t) => t.id === "V1") ?? videos[videos.length - 1])?.id ?? null;
  }
  return tracks.find((t) => t.kind === "text")?.id ?? null;
}

/** modos do detector de silêncio */
export type SilenceMode = "both" | "audio" | "scene" | "delaudio";

/** Fatiamento do cortar-silêncio: devolve os pedaços que sobram do clipe
 *  depois de tratar os trechos marcados (excluir / mutar / esconder a cena).
 *  As peças que SOBREVIVEM como “trecho sem som” ganham silenceMark — assim
 *  a seleção pós-detecção marca SÓ o silêncio (o dono apaga com Delete). */
function buildSilencePieces(clip: Clip, ranges: { a: number; b: number }[], mode: "both" | "audio" | "scene"): Clip[] {
  const end = clipEnd(clip);
  // A-03: ranges sobrepostos/encostados fundem antes de fatiar — sem
  // peças sobrepostas mutadas ao mesmo tempo
  const merged: { a: number; b: number }[] = [];
  for (const r of [...ranges].sort((x, y) => x.a - y.a)) {
    const a = Math.max(clip.start, r.a);
    const b = Math.min(end, r.b);
    if (b - a < 0.001) continue;
    const last = merged[merged.length - 1];
    if (last && a <= last.b + 0.001) last.b = Math.max(last.b, b);
    else merged.push({ a, b });
  }
  const pieces: Clip[] = [];
  let cursor = clip.start;
  const pushPiece = (ps: number, pe: number, mark: boolean) => {
    // A-03: sliceClip reparte keyframes/fades/transição/animação/efeitos
    const piece = sliceClip(clip, ps - clip.start, pe - clip.start, { id: uid() });
    if (mark) {
      piece.silenceMark = true;
      if (mode === "audio") piece.muted = true;
      if (mode === "scene") piece.videoHidden = true;
    } else {
      piece.silenceMark = undefined;
    }
    pieces.push(piece);
  };
  for (const r of merged) {
    // A-03: fala curtinha entre silêncios sobrevive (limiar de 1ms, não 20ms)
    if (r.a - cursor > 0.001) pushPiece(cursor, r.a, false);
    if (mode !== "both") pushPiece(r.a, r.b, true);
    cursor = Math.max(cursor, r.b);
  }
  if (end - cursor > 0.001) pushPiece(cursor, end, false);
  return pieces;
}

export const useProject = create<ProjectState>((set, get) => ({
  project: { name: "Nova edição", width: 1080, height: 1920, fps: 30 },
  tracks: [
    { id: "T-texto", kind: "text", name: "Texto / Legendas", muted: false, hidden: false },
    { id: "V3", kind: "video", name: "Vídeo 3 (Sobreposição / Imagens)", muted: false, hidden: false },
    { id: "V2", kind: "video", name: "Vídeo 2 (Vídeo Principal)", muted: false, hidden: false },
    { id: "V1", kind: "video", name: "Vídeo 1 (Fundo / Base)", muted: false, hidden: false },
    { id: "A3", kind: "audio", name: "Áudio 3 (Efeitos sonoros)", muted: false, hidden: false },
    { id: "A2", kind: "audio", name: "Áudio 2 (Música / Trilha)", muted: false, hidden: false },
    { id: "A1", kind: "audio", name: "Áudio 1 (Voz / Principal)", muted: false, hidden: false },
  ],
  clips: [],
  media: [],
  folders: [],
  markers: [],
  mediaClipboard: null,
  selectedId: null,
  selectedIds: [],
  past: [],
  future: [],

  pushHistory: () => {
    if (pendingHistory) return; // já há um "antes" anotado pra esta edição
    const s = get();
    pendingHistory = { snapshot: snap(s), json: snapshotJson(s) };
  },
  undo: () => {
    pendingHistory = null;
    const s = get();
    if (!s.past.length) return;
    const prev = s.past[s.past.length - 1];
    set({
      past: s.past.slice(0, -1),
      future: [snap(s), ...s.future].slice(0, 60),
      ...prev,
      media: restoreMedia(prev.media ?? [], s.media),
    });
    reconcileRegistry(get());
  },
  redo: () => {
    pendingHistory = null;
    const s = get();
    if (!s.future.length) return;
    const nxt = s.future[0];
    set({
      future: s.future.slice(1),
      past: [...s.past.slice(-59), snap(s)],
      ...nxt,
      media: restoreMedia(nxt.media ?? [], s.media),
    });
    reconcileRegistry(get());
  },

  setProject: (patch) => {
    // M-04: renomear digitando é UM undo — edições de nome em sequência
    // rápida coalescem (o "antes" é o nome de antes de começar a digitar)
    const nameOnly = Object.keys(patch).every((k) => k === "name");
    const now = Date.now();
    if (!(nameOnly && now - lastNameEditAt < 2000)) get().pushHistory();
    if (nameOnly) lastNameEditAt = now;
    set((s) => ({ project: { ...s.project, ...patch } }));
  },
  clearProject: () => {
    get().pushHistory();
    const { width, height, fps } = get().project; // B-01: mantém o formato atual
    set({
      project: { name: "Nova edição", width, height, fps },
      tracks: [
        { id: "T-texto", kind: "text", name: "Texto / Legendas", muted: false, hidden: false },
        { id: "V3", kind: "video", name: "Vídeo 3 (Sobreposição / Imagens)", muted: false, hidden: false },
        { id: "V2", kind: "video", name: "Vídeo 2 (Vídeo Principal)", muted: false, hidden: false },
        { id: "V1", kind: "video", name: "Vídeo 1 (Fundo / Base)", muted: false, hidden: false },
        { id: "A3", kind: "audio", name: "Áudio 3 (Efeitos sonoros)", muted: false, hidden: false },
        { id: "A2", kind: "audio", name: "Áudio 2 (Música / Trilha)", muted: false, hidden: false },
        { id: "A1", kind: "audio", name: "Áudio 1 (Voz / Principal)", muted: false, hidden: false },
      ],
      clips: [],
      media: [],
      folders: [],
      markers: [],
      mediaClipboard: null,
      selectedId: null,
      selectedIds: [],
    });
    reconcileRegistry(get()); // C-04: limpar é desfazível, arquivo fica retido
  },
  loadSnapshot: (s: {
    project: ProjectMeta;
    tracks: Track[];
    clips: Clip[];
    media: MediaMeta[];
    folders?: MediaFolder[];
    markers?: Marker[];
    /** histórico salvo em disco (desktop): restaura o Ctrl+Z depois de fechar o app */
    past?: Snapshot[];
    future?: Snapshot[];
  }) => {
    // A-12: valida ANTES de tocar no estado — inválido não corrompe o atual
    const valid = validateProjectSnapshot(s);
    if (!valid.ok) return false;
    pendingHistory = null;
    mediaAddedOutsideHistory.clear();
    // histórico quebrado não derruba o projeto bom: entradas inválidas caem
    const validHistory = (list?: Snapshot[]) =>
      (list ?? []).filter((h) => validateProjectSnapshot(h).ok);
    set({
      project: valid.snapshot.project,
      tracks: valid.snapshot.tracks,
      clips: valid.snapshot.clips,
      media: withHonestMissing(valid.snapshot.media),
      folders: valid.snapshot.folders,
      markers: valid.snapshot.markers ?? [],
      mediaClipboard: null,
      selectedId: null,
      selectedIds: [],
      past: validHistory(s.past).slice(-30),
      future: validHistory(s.future).slice(0, 30),
    });
    reconcileRegistry(get());
    return true;
  },

  currentFolderId: null,
  setCurrentFolderId: (id) => set({ currentFolderId: id }),

  getOrCreateCategoryFolder: (categoryName: string) => {
    const s = get();
    const clean = categoryName.trim() || "Mídias";
    const existing = s.folders.find((f) => f.name.toLowerCase() === clean.toLowerCase() && !f.parentId);
    if (existing) return existing;
    return s.createFolder(clean, null);
  },

  createFolder: (name: string, parentId = null, opts) => {
    const cleanName = name.trim() || "Nova pasta";
    const folder: MediaFolder = {
      id: uid(),
      name: cleanName,
      parentId: parentId ?? null,
      createdAt: Date.now(),
    };
    if (opts?.history !== false) get().pushHistory();
    set((s) => ({ folders: [...s.folders, folder] }));
    return folder;
  },

  renameFolder: (id: string, name: string) => {
    const cleanName = name.trim() || "Pasta";
    get().pushHistory();
    set((s) => ({ folders: s.folders.map((f) => (f.id === id ? { ...f, name: cleanName } : f)) }));
  },

  deleteFolder: (id: string) => {
    const s = get();
    const folder = s.folders.find((f) => f.id === id);
    if (!folder) return;
    const parent = folder.parentId ?? null;
    get().pushHistory();
    set((st) => ({
      folders: st.folders.filter((f) => f.id !== id).map((f) => (f.parentId === id ? { ...f, parentId: parent } : f)),
      media: st.media.map((m) => (m.folderId === id ? { ...m, folderId: parent } : m)),
    }));
  },

  moveMediaToFolder: (mediaIds: string[], folderId: string | null) => {
    const idSet = new Set(mediaIds);
    get().pushHistory();
    set((s) => ({
      media: s.media.map((m) => (idSet.has(m.id) ? { ...m, folderId: folderId ?? null } : m)),
    }));
  },

  cutMedia: (mediaId: string) => {
    const m = get().media.find((x) => x.id === mediaId);
    if (!m) return;
    set({ mediaClipboard: { mode: "cut", mediaId, sourceFolderId: m.folderId ?? null } });
  },

  copyMedia: (mediaId: string) => {
    const m = get().media.find((x) => x.id === mediaId);
    if (!m) return;
    set({ mediaClipboard: { mode: "copy", mediaId, sourceFolderId: m.folderId ?? null } });
  },

  pasteMedia: (targetFolderId: string | null) => {
    const cb = get().mediaClipboard;
    if (!cb) return null;
    const src = get().media.find((x) => x.id === cb.mediaId);
    if (!src) return null;
    get().pushHistory();
    if (cb.mode === "cut") {
      const updated: MediaMeta = { ...src, folderId: targetFolderId ?? null };
      set((s) => ({
        media: s.media.map((m) => (m.id === cb.mediaId ? updated : m)),
        mediaClipboard: null,
      }));
      return updated;
    } else {
      const newId = uid();
      registry.duplicate(src.id, newId);
      const newMeta: MediaMeta = {
        ...src,
        id: newId,
        name: `${src.name} (cópia)`,
        folderId: targetFolderId ?? null,
      };
      set((s) => ({
        media: [...s.media, newMeta],
      }));
      return newMeta;
    }
  },

  clearMediaClipboard: () => set({ mediaClipboard: null }),

  addMedia: (meta) => {
    mediaAddedOutsideHistory.add(meta.id); // M-04
    set((s) => ({ media: [...s.media, meta] }));
  },
  updateMedia: (id, patch) => set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) })),
  relinkMedia: (id) =>
    set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, missing: false } : m)) })),
  removeMedia: (id) => {
    mediaAddedOutsideHistory.delete(id);
    get().pushHistory();
    // C-04: NÃO apaga o arquivo — ele fica retido enquanto o Ctrl+Z puder
    // restaurar a mídia (reconcileRegistry libera quando o histórico morre).
    registry.retain(id);
    set((s) => ({
      media: s.media.filter((m) => m.id !== id),
      clips: s.clips.filter((c) => c.mediaId !== id),
    }));
    reconcileRegistry(get());
  },

  addClip: (c) => {
    get().pushHistory();
    set((s) => ({ clips: [...s.clips, c], selectedId: c.id, selectedIds: [c.id] }));
  },
  addClipFromMedia: (mediaId, range) => {
    const meta = get().media.find((m) => m.id === mediaId);
    if (!meta || meta.missing) return null;
    const s = get();
    const trackId = defaultTrackId(s.tracks, meta.kind === "audio" ? "audio" : "video");
    if (!trackId) return null;
    const trackClips = s.clips.filter((c) => c.trackId === trackId);
    const start = trackClips.reduce((acc, c) => Math.max(acc, clipEnd(c)), 0);
    // corte no painel de mídia: range in/out marcado na prévia (tempo do ARQUIVO)
    const full = meta.kind === "image" || !range;
    const inPt = full ? 0 : Math.max(0, Math.min(range.inPoint, (range.outPoint || meta.duration) - 0.1));
    const outPt = full ? meta.duration : Math.min(meta.duration, Math.max(inPt + 0.1, range.outPoint));
    const duration = meta.kind === "image" ? 4.8 : Math.max(0.1, outPt - inPt);
    const clip = makeClip({
      kind: meta.kind,
      mediaId,
      trackId,
      start,
      duration,
      inPoint: inPt,
      outPoint: outPt,
    });
    get().pushHistory();
    set((st) => ({ clips: [...st.clips, clip], selectedId: clip.id, selectedIds: [clip.id] }));
    return clip;
  },
  dropMediaAt: (mediaId, trackId, start) => {
    const meta = get().media.find((m) => m.id === mediaId);
    if (!meta || meta.missing) return null;
    const s = get();
    const track = s.tracks.find((t) => t.id === trackId);
    if (!track) return null;
    // faixa compatível: vídeo aceita vídeo/imagem, áudio aceita áudio
    const ok =
      (track.kind === "video" && (meta.kind === "video" || meta.kind === "image")) ||
      (track.kind === "audio" && meta.kind === "audio");
    if (!ok) return null;
    const duration = meta.kind === "image" ? 4.8 : meta.duration;
    // NÃO EMPILHA: se o ponto pedido tá ocupado, vai pro espaço livre mais
    // próximo (mesma faixa: antes/depois/entre clipes — nunca em cima de ninguém)
    const want = Math.max(0, start);
    const slot = findFreeSlot(get().clips, trackId, want, duration);
    const clip = makeClip({
      kind: meta.kind,
      mediaId,
      trackId,
      start: slot.start,
      duration,
      inPoint: 0,
      outPoint: meta.kind === "image" ? duration : meta.duration,
    });
    get().pushHistory();
    set((st) => ({ clips: [...st.clips, clip], selectedId: clip.id, selectedIds: [clip.id] }));
    return { clip, redirected: slot.moved || Math.abs(slot.start - want) > 0.01 };
  },
  settleOverlaps: (clipId) => {
    const st = get();
    const moved = st.clips.find((c) => c.id === clipId);
    if (!moved) return 0;
    const ms = moved.start;
    const me = clipEnd(moved);
    const others = st.clips
      .filter((c) => c.trackId === moved.trackId && c.id !== clipId && clipEnd(c) > ms + 0.001)
      .sort((a, b) => a.start - b.start);
    const starts = new Map<string, number>(others.map((o) => [o.id, o.start]));
    const durs = new Map<string, number>(others.map((o) => [o.id, o.duration]));
    const isHit = (id: string) => {
      const s0 = starts.get(id)!;
      return s0 < me - 0.001 && s0 + durs.get(id)! > ms + 0.001;
    };
    let pushed = 0;
    let prevEnd = -Infinity;
    const shifts = new Map<string, number>();
    for (const o of others) {
      let ns = starts.get(o.id)!;
      if (isHit(o.id)) ns = Math.max(ns, me); // pula pra depois do clipe arrastado
      if (ns < prevEnd - 0.001) ns = prevEnd; // reação em cadeia: encosta no anterior empurrado
      if (Math.abs(ns - starts.get(o.id)!) > 0.001) {
        shifts.set(o.id, ns - starts.get(o.id)!);
        pushed++;
      }
      prevEnd = ns + o.duration;
    }
    if (shifts.size) {
      set((s2) => ({
        clips: s2.clips.map((c) => (shifts.has(c.id) ? { ...c, start: starts.get(c.id)! + shifts.get(c.id)! } : c)),
      }));
    }
    return pushed;
  },
  addTextClip: (at?: number | Partial<TextProps> | string, preset?: Partial<TextProps>) => {
    const s = get();
    let track = s.tracks.find((t) => t.kind === "text");
    if (!track) {
      track = { id: "T-texto", kind: "text", name: "Texto", muted: false, hidden: false };
      set((st) => ({ tracks: [track!, ...st.tracks] }));
    }

    let pos = 0;
    let customProps: Partial<TextProps> = {};

    if (typeof at === "number" && !isNaN(at)) {
      pos = Math.max(0, at);
      if (preset && typeof preset === "object") customProps = preset;
    } else if (typeof at === "string") {
      customProps = { content: at };
      const pb = usePlayback.getState().playhead;
      pos = typeof pb === "number" && !isNaN(pb) ? pb : 0;
    } else if (typeof at === "object" && at !== null) {
      customProps = at;
      const pb = usePlayback.getState().playhead;
      pos = typeof pb === "number" && !isNaN(pb) ? pb : 0;
    } else {
      const pb = usePlayback.getState().playhead;
      pos = typeof pb === "number" && !isNaN(pb) ? pb : 0;
    }

    const base = defaultTextProps();
    const text: TextProps = {
      ...base,
      ...customProps,
      content: customProps.content || t("ed.textDefault"),
    };

    // B-05: não empilha texto no mesmo ponto — acha o espaço livre perto
    pos = findFreeSlot(s.clips, track.id, pos, 3).start;
    const clip = makeClip({
      kind: "text",
      trackId: track.id,
      start: pos,
      duration: 3,
      inPoint: 0,
      outPoint: 3,
      x: 0,
      y: 0,
      text,
    });

    get().pushHistory();
    set((st) => ({
      clips: [...st.clips, clip],
      selectedId: clip.id,
      selectedIds: [clip.id],
    }));
    engine.markDirty();
    return clip;
  },

  addCueClips: (cues) => {
    const s = get();
    if (!cues.length) return 0;
    let track = s.tracks.find((t) => t.kind === "text");
    if (!track) {
      track = { id: "T-texto", kind: "text", name: "Texto", muted: false, hidden: false };
      set((st) => ({ tracks: [track!, ...st.tracks] }));
    }
    // mesmo tratamento visual das legendas automáticas: posição global + preset
    const pos = useSettings.getState().captionPos ?? { x: 0, y: 0.62 };
    const preset = CAPTION_PRESETS.find((p) => p.id === useSettings.getState().captionPreset) ?? CAPTION_PRESETS[0];
    const base = defaultTextProps();
    const sortedCues = [...cues].sort((a, b) => a.start - b.start);
    const newClips = sortedCues.map((cue, i) => {
      // B-05: cue curtinha não invade o vizinho (teto = início do próximo)
      const nextStart = sortedCues[i + 1]?.start ?? Infinity;
      const dur = Math.max(0.1, Math.min(Math.max(0.4, cue.end - cue.start), nextStart - cue.start));
      return makeClip({
        kind: "text",
        trackId: track!.id,
        start: Math.max(0, cue.start),
        duration: dur,
        inPoint: 0,
        outPoint: dur,
        x: pos.x,
        y: pos.y,
        posLock: false,
        isCaption: true,
        text: {
          ...base,
          ...preset.props,
          content: preset.props.uppercase ? cue.text.toUpperCase() : cue.text,
          // uma "palavra" só por legenda: o destaque acende a caixa inteira
          words: [{ w: cue.text, s: 0, e: dur }],
        },
      });
    });
    get().pushHistory();
    set((st) => ({ clips: [...st.clips, ...newClips] }));
    engine.markDirty();
    return newClips.length;
  },
  replaceCaptionClips: (newClips) => {
    if (!newClips.length) return;
    const from = Math.min(...newClips.map((c) => c.start));
    const to = Math.max(...newClips.map((c) => clipEnd(c)));
    get().pushHistory();
    set((st) => ({
      clips: [
        ...st.clips.filter(
          (c) => !(c.isCaption && c.start < to - 0.001 && clipEnd(c) > from + 0.001)
        ),
        ...newClips,
      ],
    }));
    engine.markDirty();
  },
  applyTrimParts: (mediaId, parts, anchorClipId) => {
    const meta = get().media.find((m) => m.id === mediaId);
    if (!meta || !parts.length) return 0;
    const s = get();
    const anchor = anchorClipId ? s.clips.find((c) => c.id === anchorClipId && c.mediaId === mediaId) : undefined;
    get().pushHistory();
    if (!anchor) {
      const trackId = defaultTrackId(s.tracks, meta.kind === "audio" ? "audio" : "video");
      if (!trackId) return 0;
      let cursor = s.clips.filter((c) => c.trackId === trackId).reduce((acc, c) => Math.max(acc, clipEnd(c)), 0);
      const added = parts.map((p) => {
        const duration = Math.max(0.1, p.outPoint - p.inPoint);
        const clip = makeClip({ kind: meta.kind, mediaId, trackId, start: cursor, duration, inPoint: p.inPoint, outPoint: p.outPoint });
        cursor += duration;
        return clip;
      });
      set((st) => ({ clips: [...st.clips, ...added], selectedId: added[0]?.id ?? st.selectedId, selectedIds: added[0] ? [added[0].id] : st.selectedIds }));
      return added.length;
    }
    // Fase 1: parte DENTRO do trecho da âncora preserva curva/reverso —
    // cada parte é um subsegmento do mapa de tempo (trimmedTimeMap), com
    // a forma da curva amostrada e a direção mantida. Fora do trecho (ou
    // âncora freeze) a forma não transfere: cai na velocidade média sem
    // curva/reverso — e a UI avisa ANTES de aplicar (TrimDialog).
    const preserve = trimPartsPreserveTimeMap(anchor, parts) && (hasSpeedCurve(anchor) || !!anchor.reversed);
    const partMap = (pt: { inPoint: number; outPoint: number }) => {
      if (preserve) {
        const relA = relAtSource(anchor, anchor.reversed ? pt.outPoint : pt.inPoint);
        const relB = relAtSource(anchor, anchor.reversed ? pt.inPoint : pt.outPoint);
        const tm = trimmedTimeMap(anchor, Math.min(relA, relB), Math.max(relA, relB));
        return {
          duration: Math.max(0.1, tm.duration),
          inPoint: pt.inPoint,
          outPoint: pt.outPoint,
          speed: anchor.speed > 0 ? anchor.speed : 1,
          speedCurve: tm.speedCurve,
          reversed: anchor.reversed,
        };
      }
      const sp = isFreezeClip(anchor) ? 1 : Math.max(0.1, sourceLength(anchor) / Math.max(0.1, anchor.duration)) || anchor.speed || 1;
      return {
        duration: Math.max(0.1, (pt.outPoint - pt.inPoint) / sp),
        inPoint: pt.inPoint,
        outPoint: pt.outPoint,
        speed: sp,
        speedCurve: undefined,
        reversed: undefined,
      };
    };
    const first = partMap(parts[0]);
    const firstDur = first.duration;
    const extras = parts.slice(1).map((pt) => {
      const map = partMap(pt);
      return { part: pt, map, duration: map.duration };
    });
    const extraTotal = extras.reduce((acc, e) => acc + e.duration, 0);
    const insertAt = anchor.start + firstDur;
    const shift = insertAt + extraTotal - clipEnd(anchor);
    let cursor = insertAt;
    const added = extras.map(({ map, duration }) => {
      const clip = makeClip({
        ...cloneClip(anchor),
        id: uid(),
        start: cursor,
        duration,
        inPoint: map.inPoint,
        outPoint: map.outPoint,
        transitionIn: undefined,
        silenceMark: undefined,
        speed: map.speed,
        speedCurve: map.speedCurve,
        reversed: map.reversed,
      });
      cursor += duration;
      return clip;
    });
    set((st) => ({
      clips: [
        ...st.clips.map((c) => {
          if (c.id === anchor.id) {
            return { ...c, inPoint: first.inPoint, outPoint: first.outPoint, duration: firstDur, speed: first.speed, speedCurve: first.speedCurve, reversed: first.reversed };
          }
          // seguintes da faixa andam junto (sem sobreposição com as partes)
          if (c.trackId === anchor.trackId && c.start >= clipEnd(anchor) - 0.001 && shift !== 0) {
            return { ...c, start: Math.max(0, c.start + shift) };
          }
          return c;
        }),
        ...added,
      ],
      selectedId: anchor.id,
      selectedIds: [anchor.id],
    }));
    engine.markDirty();
    return parts.length;
  },
  updateClip: (id, patch, opts) => {
    if (opts?.history !== false) get().pushHistory();
    set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  },
  updateClips: (ids, patch, opts) => {
    if (opts?.history !== false) get().pushHistory();
    const setIds = new Set(ids);
    set((s) => ({ clips: s.clips.map((c) => (setIds.has(c.id) ? { ...c, ...patch } : c)) }));
  },
  moveClipLive: (id, start, trackId) =>
    set((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, start, trackId } : c)) })),
  moveClipsLive: (moves) => {
    const moveMap = new Map(moves.map((m) => [m.id, m]));
    set((s) => ({
      clips: s.clips.map((c) => {
        const m = moveMap.get(c.id);
        if (!m) return c;
        return {
          ...c,
          start: m.start,
          trackId: m.trackId ?? c.trackId,
        };
      }),
    }));
  },
  deleteClip: (id, ripple = false) => {
    const s0 = get();
    const clip = s0.clips.find((c) => c.id === id);
    get().pushHistory();
    set((s) => {
      const clips = s.clips.filter((c) => c.id !== id);
      // "Apagar e fechar espaço": os clipes da frente andam pra trás até encostar
      if (ripple && clip) {
        // B-04: "fechar espaço" de verdade — o próximo encosta onde o
        // apagado começava e os seguintes mantêm o espaçamento relativo
        const following = clips
          .filter((c) => c.trackId === clip.trackId && c.start >= clip.start)
          .sort((a, b) => a.start - b.start);
        if (following.length) {
          const shift = following[0].start - clip.start;
          if (shift > 0.001) {
            const ids = new Set(following.map((c) => c.id));
            for (const o of clips) if (ids.has(o.id)) o.start = Math.max(0, o.start - shift);
          }
        }
      }
      const keepSel = s.selectedIds.filter((x) => x !== id);
      return {
        clips,
        selectedId: s.selectedId === id ? (keepSel[0] ?? null) : s.selectedId,
        selectedIds: keepSel,
      };
    });
  },
  deleteSelected: () => {
    const st0 = get();
    const ids = new Set(st0.selectedIds);
    if (!ids.size) return 0;
    st0.pushHistory();
    set((s) => ({
      clips: s.clips.filter((c) => !ids.has(c.id)),
      selectedId: null,
      selectedIds: [],
    }));
    return ids.size;
  },
  groupSelected: () => {
    const st = get();
    const ids = st.selectedIds.length > 1 ? st.selectedIds : st.selectedId ? [st.selectedId] : [];
    const res = groupClips(st.clips, ids);
    if (!res) return false;
    st.pushHistory();
    set({ clips: [...res.rest, res.compound], selectedId: res.compound.id, selectedIds: [res.compound.id] });
    return true;
  },
  ungroupSelected: () => {
    const st = get();
    const clip = st.clips.find((c) => c.id === st.selectedId);
    if (!clip || clip.kind !== "compound") return false;
    st.pushHistory();
    const children = ungroupClip(clip);
    set({
      clips: [...st.clips.filter((c) => c.id !== clip.id), ...children],
      selectedId: children[0]?.id ?? null,
      selectedIds: children.map((c) => c.id),
    });
    return true;
  },
  addMarker: (time) => {
    get().pushHistory();
    set((s) => ({ markers: [...s.markers, { id: uid(), time: Math.max(0, time) }].sort((a, b) => a.time - b.time) }));
  },
  removeMarker: (id) => {
    get().pushHistory();
    set((s) => ({ markers: s.markers.filter((m) => m.id !== id) }));
  },
  deleteTranscriptRange: (from, to) => {
    const st = get();
    // margem de 60ms: timestamp do Whisper é aproximado, não comer fonema
    const res = deleteRangeRipple(st.clips, st.markers, Math.max(0, from - 0.06), to + 0.06);
    st.pushHistory();
    set({ clips: res.clips, markers: res.markers, selectedId: null, selectedIds: [] });
  },
  correctTranscriptWord: (clipId, wordIndex, text) => {
    get().pushHistory();
    set((s) => ({ clips: correctWord(s.clips, clipId, wordIndex, text) }));
  },
  closeGapBefore: (id) => {
    const s = get();
    const clip = s.clips.find((c) => c.id === id);
    if (!clip) return;
    const prevEnd = s.clips
      .filter((c) => c.trackId === clip.trackId && c.id !== clip.id && clipEnd(c) <= clip.start + 0.001)
      .reduce((acc, c) => Math.max(acc, clipEnd(c)), 0);
    if (Math.abs(clip.start - prevEnd) < 0.01) return; // já tá encostado
    get().pushHistory();
    set((st) => ({ clips: st.clips.map((c) => (c.id === id ? { ...c, start: prevEnd } : c)) }));
  },
  closeTrackGaps: (trackId) => {
    const s = get();
    const onTrack = s.clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start);
    if (onTrack.length < 2) return;
    // B-04: o 1º clipe fica onde está (buraco inicial pode ser intencional);
    // fecha só os espaços ENTRE clipes
    let cur = onTrack[0].start + onTrack[0].duration;
    let needs = false;
    for (const c of onTrack.slice(1)) {
      if (c.start > cur + 0.01) needs = true;
      cur = Math.max(cur, c.start + c.duration);
    }
    if (!needs) return;
    get().pushHistory();
    set((st) => {
      // dominó a partir da posição do 1º clipe
      let pos = onTrack[0].start;
      const fixed = new Map<string, number>();
      for (const c of onTrack) {
        fixed.set(c.id, pos);
        pos += c.duration;
      }
      return { clips: st.clips.map((c) => (fixed.has(c.id) ? { ...c, start: fixed.get(c.id)! } : c)) };
    });
  },
  extractAudio: async (id) => {
    const s = get();
    const clip = s.clips.find((c) => c.id === id);
    if (!clip || clip.kind !== "video" || !clip.mediaId) return null;
    // Fase 1: freeze não tem áudio pra extrair — recusa sem criar clipe
    // mudo quebrado nem mutar o original (a UI avisa a falha)
    const timeMap = extractedAudioTimeMap(clip);
    if (!timeMap) return null;
    const audioTrackId = defaultTrackId(s.tracks, "audio");
    const audioTrack = s.tracks.find((t) => t.id === audioTrackId);
    if (!audioTrack) return null;
    // solta na faixa de áudio no primeiro espaço livre que caiba (a partir do início da faixa)
    const onTrack = s.clips.filter((c) => c.trackId === audioTrack.id);
    let place = clip.start;
    const others = [...onTrack].sort((a, b) => a.start - b.start);
    for (const o of others) {
      if (clipEnd(o) <= place) continue;
      if (o.start >= place + clip.duration) break;
      place = clipEnd(o);
    }
    // ---- destaca o áudio como ARQUIVO WAV próprio (mídia de áudio de verdade) ----
    // C-02: se o som não decodificar (ou o arquivo não estiver aqui), NÃO
    // cria clipe nenhum e NÃO muta o original — retorna null e a UI avisa
    // "não deu pra extrair". Antes o fallback apontava o clipe de áudio pro
    // próprio vídeo (ou gerava WAV mudo, via silêncio inventado) e ainda
    // mutava o original dizendo que extraiu.
    const blob = registry.getBlob(clip.mediaId);
    if (!blob) return null;
    let newMeta: MediaMeta;
    let mediaId: string;
    try {
      const srcMeta = useProject.getState().media.find((m) => m.id === clip.mediaId);
      const buf = await decodeAudioOf(blob, srcMeta?.duration || undefined);
      const wav = encodeWav(buf);
      const nid = uid();
      registry.put(nid, wav); // salva no IndexedDB — sobrevive ao F5
      const base = (srcMeta?.name ?? "vídeo").replace(/\.[^.]+$/, "");
      newMeta = {
        id: nid,
        name: `${base} — áudio`,
        kind: "audio",
        duration: buf.duration,
        width: 0,
        height: 0,
        peaks: peaksFromBuffer(buf, 900),
        source: "local",
      };
      mediaId = nid;
    } catch {
      return null;
    }
    const audioClip = makeClip({
      ...cloneClip(clip),
      id: uid(),
      kind: "audio",
      trackId: audioTrack.id,
      start: place,
      mediaId,
      muted: false,
      // Fase 1: reverso limpo e speed válido; curva herdada (ver helper)
      speed: timeMap.speed,
      reversed: timeMap.reversed,
      speedCurve: timeMap.speedCurve,
      // M-05: herda in/out/speed/volume/fades — NÃO herda o visual do
      // vídeo (transição/keyframes/animação/efeitos/texto)
      transitionIn: undefined,
      keyframes: undefined,
      animation: undefined,
      effects: undefined,
      text: undefined,
      videoHidden: undefined,
      silenceMark: undefined,
      isCaption: undefined,
    });
    get().pushHistory();
    set((st) => ({
      clips: [
        ...st.clips.map((c) => (c.id === id ? { ...c, muted: true, audioDetached: true } : c)), // original fica mudo (áudio destacado)
        audioClip,
      ],
      media: [...st.media, newMeta], // WAV entra na aba Áudio
      selectedId: audioClip.id,
      selectedIds: [audioClip.id],
    }));
    return audioClip;
  },
  applySilenceToMany: (clipIds, fileSpans, mode) => {
    const s = get();
    const targets = s.clips.filter((c) => clipIds.includes(c.id) && (c.kind === "video" || c.kind === "audio"));
    if (!targets.length || !fileSpans.length) return 0;
    get().pushHistory();
    let touched = 0;
    set((st) => {
      let clips = [...st.clips];
      const selIds: string[] = [];
      for (const target of targets) {
        const live = clips.find((c) => c.id === target.id);
        if (!live) continue;
        const ranges = spansToTimeline(fileSpans, live); // tempo do arquivo → tempo deste clipe
        if (!ranges.length) continue;
        // "excluir só áudio": vídeo continua (mutado no trecho), áudio puro é CORTADO fora
        const pieceMode = mode === "delaudio" ? (live.kind === "audio" ? "both" : "audio") : mode;
        let pieces = buildSilencePieces(live, ranges, pieceMode);
        // A-03: delaudio remove SÓ as peças de silêncio recém-criadas
        // deste clipe — nunca áudio mutado sem relação no resto do projeto
        if (mode === "delaudio") pieces = pieces.filter((p) => !(p.kind === "audio" && p.silenceMark));
        // A-03: silêncio no clipe inteiro apaga o clipe aqui também
        // (antes applySilence apagava e applySilenceToMany não fazia nada)
        clips = [...clips.filter((c) => c.id !== live.id), ...pieces];
        // v7.1: a seleção marca SÓ os trechos sem som (Delete apaga os silêncios,
        // não a faixa inteira como acontecia antes)
        selIds.push(...pieces.filter((p) => p.silenceMark).map((p) => p.id));
        touched++;
      }
      return {
        clips,
        selectedId: selIds[0] ?? st.selectedId,
        selectedIds: selIds.length ? selIds : st.selectedIds,
      };
    });
    return touched;
  },
  deleteSilentClips: () => {
    const st0 = get();
    // "sem som" = clipe de áudio mutado (pedaço do cortar-silêncio) ou com volume zerado
    // M-10: a vassoura leva só o áudio que o DETECTOR marcou — vídeo com
    // silenceMark (modo cena) e volume 0 intencional ficam
    const doomed = st0.clips.filter((c) => c.kind === "audio" && c.silenceMark);
    if (!doomed.length) return 0;
    const ids = new Set(doomed.map((c) => c.id));
    st0.pushHistory();
    set((s) => ({
      clips: s.clips.filter((c) => !ids.has(c.id)),
      selectedId: s.selectedId && ids.has(s.selectedId) ? null : s.selectedId,
      selectedIds: s.selectedIds.filter((x) => !ids.has(x)),
    }));
    return doomed.length;
  },
  applySilence: (clipId, ranges, mode) => {
    const s = get();
    const clip = s.clips.find((c) => c.id === clipId);
    if (!clip || !ranges.length) return;
    // "excluir só áudio": vídeo continua (mutado no trecho), áudio puro é CORTADO fora
    const pieceMode = mode === "delaudio" ? (clip.kind === "audio" ? "both" : "audio") : mode;
    const pieces = buildSilencePieces(clip, ranges, pieceMode);
    const finalPieces = mode === "delaudio" ? pieces.filter((p) => p.kind !== "audio" || !p.muted) : pieces;
    // v7.1: só os trechos de silêncio ficam selecionados (pra apagar com Delete)
    const selIds = finalPieces.filter((p) => p.silenceMark).map((p) => p.id);
    get().pushHistory();
    set((st) => ({
      clips: [...st.clips.filter((c) => c.id !== clipId), ...finalPieces],
      selectedId: selIds[0] ?? finalPieces[0]?.id ?? null,
      selectedIds: selIds.length ? selIds : finalPieces[0] ? [finalPieces[0].id] : [],
    }));
  },
  duplicateClip: (id) => {
    const c = get().clips.find((x) => x.id === id);
    if (!c) return;
    const s = get();
    const trackClips = s.clips.filter((x) => x.trackId === c.trackId);
    const start = trackClips.reduce((acc, x) => Math.max(acc, clipEnd(x)), 0);
    const copy: Clip = cloneClip(c, { id: uid(), start }); // M-05 cópia profunda
    get().pushHistory();
    set((st) => ({ clips: [...st.clips, copy], selectedId: copy.id, selectedIds: [copy.id] }));
  },
  splitAt: (t) => {
    const s = get();
    const hits = s.clips.filter((c) => c.start < t - 0.001 && clipEnd(c) > t + 0.001);
    if (!hits.length) return;
    // se houver seleção, corta só o clipe selecionado; senão corta todos sob o cursor
    const chosen = s.selectedId && hits.some((c) => c.id === s.selectedId) ? hits.filter((c) => c.id === s.selectedId) : hits;
    get().pushHistory();
    set((st) => {
      const clips = [...st.clips];
      const added: Clip[] = [];
      for (const c of chosen) {
        const idx = clips.findIndex((x) => x.id === c.id);
        if (idx < 0) continue;
        // A-02: sliceClip reparte transição/fades/keyframes/animação/
        // efeitos/palavras e acerta in/out dos dois lados
        const rel = t - clips[idx].start;
        const left = sliceClip(clips[idx], 0, rel);
        const right = sliceClip(clips[idx], rel, clips[idx].duration, { id: uid() });
        clips[idx] = left;
        added.push(right);
      }
      return { clips: [...clips, ...added] };
    });
  },
  insertFreezeFrame: (clipId, at) => {
    const s = get();
    const clip = s.clips.find((c) => c.id === clipId);
    if (!clip || clip.kind !== "video") return false;
    if (at < clip.start - 0.001 || at > clipEnd(clip) + 0.001) return false;
    const FREEZE_DUR = 2;
    const rel = Math.max(0, Math.min(clip.duration, at - clip.start));
    const src = sourceTimeAt(clip, rel);
    const freeze = cloneClip(clip, {
      id: uid(),
      start: clip.start + rel,
      duration: FREEZE_DUR,
      inPoint: src,
      outPoint: src,
      speed: 0,
      speedCurve: undefined,
      reversed: false,
      muted: true,
      fadeIn: 0,
      fadeOut: 0,
      transitionIn: undefined,
      keyframes: undefined,
      animation: undefined,
    });
    get().pushHistory();
    set((st) => {
      const out: Clip[] = [];
      for (const c of st.clips) {
        if (c.id === clip.id) {
          // corta no playhead (sliceClip reparte o conteúdo); pedaço
          // da direita anda pra depois do freeze
          if (rel > 0.001) out.push(sliceClip(c, 0, rel));
          out.push(freeze);
          if (rel < c.duration - 0.001) {
            const right = sliceClip(c, rel, c.duration, { id: uid() });
            out.push({ ...right, start: right.start + FREEZE_DUR });
          } else if (rel <= 0.001) {
            out.push({ ...c, start: c.start + FREEZE_DUR });
          }
          continue;
        }
        // seguintes da mesma faixa empurram junto (outras faixas não mexem)
        if (c.trackId === clip.trackId && c.start >= clip.start + rel - 0.001 && c.id !== clip.id) {
          // quem começa exatamente no ponto de inserção também empurra,
          // menos quem já foi tratado acima
          out.push({ ...c, start: c.start + FREEZE_DUR });
        } else {
          out.push(c);
        }
      }
      return { clips: out, selectedId: freeze.id, selectedIds: [freeze.id] };
    });
    return true;
  },
  select: (id) => set({ selectedId: id, selectedIds: id ? [id] : [] }),
  selectMultiple: (ids) => set({ selectedIds: ids, selectedId: ids[0] ?? null }),
  toggleSelect: (id) =>
    set((s) => {
      const has = s.selectedIds.includes(id);
      const ids = has ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id];
      return { selectedIds: ids, selectedId: has ? (ids[0] ?? null) : id };
    }),
  selectAll: () =>
    set((s) => {
      const ids = s.clips.map((c) => c.id);
      return { selectedIds: ids, selectedId: ids[ids.length - 1] ?? null };
    }),
  deselectAll: () => set({ selectedId: null, selectedIds: [] }),
  batchMode: false,
  setBatchMode: (v) => set({ batchMode: v }),
  closeAllGaps: () => {
    const s = get();
    // emenda os clipes de cada faixa (domó), sem mexer em quem já tá colado
    let moved = 0;
    const starts = new Map<string, number>();
    for (const tr of s.tracks) {
      const onTrack = s.clips.filter((c) => c.trackId === tr.id).sort((a, b) => a.start - b.start);
      let pos = onTrack[0]?.start ?? 0; // B-04: 1º clipe não é arrastado pra 0
      for (const c of onTrack) {
        if (Math.abs(c.start - pos) > 0.01) {
          starts.set(c.id, pos);
          moved++;
        }
        pos = pos + c.duration; // domino: o próximo encosta no fim deste
      }
    }
    if (!moved) return 0;
    get().pushHistory();
    set((st) => ({
      clips: st.clips.map((c) => (starts.has(c.id) ? { ...c, start: starts.get(c.id)! } : c)),
    }));
    return moved;
  },
  setTransition: (clipId, trans) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => (c.id === clipId ? { ...c, transitionIn: trans } : c)),
    }));
  },
  addOrUpdateKeyframe: (clipId, time, props) => {
    // M-06: clipe inexistente é no-op limpo (sem histórico, retorno null
    // honesto); tempo clampado pra dentro do clipe
    const target = get().clips.find((c) => c.id === clipId);
    if (!target) return null;
    time = Math.max(0, Math.min(target.duration, time));
    get().pushHistory();
    let createdKf: Keyframe | null = null;
    set((s) => ({
      clips: s.clips.map((c) => {
        if (c.id !== clipId) return c;
        const kfs = (c.keyframes || []).slice();
        const existingIdx = kfs.findIndex((k) => Math.abs(k.time - time) < 0.05);
        if (existingIdx >= 0) {
          const updated = { ...kfs[existingIdx], ...props, time };
          kfs[existingIdx] = updated;
          createdKf = updated;
        } else {
          const newKf: Keyframe = {
            id: uid(),
            time,
            x: props?.x ?? c.x,
            y: props?.y ?? c.y,
            scale: props?.scale ?? c.scale,
            rotation: props?.rotation ?? c.rotation,
            opacity: props?.opacity ?? c.opacity,
            blur: props?.blur ?? c.blur,
            brightness: props?.brightness ?? c.brightness,
            contrast: props?.contrast ?? c.contrast,
            saturation: props?.saturation ?? c.saturation,
            hue: props?.hue ?? c.hue,
            easing: props?.easing ?? "easeInOut",
            ...props,
          };
          kfs.push(newKf);
          createdKf = newKf;
        }
        kfs.sort((a, b) => a.time - b.time);
        return { ...c, keyframes: kfs };
      }),
    }));
    return createdKf;
  },
  deleteKeyframe: (clipId, keyframeId) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => {
        if (c.id !== clipId) return c;
        const kfs = (c.keyframes || []).filter((k) => k.id !== keyframeId);
        return { ...c, keyframes: kfs.length ? kfs : undefined };
      }),
    }));
  },
  setClipAnimation: (clipId, anim) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => (c.id === clipId ? { ...c, animation: anim } : c)),
    }));
  },
  addClipEffect: (clipId, effect) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => {
        if (c.id !== clipId) return c;
        const effs = (c.effects || []).slice();
        effs.push(effect);
        return { ...c, effects: effs };
      }),
    }));
  },
  updateClipEffect: (clipId, effectId, patch) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => {
        if (c.id !== clipId) return c;
        const effs = (c.effects || []).map((e) => (e.id === effectId ? { ...e, ...patch } : e));
        return { ...c, effects: effs };
      }),
    }));
  },
  removeClipEffect: (clipId, effectId) => {
    get().pushHistory();
    set((s) => ({
      clips: s.clips.map((c) => {
        if (c.id !== clipId) return c;
        const effs = (c.effects || []).filter((e) => e.id !== effectId);
        return { ...c, effects: effs.length ? effs : undefined };
      }),
    }));
  },
  copyClip: (id) => {
    const c = get().clips.find((x) => x.id === id);
    if (c) clipboard = cloneClip(c); // M-05
  },
  cutClip: (id) => {
    const c = get().clips.find((x) => x.id === id);
    if (!c) return;
    clipboard = cloneClip(c); // M-05
    get().deleteClip(id);
  },
  pasteAtPlayhead: () => {
    if (!clipboard) return;
    const t = playheadRef();
    const s = get();
    // M-05: faixa original sumiu → faixa do MESMO TIPO (vídeo nunca cai
    // na faixa de texto, áudio nunca na de vídeo…)
    const wantKind = clipboard!.kind === "text" ? "text" : clipboard!.kind === "audio" ? "audio" : "video";
    const track = s.tracks.find((tr) => tr.id === clipboard!.trackId)?.id
      ?? s.tracks.find((tr) => tr.kind === wantKind)?.id;
    if (!track) return;
    const onTrack = s.clips.filter((c) => c.trackId === track);
    const start = Math.max(0, t);
    const copy: Clip = cloneClip(clipboard!, { id: uid(), start, trackId: track });
    // se colar em cima de outro clipe, empurra pro fim da faixa
    const collides = onTrack.some((c) => copy.start < clipEnd(c) && clipEnd(copy) > c.start);
    if (collides) {
      copy.start = onTrack.reduce((acc, c) => Math.max(acc, clipEnd(c)), 0);
    }
    get().pushHistory();
    set((st) => ({ clips: [...st.clips, copy], selectedId: copy.id, selectedIds: [copy.id] }));
  },
  toggleTrack: (id, field) => {
    get().pushHistory(); // M-04: mutar/ocultar faixa desfaz como o resto
    set((s) => ({ tracks: s.tracks.map((t) => (t.id === id ? { ...t, [field]: !t[field] } : t)) }));
  },
  addTrack: (kind) => {
    const s = get();
    const count = s.tracks.filter((t) => t.kind === kind).length + 1;
    const label = kind === "video" ? `Vídeo ${count}` : kind === "audio" ? `Áudio ${count}` : `Texto ${count}`;
    const track: Track = { id: `${kind[0].toUpperCase()}${uid().slice(0, 6)}`, kind, name: label, muted: false, hidden: false };
    get().pushHistory();
    set((st) => {
      // insere depois da última faixa do mesmo tipo (mantém agrupamento)
      const i = st.tracks.map((t) => t.kind).lastIndexOf(kind);
      const tracks = [...st.tracks];
      tracks.splice(i >= 0 ? i + 1 : tracks.length, 0, track);
      return { tracks };
    });
  },
  removeTrack: (id) => {
    const s = get();
    const track = s.tracks.find((t) => t.id === id);
    if (!track) return;
    const used = s.clips.some((c) => c.trackId === id);
    if (used) return; // só remove faixa vazia
    if (s.tracks.filter((t) => t.kind === track.kind).length <= 1) return; // última do tipo fica
    get().pushHistory();
    set((st) => ({ tracks: st.tracks.filter((t) => t.id !== id) }));
  },
}));

// A-07: materializa o histórico adiado na primeira mudança real de estado
useProject.subscribe((state) => {
  if (!pendingHistory) return;
  if (snapshotJson(state) === pendingHistory.json) return; // clique/seleção: nada mudou
  const { snapshot } = pendingHistory;
  pendingHistory = null;
  useProject.setState({ past: [...state.past.slice(-59), snapshot], future: [] });
  reconcileRegistry(useProject.getState());
});

// ---------- leitura do playhead sem criar ciclo de import (usePlayback é declarado abaixo, ----------
// ---------- mas playheadRef só roda depois da inicialização do módulo) -------------------------
function playheadRef(): number {
  return usePlayback.getState().playhead;
}

// ---------- Playback (estado leve, atualizado a 60fps) ----------
interface PlaybackState {
  playhead: number;
  playing: boolean;
  duration: number;
  setPlayhead: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setDuration: (d: number) => void;
}

export const usePlayback = create<PlaybackState>((set) => ({
  playhead: 0,
  playing: false,
  duration: 0,
  setPlayhead: (t) => set({ playhead: Math.max(0, t) }),
  setPlaying: (p) => set({ playing: p }),
  setDuration: (d) => set({ duration: d }),
}));

// ---------- helpers ----------
export function computeDuration(clips: Clip[]): number {
  return clips.reduce((acc, c) => Math.max(acc, clipEnd(c)), 0);
}

/**
 * Duração do conteúdo que realmente aparece/faz som — a seta vermelha para
 * quando o que dá pra VER e OUVIR acaba (clipe escondido E mudo não segura).
 */
export function computeEffectiveDuration(clips: Clip[], tracks: Track[]): number {
  let end = 0;
  for (const c of clips) {
    const tr = tracks.find((t) => t.id === c.trackId);
    // M-02: áudio não é "visível" e volume 0 não é audível — silêncio no
    // fim não segura playhead/exportação
    const visible = c.kind !== "audio" && !c.videoHidden && !tr?.hidden;
    const audible = !c.muted && !tr?.muted && (c.volume ?? 1) > 0.001 && (c.kind === "video" || c.kind === "audio");
    if (visible || audible) end = Math.max(end, clipEnd(c));
  }
  return end;
}

// ---------- autosave (por edição ativa) ----------
let activeProjectId: string | null = null;

/** Define qual edição da biblioteca recebe o autosave (a home chama ao abrir). */
export function setActiveProject(id: string | null) {
  activeProjectId = id;
  useSaveStatus.getState().reset(); // indicador não herda o "salvo" de outra edição
}

export function getActiveProjectId() {
  return activeProjectId;
}

/** Garante que clipes/textos antigos ganhem os campos novos (v1 → v2). */
function migrate(data: { project: ProjectMeta; tracks: Track[]; clips: Clip[]; media: MediaMeta[] }) {
  const base = defaultTextProps();
  for (const c of data.clips ?? []) {
    if (c.text) {
      c.text = { ...base, ...c.text };
      if (!c.text.highlightColor) c.text.highlightColor = base.highlightColor;
    }
  }
  return data;
}

/** snapshot atual no formato de persistência (autosave e backup usam o mesmo) */
export function currentSnapshot(): projects.ProjectSnapshot {
  const s = useProject.getState();
  return {
    project: s.project,
    tracks: s.tracks,
    clips: s.clips,
    media: s.media.map((m) => ({
      ...m,
      missing: !registry.hasBlob(m.id),
    })),
    folders: s.folders,
    markers: s.markers,
  };
}

/**
 * C-03: salva e devolve o resultado REAL, alimentando o indicador da
 * TopBar. null = sem edição aberta (home), nada a salvar.
 */
export function saveToStorage(): projects.SaveSnapshotResult | null {
  if (!activeProjectId) return null;
  const res = projects.saveProjectSnapshot(activeProjectId, currentSnapshot());
  if (res.ok) useSaveStatus.getState().reportSaved(res.savedAt, res.degraded);
  else useSaveStatus.getState().reportError(res.reason, res.detail);
  return res;
}

export function loadFromStorage(): { project: ProjectMeta; tracks: Track[]; clips: Clip[]; media: MediaMeta[] } | null {
  if (!activeProjectId) return null;
  const snap = projects.loadProject(activeProjectId);
  if (!snap) return null;
  return migrate(snap);
}
