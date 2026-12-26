// GalaxyCut — compartilhar edição por link autocontido (ver brain/decisions/ADR-001).
// O projeto inteiro (estrutura, clipes, textos, efeitos — SEM os arquivos de
// mídia) é comprimido com gzip e codificado em base64url no fragmento #s=… do
// link. O fragmento nunca é enviado a servidor nenhum: privacidade por construção.
"use client";

import type { Clip, MediaFolder, MediaMeta, ProjectMeta, Track } from "./types";
import { normalizeMask, uid } from "./types";
import { normalizeChroma } from "./chromaKey";
import { sortedCurve } from "./timeMap";

export type ShareLevel = "view" | "edit" | "copy";

export interface SharePayload {
  v: 1;
  lvl: ShareLevel;
  name: string;
  made: number;
  app: string;
  project: ProjectMeta;
  tracks: Track[];
  clips: Clip[];
  folders: MediaFolder[];
  media: MediaMeta[];
  /** v9.2 — ID estável do link: gerado UMA vez por quem compartilhou. Reabrir
   *  o link (ou um link ATUALIZADO devolvido por quem editou) atualiza a MESMA
   *  edição local em vez de criar cópias infinitas. */
  sid?: string;
  /** v9.2 — ID do projeto ORIGINAL na máquina de quem compartilhou. Quando um
   *  link de retorno chega de volta pro autor, o app dele reconhece o oid e
   *  atualiza a edição local dele em vez de duplicar. */
  oid?: string;
}

/** tamanho máximo do link codificado — acima disso o link é inviável de colar */
export const MAX_ENCODED_CHARS = 2_500_000;
/** defesa contra link forjado gigante: teto do payload DESCOMPRIMIDO,
 *  aplicado DURANTE a descompressão (stream) — nunca depois de materializar */
export const MAX_DECOMPRESSED_BYTES = 20_000_000;
/** razão máxima descomprimido/comprimido: JSON de edição de verdade fica
 *  muito abaixo disso; acima é bomba de descompressão (link de KB → GB) */
export const MAX_COMPRESSION_RATIO = 100;
/** abaixo disso a razão não é cobrada (payload pequeno e repetitivo é normal) */
const RATIO_FLOOR_BYTES = 64_000;
/** prazo pra descomprimir: link legítimo leva milissegundos */
const DECOMPRESS_TIMEOUT_MS = 5_000;
/** limites de sanidade do conteúdo (idem) */
const MAX_CLIPS = 2000;
const MAX_TRACKS = 64;
const MAX_MEDIA = 2000;
const MAX_FOLDERS = 512;

/** limites da leitura do link (injetáveis só pra teste, com payload pequeno) */
export interface ShareParseLimits {
  maxDecompressedBytes?: number;
  maxCompressionRatio?: number;
  timeoutMs?: number;
}

/** metadados de UI de cada nível (nome/descrição vêm do i18n) */
export const SHARE_LEVEL_INFO: { id: ShareLevel; nameKey: string; descKey: string }[] = [
  { id: "view", nameKey: "share.lvlView", descKey: "share.lvlViewDesc" },
  { id: "edit", nameKey: "share.lvlEdit", descKey: "share.lvlEditDesc" },
  { id: "copy", nameKey: "share.lvlCopy", descKey: "share.lvlCopyDesc" },
];

export function shareLevelInfo(lvl: ShareLevel) {
  return SHARE_LEVEL_INFO.find((l) => l.id === lvl) ?? SHARE_LEVEL_INFO[0];
}

export function isShareCodecSupported(): boolean {
  return (
    typeof CompressionStream !== "undefined" &&
    typeof DecompressionStream !== "undefined" &&
    typeof Response === "function" &&
    typeof btoa === "function"
  );
}

// ---------- codec (gzip + base64url) ----------

