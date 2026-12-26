"use client";
/**
 * GalaxyIntro v3 — abertura do GalaxyCut manual (pedido do Lucas, 17/12/2026).
 * Coreografia (~3,6 s, relógio-mestre único, repete em TODA entrada):
 *   0.00–0.65  editor de vidro RETO, clipes entram, mouse clica no play (som)
 *   0.65–1.55  timeline INCLINA na HORIZONTAL (rotateY 42°): esquerda
 *              perto, lado DIREITO recua pro fundo
 *   1.30–2.35  clipe herói + playhead viajam esquerda→direita até o fundo
 *   2.35       EXPLODE lá no fundo, à direita (anel + 150 partículas)
 *   2.35–3.25  explosão VEM até a tela (partículas z→câmera + clarão + whoosh)
 *   3.00–3.60  app revelado através do clarão, direto na tela do app
 *              (sem menu de idioma depois — o app já tem a tela de idioma).
 * Skip/Esc/Enter/Espaço saem na hora. Reduced-motion: estático curto, sem som.
 * Clique do play: som REAL de mouse ("left mouse click" por Gee-Jay,
 * CC0 — freesound.org/people/Gee-Jay/sounds/172503), embutido em MP3.
 * Som só aqui (Configurações → Sons da abertura, padrão ligado).
 * Autoplay é DETECTADO a cada entrada: sonda o AudioContext — se já
 * nasce "running" (navegador permite, ex.: pessoa já interagiu com o
 * site antes), a intro entra DIRETO com som, sem clique. Só se estiver
 * suspenso aparece a entrada mínima ("Clique para entrar"), que
 * destrava o áudio ANTES de o relógio começar — clique+whoosh
 * sincronizados. Com som desligado (ou reduced-motion), entra direto,
 * sem portão e sem som. A preferência de som persiste nas Configurações.
 */
import { useEffect, useRef, useState } from "react";
import styles from "./GalaxyIntro.module.css";
import { useT } from "@/lib/editor/i18n";
import { useSettings } from "@/lib/editor/settings";

const TOTAL = 3600, CLICK = 650, TILT0 = 650, TILT1 = 1550, RUN0 = 1300, BOOM = 2350, REVEAL = 3000;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeIn = (p: number) => p * p * p;
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const expoOut = (p: number) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));

function audioCtx() {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return AC ? new AC() : null;
}
const CLICK_WAV = "data:audio/wav;base64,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";
type IntroAudio = {
  ctx: AudioContext;
  master: GainNode;
  clickBuffer: AudioBuffer | null;
  clickPlayed: boolean;
  whooshPlayed: boolean;
  ready: Promise<void>;
};

function createIntroAudio(): IntroAudio | null {
  const ctx = audioCtx();
  if (!ctx) return null;
  // Limiter de verdade: pico alto e audível no alto-falante do celular,
  // sem clipar. O clique foi remontado (down+up juntos, 91 ms), comprimido
  // e normalizado: pico -1,3 dB, média -19,7 dB (antes: pico estourado
  // 0,3 dB só aos 145 ms e média -27,9 dB — tarde e baixo).
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  const master = ctx.createGain();
  master.gain.value = 0.98;
  master.connect(limiter);
  limiter.connect(ctx.destination);
  const state: IntroAudio = {
    ctx, master, clickBuffer: null, clickPlayed: false, whooshPlayed: false,
    ready: Promise.resolve(),
  };
  state.ready = (async () => {
    try {
      const bytes = Uint8Array.from(atob(CLICK_WAV.split(",")[1]), (c) => c.charCodeAt(0));
      state.clickBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0) as ArrayBuffer);
    } catch { /* sem buffer: whoosh ainda funciona */ }
  })();
  return state;
}

function playClickAt(audio: IntroAudio, when: number) {
  if (audio.clickPlayed) return;
  audio.clickPlayed = true;
  const at = Math.max(when, audio.ctx.currentTime);
  const gain = audio.ctx.createGain();
  gain.gain.value = 1.15;
  gain.connect(audio.master);
  if (audio.clickBuffer) {
    const src = audio.ctx.createBufferSource();
    src.buffer = audio.clickBuffer;
    src.connect(gain);
    src.start(at);
    return;
  }
  // Fallback audível se decodeAudioData travar/falhar num aparelho: dois
  // transientes curtos (down+up), sem depender do WAV embutido.
  for (const [offset, freq, level] of [[0, 2100, 0.9], [0.045, 1500, 0.65]] as const) {
    const osc = audio.ctx.createOscillator(); osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, at + offset);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.45, at + offset + 0.035);
    const g = audio.ctx.createGain();
    g.gain.setValueAtTime(0.0001, at + offset);
    g.gain.exponentialRampToValueAtTime(level, at + offset + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, at + offset + 0.045);
    osc.connect(g); g.connect(gain);
    osc.start(at + offset); osc.stop(at + offset + 0.055);
  }
}

