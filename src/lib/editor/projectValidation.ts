// GalaxyCut — validação de snapshot de projeto (Fase 1, A-12).
// Fronteira única pra tudo que entra/sai da persistência: localStorage,
// disco (desktop), backup exportado/importado e loadSnapshot. Antes, cada
// caminho aceitava o JSON como estava e o erro aparecia longe da causa
// (crash/NaN no render). Agora: esquema/versão/tipos conferidos aqui, com
// erro nomeando o campo — e quem chama decide sem corromper o projeto atual.
import type { Clip, Marker, MediaFolder, MediaMeta, ProjectMeta, Track } from "./types";
import { durationFor, MAX_CURVE_POINTS, type SpeedCurvePoint } from "./timeMap";

/** versão do formato de snapshot gravado a partir da Fase 1.
 *  Snapshots antigos (sem o campo) são a "versão 0" e continuam aceitos
 *  se a forma estiver íntegra; versão maior que a conhecida é recusada
 *  (app velho não deve abrir formato novo fingindo que entendeu). */
export const SNAPSHOT_VERSION = 1;

export interface ValidSnapshot {
  version: number;
  project: ProjectMeta;
  tracks: Track[];
  clips: Clip[];
  media: MediaMeta[];
  folders: MediaFolder[];
  markers: Marker[];
}

export type ValidationResult =
  | { ok: true; snapshot: ValidSnapshot }
  | { ok: false; errors: string[] };

