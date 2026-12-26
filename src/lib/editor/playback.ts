// GalaxyCut — motor de playback (rAF + sincronização de mídia + preview)
// v4: elementos COMPARTILHADOS por mídia (os pedaços do cortar-silêncio tocam
// contínuos, sem N elementos decodificando o mesmo arquivo = fim das travadas),
// a seta para no fim do conteúdo visível/audível e temos medidor de som.
"use client";

import { computeEffectiveDuration, usePlayback, useProject } from "./store";
import { registry } from "./media";
import { audioEngine } from "./audio";
import { drawFrame, MediaStatus } from "./render";
import { flattenClips } from "./compound";
import { Clip, clipEnd, fadeEnvelope, volumeAt, type Track } from "./types";
import { useSettings, type PlayheadMode, type PreviewQuality } from "./settings";
import { toast } from "sonner";
import { t } from "./i18n";
import { nextShuttleRate } from "./shuttle";
import { canLeadClock, isFreezeClip, relAtSource, sourceTimeAt, speedAt } from "./timeMap";

type MediaEl = HTMLVideoElement | HTMLAudioElement | HTMLImageElement;

/** chave do elemento: `${clipKind}:${mediaId}` (+ "#n" quando o mesmo arquivo é usado 2× ao mesmo tempo) */
function elKeyOf(kind: string, mediaId: string, n = 0): string {
  return `${kind}:${mediaId}${n ? `#${n}` : ""}`;
}

/** P-02: teto de elementos de mídia vivos (decodificando) ao mesmo tempo.
 *  Projeto com 50 vídeos não cria 50 decodificadores — só o que está
 *  perto da seta; o resto nasce quando a seta chega perto. */
export const MAX_LIVE_ELEMENTS = 16;

/**
 * P-03: escala do preview. "auto" desce (1 → ½ → ¼) quando o tempo médio
 * de frame passa de ~26ms e sobe de volta com folga (<12ms), com zona
 * morta no meio pra não oscilar. Qualidade fixa manda direto.
 */
export function previewScaleFor(
  quality: PreviewQuality,
  frameMsAvg: number,
  current: number,
  opts?: { playing?: boolean }
): number {
  if (quality === "full") return 1;
  if (quality === "half") return 0.5;
  if (quality === "quarter") return 0.25;
  if (frameMsAvg > 26) return current > 0.5 ? 0.5 : 0.25;
  if (frameMsAvg < 12) {
    const next = current < 0.5 ? 0.5 : 1;
    // perf: NUNCA sobe a escala durante o play — subir realoca o backing
    // store no meio da reprodução (engasgo) e era a fonte da oscilação
    // sobe/desce. A subida acontece pausado, pro quadro parado ficar nítido.
    return opts?.playing && next > current ? current : next;
  }
  return current;
}

class PlaybackEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private elements = new Map<string, MediaEl>();
  private elMeta = new Map<string, { kind: string; mediaId: string }>();
  /** qual elemento cada clipe está usando agora */
  private bindings = new Map<string, string>();
  /** clipes ativos no último sync (quem "possui" cada elemento) */
  private claims = new Map<string, string>(); // elKey -> clipId
  // v9.4.3 perf: estruturas REUSADAS — antes o motor alocava array/Map novos
  // a cada frame (filter/find por clipe = O(n²) com timeline grande).
  private activeScratch: Clip[] = [];
  private syncActiveScratch: Clip[] = [];
  private claimsScratch = new Map<string, string>();
  private clipByIdScratch = new Map<string, Clip>();
  private trackByIdScratch = new Map<string, Track>();
  private lastAttach = new Map<string, MediaEl>();
  private startingPlays = new Set<HTMLMediaElement>();
  // v9.4.2 DISCIPLINA DE SEEK: nunca mais de 1 seek por elemento por janela de
  // cooldown — o v9.4.1 buscava TODO frame quando o drift passava de 0,4s e
  // cada seek de arquivo grande custa centenas de ms (storm = travar tudo)
  private lastSeekAt = new WeakMap<HTMLMediaElement, number>();
  /** v9.4.2 PRIMING: último pré-posicionamento silencioso de cada elemento */
  private lastPrimeAt = new WeakMap<HTMLMediaElement, number>();
  /** seek pausado adiado por cooldown: alvo mais recente + timer por elemento */
  private pausedSeekRetry = new Map<HTMLMediaElement, { t: number; timer: number }>();
  /** v9.4.2: quando o play() de ativação foi dado (carência de ativação do relógio) */
  private activatedAt = new WeakMap<HTMLMediaElement, number>();
  private raf = 0;
  private _dirty = true;
  /** dirty=true religa o loop se ele dormia (pausado e limpo) */
  private get dirty() { return this._dirty; }
  private set dirty(v: boolean) {
    this._dirty = v;
    if (v) this.ensureLoop();
  }
  private loopRunning = false;
  private inLoop = false;
  private unsubscribe: (() => void) | null = null;
  private lastPoolClips: Clip[] | null = null;
  private lastPoolMedia: unknown = null;
  private onVisibility = () => {
    if (typeof document === "undefined") return;
    if (document.hidden) {
      // aba oculta: para o rAF (o navegador já congela, mas sem deixar
      // frame agendado nem loop "vivo" pra retomar em rajada)
      cancelAnimationFrame(this.raf);
      this.loopRunning = false;
    } else {
      this.dirty = true; // voltou: redesenha e religa
    }
  };
  // P-03: tempo médio de frame (EMA) + escala adaptativa atual do preview
  private frameMsAvg = 16;
  private previewScale = 1;
  private lastScaleChangeAt = 0;
  // perf: cap de render no fps do projeto (tela 90/120Hz não redesenha o
  // mesmo quadro de vídeo 3–4×) + intervalo REAL entre renders (EMA) pra
  // adaptativa enxergar custo de GPU/composição, não só o JS síncrono
  private lastRenderAt = 0;
  private nextRenderDueAt = 0; // acumulador de fase do cap (24fps em 90Hz média exata)
  private renderIntervalAvg = 0; // 0 = sem amostra ainda
  // perf: tamanho CSS do canvas cacheado via ResizeObserver (sem ler
  // clientWidth/clientHeight — layout — a cada frame)
  private canvasCssW = 0;
  private canvasCssH = 0;
  private canvasRO: ResizeObserver | null = null;
  private lastEvictAt = 0;
  private disposed = false;
  /** deu play com mídia ainda carregando? segura e toca sozinho quando 100% chegar */
  private pendingPlay = false;

  // v9.4.1 RELÓGIO MONÓTONO: o playhead anda pelo RELÓGIO DE PAREDE (nunca em
  // câmera lenta) e só é re-ancorado suavemente no hardware de áudio (nunca
  // dá "ticks" pra trás). Se a mídia não acompanha, o relógio CONGELA até ela
  // se recuperar (buffering honesto) em vez de pular/seek descontrolado.
  private clockT0 = 0; // performance.now() do último anchor
  private clockStart = 0; // playhead no último anchor
  private stallSince = 0; // performance.now() desde quando a mídia está travada (0 = solta)
  private stallReleased = false; // v9.4.1: válvula da trava atual já abriu (não re-congela)
  /** Fase 3: taxa do shuttle J/K/L (1 = normal, <0 = ré em scrub) */
  private shuttleRate = 1;

  /** ancora o relógio interno num instante T (chamado no play/seek/sync) */
  private anchorClock(t: number, now: number) {
    this.clockT0 = now;
    this.clockStart = t;
  }

  /** v9.4.2: UM seek por elemento por janela de cooldown (padrão 700ms).
   *  Retorna false se acabou de buscar ou está seeking — quem chama segue
   *  em frente (o próximo frame tenta de novo; nunca vira storm). */
  private seekEl(el: HTMLMediaElement, t: number, cooldownMs = 700): boolean {
    if (el.seeking) return false;
    const last = this.lastSeekAt.get(el) ?? -1e9;
    if (performance.now() - last < cooldownMs) return false;
    this.lastSeekAt.set(el, performance.now());
    try {
      el.currentTime = t;
      return true;
    } catch {
      return false;
    }
  }

  /** v9.4.2 PRIMING: pré-posiciona (seek silencioso) o elemento PAUSADO de um
   *  clipe que está pra começar — quando ele ativa, é só dar play (o seek caro
   *  já foi feito fora do caminho quente; sem isso TODA ativação de clipe
   *  congelava a seta e pulava conteúdo). Throttle de 800ms por elemento. */
  private primeEl(el: HTMLMediaElement, t: number): void {
    if (!el.paused || el.seeking) return;
    if (Math.abs(el.currentTime - t) < 0.12) return;
    const last = this.lastPrimeAt.get(el) ?? -1e9;
    if (performance.now() - last < 800) return;
    this.lastPrimeAt.set(el, performance.now());
    try {
      el.currentTime = t;
    } catch {
      /* noop */
    }
  }

  /** Seek com o preview PAUSADO (scrub/edição de curva): mesma disciplina
   *  do play — respeita el.seeking e um cooldown curto, em vez de
   *  currentTime direto a cada pointermove (seek storm = travamento no
   *  celular). Se o cooldown barrar, agenda UMA retentativa com o alvo
   *  mais recente pra posição final nunca se perder. */
  private seekPaused(el: HTMLMediaElement, t: number): void {
    if (this.seekEl(el, t, 90)) return;
    const prev = this.pausedSeekRetry.get(el);
    if (prev) {
      prev.t = t; // só o alvo mais recente importa
      return;
    }
    const entry = { t, timer: 0 };
    entry.timer = window.setTimeout(() => {
      this.pausedSeekRetry.delete(el);
      if (this.disposed || usePlayback.getState().playing) return;
      if (Math.abs(el.currentTime - entry.t) > 0.02) {
        this.seekEl(el, entry.t, 0);
        this.markDirty();
      }
    }, 100);
    this.pausedSeekRetry.set(el, entry);
  }

  /** v9.4: tem um play esperando a mídia terminar de carregar? (indicador UI) */
  isPrepending(): boolean {
    return this.pendingPlay;
  }

  /** v9.4: progresso agregado de preparação da mídia (0..1) — a média do
   *  carregamento dos arquivos que ainda não estão prontos. null = tudo pronto.
   *  v9.4.2: conta só a mídia PERTO da seta (mesma janela do gate do play). */
  prepareProgress(): number | null {
    const clips = flattenClips(useProject.getState().clips);
    const t = usePlayback.getState().playhead;
    let sum = 0;
    let n = 0;
    for (const c of clips) {
      if (c.kind === "text" || c.kind === "image" || !c.mediaId) continue;
      if (c.start > t + 3 || clipEnd(c) <= t) continue; // mesma janela do allMediaReady
      const key = this.bindings.get(c.id) ?? elKeyOf(c.kind, c.mediaId);
      const el = this.elements.get(key);
      if (!el) continue;
      if (el instanceof HTMLMediaElement) {
        if (el.readyState >= 3 && !el.buffered.length) continue;
        const dur = isFinite(el.duration) ? el.duration : 0;
        if (dur > 0 && el.readyState >= 4) continue;
        const p = this.loadProgress(c.id);
        if (p !== null) {
          sum += p;
          n++;
        }
      }
    }
    return n > 0 ? sum / n : null;
  }
  /** v7.3: mídias cujo pré-carregamento estourou o teto de tempo — o gate do
   *  play NÃO segura mais por elas (senão o play ficava travado pra sempre
   *  num arquivo remoto enorme; o vídeo carrega o resto durante a reprodução) */
  private prewarmTimeouts = new Set<string>();
  // deslize suave da seta (modo "Suave")
  private glideRaf = 0;
  private glideTarget: number | null = null;
  /** v9.2: volume/mudo global do player de link compartilhado (#s=) —
   *  multiplica o volume de TODOS os clipes (configuração de áudio do viewer) */
  private masterVol = 1;
  private masterMuted = false;

  /** define o volume mestre do playback (0..1) e o mudo global */
  setMasterVolume(v: number, muted = false) {
    this.masterVol = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
    this.masterMuted = muted;
  }

  bind(canvas: HTMLCanvasElement) {
    // guarda contra bind repetido no mesmo canvas (StrictMode/remount):
    // antes cada bind empilhava uma assinatura do store e um loop rAF
    if (this.canvas === canvas && this.unsubscribe && !this.disposed) {
      this.dirty = true;
      return;
    }
    this.disposed = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.lastPoolClips = null;
    this.lastPoolMedia = null;
    this.canvas = canvas;
    // alpha:false — o preview sempre pinta o fundo inteiro (letterbox +
    // drawFrame preenche preto), então o compositor pode tratar o canvas
    // como opaco (sem blend com a página). Se o canvas já tinha contexto,
    // o navegador devolve o existente e ignora o atributo (sem erro).
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.canvasCssW = canvas.clientWidth;
    this.canvasCssH = canvas.clientHeight;
    this.canvasRO?.disconnect();
    if (typeof ResizeObserver !== "undefined") {
      this.canvasRO = new ResizeObserver(() => {
        this.canvasCssW = canvas.clientWidth;
        this.canvasCssH = canvas.clientHeight;
        this.dirty = true;
      });
      this.canvasRO.observe(canvas);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisibility);
      document.addEventListener("visibilitychange", this.onVisibility);
    }
    this.ensureLoop();
    // hook de depuração/testes: window.__gcEngine (sem ele, o motor é
    // inacessível do console — todo smoke test de mídia passa por aqui)
    if (typeof window !== "undefined") (window as unknown as { __gcEngine?: PlaybackEngine }).__gcEngine = this;
    // re-render quando qualquer estado relevante muda; o pool de
    // elementos só ressincroniza quando clips/media trocam de referência
    // (seleção/playhead/edição de campo não recriam decodificadores)
    this.unsubscribe = useProject.subscribe((state) => {
      this.dirty = true;
      if (state.clips !== this.lastPoolClips || state.media !== this.lastPoolMedia) {
        this.lastPoolClips = state.clips;
        this.lastPoolMedia = state.media;
        this.syncPool();
      }
      this.recomputeDuration();
    });
    this.lastPoolClips = useProject.getState().clips;
    this.lastPoolMedia = useProject.getState().media;
    this.syncPool();
    this.recomputeDuration();
  }

  dispose() {
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    for (const entry of this.pausedSeekRetry.values()) clearTimeout(entry.timer);
    this.pausedSeekRetry.clear();
    this.canvasRO?.disconnect();
    this.canvasRO = null;
    cancelAnimationFrame(this.raf);
    this.loopRunning = false;
    this.canvas = null;
    this.ctx = null;
    cancelAnimationFrame(this.glideRaf);
    this.glideTarget = null;
    this.startingPlays.clear();
    for (const el of this.elements.values()) {
      if (el instanceof HTMLMediaElement) el.pause();
    }
    this.elements.clear();
    this.elMeta.clear();
    this.lastAttach.clear();
    this.bindings.clear();
    this.claims.clear();
    this.pendingPlay = false;
    this.lastPoolClips = null;
    this.lastPoolMedia = null;
  }

  /** Liga o loop se ele dormia. Dorme quando pausado e sem dirty (nada
   *  pra desenhar — edição/seek/play religam via dirty) e com a aba
   *  oculta. Durante o play ou com dirty pendente, segue em rAF. */
  private ensureLoop() {
    if (this.disposed || this.loopRunning || this.inLoop || !this.canvas) return;
    if (typeof document !== "undefined" && document.hidden) return;
    this.loopRunning = true;
    this.raf = requestAnimationFrame(this.loopFrame);
  }

  private loopFrame = (now: number) => {
    this.loopRunning = false;
    if (this.disposed) return;
    this.inLoop = true;
    try {
      this.runFrame(now);
    } finally {
      this.inLoop = false;
    }
    const cur = usePlayback.getState();
    if (cur.playing || this.dirty || this.pendingPlay) this.ensureLoop();
    // pausado e limpo: dorme até o próximo dirty/play (sem rAF à toa
    // drenando bateria/CPU no celular com o editor parado)
  };

  private runFrame(now: number) {
    {
      const pb = usePlayback.getState();
      // perf: CAP DE CADÊNCIA no fps do projeto. O relógio continua sendo
      // avaliado a cada rAF (stall/líder/fim respondem na hora), mas
      // publicar o playhead (re-render de assinantes), sincronizar mídia,
      // atualizar áudio e desenhar só acontecem no ritmo do projeto —
      // numa tela de 90/120Hz o quadro de 30fps era redesenhado 3–4×
      // (judder + GPU à toa no tablet). Edição durante o play (dirty)
      // fura o cap pra resposta ser imediata. Tolerância de 1ms evita
      // pular um vsync por jitter quando fps do projeto == Hz da tela.
      const projFps = Math.max(12, Math.min(60, useProject.getState().project.fps || 30));
      const effFps = Math.min(60, projFps * Math.max(1, Math.abs(this.shuttleRate)));
      const renderDue = !pb.playing || this.dirty || now >= this.nextRenderDueAt - 1;
      if (pb.playing) {
        const wallT = this.clockStart + ((now - this.clockT0) / 1000) * this.shuttleRate;

        // líder = primeiro elemento de vídeo/áudio ativo tocando com dados
        // (é ele quem sintoniza o relógio no hardware de som)
        let leaderEl: HTMLMediaElement | null = null;
        let leaderT = 0;
        let anyMediaActive = false;
        // shuttle ≠1×: relógio puro (o servo de taxa arrasta os elementos);
        // lógica de líder/buffering é calibrada pra 1× e brigaria com a taxa
        const shuttle = this.shuttleRate !== 1;
        const active = this.activeClips(pb.playhead);
        for (const clip of active) {
          if (clip.kind !== "video" && clip.kind !== "audio") continue;
          const key = this.bindings.get(clip.id);
          const el = key ? this.elements.get(key) : undefined;
          if (!(el instanceof HTMLMediaElement)) continue;
          // Fase 1: mudo, freeze (speed 0) e reverso (seek-scrub, mudo)
          // nunca lideram o relógio — e NÃO contam como mídia ativa: só
          // freeze/reverso/mudo na tela segue o relógio de parede, sem o
          // congelamento de buffering de 2,5s (anyMediaActive só pra
          // clipe elegível a líder)
          if (!canLeadClock(clip)) continue;
          anyMediaActive = true;
          if (el.paused || el.seeking || el.readyState < 2) continue;
          const elT = clip.start + relAtSource(clip, el.currentTime);
          if (isFinite(elT) && elT >= clip.start - 0.05 && elT <= clip.start + clip.duration + 0.05) {
            leaderEl = el;
            leaderT = elT;
            break;
          }
        }

        let nextT = wallT;
        const dev = leaderEl ? leaderT - wallT : 0; // desvio do líder vs relógio
        if (shuttle) {
          this.stallSince = 0;
          this.stallReleased = false;
          nextT = wallT;
        } else if (leaderEl && dev <= 0.5 && dev >= -0.2) {
          // v9.4.3: o RELÓGIO É O TEMPO REAL (monotônico). O líder não é mais
          // o dono do relógio a cada quadro — antes ele re-ancorava TODO frame
          // e a seta herdava a quantização do currentTime (degraus de ~33ms) e
          // ainda podia VOLTAR até 30ms (os "ticks pra trás" que o dono
          // reclamou). Agora o líder só: (a) denuncia buffering e (b) re-ancora
          // UMA vez, e só PRA FRENTE, quando está realmente adiantado.
          this.stallSince = 0;
          this.stallReleased = false;
          if (dev > 0.25) {
            this.anchorClock(leaderT, now);
            nextT = leaderT;
          }
        } else if (leaderEl && dev < -0.2) {
          // líder ATRASADO em relação ao relógio: se ainda tem dados na frente
          // (readyState≥3) o relógio SEGUE e o servo (taxa) puxa o elemento; se
          // não tem (buffering), o relógio CONGELA esperando a mídia — até
          // 2,5s; depois abre a válvula UMA vez e segue pelo relógio até a
          // mídia se recuperar (sem isso o playhead andava 1 frame a cada
          // 2,5s num vídeo remoto sem buffer).
          if (leaderEl.readyState >= 3) {
            this.stallSince = 0;
            this.stallReleased = false;
            nextT = wallT;
          } else if (!this.stallSince) {
            this.stallSince = now;
            this.stallReleased = false;
            this.anchorClock(pb.playhead, now);
            nextT = pb.playhead;
          } else if (!this.stallReleased && now - this.stallSince < 2500) {
            nextT = pb.playhead; // congelado (buffering) — a UI mostra o estado
          } else if (!this.stallReleased) {
            this.stallReleased = true;
            this.anchorClock(pb.playhead, now); // recomeça a contar daqui
            nextT = pb.playhead;
          } else {
            nextT = wallT; // segue o relógio até a mídia se recuperar
          }
        } else if (!leaderEl && anyMediaActive) {
          // tem mídia ativa mas nenhum elemento tocando. v9.4.2 CARÊNCIA DE
          // ATIVAÇÃO: se algum elemento está em ativação (play() dado há menos
          // de 800ms, ainda pausado/seeking), o relógio SEGUE — o priming já
          // posicionar o elemento e o seek da ativação termina sozinho; sem
          // essa carência TODA entrada de clipe dava um congelamento visível
          // (e às vezes pulo de conteúdo pela válvula)
          const inActivation = active.some((clip) => {
            if (!canLeadClock(clip)) return false;
            const k = this.bindings.get(clip.id);
            const e = k ? this.elements.get(k) : undefined;
            if (!(e instanceof HTMLMediaElement)) return false;
            const at = this.activatedAt.get(e);
            return at !== undefined && now - at < 800;
          });
          if (inActivation) {
            this.stallSince = 0;
            this.stallReleased = false;
            nextT = wallT; // segue o relógio (o elemento alcança sozinho)
          } else {
            // buffering de verdade: congela o relógio até 2,5s — depois a
            // válvula abre e segue (mídia problemática não trava o projeto)
            if (!this.stallSince) {
              this.stallSince = now;
              this.stallReleased = false;
              this.anchorClock(pb.playhead, now);
            }
            if (!this.stallReleased && now - this.stallSince < 2500) {
              nextT = pb.playhead;
            } else if (!this.stallReleased) {
              this.stallReleased = true;
              this.anchorClock(pb.playhead, now);
              nextT = pb.playhead;
            } else {
              nextT = wallT;
            }
          }
        } else {
          this.stallSince = 0;
          this.stallReleased = false;
          // só imagem/texto (ou líder adiantado — o sync corrige o elemento):
          // relógio de parede puro
          nextT = wallT;
        }

        const dur = pb.duration;
        if (nextT >= dur && dur > 0 && this.shuttleRate > 0) {
          // acabou o conteúdo visível/audível → a seta PARA aqui
          usePlayback.getState().setPlayhead(dur);
          this.pause();
        } else if (nextT <= 0 && this.shuttleRate < 0) {
          usePlayback.getState().setPlayhead(0);
          this.pause();
        } else {
          // v9.4.3: durante o play a seta NUNCA anda pra trás (só na ré do
          // shuttle ela volta de propósito). O clamp fica AQUI (e não no
          // store) porque o store também é usado pelo SCRUB do usuário.
          if (this.shuttleRate > 0 && nextT < pb.playhead) nextT = pb.playhead;
          // só publica no ritmo do cap (ver renderDue) — o relógio interno
          // segue exato; quem assina o store recebe no fps do projeto
          if (renderDue) usePlayback.getState().setPlayhead(Math.max(0, nextT));
        }
      }
      const cur = usePlayback.getState();
      // o usuário deu play mas a mídia não tinha carregado inteira: quando tudo
      // chega em 100%, a reprodução começa SOZINHA (nunca mais vídeo engasgando)
      if (this.pendingPlay && !cur.playing && this.allMediaReady()) {
        this.pendingPlay = false;
        this.play();
      }
      if (now - this.lastEvictAt > 2000) {
        this.lastEvictAt = now;
        this.evictFarElements(cur.playhead);
      }
      if ((cur.playing && renderDue) || this.dirty) {
        const syncStart = performance.now();
        this.syncMedia(cur.playhead, cur.playing);
        this.updateAudio(cur.playhead);
        // custo do sync entra na conta da adaptativa (antes ela media só
        // o desenho e não via sync/áudio estourando o orçamento)
        this.renderPreview(cur.playhead, performance.now() - syncStart);
        this.dirty = false;
        if (cur.playing) {
          // avança a fase pelo orçamento (não por "agora"): em tela cuja
          // grade de vsync não divide o fps do projeto (24 em 90Hz), os
          // intervalos alternam 44/44/44/33ms e a média é 24fps exatos.
          // Atraso maior que um orçamento (stall/aba) reseta a fase —
          // sem rajada de catch-up. Render forçado por edição idem.
          const budgetMs = 1000 / effFps;
          this.nextRenderDueAt =
            this.nextRenderDueAt > 0 && now - this.nextRenderDueAt < budgetMs && now >= this.nextRenderDueAt - 1
              ? this.nextRenderDueAt + budgetMs
              : now + budgetMs;
        }
      }
    }
  }

  // ---------- estado ----------
  private recomputeDuration() {
    const { clips, tracks } = useProject.getState();
    const d = computeEffectiveDuration(clips, tracks);
    const cur = usePlayback.getState();
    if (Math.abs(cur.duration - d) > 0.0001) cur.setDuration(d);
    if (cur.playhead > d) cur.setPlayhead(d);
  }

  /** Cria o elemento de mídia do zero. Erro de decodificação → marca a mídia
   *  (o painel avisa e o preview explica em vez de "não carregada" pra sempre). */
  private createEl(kind: string, mediaId: string): MediaEl | null {
    const url = registry.getUrl(mediaId);
    if (!url) return null;
    this.prewarmTimeouts.delete(mediaId); // elemento novo: recomeça a espera
    const onErr = () => this.flagDecodeError(mediaId);
    if (kind === "image") {
      const img = new Image();
      img.onerror = onErr;
      img.src = url;
      img.onload = () => (this.dirty = true);
      return img;
    }
    if (kind === "audio") {
      const a = document.createElement("audio");
      a.src = url;
      a.preload = "auto";
      a.addEventListener("error", onErr);
      a.addEventListener("seeked", () => (this.dirty = true));
      this.prewarmEl(a, mediaId);
      return a;
    }
    const v = document.createElement("video");
    v.src = url;
    v.preload = "auto";
    v.playsInline = true;
    v.muted = false;
    v.addEventListener("error", onErr);
    v.addEventListener("seeked", () => (this.dirty = true));
    v.addEventListener("loadeddata", () => (this.dirty = true));
    this.prewarmEl(v, mediaId);
    return v;
  }

  /** v7.3: espera a mídia carregar inteira SEM pulos pra buracos. O v7.2
   *  forçava o navegador a ler os buracos pulando o currentTime pra lá — isso
   *  derrubava o readyState e fazia o preview PISCAR "mídia não carregada"
   *  toda hora (aparecia, sumia, aparecia). Arquivos locais (blob) carregam
   *  quase instantâneo e o navegador bufar por conta própria; o pulo só
   *  atrapalhava (cancelava leituras em andamento). Aqui: só acompanha o
   *  buffer e repinta a % — e depois de 60s de teto, libera o play mesmo assim. */
  private prewarmEl(el: HTMLMediaElement, mediaId: string) {
    const startedAt = performance.now();
    const poll = () => {
      const dur = isFinite(el.duration) ? el.duration : 0;
      let buffered = 0;
      try {
        buffered = el.buffered.length ? el.buffered.end(el.buffered.length - 1) : 0;
      } catch {
        buffered = 0;
      }
      const done =
        (el.readyState >= 4 && dur > 0 && buffered >= dur * 0.985) ||
        (dur > 0 && buffered >= dur - 0.15) ||
        el.error !== null;
      const timedOut = performance.now() - startedAt > 6_000; // v9.4.2: 6s (era 12) — não segura o play quase nunca
      if (!done && !timedOut && el.error === null) {
        this.dirty = true; // repinta a prévia (a % do placeholder anda)
        setTimeout(poll, 220);
      } else {
        if (timedOut && !done) this.prewarmTimeouts.add(mediaId); // válvula: não segura o play pra sempre
        this.dirty = true;
      }
    };
    setTimeout(poll, 240);
  }

  /** TODA a mídia que toca AGORA ou nos próximos 3s tá com o primeiro trecho
   *  decodificado (readyState≥2)? v9.4.2: o gate ficou de PERTO — o que está
   *  longe na timeline carrega em segundo plano e o priming posiciona antes
   *  de precisar. Antes o gate esperava TODA a mídia do projeto: UM arquivo
   *  remoto lento no fim da edição travava o play inteiro "carregando".
   *  O buffering do meio da reprodução segue com o freeze do relógio. */
  allMediaReady(): boolean {
    const { media } = useProject.getState();
    const clips = flattenClips(useProject.getState().clips);
    const t = usePlayback.getState().playhead;
    for (const c of clips) {
      if (c.kind === "text" || c.videoHidden) continue;
      if (!c.mediaId) continue;
      // v9.4.2: só o que toca agora ou nos próximos 3s segura o play
      if (c.start > t + 3) continue;
      if (clipEnd(c) <= t) continue; // já passou da seta
      if (this.prewarmTimeouts.has(c.mediaId)) continue; // teto estourado: não espera mais
      const m = media.find((x) => x.id === c.mediaId);
      if (!m || m.missing || m.decodeError || !registry.hasBlob(c.mediaId)) continue; // desses a gente não espera
      const el = this.elements.get(this.bindings.get(c.id) ?? elKeyOf(c.kind, c.mediaId));
      if (!el) return false; // nem criou ainda
      if (el instanceof HTMLImageElement) {
        if (!el.complete || !el.naturalWidth) return false;
        continue;
      }
      if (!(el instanceof HTMLMediaElement)) continue;
      if (el.readyState >= 2) continue; // já tem quadro/amostra pronta pra tocar
      return false; // sem dados: espera o carregamento inicial
    }
    return true;
  }

  /** Arquivos que o navegador não decodifica → UM aviso agregado (v7.3: antes
   *  eram N toasts — um por arquivo — logo ao abrir o projeto). */
  private decodeErrQueue: string[] = [];
  private decodeErrTimer = 0;
  private flagDecodeError(mediaId: string) {
    const st = useProject.getState();
    const m = st.media.find((x) => x.id === mediaId);
    if (!m || m.decodeError) return;
    st.updateMedia(mediaId, { decodeError: true });
    this.decodeErrQueue.push(m.name);
    if (!this.decodeErrTimer) {
      this.decodeErrTimer = window.setTimeout(() => {
        const names = this.decodeErrQueue.splice(0);
        this.decodeErrTimer = 0;
        if (!names.length) return;
        const shown = names.slice(0, 3).map((n) => `"${n}"`).join(", ") + (names.length > 3 ? ` +${names.length - 3}` : "");
        toast.error(t("render.decodeErr", { n: names.length, files: shown }), {
          description: t("render.decodeErrDesc"),
        });
      }, 900);
    }
  }

  private getOrCreateEl(kind: string, mediaId: string, n = 0): MediaEl | undefined {
    const key = elKeyOf(kind, mediaId, n);
    let el = this.elements.get(key);
    if (!el) {
      el = this.createEl(kind, mediaId) ?? undefined;
      if (!el) return undefined;
      this.elements.set(key, el);
      this.elMeta.set(key, { kind, mediaId });
    }
    return el;
  }

  /** P-02: libera decodificadores longe da seta quando passa do teto. */
  private evictFarElements(t: number) {
    if (this.elements.size <= MAX_LIVE_ELEMENTS) return;
    const clips = flattenClips(useProject.getState().clips);
    const nearMedia = new Set<string>();
    for (const c of clips) {
      if (c.mediaId && c.start <= t + 15 && clipEnd(c) >= t - 10) nearMedia.add(c.mediaId);
    }
    for (const [key, meta] of [...this.elMeta]) {
      if (this.elements.size <= MAX_LIVE_ELEMENTS) break;
      if (nearMedia.has(meta.mediaId)) continue;
      if (this.claims.has(key)) continue;
      const el = this.elements.get(key);
      if (el instanceof HTMLMediaElement) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
      this.elements.delete(key);
      this.elMeta.delete(key);
      audioEngine.dropClip(key);
      this.lastAttach.delete(key);
    }
  }

  private syncPool() {
    const { media } = useProject.getState();
    const clips = flattenClips(useProject.getState().clips);
    const liveClipIds = new Set(clips.map((c) => c.id));
    // remove bindings de clipes apagados
    for (const [clipId] of this.bindings) {
      if (!liveClipIds.has(clipId)) {
        this.bindings.delete(clipId);
        audioEngine.dropClip(clipId);
        this.lastAttach.delete(clipId);
      }
    }
    // mídias ainda em uso (com blob disponível)
    const needed = new Set<string>();
    for (const c of clips) {
      if (c.kind === "text" || !c.mediaId) continue;
      if (media.some((m) => m.id === c.mediaId) && registry.hasBlob(c.mediaId)) needed.add(c.mediaId);
    }
    // remove elementos de mídias que saíram do projeto
    for (const [key, meta] of this.elMeta) {
      if (!needed.has(meta.mediaId)) {
        const el = this.elements.get(key);
        if (el instanceof HTMLMediaElement) {
          el.pause();
          el.removeAttribute("src");
        }
        this.elements.delete(key);
        this.elMeta.delete(key);
        audioEngine.dropClip(key);
        this.lastAttach.delete(key);
        const owner = this.claims.get(key);
        if (owner) {
          this.claims.delete(key);
          this.bindings.delete(owner);
        }
      }
    }
    // garante 1 elemento por (tipo de clipe + mídia) — compartilhado entre os pedaços
    // P-02: com muita mídia no projeto, só cria elemento pro que está perto
    // da seta (o syncMedia cria o ativo sob demanda de qualquer forma)
    const playhead = usePlayback.getState().playhead;
    const distinctMedia = new Set(clips.filter((c) => c.mediaId).map((c) => c.mediaId)).size;
    for (const c of clips) {
      if (c.kind === "text" || !c.mediaId) continue;
      if (!registry.hasBlob(c.mediaId)) continue;
      if (distinctMedia > MAX_LIVE_ELEMENTS && (c.start > playhead + 15 || clipEnd(c) < playhead - 10)) {
        if (!this.bindings.has(c.id)) this.bindings.set(c.id, elKeyOf(c.kind, c.mediaId));
        continue;
      }
      const el = this.getOrCreateEl(c.kind === "video" ? "video" : c.kind === "audio" ? "audio" : "image", c.mediaId);
      // reimportou o arquivo? o src do elemento troca pro blob novo
      const url = registry.getUrl(c.mediaId);
      if (el instanceof HTMLMediaElement && url && el.src !== url) {
        el.src = url;
        el.load();
        this.dirty = true;
      }
      if (!this.bindings.has(c.id)) this.bindings.set(c.id, elKeyOf(c.kind, c.mediaId));
    }
  }

  /** Estado da mídia de um clipe (placeholder honesto no preview). */
  statusOf(clipId: string): MediaStatus {
    const c = useProject.getState().clips.find((x) => x.id === clipId);
    if (!c?.mediaId) return "missing";
    const { media } = useProject.getState();
    const m = media.find((x) => x.id === c.mediaId);
    if (!m || m.missing || !registry.hasBlob(c.mediaId)) return "missing";
    if (m.decodeError) return "error";
    const el = this.elements.get(this.bindings.get(clipId) ?? "");
    if (!el) return "loading";
    if (el instanceof HTMLVideoElement) {
      if (el.readyState >= 1 || el.videoWidth > 0) return "ok";
      return "loading";
    }
    if (el instanceof HTMLImageElement) return el.complete && el.naturalWidth > 0 ? "ok" : "loading";
    return "ok";
  }

  /** Quanto do arquivo já foi carregado (0..1) — alimenta o “carregando… N%” do preview. */
  loadProgress(clipId: string): number | null {
    const key = this.bindings.get(clipId) ?? elKeyOf("video", "");
    let el = this.elements.get(this.bindings.get(clipId) ?? "");
    if (!el) {
      const c = useProject.getState().clips.find((x) => x.id === clipId);
      if (c?.mediaId) el = this.elements.get(elKeyOf(c.kind === "image" ? "image" : c.kind, c.mediaId));
    }
    void key;
    if (!el) return null;
    if (el instanceof HTMLVideoElement) {
      if (!isFinite(el.duration) || el.duration <= 0) return null;
      try {
        return el.buffered.length ? Math.min(1, el.buffered.end(el.buffered.length - 1) / el.duration) : 0;
      } catch {
        return null;
      }
    }
    if (el instanceof HTMLImageElement) return el.complete ? 1 : 0;
    if (el instanceof HTMLAudioElement) {
      if (!isFinite(el.duration) || el.duration <= 0) return null;
      try {
        return el.buffered.length ? Math.min(1, el.buffered.end(el.buffered.length - 1) / el.duration) : 0;
      } catch {
        return null;
      }
    }
    return null;
  }

  activeClips(t: number): Clip[] {
    // v9.4.3 perf: array REUSADO (o filter() alocava uma lista nova a cada
    // frame — 60x por segundo na fila de render).
    const clips = flattenClips(useProject.getState().clips);
    const out = this.activeScratch;
    out.length = 0;
    for (const c of clips) {
      if (c.start <= t + 0.0001 && c.start + c.duration > t - 0.0001) out.push(c);
    }
    return out;
  }

  /** Elemento de mídia de um clipe (para desenhar no canvas de exportação). */
  getElement(clipId: string): MediaEl | undefined {
    const key = this.bindings.get(clipId);
    if (key) return this.elements.get(key);
    // fallback: primeiro elemento da mídia desse clipe
    const c = useProject.getState().clips.find((x) => x.id === clipId);
    if (!c?.mediaId) return undefined;
    return this.elements.get(elKeyOf(c.kind, c.mediaId));
  }

  /** Sincroniza os elementos com o playhead (a "setinha" da timeline). */
  private syncMedia(t: number, playing: boolean) {
    const clips = flattenClips(useProject.getState().clips);
    // v9.4.3 perf: lista de ativos REUSADA (sem filter() alocado por frame)
    const active = this.syncActiveScratch;
    active.length = 0;
    // mapa de clipes por id — evita o find() O(n) dentro do loop de elementos
    const byId = this.clipByIdScratch;
    byId.clear();
    for (const c of clips) {
      byId.set(c.id, c);
      if (c.kind === "text" || c.kind === "image") continue;
      if (!c.mediaId || !registry.hasBlob(c.mediaId)) continue;
      if (c.start <= t + 0.05 && c.start + c.duration > t - 0.05) active.push(c);
    }

    // redistribui os elementos: quem tá ativo ganha um (cria "#2", "#3"… se o mesmo arquivo tocar 2× ao mesmo tempo)
    const newClaims = this.claimsScratch;
    newClaims.clear();
    for (const clip of active) {
      if (clip.kind === "image") continue; // imagens nunca brigam (sem tempo)
      const base = elKeyOf(clip.kind, clip.mediaId!);
      let key = base;
      let n = 1;
      while (newClaims.has(key) && newClaims.get(key) !== clip.id) {
        key = elKeyOf(clip.kind, clip.mediaId!, n++);
      }
      newClaims.set(key, clip.id);
      this.bindings.set(clip.id, key);
      this.getOrCreateEl(clip.kind, clip.mediaId!, n - 1);
    }
    this.claims = newClaims;

    // v9.4.2 PRIMING: clipes que começam nos próximos ~1,6s têm seu elemento
    // PRÉ-POSICIONADO com um seek silencioso (elemento pausado, fora do caminho
    // quente). Quando o clipe ativa, é só dar play() — o seek caro (centenas de
    // ms num arquivo grande) já aconteceu ANTES de precisar dele. Sem isso,
    // TODA entrada de clipe congelava a seta e a válvula pulava conteúdo.
    if (playing) {
      for (const clip of clips) {
        if (clip.kind !== "video" && clip.kind !== "audio") continue;
        if (!clip.mediaId || !registry.hasBlob(clip.mediaId)) continue;
        const dtStart = clip.start - t;
        if (dtStart <= 0.05 || dtStart > 1.6) continue; // só o que vem logo aí
        const key = this.bindings.get(clip.id);
        if (!key || this.claims.get(key) === clip.id) continue; // dono atual: sync normal
        const el = this.elements.get(key);
        if (!(el instanceof HTMLMediaElement)) continue;
        const expected = sourceTimeAt(clip, dtStart);
        this.primeEl(el, expected);
      }
    }

    // pausa quem não tem dono, sincroniza quem tem
    for (const [key, el] of this.elements) {
      if (!(el instanceof HTMLMediaElement)) continue;
      const ownerId = newClaims.get(key);
      if (!ownerId) {
        if (!el.paused) el.pause();
        continue;
      }
      const clip = byId.get(ownerId);
      if (!clip) continue;
      const rel = t - clip.start;
      const expected = sourceTimeAt(clip, rel);
      // shuttle: elemento acompanha a taxa (ré não existe em HTMLMediaElement:
      // pausa e busca em passos curtos — scrub visual, sem som)
      // Fase 1: taxa instantânea da curva (speedAt), não mais a constante
      const targetSpeed = Math.max(0.0625, Math.min(16, speedAt(clip, rel) * Math.max(0.0625, this.shuttleRate)));
      // Fase 1: reverso anda por seek-scrub (como a ré do shuttle) e freeze
      // fica pausado no quadro exato — nenhum dos dois dá play() no elemento
      const scrubOnly = isFreezeClip(clip) || !!clip.reversed;

      if (playing && (this.shuttleRate < 0 || scrubOnly)) {
        if (!el.paused) el.pause();
        // freeze busca o quadro exato (limiar menor); reverso/ré em passos
        if (Math.abs(el.currentTime - expected) > (isFreezeClip(clip) ? 0.01 : 0.04)) this.seekEl(el, expected, 110);
      } else if (playing) {
        if (el.paused) {
          // ATIVAÇÃO: posiciona UMA vez (com cooldown — nunca em storm) e toca
          this.seekEl(el, expected);
          if (el.playbackRate !== targetSpeed) {
            el.playbackRate = targetSpeed;
          }
          if (!this.startingPlays.has(el)) {
            this.startingPlays.add(el);
            this.activatedAt.set(el, performance.now());
            el.play()
              .catch(() => undefined)
              .finally(() => {
                this.startingPlays.delete(el);
              });
          }
        } else {
          // Elemento já tocando — v9.4.2 DISCIPLINA UNIFICADA (líder e
          // secundário): deriva pequena se corrige pela TAXA (±4,5%, inaudível
          // — o navegador mantém o tom); dessincronização GRANDE (>1,2s, ex.:
          // corte de mesma mídia ou válvula) merece UM seek com cooldown de
          // 1s. O v9.4.1 buscava TODO frame com drift > 0,4s — cada seek de
          // arquivo grande custa centenas de ms e o storm travava tudo.
          const drift = el.currentTime - expected;
          if (Math.abs(drift) > 1.2) {
            if (this.seekEl(el, expected, 1000) && el.playbackRate !== targetSpeed) {
              el.playbackRate = targetSpeed;
            }
          } else if (Math.abs(drift) > 0.06) {
            // v9.4.2: taxa progressiva — deriva grande (>0,3s) acelera 9%,
            // pequena 4,5% (inaudível; o navegador mantém o tom). Converge
            // rápido sem seek (seek em arquivo grande custa centenas de ms)
            const mag = Math.abs(drift);
            const rateAdjust = drift > 0 ? (mag > 0.3 ? 0.91 : 0.955) : mag > 0.3 ? 1.09 : 1.045;
            const newRate = Math.max(0.0625, Math.min(16, targetSpeed * rateAdjust));
            if (Math.abs(el.playbackRate - newRate) > 0.004) {
              el.playbackRate = newRate;
            }
          } else if (el.playbackRate !== targetSpeed) {
            el.playbackRate = targetSpeed;
          }
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - expected) > 0.02) this.seekPaused(el, expected);
      }
    }
  }

  private updateAudio(t: number) {
    const { tracks } = useProject.getState();
    // v9.4.3 perf: mapa de faixas por id (o find() por clipe era
    // O(clipes×faixas) por frame) e percorre só os clipes que POSSUEM um
    // elemento agora — antes varria a timeline inteira a cada frame.
    const trackById = this.trackByIdScratch;
    trackById.clear();
    for (const tr of tracks) trackById.set(tr.id, tr);
    const byId = this.clipByIdScratch;
    for (const [key, ownerId] of this.claims) {
      const c = byId.get(ownerId);
      if (!c || c.kind === "text" || c.kind === "image") continue;
      const el = this.elements.get(key);
      if (!el || !(el instanceof HTMLMediaElement)) continue;

      const track = trackById.get(c.trackId);
      // v9.4.2: MESMA janela do syncMedia (±0,05s) — antes o isActive usava
      // ±0,0001: nos ~50ms antes do clipe começar, o syncMedia já dava PLAY no
      // elemento mas o updateAudio via "inativo" e PAUSAVA — play/pause/play
      // em toda ativação de clipe (micro-estalo no boundary)
      const isActive = c.start <= t + 0.05 && c.start + c.duration > t - 0.05;
      const fade = isActive ? fadeEnvelope(c, t) : 0;
      // v9.2: masterVolume (player de link compartilhado) multiplica tudo
      const master = this.masterMuted ? 0 : this.masterVol;
      // shuttle: ré e >2× sem som (ininteligível e estoura o ouvido)
      const shuttleMute = this.shuttleRate < 0 || this.shuttleRate > 2;
      const voiceActive = c.duckUnderVoice && [...byId.values()].some((o) => o.id !== c.id && !o.duckUnderVoice && (o.kind === "video" || o.kind === "audio") && !o.muted && o.start <= t && o.start + o.duration > t);
      // Fase 1: reverso e freeze são mudos na v1 (paridade com a exportação)
      const timeMapMute = !!c.reversed || isFreezeClip(c);
      const eff = c.muted || track?.muted || shuttleMute || timeMapMute ? 0 : volumeAt(c, t) * fade * master * (voiceActive ? 0.25 : 1);

      // v9.4.1 CORREÇÃO DO MUDO PERSISTENTE: capturar um elemento no WebAudio
      // (createMediaElementSource) é IRREVERSÍVEL — a partir daí o áudio dele
      // SEMPRE passa pela cadeia. O código antigo, no caminho "sem DSP",
      // só mexia no volume NATIVO do elemento: o ganho da cadeia ficava
      // travado em 0 (clipe inativo) e/ou o elemento ficava mudo — e o clipe
      // silenciava PARA SEMPRE, mesmo voltando pro "Original". Agora:
      // elemento capturado OU com efeito → SEMPRE pela cadeia, sempre com o
      // ganho REAL do clipe do momento (cadeia transparente = ganho puro).
      // M-08: volume acima de 100% só soa pela cadeia (o nativo capa em 1)
      // — prévia e exportação concordam até 200%
      const needsDsp = !!c.enhance || !!(c.audioFilters && c.audioFilters.enabled) || !!c.voiceFx || volumeAt(c, t) > 1;
      if (needsDsp || audioEngine.isLinked(el)) {
        if (this.lastAttach.get(key) !== el) {
          audioEngine.attach(key, el);
          this.lastAttach.set(key, el);
        }
        if (audioEngine.isLinked(el)) {
          // elemento capturado: o nível sai do GANHO da cadeia — o volume
          // nativo fica neutro (senão a fonte silencia junto)
          el.muted = false;
          if (Math.abs(el.volume - 1) > 0.01) el.volume = 1;
        }
        audioEngine.update(key, {
          gain: eff,
          enhance: !!c.enhance,
          filters: c.audioFilters,
          voiceFx: c.voiceFx ?? null,
          voiceFxParams: c.voiceFx ? c.voiceFxParams ?? { intensity: 1, pitch: 0 } : null,
        });
      } else {
        const targetVol = Math.max(0, Math.min(1, eff));
        if (Math.abs(el.volume - targetVol) > 0.01) {
          el.volume = targetVol;
        }
        el.muted = eff === 0;
      }

      if (!isActive && !el.paused) el.pause();
    }
  }

  /** Nível de som (0..1) na posição da seta — alimenta a barrinha da toolbar. */
  levelAt(t: number): number {
    const { tracks, media } = useProject.getState();
    const clips = flattenClips(useProject.getState().clips);
    let lvl = 0;
    for (const c of clips) {
      if (c.kind !== "video" && c.kind !== "audio") continue;
      if (c.start > t || clipEnd(c) <= t) continue;
      const tr = tracks.find((x) => x.id === c.trackId);
      if (c.muted || tr?.muted || c.reversed || isFreezeClip(c)) continue; // reverso/freeze mudos (v1)
      const m = media.find((x) => x.id === c.mediaId);
      if (!m?.peaks?.length || !m.duration) {
        lvl = Math.max(lvl, 0.008); // tem som, mas sem picos calculados
        continue;
      }
      const srcT = sourceTimeAt(c, t - c.start);
      const idx = Math.min(m.peaks.length - 1, Math.max(0, Math.floor((srcT / m.duration) * m.peaks.length)));
      lvl = Math.max(lvl, m.peaks[idx] * c.volume * fadeEnvelope(c, t));
    }
    return Math.min(1, lvl);
  }

  // ---------- render ----------
  renderPreview(t: number, syncMs = 0) {
    if (!this.canvas || !this.ctx) return;
    const frameStart = performance.now();
    const { project, tracks, clips } = useProject.getState();
    const playing = usePlayback.getState().playing;
    // perf: intervalo REAL entre renders durante o play (EMA). Se a GPU/
    // composição segura o quadro, o JS síncrono parece barato mas o
    // intervalo estoura — a adaptativa precisa ver os dois.
    if (playing && this.lastRenderAt > 0) {
      const interval = frameStart - this.lastRenderAt;
      const budget = 1000 / Math.max(12, Math.min(60, project.fps || 30));
      if (interval >= budget * 0.5 && interval < 250) {
        this.renderIntervalAvg =
          this.renderIntervalAvg === 0 ? interval : this.renderIntervalAvg * 0.85 + interval * 0.15;
      }
    }
    this.lastRenderAt = frameStart;
    const cv = this.canvas;
    // P-03: DPR com teto (1,5 no automático) + escala adaptativa pela
    // qualidade escolhida + teto de pixels do backing store — efeito por
    // pixel em canvas cheio × DPR 2 era o teto de fluidez no Celeron
    const quality = useSettings.getState().previewQuality ?? "auto";
    const dprCap = quality === "full" ? 2 : 1.5;
    const dpr = Math.min(dprCap, window.devicePixelRatio || 1);
    // perf: tamanho CSS do cache (ResizeObserver no bind) — sem forçar
    // layout lendo clientWidth/Height a cada frame
    const cssW = this.canvasCssW || cv.clientWidth;
    const cssH = this.canvasCssH || cv.clientHeight;
    let w = Math.max(1, Math.round(cssW * dpr * this.previewScale));
    let h = Math.max(1, Math.round(cssH * dpr * this.previewScale));
    const MAX_PIXELS = quality === "full" ? 4_200_000 : 1_600_000;
    if (w * h > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (w * h));
      w = Math.max(1, Math.floor(w * k));
      h = Math.max(1, Math.floor(h * k));
    }
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // estado base GARANTIDO pro drawFrame em modo preview: é o que permite
    // pular atribuições identidade (globalAlpha=1, filter="none",
    // composite="source-over") dentro das camadas sem mudar o resultado.
    // Smoothing menor no preview (export não passa por aqui).
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-over";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = quality === "full" && this.previewScale >= 1 ? "medium" : "low";
    ctx.fillStyle = "#05070a";
    ctx.fillRect(0, 0, w, h);
    // encaixa o projeto no canvas (letterbox)
    const k = Math.min(w / project.width, h / project.height);
    ctx.save();
    ctx.translate((w - project.width * k) / 2, (h - project.height * k) / 2);
    ctx.scale(k, k);
    ctx.beginPath();
    ctx.rect(0, 0, project.width, project.height);
    ctx.clip();
    drawFrame(ctx, project, tracks, clips, t, {
      getElement: (clipId) => this.elements.get(this.bindings.get(clipId) ?? ""),
      statusOf: (clipId) => this.statusOf(clipId),
      progressOf: (clipId) => this.loadProgress(clipId),
      preview: true, // atalhos SÓ do preview — export nunca liga esta flag
      // estágio de pixel na resolução REAL do canvas (não do projeto):
      // chroma/máscara/grade em 1080×1920 pra mostrar num canvas de
      // ~400px era o maior vilão de frame no celular fraco
      pixelScale: Math.min(1, k),
    });
    ctx.restore();
    // P-03: mede o frame (sync + desenho) e ajusta a escala (máx. 1×/s).
    // Custo efetivo = JS + estouro do intervalo real além do orçamento do
    // fps do projeto (GPU/composição segurando o quadro conta também).
    const frameMs = syncMs + (performance.now() - frameStart);
    this.frameMsAvg = this.frameMsAvg * 0.9 + frameMs * 0.1;
    if (frameStart - this.lastScaleChangeAt > 1000) {
      const budget = 1000 / Math.max(12, Math.min(60, project.fps || 30));
      const overrun = this.renderIntervalAvg > 0 ? Math.max(0, this.renderIntervalAvg - budget) : 0;
      const next = previewScaleFor(quality, this.frameMsAvg + overrun, this.previewScale, { playing });
      if (next !== this.previewScale) {
        this.previewScale = next;
        this.lastScaleChangeAt = frameStart;
        this.dirty = true;
      }
    }
  }

  renderTo(ctx: CanvasRenderingContext2D, t: number) {
    const { project, tracks, clips } = useProject.getState();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.scale(project.width / ctx.canvas.width, project.height / ctx.canvas.height);
    drawFrame(ctx, project, tracks, clips, t, {
      getElement: (clipId) => this.elements.get(this.bindings.get(clipId) ?? ""),
      statusOf: (clipId) => this.statusOf(clipId),
      progressOf: (clipId) => this.loadProgress(clipId),
    });
    ctx.restore();
  }

  // ---------- controles ----------
  play() {
    const pb = usePlayback.getState();
    if (pb.duration <= 0) return;
    this.shuttleRate = 1;
    audioEngine.ensureContext();
    // v7.2: a pessoa só VÊ o vídeo com a mídia carregada INTEIRA. Enquanto
    // não tá tudo em 100%, o play segura (a tela mostra a % carregando) e
    // dispara sozinho quando o último byte chega. (v9.4.1: o gate ficou bem
    // mais leve — bastam dados suficientes pra começar; o freeze-on-stall
    // cuida do buffering no meio da reprodução.)
    if (!this.allMediaReady()) {
      this.pendingPlay = true;
      this.dirty = true;
      return;
    }
    this.pendingPlay = false;
    const from = pb.playhead >= pb.duration - 0.01 ? 0 : pb.playhead;
    usePlayback.getState().setPlayhead(from);
    usePlayback.getState().setPlaying(true);
    // v9.4.1: liga o relógio de parede a partir daqui
    this.anchorClock(from, performance.now());
    this.renderIntervalAvg = 0; // amostra nova a cada play (sem resíduo da sessão anterior)
    this.stallSince = 0;
    this.stallReleased = false;
    this.dirty = true;
  }

  pause() {
    this.shuttleRate = 1;
    this.pendingPlay = false; // cancelou a espera: não começa sozinho depois
    this.startingPlays.clear();
    usePlayback.getState().setPlaying(false);
    for (const el of this.elements.values()) {
      if (el instanceof HTMLMediaElement && !el.paused) el.pause();
    }
    this.dirty = true;
  }

  toggle() {
    if (usePlayback.getState().playing) this.pause();
    else this.play();
  }

  /** Fase 3: J/L — sobe a escada de velocidade na direção; devolve a taxa. */
  shuttle(dir: -1 | 1): number {
    const pb = usePlayback.getState();
    if (pb.duration <= 0) return 0;
    const current = pb.playing ? this.shuttleRate : 0;
    const rate = nextShuttleRate(current, dir);
    // encostado na borda e pedindo pra fora: não liga o motor à toa
    if (rate < 0 && pb.playhead <= 0.001) return 0;
    if (rate > 0 && pb.playhead >= pb.duration - 0.001 && current === 0) {
      this.seek(0); // L no fim recomeça do zero, igual ao play
    }
    this.shuttleRate = rate;
    this.pendingPlay = false;
    usePlayback.getState().setPlaying(true);
    this.anchorClock(usePlayback.getState().playhead, performance.now());
    this.stallSince = 0;
    this.stallReleased = false;
    this.dirty = true;
    return rate;
  }

  /** K do shuttle: para onde está. */
  shuttleStop() {
    this.pause();
  }

  getShuttleRate(): number {
    return usePlayback.getState().playing ? this.shuttleRate : 0;
  }

  seek(t: number, opts?: { mode?: PlayheadMode; magnetTh?: number }) {
    const pb = usePlayback.getState();
    let target = Math.max(0, Math.min(pb.duration, t));
    const mode = opts?.mode ?? "free";
    if (mode === "frames") {
      // quadro a quadro: a seta pula em passos de 1 frame
      const fps = useProject.getState().project.fps || 30;
      target = Math.round(target * fps) / fps;
    } else if (mode === "magnet") {
      // magnético: gruda na borda dos clipes ao passar perto (estilo Kdenlive)
      const th = opts?.magnetTh ?? 0.08;
      const clips = flattenClips(useProject.getState().clips);
      let best = target;
      let bestD = th;
      for (const c of clips) {
        for (const p of [c.start, clipEnd(c)]) {
          const d = Math.abs(target - p);
          if (d < bestD) {
            bestD = d;
            best = p;
          }
        }
      }
      target = Math.max(0, Math.min(pb.duration, best));
    }
    if (mode === "smooth" && !pb.playing) {
      this.glideTo(target);
      return;
    }
    this.glideTarget = null;
    cancelAnimationFrame(this.glideRaf);
    this.glideRaf = 0;
    usePlayback.getState().setPlayhead(target);
    // v9.4.1: seek durante o play re-ancora o relógio no novo instante
    if (pb.playing) {
      this.anchorClock(target, performance.now());
      this.stallSince = 0;
      this.stallReleased = false;
    }

    this.syncMedia(target, pb.playing);
    this.updateAudio(target);
    this.renderPreview(target);
    this.dirty = false;
  }

  /** seta deslizando com inércia até o alvo */
  private glideTo(target: number) {
    this.glideTarget = target;
    if (this.glideRaf) return; // deslize já em andamento
    const step = () => {
      this.glideRaf = 0;
      const tgt = this.glideTarget;
      if (tgt === null) return;
      const cur = usePlayback.getState().playhead;
      const d = tgt - cur;
      if (Math.abs(d) < 0.008) {
        usePlayback.getState().setPlayhead(tgt);
        this.glideTarget = null;
        this.dirty = true;
        return;
      }
      usePlayback.getState().setPlayhead(cur + d * 0.3);
      this.dirty = true;
      this.glideRaf = requestAnimationFrame(step);
    };
    this.glideRaf = requestAnimationFrame(step);
  }

  nudgeFrames(n: number) {
    const { project } = useProject.getState();
    const pb = usePlayback.getState();
    this.seek(pb.playhead + n / project.fps);
  }

  markDirty() {
    this.dirty = true;
  }
}

export const engine = new PlaybackEngine();

// hook de depuração/testes (estado do player + store) — só em dev
if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
  (window as unknown as { __gcEngine?: PlaybackEngine }).__gcEngine = engine;
  // getters lazy: store ⇄ playback tem import circular — acessar o binding no
  // module-level estoura TDZ (ReferenceError)
  (window as unknown as { __gcStore?: unknown }).__gcStore = {
    get useProject() {
      return useProject;
    },
    get usePlayback() {
      return usePlayback;
    },
  };
}
