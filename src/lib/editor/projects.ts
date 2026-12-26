// GalaxyCut — biblioteca de edições (multi-projeto) no localStorage.
// Cada edição guarda o snapshot completo (projeto/faixas/clipes/mídias);
// os ARQUIVOS em si continuam no IndexedDB (mediaDB), sobrevivem ao F5.
"use client";

import { Clip, Marker, MediaFolder, MediaMeta, ProjectMeta, Track, uid } from "./types";
import { registry } from "./media";
import { SNAPSHOT_VERSION, buildProjectBackup, validateProjectSnapshot } from "./projectValidation";

export interface ProjectCard {
  id: string;
  name: string;
  createdAt: number;
  savedAt: number;
  duration: number;
  clipCount: number;
  thumb?: string; // miniatura da primeira mídia visual
}

export interface ProjectSnapshot {
  /** formato do snapshot (ausente = legado pré-Fase 1) */
  version?: number;
  project: ProjectMeta;
  tracks: Track[];
  clips: Clip[];
  media: MediaMeta[];
  folders?: MediaFolder[];
  markers?: Marker[];
}

/** Resultado REAL de uma gravação (C-03): quem chama nunca presume sucesso. */
export type SaveSnapshotResult =
  | { ok: true; savedAt: number; degraded: boolean; indexStale: boolean }
  | { ok: false; reason: "quota" | "invalid" | "error"; detail?: string };

export type LoadProjectResult =
  | { ok: true; snapshot: ProjectSnapshot }
  | { ok: false; reason: "missing" | "invalid" | "corrupt"; detail?: string };

function isQuotaError(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || /quota/i.test(e.message))
  );
}

const IDX_KEY = "galaxycut_projects_v1";
const OLD_KEY = "galaxiacut_project_v1"; // autosave da v5 (um projeto só)
const pkey = (id: string) => `galaxycut_project_${id}`;