const MAX_TRACKS = 256;
const MAX_CLIPS = 10000;
const MAX_MEDIA = 10000;
const CLIP_KINDS = new Set(["video", "image", "audio", "text", "compound"]);
const TRACK_KINDS = new Set(["video", "audio", "text"]);
const MEDIA_KINDS = new Set(["video", "image", "audio"]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
function isNonEmptyStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/**
 * Valida a forma de um snapshot. Não saneia em silêncio: ou está íntegro
 * (devolve o snapshot normalizado só com defaults de campos opcionais
 * ausentes) ou devolve TODOS os problemas encontrados, com caminho.
 */
export function validateProjectSnapshot(raw: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ["snapshot: esperado objeto"] };

  // versão: ausente = legado (0); presente precisa ser inteiro conhecido
  let version = 0;
  if (raw.version !== undefined) {
    if (!isFiniteNum(raw.version) || !Number.isInteger(raw.version) || raw.version < 0) {
      errors.push("version: esperado inteiro >= 0");
    } else if (raw.version > SNAPSHOT_VERSION) {
      errors.push(`version: formato v${raw.version} é mais novo que o suportado (v${SNAPSHOT_VERSION})`);
    } else {
      version = raw.version;
    }
  }

  // projeto
  const p = raw.project;
  if (!isObj(p)) {
    errors.push("project: esperado objeto");
  } else {
    if (typeof p.name !== "string") errors.push("project.name: esperado texto");
    if (!isFiniteNum(p.width) || p.width < 16 || p.width > 8192) errors.push("project.width: esperado número entre 16 e 8192");
    if (!isFiniteNum(p.height) || p.height < 16 || p.height > 8192) errors.push("project.height: esperado número entre 16 e 8192");
    if (!isFiniteNum(p.fps) || p.fps < 1 || p.fps > 240) errors.push("project.fps: esperado número entre 1 e 240");
  }

  // faixas
  const trackIds = new Set<string>();
  if (!Array.isArray(raw.tracks)) {
    errors.push("tracks: esperado lista");
  } else {
    if (raw.tracks.length > MAX_TRACKS) errors.push(`tracks: mais de ${MAX_TRACKS} faixas`);
    raw.tracks.forEach((tk, i) => {
      if (!isObj(tk)) return errors.push(`tracks[${i}]: esperado objeto`);
      if (!isNonEmptyStr(tk.id)) errors.push(`tracks[${i}].id: esperado texto`);
      else if (trackIds.has(tk.id)) errors.push(`tracks[${i}].id: duplicado (${tk.id})`);
      else trackIds.add(tk.id);
      if (!TRACK_KINDS.has(tk.kind as string)) errors.push(`tracks[${i}].kind: esperado video|audio|text`);
      if (typeof tk.name !== "string") errors.push(`tracks[${i}].name: esperado texto`);
      if (tk.muted !== undefined && typeof tk.muted !== "boolean") errors.push(`tracks[${i}].muted: esperado booleano`);
      if (tk.hidden !== undefined && typeof tk.hidden !== "boolean") errors.push(`tracks[${i}].hidden: esperado booleano`);
    });
  }

  // mídias (metadados; o arquivo em si vive no IndexedDB/disco)
  const mediaIds = new Set<string>();
  if (!Array.isArray(raw.media)) {
    errors.push("media: esperado lista");
  } else {
    if (raw.media.length > MAX_MEDIA) errors.push(`media: mais de ${MAX_MEDIA} mídias`);
    raw.media.forEach((m, i) => {
      if (!isObj(m)) return errors.push(`media[${i}]: esperado objeto`);
      if (!isNonEmptyStr(m.id)) errors.push(`media[${i}].id: esperado texto`);
      else if (mediaIds.has(m.id)) errors.push(`media[${i}].id: duplicado (${m.id})`);
      else mediaIds.add(m.id);
      if (typeof m.name !== "string") errors.push(`media[${i}].name: esperado texto`);
      if (!MEDIA_KINDS.has(m.kind as string)) errors.push(`media[${i}].kind: esperado video|image|audio`);
      if (!isFiniteNum(m.duration) || m.duration < 0) errors.push(`media[${i}].duration: esperado número >= 0`);
      if (!isFiniteNum(m.width) || m.width < 0) errors.push(`media[${i}].width: esperado número >= 0`);
      if (!isFiniteNum(m.height) || m.height < 0) errors.push(`media[${i}].height: esperado número >= 0`);
      if (m.peaks !== undefined && (!Array.isArray(m.peaks) || m.peaks.some((x) => !isFiniteNum(x))))
        errors.push(`media[${i}].peaks: esperado lista de números`);
      if (m.thumbnail !== undefined && typeof m.thumbnail !== "string") errors.push(`media[${i}].thumbnail: esperado texto`);
      if (m.missing !== undefined && typeof m.missing !== "boolean") errors.push(`media[${i}].missing: esperado booleano`);
    });
  }

  // clipes
  if (!Array.isArray(raw.clips)) {
    errors.push("clips: esperado lista");
  } else {
    if (raw.clips.length > MAX_CLIPS) errors.push(`clips: mais de ${MAX_CLIPS} clipes`);
    const clipIds = new Set<string>();
    raw.clips.forEach((c, i) => {
      if (!isObj(c)) return errors.push(`clips[${i}]: esperado objeto`);
      if (!isNonEmptyStr(c.id)) errors.push(`clips[${i}].id: esperado texto`);
      else if (clipIds.has(c.id)) errors.push(`clips[${i}].id: duplicado (${c.id})`);
      else clipIds.add(c.id);
      if (!CLIP_KINDS.has(c.kind as string)) errors.push(`clips[${i}].kind: esperado video|image|audio|text|compound`);
      if (!isNonEmptyStr(c.trackId)) errors.push(`clips[${i}].trackId: esperado texto`);
      else if (trackIds.size && !trackIds.has(c.trackId)) errors.push(`clips[${i}].trackId: faixa desconhecida (${c.trackId})`);
      if (!isFiniteNum(c.start) || c.start < 0) errors.push(`clips[${i}].start: esperado número >= 0`);
      if (!isFiniteNum(c.duration) || c.duration <= 0) errors.push(`clips[${i}].duration: esperado número > 0`);
      if (c.inPoint !== undefined && (!isFiniteNum(c.inPoint) || c.inPoint < 0)) errors.push(`clips[${i}].inPoint: esperado número >= 0`);
      if (c.outPoint !== undefined && (!isFiniteNum(c.outPoint) || c.outPoint < 0)) errors.push(`clips[${i}].outPoint: esperado número >= 0`);
      if (
        isFiniteNum(c.inPoint) && isFiniteNum(c.outPoint) && c.outPoint > 0 && c.outPoint < c.inPoint
      )
        errors.push(`clips[${i}].outPoint: menor que inPoint`);
      // clipe de mídia apontando pra metadado que não existe = órfão (C-04):
      // recusa aqui em vez de desenhar placeholder silencioso depois.
      if (c.kind !== "text" && c.mediaId !== undefined) {
        if (!isNonEmptyStr(c.mediaId)) errors.push(`clips[${i}].mediaId: esperado texto`);
        else if (mediaIds.size && !mediaIds.has(c.mediaId)) errors.push(`clips[${i}].mediaId: mídia desconhecida (${c.mediaId})`);
        else if (!mediaIds.size) errors.push(`clips[${i}].mediaId: mídia desconhecida (${c.mediaId})`);
      }
      // campos numéricos opcionais: se vieram, precisam ser números de verdade
      for (const f of ["x", "y", "scale", "rotation", "opacity", "speed", "fadeIn", "fadeOut", "volume"] as const) {
        if (c[f] !== undefined && !isFiniteNum(c[f])) errors.push(`clips[${i}].${f}: esperado número`);
      }
      // Fase 1: curva de velocidade / reverso / freeze (SNAPSHOT_VERSION
      // segue 1 — campos opcionais novos não quebram snapshot antigo).
      // Combinações que o mapa de tempo não sabe tocar são recusadas
      // AQUI, com o campo nomeado, em vez de quebrar no render/export.
      if (c.reversed !== undefined && typeof c.reversed !== "boolean")
        errors.push(`clips[${i}].reversed: esperado booleano`);
      const speed = isFiniteNum(c.speed) ? c.speed : undefined;
      const isFreeze = speed === 0;
      if (speed !== undefined && speed < 0)
        errors.push(`clips[${i}].speed: esperado número >= 0 (0 = freeze frame)`);
      else if (speed !== undefined && speed > 0 && (speed < 0.05 || speed > 16))
        errors.push(`clips[${i}].speed: velocidade absurda (esperado entre 0.05 e 16, ou 0 = freeze)`);
      if (isFreeze) {
        // freeze = quadro parado: in===out, sem curva, sem reverso
        if (!isFiniteNum(c.inPoint) || !isFiniteNum(c.outPoint) || c.inPoint !== c.outPoint)
          errors.push(`clips[${i}].speed: freeze (speed 0) exige inPoint === outPoint`);
        if (c.speedCurve !== undefined)
          errors.push(`clips[${i}].speedCurve: freeze não pode ter curva de velocidade`);
        if (c.reversed)
          errors.push(`clips[${i}].reversed: freeze não pode ser reverso`);
      }
      if (c.speedCurve !== undefined) {
        if (!Array.isArray(c.speedCurve)) {
          errors.push(`clips[${i}].speedCurve: esperado lista de pontos`);
        } else if (c.speedCurve.length < 2) {
          errors.push(`clips[${i}].speedCurve: esperado pelo menos 2 pontos`);
        } else if (c.speedCurve.length > MAX_CURVE_POINTS) {
          errors.push(`clips[${i}].speedCurve: mais de ${MAX_CURVE_POINTS} pontos`);
        } else {
          let prevU = -Infinity;
          let curveOk = true;
          c.speedCurve.forEach((pt, j) => {
            if (!isObj(pt)) { curveOk = false; return errors.push(`clips[${i}].speedCurve[${j}]: esperado objeto`); }
            if (!isFiniteNum(pt.u) || pt.u < 0 || pt.u > 1) {
              curveOk = false;
              errors.push(`clips[${i}].speedCurve[${j}].u: esperado número entre 0 e 1`);
            } else if (pt.u <= prevU) {
              curveOk = false;
              errors.push(`clips[${i}].speedCurve[${j}].u: esperado crescente`);
            } else prevU = pt.u;
            if (!isFiniteNum(pt.speed) || pt.speed < 0.1 || pt.speed > 8) {
              curveOk = false;
              errors.push(`clips[${i}].speedCurve[${j}].speed: esperado número entre 0.1 e 8`);
            }
            if (pt.easing !== undefined && pt.easing !== "linear" && pt.easing !== "easeInOut") {
              curveOk = false;
              errors.push(`clips[${i}].speedCurve[${j}].easing: esperado linear|easeInOut`);
            }
          });
          // duração tem que ser a integral da curva (tolerância: o maior
          // entre 50ms e 3% — cobre amostragem de split/trim; além disso
          // o mapa dessincroniza de preview/export e é dado corrompido)
          if (
            curveOk && !isFreeze && isFiniteNum(c.duration) &&
            isFiniteNum(c.inPoint) && isFiniteNum(c.outPoint) && c.outPoint > c.inPoint
          ) {
            const natural = durationFor({
              inPoint: c.inPoint,
              outPoint: c.outPoint,
              duration: c.duration,
              speed: speed && speed > 0 ? speed : 1,
              speedCurve: c.speedCurve as SpeedCurvePoint[],
            });
            if (Math.abs(c.duration - natural) > Math.max(0.05, natural * 0.03))
              errors.push(
                `clips[${i}].duration: ${c.duration}s incompatível com a curva (natural ${natural.toFixed(3)}s)`
              );
          }
        }
      }
      // Fase 2: chroma/máscara forjados são recusados com campo nomeado
      if (c.chromaKey !== undefined) {
        if (!isObj(c.chromaKey)) errors.push(`clips[${i}].chromaKey: esperado objeto`);
        else {
          if (typeof c.chromaKey.enabled !== "boolean") errors.push(`clips[${i}].chromaKey.enabled: esperado booleano`);
          if (typeof c.chromaKey.color !== "string" || !/^#[0-9a-f]{6}$/i.test(c.chromaKey.color)) errors.push(`clips[${i}].chromaKey.color: esperado #rrggbb`);
          for (const f of ["tolerance", "smoothness", "spill"] as const)
            if (!isFiniteNum(c.chromaKey[f]) || (c.chromaKey[f] as number) < 0 || (c.chromaKey[f] as number) > 1)
              errors.push(`clips[${i}].chromaKey.${f}: esperado número entre 0 e 1`);
        }
      }
      if (c.mask !== undefined) {
        if (!isObj(c.mask)) errors.push(`clips[${i}].mask: esperado objeto`);
        else {
          if (!["none","circle","rounded","diamond","triangle"].includes(c.mask.shape as string)) errors.push(`clips[${i}].mask.shape: forma desconhecida`);
          for (const f of ["x","y","width","height","rotation","feather"] as const)
            if (!isFiniteNum(c.mask[f])) errors.push(`clips[${i}].mask.${f}: esperado número`);
          if (isFiniteNum(c.mask.feather) && ((c.mask.feather as number) < 0 || (c.mask.feather as number) > 0.5)) errors.push(`clips[${i}].mask.feather: esperado entre 0 e 0.5`);
        }
      }
      if (c.colorGrade !== undefined) {
        if (!isObj(c.colorGrade)) errors.push(`clips[${i}].colorGrade: esperado objeto`);
        else {
          for (const f of ["temperature","tint","vibrance"] as const)
            if (c.colorGrade[f] !== undefined && (!isFiniteNum(c.colorGrade[f]) || Math.abs(c.colorGrade[f] as number) > 100))
              errors.push(`clips[${i}].colorGrade.${f}: esperado entre -100 e 100`);
          if (c.colorGrade.exposure !== undefined && (!isFiniteNum(c.colorGrade.exposure) || Math.abs(c.colorGrade.exposure as number) > 2))
            errors.push(`clips[${i}].colorGrade.exposure: esperado entre -2 e 2`);
          const lut = c.colorGrade.lut as { size?: unknown; data?: unknown } | undefined;
          if (lut !== undefined && (!isObj(lut) || !isFiniteNum(lut.size) || (lut.size as number) < 2 || (lut.size as number) > 17 || !Array.isArray(lut.data) || lut.data.length !== (lut.size as number) ** 3 * 3))
            errors.push(`clips[${i}].colorGrade.lut: LUT inválida (tamanho/dados)`);
        }
      }
      if (c.stabilize !== undefined) {
        if (!isObj(c.stabilize) || !Array.isArray(c.stabilize.points) || c.stabilize.points.length > 36000)
          errors.push(`clips[${i}].stabilize: esperado {points[<=36000], strength, zoom}`);
        else if (!isFiniteNum(c.stabilize.strength) || !isFiniteNum(c.stabilize.zoom))
          errors.push(`clips[${i}].stabilize.strength/zoom: esperado número`);
      }
      if (c.text !== undefined && !isObj(c.text)) errors.push(`clips[${i}].text: esperado objeto`);
      if (c.keyframes !== undefined && !Array.isArray(c.keyframes)) errors.push(`clips[${i}].keyframes: esperado lista`);
      if (c.effects !== undefined && !Array.isArray(c.effects)) errors.push(`clips[${i}].effects: esperado lista`);
      if (c.kind === "compound") {
        if (!Array.isArray(c.children) || !c.children.length || c.children.length > 1000)
          errors.push(`clips[${i}].children: compound exige filhos (1..1000)`);
        else if ((c.children as unknown[]).some((ch) => !isObj(ch) || ch.kind === "compound" || !CLIP_KINDS.has(ch.kind as string)))
          errors.push(`clips[${i}].children: filho inválido ou compound aninhado`);
      }
    });
  }

  // marcadores (opcional, Fase 5)
  if (raw.markers !== undefined) {
    if (!Array.isArray(raw.markers) || raw.markers.length > 1000) errors.push("markers: esperado lista (<=1000)");
    else raw.markers.forEach((m, i) => {
      if (!isObj(m) || !isNonEmptyStr(m.id) || !isFiniteNum(m.time) || (m.time as number) < 0)
        errors.push(`markers[${i}]: esperado {id, time>=0}`);
    });
  }

  // pastas (opcional)
  if (raw.folders !== undefined) {
    if (!Array.isArray(raw.folders)) errors.push("folders: esperado lista");
    else
      raw.folders.forEach((f, i) => {
        if (!isObj(f) || !isNonEmptyStr(f.id) || typeof f.name !== "string")
          errors.push(`folders[${i}]: esperado {id, name}`);
      });
  }

  if (errors.length) return { ok: false, errors };
  const snap = raw as unknown as ValidSnapshot;
  return {
    ok: true,
    snapshot: {
      version,
      project: snap.project,
      tracks: snap.tracks.map((tk) => ({ ...tk, muted: tk.muted ?? false, hidden: tk.hidden ?? false })),
      clips: snap.clips,
      media: snap.media,
      folders: snap.folders ?? [],
      markers: snap.markers ?? [],
    },
  };
}

// ---------- backup exportável (caminho de recuperação do C-03) ----------

export interface ProjectBackup {
  app: "galaxycut";
  kind: "project-backup";
  version: number;
  exportedAt: number;
  /** os ARQUIVOS de mídia não vão no backup (só estrutura/clipes/metadados);
   *  eles continuam no IndexedDB/disco e são revinculados pelo id. */
  snapshot: ValidSnapshot;
}

export function buildProjectBackup(snap: {
  project: ProjectMeta;
  tracks: Track[];
  clips: Clip[];
  media: MediaMeta[];
  folders?: MediaFolder[];
  markers?: Marker[];
}): ProjectBackup {
  return {
    app: "galaxycut",
    kind: "project-backup",
    version: SNAPSHOT_VERSION,
    exportedAt: Date.now(),
    snapshot: {
      version: SNAPSHOT_VERSION,
      project: snap.project,
      tracks: snap.tracks,
      clips: snap.clips,
      // peaks/miniatura são regeneráveis e pesam — fora do backup
      media: snap.media.map((m) => ({ ...m, peaks: undefined, thumbnail: undefined })),
      folders: snap.folders ?? [],
      markers: snap.markers ?? [],
    },
  };
}

export type BackupParseResult =
  | { ok: true; snapshot: ValidSnapshot }
  | { ok: false; errors: string[] };

/** Lê um backup exportado (ou um snapshot cru) validando antes de entregar. */
export function parseProjectBackup(text: string): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["arquivo: não é JSON válido"] };
  }
  if (isObj(raw) && raw.kind === "project-backup") {
    if (raw.app !== "galaxycut") return { ok: false, errors: ["app: backup de outro aplicativo"] };
    if (isFiniteNum(raw.version) && raw.version > SNAPSHOT_VERSION)
      return { ok: false, errors: [`version: backup v${raw.version} é mais novo que o suportado (v${SNAPSHOT_VERSION})`] };
    return validateProjectSnapshot(raw.snapshot);
  }
  // snapshot cru (ex.: projeto.json do disco) também passa pela mesma porta
  return validateProjectSnapshot(raw);
}