async function gzipText(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Descomprime com teto de tamanho, razão e prazo DURANTE o stream.
 * Antes era `new Response(stream).text()` sem limite: o teto só era checado
 * depois de expandir tudo — um link de ~2,5 MB podia virar GBs e travar a
 * aba (pior no PC fraco). Aqui a leitura para no primeiro chunk que estoura
 * qualquer limite, com erro claro (share/too-big | share/bomb | share/timeout).
 */
async function gunzipToText(bytes: Uint8Array<ArrayBuffer>, limits?: ShareParseLimits): Promise<string> {
  const maxBytes = limits?.maxDecompressedBytes ?? MAX_DECOMPRESSED_BYTES;
  const maxRatio = limits?.maxCompressionRatio ?? MAX_COMPRESSION_RATIO;
  const deadline = Date.now() + (limits?.timeoutMs ?? DECOMPRESS_TIMEOUT_MS);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (Date.now() >= deadline) throw new Error("share/timeout");
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > RATIO_FLOOR_BYTES && total > bytes.length * maxRatio) throw new Error("share/bomb");
      if (total > maxBytes) throw new Error("share/too-big");
      chunks.push(value);
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  // base64 → base64url (seguro pra URL, sem padding)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("share/bad-charset");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- geração do link ----------

function baseUrl(): string {
  if (typeof location === "undefined") return "https://galaxycut.vercel.app/";
  // no app de desktop (servidor local do Electron) o link aponta pro site público
  if (location.hostname === "127.0.0.1" && location.port === "39871") {
    return "https://galaxycut.vercel.app/";
  }
  return `${location.origin}${location.pathname}`;
}

export async function buildShareLink(payload: SharePayload, opts?: { directVideo?: boolean }): Promise<string> {
  const bytes = await gzipText(JSON.stringify(payload));
  const enc = toB64Url(bytes);
  if (enc.length > MAX_ENCODED_CHARS) throw new Error("share/too-big");
  // &w=1: modo vídeo direto — quem abre cai direto no player, sem a tela de
  // apresentação do link (estilo shorts: só o vídeo, tela cheia)
  return `${baseUrl()}#s=${enc}${opts?.directVideo ? "&w=1" : ""}`;
}

// ---------- leitura do link ----------

export function shareFragmentFromLocation(): string | null {
  if (typeof location === "undefined") return null;
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

/** true quando o link pede modo vídeo direto (#s=…&w=1) */
export function shareIsDirectVideo(): boolean {
  if (typeof location === "undefined") return false;
  return /[&?]w=1(?:&|$)/.test(location.hash);
}

export async function parseShareLink(encoded: string, limits?: ShareParseLimits): Promise<SharePayload> {
  if (encoded.length > MAX_ENCODED_CHARS) throw new Error("share/too-big");
  const bytes = fromB64Url(encoded);
  let text: string;
  try {
    text = await gunzipToText(bytes, limits);
  } catch (err) {
    // limites de segurança têm erro próprio e claro; o resto é gzip quebrado
    const msg = err instanceof Error ? err.message : "";
    if (msg === "share/too-big" || msg === "share/bomb" || msg === "share/timeout") throw err;
    throw new Error("share/bad-gzip");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("share/bad-json");
  }
  return validateSharePayload(raw);
}

// ---------- validação (fronteira de confiança) ----------
// O conteúdo do link é 100% controlado por quem o montou: NADA entra no
// estado do app sem passar por aqui — forma, tipos, limites e saneamento.

function clampDim(v: unknown, dflt: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 16 && n <= 8192 ? Math.round(n) : dflt;
}

function clampFps(v: unknown, dflt: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 12 && n <= 120 ? Math.round(n) : dflt;
}

function isPlausibleClip(c: unknown): c is Clip {
  if (typeof c !== "object" || c === null) return false;
  const k = (c as Clip).kind;
  return typeof (c as Clip).id === "string" && (k === "video" || k === "image" || k === "audio" || k === "text");
}

/**
 * stockUrl é baixada automaticamente ao abrir o link (rehydrateMediaWithSources):
 * URL forjada pra rede local/metadata viraria requisição da máquina de quem
 * abriu. Só http/https público fica; o resto é descartado e a mídia vira
 * placeholder honesto (o link continua abrindo). Hostname que resolve pra IP
 * privado via DNS não dá pra pinar no navegador — resíduo conhecido, mitigado
 * pelas proteções de rede privada do próprio navegador.
 */
function isPublicStockUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "metadata" || h === "instance-data") return false;
  if ([".localhost", ".local", ".internal", ".home.arpa"].some((suf) => h.endsWith(suf))) return false;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a >= 224) return false;
    return true;
  }
  if (h.includes(":")) {
    // IPv6 literal: só global unicast passa (2000::/3), fora documentação
    if (h.startsWith("2001:db8:") || h === "2001:db8::") return false;
    const first = parseInt(h.split(":")[0] || "0", 16);
    return (first & 0xe000) === 0x2000;
  }
  return true;
}