function readIdx(): ProjectCard[] {
  try {
    const raw = localStorage.getItem(IDX_KEY);
    const list = raw ? (JSON.parse(raw) as ProjectCard[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeIdx(list: ProjectCard[]): boolean {
  try {
    localStorage.setItem(IDX_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // quem chamou decide como avisar (nunca fingir que gravou)
  }
}

/** Migra o autosave antigo (um projeto só) pra biblioteca de edições. */
function migrateOld(): ProjectCard[] {
  try {
    const raw = localStorage.getItem(OLD_KEY);
    if (!raw) return [];
    const data = JSON.parse(raw) as { project?: ProjectMeta; tracks?: Track[]; clips?: Clip[]; media?: MediaMeta[] };
    if (!data?.project || (!data.clips?.length && !data.media?.length)) return [];
    // A-12: autosave antigo quebrado não vira edição quebrada — fica onde
    // está (sem apagar) pra recuperação manual, em vez de entrar na biblioteca.
    if (!validateProjectSnapshot({ ...data, tracks: data.tracks ?? [], clips: data.clips ?? [], media: data.media ?? [] }).ok)
      return [];
    const id = uid();
    const card: ProjectCard = {
      id,
      name: data.project.name || "Minha edição",
      createdAt: Date.now(),
      savedAt: Date.now(),
      duration: (data.clips ?? []).reduce((acc, c) => Math.max(acc, c.start + c.duration), 0),
      clipCount: data.clips?.length ?? 0,
      thumb: (data.media ?? []).find((m) => m.thumbnail)?.thumbnail,
    };
    localStorage.setItem(
      pkey(id),
      JSON.stringify({ project: data.project, tracks: data.tracks ?? [], clips: data.clips ?? [], media: data.media ?? [] })
    );
    writeIdx([card]);
    localStorage.removeItem(OLD_KEY);
    return [card];
  } catch {
    return [];
  }
}

export function listProjects(): ProjectCard[] {
  const list = readIdx();
  if (!list.length) return migrateOld();
  return [...list].sort((a, b) => b.savedAt - a.savedAt);
}

export function createProject(name?: string, fmt?: { w: number; h: number }): ProjectCard {
  const siblings = readIdx().length + 1;
  const card: ProjectCard = {
    id: uid(),
    name: name?.trim() || `Edição ${siblings}`,
    createdAt: Date.now(),
    savedAt: Date.now(),
    duration: 0,
    clipCount: 0,
  };
  // snapshot vazio já nasce salvo (com o formato escolhido na criação).
  // C-03: se nem isso couber, NÃO entra cartão fantasma no índice — abrir
  // essa edição falharia depois sem explicação.
  const res = saveProjectSnapshot(card.id, {
    project: { name: card.name, width: fmt?.w ?? 1080, height: fmt?.h ?? 1920, fps: 30 },
    tracks: defaultTracks(),
    clips: [],
    media: [],
    folders: [],
  });
  if (res.ok) card.savedAt = res.savedAt;
  return card;
}

/** insere/atualiza o cartão do índice SEM mexer no snapshot (recuperação do disco) */
export function upsertCard(card: ProjectCard) {
  const list = readIdx();
  const i = list.findIndex((c) => c.id === card.id);
  if (i >= 0) list[i] = { ...list[i], ...card };
  else list.push(card);
  writeIdx(list);
}

/** quando a edição foi salva pela última vez (do índice local) */
export function getSavedAt(id: string): number | null {
  return readIdx().find((c) => c.id === id)?.savedAt ?? null;
}

function defaultTracks(): Track[] {
  return [
    { id: "T-texto", kind: "text", name: "Texto / Legendas", muted: false, hidden: false },
    { id: "V3", kind: "video", name: "Vídeo 3 (Sobreposição / Imagens)", muted: false, hidden: false },
    { id: "V2", kind: "video", name: "Vídeo 2 (Vídeo Principal)", muted: false, hidden: false },
    { id: "V1", kind: "video", name: "Vídeo 1 (Fundo / Base)", muted: false, hidden: false },
    { id: "A3", kind: "audio", name: "Áudio 3 (Efeitos sonoros)", muted: false, hidden: false },
    { id: "A2", kind: "audio", name: "Áudio 2 (Música / Trilha)", muted: false, hidden: false },
    { id: "A1", kind: "audio", name: "Áudio 1 (Voz / Principal)", muted: false, hidden: false },
  ];
}

/**
 * Salva o snapshot da edição ativa + atualiza o cartão do índice.
 * C-03: devolve o resultado REAL. Em cota cheia, tenta de novo sem os
 * previews regeneráveis (peaks/miniaturas — o que mais pesa no snapshot);
 * se nem assim couber, o snapshot bom anterior e o índice ficam intactos
 * (nada de "salvo" mentiroso) e quem chamou avisa + oferece exportar.
 * A-12: snapshot inválido nem é gravado.
 */
export function saveProjectSnapshot(id: string, snap: ProjectSnapshot): SaveSnapshotResult {
  const valid = validateProjectSnapshot(snap);
  if (!valid.ok) return { ok: false, reason: "invalid", detail: valid.errors.slice(0, 3).join("; ") };
  const full: ProjectSnapshot = { ...snap, version: SNAPSHOT_VERSION, folders: snap.folders ?? [] };

  const write = (data: ProjectSnapshot): { ok: true } | { ok: false; quota: boolean; detail: string } => {
    try {
      localStorage.setItem(pkey(id), JSON.stringify(data));
      return { ok: true };
    } catch (e) {
      return { ok: false, quota: isQuotaError(e), detail: e instanceof Error ? e.message : String(e) };
    }
  };

  let degraded = false;
  let attempt = write(full);
  if (!attempt.ok && attempt.quota) {
    // recuperação: peaks (900 números/mídia) e miniaturas dataURL são
    // regeneráveis a partir do arquivo — fora eles, o projeto em si cabe.
    const slim: ProjectSnapshot = {
      ...full,
      media: full.media.map((m) => ({ ...m, peaks: undefined, thumbnail: undefined })),
    };
    attempt = write(slim);
    degraded = attempt.ok;
  }
  if (!attempt.ok) {
    return { ok: false, reason: attempt.quota ? "quota" : "error", detail: attempt.detail };
  }

  const savedAt = Date.now();
  const list = readIdx();
  const i = list.findIndex((c) => c.id === id);
  const card: ProjectCard = {
    id,
    name: snap.project.name,
    createdAt: i >= 0 ? list[i].createdAt : savedAt,
    savedAt,
    duration: snap.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0),
    clipCount: snap.clips.length,
    thumb: degraded ? list[i]?.thumb : snap.media.find((m) => m.thumbnail)?.thumbnail,
  };
  if (i >= 0) list[i] = card;
  else list.push(card);
  // snapshot gravou; se o índice não couber, o projeto está salvo mas o
  // cartão fica velho — resultado honesto, não falha do salvamento.
  const indexStale = !writeIdx(list);
  return { ok: true, savedAt, degraded, indexStale };
}

/** Lê e VALIDA o snapshot (A-12): inválido/corrompido não entra no editor. */
export function loadProjectResult(id: string): LoadProjectResult {
  let raw: string | null;
  try {
    raw = localStorage.getItem(pkey(id));
  } catch (e) {
    return { ok: false, reason: "corrupt", detail: e instanceof Error ? e.message : String(e) };
  }
  if (!raw) return { ok: false, reason: "missing" };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "corrupt", detail: "JSON inválido" };
  }
  const valid = validateProjectSnapshot(data);
  if (!valid.ok) return { ok: false, reason: "invalid", detail: valid.errors.slice(0, 3).join("; ") };
  return { ok: true, snapshot: valid.snapshot };
}

export function loadProject(id: string): ProjectSnapshot | null {
  const res = loadProjectResult(id);
  return res.ok ? res.snapshot : null;
}

export function renameProject(id: string, name: string) {
  const list = readIdx();
  const i = list.findIndex((c) => c.id === id);
  if (i < 0) return;
  const clean = name.trim().slice(0, 60) || list[i].name;
  list[i] = { ...list[i], name: clean, savedAt: Date.now() };
  writeIdx(list);
  const snap = loadProject(id);
  if (snap) saveProjectSnapshot(id, { ...snap, project: { ...snap.project, name: clean } });
}

/** Duplica a edição (mídias compartilham os mesmos arquivos do IndexedDB). */
export function duplicateProject(id: string): ProjectCard | null {
  const snap = loadProject(id);
  const src = readIdx().find((c) => c.id === id);
  if (!snap) return null;
  const copy: ProjectCard = {
    id: uid(),
    name: `${src?.name ?? "Edição"} (cópia)`.slice(0, 60),
    createdAt: Date.now(),
    savedAt: Date.now(),
    duration: src?.duration ?? 0,
    clipCount: src?.clipCount ?? 0,
    thumb: src?.thumb,
  };
  const res = saveProjectSnapshot(copy.id, { ...snap, project: { ...snap.project, name: copy.name } });
  if (!res.ok) return null; // cota cheia: sem cópia fantasma na biblioteca
  copy.savedAt = res.savedAt;
  return copy;
}

/** Apaga a edição e libera os arquivos que NENHUMA outra edição usa. */
export function deleteProject(id: string) {
  const snap = loadProject(id);
  const others = readIdx().filter((c) => c.id !== id);
  const usedElsewhere = new Set<string>();
  for (const o of others) {
    const s = loadProject(o.id);
    for (const m of s?.media ?? []) usedElsewhere.add(m.id);
  }
  if (snap) {
    for (const m of snap.media) {
      // C-04: arquivo retido pro Ctrl+Z da edição aberta não some por aqui
      if (!usedElsewhere.has(m.id) && !registry.isRetained(m.id)) registry.drop(m.id);
    }
  }
  localStorage.removeItem(pkey(id));
  writeIdx(others);
}

/** Apaga TODAS as edições (com os arquivos). */
export function deleteAllProjects() {
  for (const c of readIdx()) {
    const snap = loadProject(c.id);
    if (snap) for (const m of snap.media) registry.drop(m.id);
    localStorage.removeItem(pkey(c.id));
  }
  writeIdx([]);
}

/**
 * C-03, caminho de recuperação: baixa uma cópia do projeto (.json) quando
 * o navegador não tem cota pra salvar. Estrutura/clipes/metadados vão no
 * arquivo; os arquivos de mídia continuam no IndexedDB/disco e são
 * revinculados pelo id ao importar de volta (TopBar → importar backup).
 */
export function downloadProjectBackup(snap: ProjectSnapshot) {
  const backup = buildProjectBackup(snap);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safe = (snap.project.name || "projeto").replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "projeto";
  a.href = url;
  a.download = `${safe}.galaxycut.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