/** Whoosh sincronizado: cresce a partir de BOOM-380 ms, pico logo após a
 *  explosão visual (BOOM) + baque grave curto. Se o desbloqueio vier tarde,
 *  entra na fase atual do envelope em vez de atrasar o som inteiro. */
function playWhooshAt(audio: IntroAudio, boomCtxTime: number) {
  if (audio.whooshPlayed) return;
  audio.whooshPlayed = true;
  const { ctx, master } = audio;
  const now = ctx.currentTime;
  const start = Math.max(now, boomCtxTime - 0.38);
  const len = Math.floor(ctx.sampleRate * 1.3);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    last = last * 0.72 + white * 0.28; // ruído mais encorpado p/ celular
    d[i] = last * 2.4;
  }
  const src = ctx.createBufferSource(); src.buffer = buf;
  const filter = ctx.createBiquadFilter(); filter.type = "bandpass"; filter.Q.value = 0.9;
  filter.frequency.setValueAtTime(320, start);
  filter.frequency.exponentialRampToValueAtTime(4200, boomCtxTime + 0.12);
  filter.frequency.exponentialRampToValueAtTime(700, boomCtxTime + 0.85);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.28, Math.max(start + 0.01, boomCtxTime - 0.1));
  gain.gain.exponentialRampToValueAtTime(0.78, boomCtxTime + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.0001, boomCtxTime + 0.9);
  src.connect(filter); filter.connect(gain); gain.connect(master);
  src.start(start, Math.max(0, now - start));
  src.stop(boomCtxTime + 0.95);
  // baque da explosão, no frame do BOOM
  const osc = ctx.createOscillator(); osc.type = "sine";
  osc.frequency.setValueAtTime(120, boomCtxTime);
  osc.frequency.exponentialRampToValueAtTime(42, boomCtxTime + 0.42);
  const thump = ctx.createGain();
  thump.gain.setValueAtTime(0.0001, boomCtxTime);
  thump.gain.exponentialRampToValueAtTime(0.5, boomCtxTime + 0.02);
  thump.gain.exponentialRampToValueAtTime(0.0001, boomCtxTime + 0.45);
  osc.connect(thump); thump.connect(master);
  osc.start(boomCtxTime); osc.stop(boomCtxTime + 0.5);
}