function sanitizeMedia(m: MediaMeta): MediaMeta {
  if (typeof m.stockUrl === "string" && isPublicStockUrl(m.stockUrl)) return m;
  const { stockUrl: _descartada, ...rest } = m;
  return rest as MediaMeta;
}

function sanitizeClip(c: Clip): Clip {
  const start = Number.isFinite(c.start) && c.start > 0 ? c.start : 0;
  const duration = Number.isFinite(c.duration) && c.duration > 0 ? Math.min(c.duration, 3600) : 1;
  const out: Clip = { ...c, start, duration, trackId: typeof c.trackId === "string" ? c.trackId : "V1" };
  // Fase 1: curva forjada com milhares de pontos travaria a tabela de
  // tempo de quem abre o link — saneia pro teto (downsample preservando
  // as pontas); curva inválida/curta demais some em vez de quebrar o mapa
  if (out.speedCurve !== undefined) {
    if (Array.isArray(out.speedCurve)) {
      const clean = sortedCurve(out.speedCurve.filter((pt) => pt && typeof pt === "object"));
      out.speedCurve = clean.length >= 2 ? clean : undefined;
    } else {
      out.speedCurve = undefined;
    }
  }
  if (out.reversed !== undefined && typeof out.reversed !== "boolean") out.reversed = undefined;
  // Fase 2: chroma/máscara saneados (normalize clampa; forma inválida some)
  if (out.chromaKey !== undefined) out.chromaKey = typeof out.chromaKey === "object" && out.chromaKey ? normalizeChroma(out.chromaKey) : undefined;
  if (out.colorGrade?.lut && (out.colorGrade.lut.size > 17 || !Array.isArray(out.colorGrade.lut.data) || out.colorGrade.lut.data.length !== out.colorGrade.lut.size ** 3 * 3))
    out.colorGrade = { ...out.colorGrade, lut: undefined };
  if (out.stabilize && (!Array.isArray(out.stabilize.points) || out.stabilize.points.length > 36000)) out.stabilize = undefined;
  if (out.mask !== undefined) { const m = typeof out.mask === "object" && out.mask ? normalizeMask(out.mask) : null; out.mask = m && m.shape !== "none" ? m : undefined; }
  return out;
}

export function validateSharePayload(raw: unknown): SharePayload {
  if (typeof raw !== "object" || raw === null) throw new Error("share/bad-shape");
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) throw new Error("share/bad-version");
  if (r.lvl !== "view" && r.lvl !== "edit" && r.lvl !== "copy") throw new Error("share/bad-level");
  if (typeof r.name !== "string" || !r.name.length || r.name.length > 200) throw new Error("share/bad-name");
  const proj = r.project as Partial<ProjectMeta> | undefined;
  if (!proj || typeof proj !== "object") throw new Error("share/bad-project");
  if (!Array.isArray(r.tracks) || !Array.isArray(r.clips) || !Array.isArray(r.media)) throw new Error("share/bad-arrays");
  if (r.clips.length > MAX_CLIPS || r.tracks.length > MAX_TRACKS || r.media.length > MAX_MEDIA) {
    throw new Error("share/too-many");
  }
  if (Array.isArray(r.folders) && r.folders.length > MAX_FOLDERS) {
    throw new Error("share/too-many");
  }

  const tracks = (r.tracks as Track[]).filter((tk) => tk && typeof tk.id === "string");
  const knownTracks = new Set(tracks.map((tk) => tk.id));
  const media = (r.media as MediaMeta[]).filter((m) => typeof m?.id === "string").slice(0, MAX_MEDIA).map(sanitizeMedia);
  const knownMedia = new Set(media.map((m) => m.id));
  // clipe em faixa desconhecida é órfão — a timeline não saberia onde desenhar;
  // clipe apontando pra mídia que não veio no link idem (C-04)
  const clips = (r.clips as Clip[])
    .filter(isPlausibleClip)
    .map(sanitizeClip)
    .filter((c) => knownTracks.has(c.trackId))
    .filter((c) => c.kind === "text" || !c.mediaId || knownMedia.has(c.mediaId));

  return {
    v: 1,
    lvl: r.lvl,
    name: r.name,
    made: typeof r.made === "number" && Number.isFinite(r.made) ? r.made : Date.now(),
    app: typeof r.app === "string" ? r.app.slice(0, 20) : "?",
    sid: typeof r.sid === "string" && /^[a-z0-9]{4,32}$/i.test(r.sid) ? r.sid.slice(0, 32) : undefined,
    oid: typeof r.oid === "string" && /^[a-zA-Z0-9_-]{4,64}$/.test(r.oid) ? r.oid.slice(0, 64) : undefined,
    project: {
      name: typeof proj.name === "string" && proj.name ? proj.name.slice(0, 60) : r.name,
      width: clampDim(proj.width, 1080),
      height: clampDim(proj.height, 1920),
      fps: clampFps(proj.fps, 30),
    },
    tracks,
    clips,
    folders: Array.isArray(r.folders)
      ? (r.folders as MediaFolder[]).filter((f) => typeof f?.id === "string")
      : [],
    media,
  };
}

// ---------- v9.2: IDs estáveis de compartilhamento (round-trip) ----------

const SHARE_IDS_KEY = "galaxycut_share_ids_v1";

export interface ShareIds {
  sid: string;
  oid: string | null;
}

function readShareIds(): Record<string, ShareIds> {
  if (typeof localStorage === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(SHARE_IDS_KEY) ?? "{}") as Record<string, ShareIds>;
  } catch {
    return {};
  }
}

/** IDs de compartilhamento de uma edição local (sid/oid persistidos entre
 *  gerações de link — o round-trip depende deles serem ESTÁVEIS). */
export function getShareIds(projectId: string | null): ShareIds | null {
  if (!projectId) return null;
  return readShareIds()[projectId] ?? null;
}

/** Gera (uma vez) ou recupera os IDs de uma edição. `oid` = o projeto local
 *  original de quem está compartilhando — viaja no link pro round-trip. */
export function ensureShareIds(projectId: string, oid?: string | null): ShareIds {
  const all = readShareIds();
  const existing = all[projectId];
  if (existing) {
    // mantém o oid original mesmo em regenerações (autor reabre o diálogo)
    if (oid && !existing.oid) {
      all[projectId] = { ...existing, oid };
      try {
        localStorage.setItem(SHARE_IDS_KEY, JSON.stringify(all));
      } catch {}
    }
    return all[projectId] ?? existing;
  }
  const ids: ShareIds = { sid: uid().slice(0, 12), oid: oid ?? projectId };
  all[projectId] = ids;
  try {
    localStorage.setItem(SHARE_IDS_KEY, JSON.stringify(all));
  } catch {}
  return ids;
}

/** Grava os IDs vindos de um link importado na cópia local do IMPORTADOR —
 *  assim o link que ELE gerar devolve o mesmo sid/oid (round-trip fecha). */
export function setShareIds(projectId: string, ids: ShareIds) {
  const all = readShareIds();
  all[projectId] = ids;
  try {
    localStorage.setItem(SHARE_IDS_KEY, JSON.stringify(all));
  } catch {}
}