export function GalaxyIntro({ onDone }: { ready?: boolean; onDone: () => void }) {
  const t = useT();
  const [gone, setGone] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [entering, setEntering] = useState(false);
  const enterRef = useRef<(() => void) | null>(null);
  const introSound = useSettings((s) => s.introSound);
  const rootRef = useRef<HTMLElement>(null);
  const onDoneRef = useRef(onDone);
  useEffect(() => { onDoneRef.current = onDone; }, [onDone]);
  const doneRef = useRef(false);

  useEffect(() => {
    const root = rootRef.current; if (!root) return;
    const q = <T extends Element>(s: string) => root.querySelector<T>(s);
    const editor = q<HTMLDivElement>("[data-editor]")!, cursor = q<SVGSVGElement>("[data-cursor]")!;
    const playBtn = q<HTMLButtonElement>("[data-play]")!, hero = q<HTMLDivElement>("[data-hero]")!;
    const trail = q<HTMLDivElement>("[data-trail]")!, playhead = q<HTMLDivElement>("[data-playhead]")!;
    const vanish = q<HTMLDivElement>("[data-vanish]")!, flash = q<HTMLDivElement>("[data-flash]")!;
    const bar = q<HTMLDivElement>("[data-bar]")!, statusEl = q<HTMLElement>("[data-status]")!;
    const tc = q<HTMLElement>("[data-tc]")!, fx = q<HTMLCanvasElement>("[data-fx]")!;
    const stars = q<HTMLCanvasElement>("[data-stars]")!;
    const clips = Array.from(root.querySelectorAll<HTMLElement>("[data-clip]"));
    let clicked = false, boomed = false, raf = 0;
    let kickLoop: (() => void) | null = null;
    // aparelho fraco/tela pequena: menos partículas, sem rastro, blur menor
    const lowFx = matchMedia("(pointer: coarse)").matches || innerWidth <= 640;
    let laneW = 0;
    let tracksW = 0; // playhead mora em .tracks (inclui o rótulo), hero na lane
    const measureLane = () => {
      laneW = hero.parentElement?.clientWidth || innerWidth * 0.8;
      tracksW = playhead.parentElement?.clientWidth || laneW;
    };
    let lastTc = "";
    let lastGlow = -1;
    const reducedEarly = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const audio = reducedEarly || !useSettings.getState().introSound ? null : createIntroAudio();
    root.dataset.audioState = audio ? audio.ctx.state : "off";
    root.dataset.autoplay = audio ? "probing" : "off";
    // Detecção de autoplay a cada entrada (ver probeAutoplay abaixo):
    // permitido -> entra direto com som; bloqueado -> portão de clique.
    // O relógio da intro (introStart) só nasce quando o áudio está vivo
    // (ou sem som), então clique visual (650 ms) e whoosh (BOOM) caem
    // sincronizados nos dois caminhos.
    let introStart = audio ? Number.POSITIVE_INFINITY : performance.now();
    let started = !audio;
    let gateClicked = false;
    let probeTimer = 0;
    let onProbeAllow: (() => void) | null = null;
    const elapsed = () => (started ? performance.now() - introStart : 0);
    // Agenda clique+whoosh nos instantes visuais assim que o áudio libera.
    // Sem gesto o contexto nasce suspenso (autoplay): fica pendente e o
    // primeiro toque/tecla durante a intro desbloqueia e toca na hora.
    const tryScheduleAudio = () => {
      if (!audio || doneRef.current || !started) return;
      root.dataset.audioState = audio.ctx.state;
      if (audio.ctx.state !== "running") { setSoundBlocked(true); return; }
      setSoundBlocked(false);
      const nowCtx = audio.ctx.currentTime;
      const e = elapsed();
      // Whoosh NÃO espera o decode do clique: se decodeAudioData travar
      // num aparelho, antes ele bloqueava os dois sons.
      if (!audio.whooshPlayed && e < BOOM + 250) {
        playWhooshAt(audio, nowCtx + (BOOM - e) / 1000);
        root.dataset.whooshScheduled = "true";
      }
      if (!audio.clickPlayed && e < BOOM) {
        const delay = Math.max(0, CLICK - e);
        // No instante visual toca com o buffer se já decodificou; senão
        // usa o fallback sintetizado (audível) em vez de ficar mudo.
        window.setTimeout(() => {
          if (doneRef.current || audio.ctx.state !== "running") return;
          playClickAt(audio, audio.ctx.currentTime);
          root.dataset.clickScheduled = "true";
        }, delay);
      }
    };
    const scheduleAudio = () => {
      if (!audio || doneRef.current || !started) return;
      // resume() sem gesto pode ficar pendente pra sempre: não aguardar.
      try { void audio.ctx.resume().then(tryScheduleAudio).catch(() => {}); } catch { /* noop */ }
      window.setTimeout(tryScheduleAudio, 150);
      tryScheduleAudio();
    };
    const onAudioState = () => {
      // Durante a sonda, "running" = autoplay permitido: entra direto.
      if (!started) { onProbeAllow?.(); return; }
      tryScheduleAudio();
    };
    audio?.ctx.addEventListener("statechange", onAudioState);
    const unlock = (e: Event) => {
      if (!started) return; // antes do portão, quem destrava é o botão de entrar
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-skip]")) return; // Skip: sem som, sem travar
      if (e instanceof KeyboardEvent && ["Escape", "Enter", " "].includes(e.key)) return;
      if (audio) {
        // Dentro do gesto: resume + buffer silencioso destrava iOS/Android
        // que ignoram resume chamado fora do handler.
        try {
          const silent = audio.ctx.createBufferSource();
          silent.buffer = audio.ctx.createBuffer(1, 1, audio.ctx.sampleRate);
          silent.connect(audio.ctx.destination); silent.start(0);
        } catch { /* noop */ }
      }
      scheduleAudio();
    };
    addEventListener("pointerdown", unlock, true);
    addEventListener("touchstart", unlock, { capture: true, passive: true });
    addEventListener("keydown", unlock, true);

    const drawStars = () => {
      const x = stars.getContext("2d"); if (!x) return;
      let s = 42; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      // só redimensiona quando o tamanho muda (resize de canvas realoca e
      // limpa — fazer isso à toa custava um frame inteiro no celular)
      if (stars.width !== innerWidth) stars.width = innerWidth;
      if (stars.height !== innerHeight) stars.height = innerHeight;
      x.clearRect(0, 0, stars.width, stars.height);
      for (let i = 0; i < 130; i++) {
        x.globalAlpha = 0.15 + rnd() * 0.6;
        x.fillStyle = rnd() > 0.8 ? "#86efac" : "#cbd5e1";
        x.beginPath(); x.arc(rnd() * stars.width, rnd() * stars.height, rnd() * 1.4 + 0.3, 0, 7); x.fill();
      }
    };
    drawStars(); measureLane();

    const P: { vx: number; vy: number; vz: number; size: number; col: string; spin: number }[] = [];
    { let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      const cols = ["#ffffff", "#86efac", "#22c55e", "#93c5fd", "#fbbf24"];
      for (let i = 0; i < (lowFx ? 80 : 150); i++) {
        const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.6);
        P.push({ vx: Math.cos(a) * r, vy: Math.sin(a) * r * 0.72, vz: 0.55 + rnd() * 0.9,
          size: 0.6 + rnd() * 2.2, col: cols[i % cols.length], spin: rnd() * 6.28 });
      } }
    const drawFx = (time: number) => {
      if (time < BOOM) return; // antes da explosão: nem toca no canvas
      if (fx.width !== innerWidth) fx.width = innerWidth;
      if (fx.height !== innerHeight) fx.height = innerHeight;
      const c = fx.getContext("2d"); if (!c) return;
      const p = seg(time, BOOM, TOTAL - 150), cx = innerWidth * 0.68, cy = innerHeight * 0.60;
      c.clearRect(0, 0, fx.width, fx.height);
      const ring = easeOut(seg(time, BOOM, BOOM + 750));
      c.globalAlpha = (1 - ring) * 0.85; c.strokeStyle = "#bbf7d0"; c.lineWidth = 2 + ring * 26;
      c.beginPath(); c.arc(cx, cy, 10 + ring * Math.max(innerWidth, innerHeight) * 0.85, 0, 7); c.stroke();
      for (const pt of P) {
        const z = 1 - p * pt.vz * 1.15; if (z <= 0.04) continue;
        const sc = 1 / Math.max(z, 0.05), spread = 46 * sc;
        const x = cx + pt.vx * spread * 3.2, y = cy + pt.vy * spread * 3.2 + p * p * 60;
        if (x < -60 || x > innerWidth + 60 || y < -60 || y > innerHeight + 60) continue;
        const sz = pt.size * sc * 1.5, alpha = clamp(p * 6) * clamp(z * 2.2);
        c.globalAlpha = alpha; c.fillStyle = pt.col;
        c.save(); c.translate(x, y); c.rotate(pt.spin + p * 4);
        c.fillRect(-sz / 2, -sz / 2, sz, sz * 0.62); c.restore();
        if (!lowFx) { // rastro: stroke por partícula, só no desktop
          c.globalAlpha = alpha * 0.4; c.strokeStyle = pt.col; c.lineWidth = Math.max(1, sz * 0.3);
          c.beginPath(); c.moveTo(x, y); c.lineTo(cx + (x - cx) * 0.86, cy + (y - cy) * 0.86); c.stroke();
        }
      }
      c.globalAlpha = 1;
    };

    const render = (time: number) => {
      // leitura de layout ANTES das escritas de estilo (sem thrash)
      const playRect = time < CLICK + 260 ? playBtn.getBoundingClientRect() : null;
      bar.style.transform = `scaleX(${Math.min(1, time / TOTAL)})`;
      const tcText = "00:0" + Math.floor(time / 1000) + ":" +
        String(Math.floor((time % 1000) / 33)).padStart(2, "0");
      if (tcText !== lastTc) { lastTc = tcText; tc.textContent = tcText; }
      const rise = easeOut(seg(time, 0, 520));
      const tilt = easeInOut(seg(time, TILT0, TILT1));
      const push = lerp(1, 1.07, easeIn(seg(time, RUN0, BOOM)));
      const shake = time > BOOM && time < BOOM + 260
        ? Math.sin((time - BOOM) * 0.11) * 3 * (1 - (time - BOOM) / 260) : 0;
      const dissolve = seg(time, BOOM + 120, BOOM + 620);
      editor.style.opacity = String(rise * (1 - dissolve));
      editor.style.filter = dissolve ? `blur(${dissolve * (lowFx ? 8 : 16)}px) brightness(${1 + dissolve * 1.6})` : "none";
      editor.style.transform =
        `translate(-50%,${lerp(-46, -50, rise)}%) translateX(${shake + tilt * Math.min(170, innerWidth * 0.16)}px)` +
        ` rotateY(${lerp(0, 42, tilt)}deg) scale(${lerp(0.97, 1, rise) * push})`;
      clips.forEach((c, i) => {
        const p = easeOut(seg(time, 120 + i * 70, 520 + i * 70));
        c.style.opacity = String(p);
        c.style.transform = `translateY(${(1 - p) * 10}px) scaleX(${lerp(0.9, 1, p)})`;
      });
      const r = playRect;
      if (time < CLICK + 260 && r) {
        const p = easeInOut(seg(time, 90, CLICK));
        const x = lerp(innerWidth * 0.14, r.left + r.width * 0.6, p);
        const y = lerp(innerHeight * 0.88, r.top + r.height * 0.55, p) - Math.sin(p * Math.PI) * 64;
        cursor.style.transform = `translate(${x}px,${y}px)`;
        cursor.style.opacity = String(seg(time, 60, 220) * (1 - seg(time, CLICK + 60, CLICK + 260)));
        if (p > 0.94) playBtn.classList.add(styles.hot);
      } else cursor.style.opacity = "0";
      if (time >= CLICK && !clicked) {
        clicked = true; playBtn.textContent = "❚❚"; statusEl.textContent = "Let's edit!";
        const rip = document.createElement("i"); rip.className = styles.ripple; playBtn.appendChild(rip);
        scheduleAudio(); // toca no instante do clique visual (ou no 1º gesto)
      }
      const run = Math.pow(seg(time, RUN0, BOOM), 2.1);
      const hx = lerp(1.5, 76, run);
      // hero/playhead/trail só por transform (left/width forçavam layout)
      hero.style.transformOrigin = "left center";
      hero.style.transform = `translateX(${(hx / 100) * laneW}px) scaleX(${1 - run * 0.55}) scaleY(${1 - run * 0.12})`;
      playhead.style.transform = `translateX(${((hx + 8) / 100) * tracksW}px)`;
      hero.style.opacity = String(seg(time, RUN0 - 260, RUN0 + 120) * (time >= BOOM ? 0 : 1));
      const glow = Math.round((22 + run * 46) / 8) * 8; // quantizado: repaint só em degraus
      if (glow !== lastGlow) { lastGlow = glow; hero.style.boxShadow = `0 0 ${glow}px rgba(34,197,94,.95)`; }
      trail.style.transformOrigin = "left center";
      trail.style.transform = `translateX(${(Math.max(0, hx - 26 * run) / 100) * laneW}px) scaleX(${run})`;
      trail.style.opacity = String(run * (time >= BOOM ? 0 : 1));
      playhead.style.opacity = String(time >= BOOM ? 0 : 1);
      const near = seg(time, BOOM - 520, BOOM);
      vanish.style.opacity = String(time >= BOOM ? 0 : near);
      vanish.style.transform = `translate(-50%,-50%) scale(${0.4 + near * 1.5})`;
      if (time >= BOOM && !boomed) { boomed = true; scheduleAudio(); }
      drawFx(time);
      const fl = seg(time, BOOM, BOOM + 680), flOut = seg(time, REVEAL + 160, TOTAL);
      flash.style.opacity = String(expoOut(fl) * 0.88 * (1 - flOut));
      flash.style.transform = `scale(${lerp(0.35, 2.6, easeOut(fl))})`;
      root.style.opacity = String(1 - seg(time, REVEAL + 180, TOTAL));
    };

    // portão de entrada: um render parado (sem rAF infinito drenando o
    // celular enquanto a pessoa não toca); resize redesenha uma vez
    const renderGate = () => {
      render(520);
      cursor.style.opacity = "0";
      bar.style.transform = "scaleX(0)";
      if (lastTc !== "00:00:00") { lastTc = "00:00:00"; tc.textContent = "00:00:00"; }
    };
    const onResize = () => {
      drawStars();
      measureLane();
      if (!started && !doneRef.current) renderGate();
    };
    addEventListener("resize", onResize);

    const finish = () => {
      if (doneRef.current) return;
      doneRef.current = true;
      cancelAnimationFrame(raf);
      // pulou antes da explosão: cancela sons agendados; fim natural deixa o whoosh fechar
      if (audio && elapsed() < BOOM) void audio.ctx.close().catch(() => {});
      else if (audio) setTimeout(() => void audio.ctx.close().catch(() => {}), 1400);
      setGone(true);
      setTimeout(() => onDoneRef.current(), 440);
    };
    const beginIntro = (source: "auto" | "gate") => {
      if (started || doneRef.current) return;
      started = true;
      introStart = performance.now();
      root.dataset.entered = "true";
      root.dataset.autoplay = source === "auto" ? "allowed" : "blocked";
      root.dataset.audioState = audio ? audio.ctx.state : "off";
      setWaiting(false); setEntering(false);
      measureLane();
      scheduleAudio();
      kickLoop?.();
    };
    // Sonda de autoplay: contexto já "running" ou resume() que libera
    // sem gesto = navegador permite -> intro direta com som, sem clique.
    // Suspenso após a sonda = bloqueado -> mostra o portão. Se o resume
    // liberar tarde (aparelho lento), entra sozinho e o portão some.
    const probeAutoplay = () => {
      if (!audio || started || doneRef.current) return;
      if (audio.ctx.state === "running") { beginIntro("auto"); return; }
      const allow = () => {
        if (started || gateClicked || doneRef.current) return;
        if (audio.ctx.state === "running") beginIntro("auto");
      };
      onProbeAllow = allow;
      // Atalho quando o navegador já declara a política (Chrome):
      // "disallowed" mostra o portão na hora, sem esperar a sonda.
      try {
        const nav = navigator as Navigator & { getAutoplayPolicy?: (t: string) => string };
        if (nav.getAutoplayPolicy?.("audiocontext") === "disallowed") {
          root.dataset.autoplay = "blocked";
          root.dataset.audioState = audio.ctx.state;
          setWaiting(true);
          return;
        }
      } catch { /* sem a API: segue a sonda pelo resume */ }
      try { void audio.ctx.resume().then(allow).catch(() => {}); } catch { /* noop */ }
      probeTimer = window.setTimeout(() => {
        if (started || doneRef.current) return;
        if (audio.ctx.state === "running") { allow(); return; }
        root.dataset.autoplay = "blocked";
        root.dataset.audioState = audio.ctx.state;
        setWaiting(true);
      }, 300);
    };
    const enter = () => {
      if (started || doneRef.current || !audio) return;
      gateClicked = true;
      setEntering(true);
      // Dentro do gesto: buffer silencioso + resume destravam iOS/Android.
      try {
        const silent = audio.ctx.createBufferSource();
        silent.buffer = audio.ctx.createBuffer(1, 1, audio.ctx.sampleRate);
        silent.connect(audio.ctx.destination); silent.start(0);
      } catch { /* noop */ }
      const begin = () => beginIntro("gate");
      // Espera o resume (teto curto) pra o relógio nascer com áudio vivo;
      // se demorar, começa mesmo assim e o statechange agenda ao liberar.
      let began = false;
      const beginOnce = () => { if (!began) { began = true; begin(); } };
      try { void audio.ctx.resume().then(beginOnce).catch(beginOnce); } catch { beginOnce(); }
      window.setTimeout(beginOnce, 400);
    };
    enterRef.current = enter;
    probeAutoplay();
    const onKey = (e: KeyboardEvent) => {
      if (!started && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); enter(); return; }
      if (["Escape", "Enter", " "].includes(e.key)) finish();
    };
    addEventListener("keydown", onKey);
    q<HTMLButtonElement>("[data-skip]")?.addEventListener("click", finish);
    // aba oculta no meio da intro: encerra (relógio de parede seguiria
    // correndo e a pessoa voltaria pra um clarão/revelação pela metade)
    const onVisibility = () => { if (document.hidden) finish(); };
    document.addEventListener("visibilitychange", onVisibility);

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let reducedTimer = 0;
    if (reduced) {
      cursor.style.display = "none";
      render(REVEAL);
      reducedTimer = window.setTimeout(finish, 450);
    } else {
      const frame = (now: number) => {
        raf = 0;
        if (!started) { renderGate(); return; } // parado até entrar (kickLoop religa)
        const time = now - introStart;
        render(Math.min(time, TOTAL));
        if (time >= TOTAL) { finish(); return; }
        if (!doneRef.current) raf = requestAnimationFrame(frame);
      };
      kickLoop = () => { if (!raf && !doneRef.current) raf = requestAnimationFrame(frame); };
      kickLoop();
    }
    return () => {
      cancelAnimationFrame(raf); clearTimeout(reducedTimer); clearTimeout(probeTimer);
      removeEventListener("keydown", onKey); removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("pointerdown", unlock, true);
      removeEventListener("touchstart", unlock, true);
      removeEventListener("keydown", unlock, true);
      audio?.ctx.removeEventListener("statechange", onAudioState);
      enterRef.current = null;
    };
  }, []);

  return (
    <section ref={rootRef} role="dialog" aria-label="GalaxyCut opening"
      className={`${styles.intro} ${gone ? styles.gone : ""}`}>
      <canvas data-stars className={styles.stars} aria-hidden />
      <div className={styles.stage}>
        <div data-editor className={styles.editor}>
          <div className={styles.bar}>
            <i className={styles.dot} style={{ background: "#f87171" }} />
            <i className={styles.dot} style={{ background: "#fbbf24" }} />
            <i className={styles.dot} style={{ background: "#22c55e" }} />
            <b>GalaxyCut</b><span>timeline</span>
            <span data-tc className={styles.rec}>00:00:00</span>
          </div>
          <div className={styles.preview}>
            <button data-play type="button" aria-label="Play" className={styles.playBtn}>▶</button>
          </div>
          <div className={styles.ruler} aria-hidden />
          <div className={styles.tracks}>
            <div data-playhead className={styles.playhead} aria-hidden />
            <div className={styles.track}><label>V2</label><div className={styles.lane}>
              <div data-clip className={`${styles.clip} ${styles.v2}`} style={{ width: "26%" }} />
              <div data-clip className={`${styles.clip} ${styles.v2}`} style={{ width: "38%" }} />
              <div data-clip className={`${styles.clip} ${styles.v2}`} style={{ width: "20%" }} />
            </div></div>
            <div className={styles.track}><label>V1</label><div className={styles.lane}>
              <div data-trail className={styles.trail} />
              <div data-hero className={styles.hero} />
              <div data-clip className={`${styles.clip} ${styles.v1}`} style={{ width: "44%" }} />
              <div data-clip className={`${styles.clip} ${styles.v1}`} style={{ width: "30%" }} />
              <div data-clip className={`${styles.clip} ${styles.v1}`} style={{ width: "16%" }} />
            </div></div>
            <div className={styles.track}><label>A1</label><div className={styles.lane}>
              <div data-clip className={`${styles.clip} ${styles.a1}`} style={{ width: "92%" }} />
            </div></div>
          </div>
          <div className={styles.foot}>
            <small data-status>{t("intro.loading")}</small>
            <span className={styles.brand}>GALAXYCUT</span>
          </div>
        </div>
      </div>
      <div data-vanish className={styles.vanish} aria-hidden />
      <canvas data-fx className={styles.fx} aria-hidden />
      <div data-flash className={styles.flash} aria-hidden />
      <svg data-cursor className={styles.cursor} viewBox="0 0 24 24" aria-hidden>
        <path d="M5 3l14 7-6.5 1.8L9 18z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
      {waiting && !gone && (
        <button data-enter type="button" autoFocus disabled={entering}
          className={styles.enterGate} onPointerDown={() => enterRef.current?.()}
          aria-label={t("intro.tapToEnter")}>
          <span className={styles.enterPill}>
            <span className={styles.enterPlay} aria-hidden>▶</span>
            <span className={styles.enterText}>
              <b>{t("intro.tapToEnter")}</b>
              <small>{t("intro.tapToEnterHint")}</small>
            </span>
          </span>
        </button>
      )}
      {introSound && !waiting && soundBlocked && !gone && (
        <button data-sound-unlock type="button" className={styles.soundHint}>{t("intro.tapSound")}</button>
      )}
      <button data-skip type="button" className={styles.skip}>{t("intro.skip")}</button>
      <div data-bar className={styles.progress} aria-hidden />
    </section>
  );
}
