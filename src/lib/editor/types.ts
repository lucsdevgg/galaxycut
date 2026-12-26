// GalaxyCut — tipos do projeto de edição
import type { VoiceFxId, VoiceFxParams } from "./voiceFx";
import type { ChromaKeyParams } from "./chromaKey";
import type { ColorGrade } from "./colorGrade";
import { sampleCorrection, type StabilizeData } from "./stabilize";
export type { StabilizeData, StabilizePoint } from "./stabilize";
export type { ColorGrade, HslRange, HslAdjust, LutData } from "./colorGrade";
export type { ChromaKeyParams } from "./chromaKey";
import { trimmedTimeMap, type SpeedCurvePoint } from "./timeMap";
export type { SpeedCurvePoint } from "./timeMap";

export type ClipKind = "video" | "image" | "audio" | "text" | "compound";
export type TrackKind = "video" | "audio" | "text";

/** Palavra com tempo de fala (karaokê da legenda). Tempos relativos ao INÍCIO do clipe. */
export interface KaraokeWord {
  w: string;
  s: number; // começo (s, relativo ao clipe)
  e: number; // fim (s, relativo ao clipe)
}

export interface TextProps {
  content: string;
  font: string;
  size: number; // px no espaço do projeto
  color: string;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  strokeColor: string;
  strokeW: number;
  shadow: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
  bg: string; // "" = sem caixa
  bgPad: number;
  bgRadius: number;
  // ---- efeito de máquina de escrever (typewriter) ----
  typewriter?: boolean;
  typewriterSpeed?: number;
  // ---- karaokê / destaque de palavra ativa ----
  words?: KaraokeWord[]; // tempos por palavra (gerado pela IA ou estimado)
  highlight: boolean; // destacar palavra atual
  highlightColor: string; // cor da palavra ativa ("" = usar highlightGradient)
  highlightGradient: string; // cores separadas por "," p/ modo arco-íris
  highlightScale: number; // 1 = normal, 1.15 = pop
  highlightAnim: "none" | "colorOnly" | "pop" | "bounce" | "pulse" | "box" | "glow" | "typewriter";
  highlightBg?: string; // cor de fundo da palavra ativa (quando highlightAnim === "box")
  highlightBgPad?: number;
  highlightBgRadius?: number;
  uppercase?: boolean;
}

// ---------- transições ----------
export type TransitionType =
  | "none"
  | "fade" // fade passando pelo preto
  | "dissolve" // crossfade direto
  | "slideLeft" // entra empurrando da direita
  | "slideRight" // entra empurrando da esquerda
  | "slideUp" // v9.2: empurrão vertical
  | "slideDown" // v9.2
  | "wipeLeft" // cortina revelando da esquerda
  | "wipeRight" // cortina revelando da direita
  | "wipeUp" // v9.2: cortina vertical
  | "wipeDown" // v9.2
  | "zoom" // zoom in entrando
  | "zoomOut" // v9.2: começa colado e afasta até encaixar
  | "spin" // v9.2: giro 3D com escala
  | "glitchT" // v9.2: fatias + RGB na virada
  | "whipPan" // v9.2: chicote lateral com desfoque (estilo vlog)
  | "blinds" // v9.2: persianas verticais
  | "iris" // v9.2: círculo crescendo do centro
  | "flash" // clarão branco
  | "blurIn" // do borrado pro nítido
  // ---- v9.4 ----
  | "crosszoom" // zoom cruzado: um entra crescendo enquanto o outro sai
  | "fadeWhite" // passando pelo branco
  | "spinblur" // giro com desfoque na virada
  | "split" // cortina dividida: metades abrem em direções opostas
  | "filmBurnT" // queimadura de película na virada
  | "zoomRota"; // zoom giratório

export interface Transition {
  type: TransitionType;
  duration: number; // segundos
}

export const TRANSITIONS: { type: TransitionType; label: string; icon: string }[] = [
  { type: "none", label: "Nenhuma", icon: "∅" },
  { type: "dissolve", label: "Dissolver", icon: "◧" },
  { type: "fade", label: "Fade preto", icon: "◐" },
  { type: "slideLeft", label: "Deslizar ←", icon: "⇤" },
  { type: "slideRight", label: "Deslizar →", icon: "⇥" },
  { type: "slideUp", label: "Empurrar ↑", icon: "⇡" },
  { type: "slideDown", label: "Empurrar ↓", icon: "⇣" },
  { type: "wipeLeft", label: "Cortina ←", icon: "▤" },
  { type: "wipeRight", label: "Cortina →", icon: "▥" },
  { type: "wipeUp", label: "Cortina ↑", icon: "▥" },
  { type: "wipeDown", label: "Cortina ↓", icon: "▤" },
  { type: "zoom", label: "Zoom", icon: "⤢" },
  { type: "zoomOut", label: "Zoom Afastando", icon: "⤡" },
  { type: "spin", label: "Giro 3D", icon: "⟳" },
  { type: "glitchT", label: "Glitch", icon: "👾" },
  { type: "whipPan", label: "Whip Pan", icon: "≫" },
  { type: "blinds", label: "Persianas", icon: "☰" },
  { type: "iris", label: "Íris (Círculo)", icon: "◯" },
  { type: "flash", label: "Clarão", icon: "✦" },
  { type: "blurIn", label: "Desfoque", icon: "≈" },
  { type: "crosszoom", label: "Cruzamento Zoom", icon: "⤢" },
  { type: "fadeWhite", label: "Fade Branco", icon: "◑" },
  { type: "spinblur", label: "Giro Desfocado", icon: "⟳" },
  { type: "split", label: "Cortina Dividida", icon: "⇥⇤" },
  { type: "filmBurnT", label: "Queimadura de Filme", icon: "🔥" },
  { type: "zoomRota", label: "Zoom Giratório", icon: "◎" },
];

// ---------- KEYFRAMES (CapCut Quadros-chave ◆) ----------
export type KeyframeEasing = "linear" | "easeIn" | "easeOut" | "easeInOut" | "spring" | "bounce";

export interface Keyframe {
  id: string;
  time: number; // segundos relativos ao início do clipe (0..duration)
  x?: number; // posição horizontal -1..1
  y?: number; // posição vertical -1..1
  scale?: number; // escala/zoom (0.1..4)
  rotation?: number; // rotação em graus (-180..180)
  opacity?: number; // opacidade 0..1
  blur?: number; // desfoque px @1080
  brightness?: number; // brilho
  contrast?: number; // contraste
  saturation?: number; // saturação
  hue?: number; // matiz
  easing?: KeyframeEasing;
}

// ---------- ANIMAÇÕES PRONTAS (CapCut Estilo 1-clique) ----------
export type AnimationInType =
  | "none"
  | "typewriter"
  | "zoomIn"
  | "zoomOut"
  | "slideLeft"
  | "slideRight"
  | "slideUp"
  | "slideDown"
  | "spinIn"
  | "bounceIn"
  | "fadeIn"
  | "wipeRight"
  | "dropIn"
  | "popIn"
  | "blurIn"
  | "shakeIn"
  | "flipInX"
  | "flipInY"
  // ---- v9.4 ----
  | "elasticIn"
  | "sideBounce"
  | "swingIn"
  | "zoomBlurIn";

export type AnimationOutType =
  | "none"
  | "zoomOut"
  | "slideLeft"
  | "slideRight"
  | "slideUp"
  | "slideDown"
  | "spinOut"
  | "fadeOut"
  | "sinkDown"
  | "blurOut"
  | "popOut"
  // ---- v9.4 ----
  | "shrinkSpin"
  | "fallOut"
  | "flipOut";

export type AnimationComboType =
  | "none"
  | "pulse"
  | "float"
  | "shake"
  | "swing"
  | "spin"
  | "heartbeat"
  | "glitchHop"
  | "wave"
  | "breathe"
  | "pendulum"
  // ---- v9.4 ----
  | "spring"
  | "wobbleX"
  | "jelly";

export interface ClipAnimation {
  inType?: AnimationInType;
  inDuration?: number; // segundos (ex: 0.5)
  outType?: AnimationOutType;
  outDuration?: number; // segundos (ex: 0.5)
  comboType?: AnimationComboType;
  comboSpeed?: number; // 0.5..2 (default 1)
}

export const ANIMATIONS_IN: { type: AnimationInType; label: string; icon: string }[] = [
  { type: "none", label: "Nenhuma", icon: "∅" },
  { type: "typewriter", label: "Máquina de Escrever", icon: "⌨️" },
  { type: "zoomIn", label: "Zoom Entrada", icon: "🔍" },
  { type: "zoomOut", label: "Zoom Afastando", icon: "🔎" },
  { type: "slideLeft", label: "Deslizar Esquerda", icon: "⬅️" },
  { type: "slideRight", label: "Deslizar Direita", icon: "➡️" },
  { type: "slideUp", label: "Subir", icon: "⬆️" },
  { type: "slideDown", label: "Descer", icon: "⬇️" },
  { type: "spinIn", label: "Giro 360°", icon: "🔄" },
  { type: "bounceIn", label: "Pulo Elástico", icon: "⚡" },
  { type: "fadeIn", label: "Fade Suave", icon: "✨" },
  { type: "wipeRight", label: "Cortina", icon: "📑" },
  { type: "dropIn", label: "Queda de Cima", icon: "🎯" },
  { type: "popIn", label: "Pop / Impacto", icon: "💥" },
  { type: "blurIn", label: "Foco Nítido", icon: "🌫️" },
  { type: "shakeIn", label: "Entrada com Tremor", icon: "📳" },
  { type: "flipInX", label: "Giro 3D Vertical", icon: "🔁" },
  { type: "flipInY", label: "Giro 3D Horizontal", icon: "🔂" },
  { type: "elasticIn", label: "Elástica", icon: "🪀" },
  { type: "sideBounce", label: "Rebote Lateral", icon: "↩️" },
  { type: "swingIn", label: "Balanço Entrada", icon: "🎐" },
  { type: "zoomBlurIn", label: "Zoom Desfocado", icon: "🌀" },
];

export const ANIMATIONS_OUT: { type: AnimationOutType; label: string; icon: string }[] = [
  { type: "none", label: "Nenhuma", icon: "∅" },
  { type: "zoomOut", label: "Zoom Saída", icon: "🔍" },
  { type: "slideLeft", label: "Sair Esquerda", icon: "⬅️" },
  { type: "slideRight", label: "Sair Direita", icon: "➡️" },
  { type: "slideUp", label: "Subir Fora", icon: "⬆️" },
  { type: "slideDown", label: "Descer Fora", icon: "⬇️" },
  { type: "spinOut", label: "Giro Saída", icon: "🔄" },
  { type: "fadeOut", label: "Fade Saída", icon: "✨" },
  { type: "sinkDown", label: "Afundar", icon: "⚓" },
  { type: "blurOut", label: "Desfoque Saída", icon: "🌫️" },
  { type: "popOut", label: "Encolher Rápido", icon: "💥" },
  { type: "shrinkSpin", label: "Encolher Girando", icon: "🌪️" },
  { type: "fallOut", label: "Queda com Giro", icon: "🪂" },
  { type: "flipOut", label: "Giro 3D Saída", icon: "🔃" },
];

export const ANIMATIONS_COMBO: { type: AnimationComboType; label: string; icon: string }[] = [
  { type: "none", label: "Nenhum", icon: "∅" },
  { type: "pulse", label: "Pulsar Batida", icon: "💓" },
  { type: "float", label: "Flutuar Suave", icon: "🎈" },
  { type: "shake", label: "Vibração Contínua", icon: "📳" },
  { type: "swing", label: "Balanço Pêndulo", icon: "🔔" },
  { type: "spin", label: "Giro Contínuo", icon: "🎡" },
  { type: "heartbeat", label: "Batimento Cardíaco", icon: "❤️" },
  { type: "glitchHop", label: "Glitch Pulando", icon: "👾" },
  { type: "wave", label: "Onda Senoidal", icon: "🌊" },
  { type: "breathe", label: "Respiração Zoom", icon: "🫁" },
  { type: "pendulum", label: "Pêndulo Lateral", icon: "🕰️" },
  { type: "spring", label: "Mola Elástica", icon: "🧷" },
  { type: "wobbleX", label: "Ondulação Lateral", icon: "〰️" },
  { type: "jelly", label: "Gelatina", icon: "🍮" },
];

// ---------- EFEITOS VISUAIS (Continuous Post-Processing Effects) ----------
export type EffectType =
  | "shake"
  | "glitch"
  | "chromatic"
  | "vhs"
  | "flash"
  | "glow"
  | "vignette"
  | "radialBlur"
  | "pixelate"
  | "lightLeak"
  | "wave"
  | "fisheye"
  | "thermal"
  | "filmGrain"
  | "neonEdge"
  | "mirror"
  | "tiltShift"
  | "cyberpunk"
  | "noir"
  | "tealOrange"
  | "goldenHour"
  | "matrix"
  | "invert"
  | "duotone"
  | "emboss"
  // ---- v9.2: Pessoas & Beleza ----
  | "skinSmooth"
  | "beautyGlow"
  | "manGrade"
  | "womanGrade"
  | "kidPop"
  | "clarity"
  // ---- v9.2: Clima & Impacto ----
  | "lightning"
  | "godRays"
  | "rain"
  | "snowfall"
  | "sciFiScan"
  | "halftone"
  // ---- v9.4: ambiente & celebração & estilização ----
  | "fog"
  | "sparks"
  | "confetti"
  | "bubbles"
  | "neonGrid"
  | "mirrorV"
  | "filmBurn";

export interface ClipEffect {
  id: string;
  type: EffectType;
  enabled: boolean;
  intensity: number; // 0..2 (1 = padrão)
  speed?: number; // 0.1..3 (1 = normal)
  start?: number; // início relativo ao clipe em segundos (ex: 0 = início)
  duration?: number; // duração do efeito em segundos (undefined = clipe inteiro)
  params?: Record<string, number | string | boolean>;
}

export interface EffectMeta {
  type: EffectType;
  name: string;
  category: "motion" | "retro" | "light" | "stylize" | "people";
  icon: string;
  description: string;
  defaultIntensity: number;
}

export const EFFECT_CATALOG: EffectMeta[] = [
  // Impacto & Movimento
  { type: "shake", name: "Tremor de Câmera", category: "motion", icon: "📳", description: "Vibração e solavancos para ação, batidas musicais e sustos", defaultIntensity: 1 },
  { type: "glitch", name: "Glitch Digital", category: "motion", icon: "👾", description: "Distorção cibernética com cortes de linhas e interferência RGB", defaultIntensity: 1 },
  { type: "chromatic", name: "RGB Split (Aberração)", category: "motion", icon: "🌈", description: "Separação estilizada de canais vermelho, verde e azul", defaultIntensity: 1 },
  { type: "flash", name: "Flash Estroboscópico", category: "motion", icon: "⚡", description: "Clarões intensos periódicos para o ritmo das batidas", defaultIntensity: 1 },
  { type: "radialBlur", name: "Desfoque de Impacto", category: "motion", icon: "💥", description: "Zoom radial explosivo do centro para fora", defaultIntensity: 1 },
  { type: "wave", name: "Onda Líquida", category: "motion", icon: "🌊", description: "Distorção senoidal ondulada simulando água ou calor", defaultIntensity: 1 },

  // Retrô & VHS
  { type: "vhs", name: "Fita VHS / TV Antiga", category: "retro", icon: "📼", description: "Linhas de scanlines horizontais, ruído magnético e look vintage anos 80", defaultIntensity: 1 },
  { type: "filmGrain", name: "Granulação de Cinema", category: "retro", icon: "🎞️", description: "Textura orgânica de película cinematográfica 35mm", defaultIntensity: 1 },
  { type: "matrix", name: "Código Matrix", category: "retro", icon: "💻", description: "Tonalidade verde futurista com visual hacker", defaultIntensity: 1 },
  { type: "pixelate", name: "Pixel Art / 8-Bit", category: "retro", icon: "🕹️", description: "Pixelização retrô estilo videogame arcade e censura", defaultIntensity: 1 },

  // Luz & Brilho
  { type: "glow", name: "Brilho Neon / Bloom", category: "light", icon: "✨", description: "Aura luminosa suave e difusa nas áreas claras da cena", defaultIntensity: 1 },
  { type: "lightLeak", name: "Vazamento de Luz Solar", category: "light", icon: "☀️", description: "Feixes dourados e flares orgânicos de luz quente", defaultIntensity: 1 },
  { type: "vignette", name: "Vinheta Escura", category: "light", icon: "🎯", description: "Escurecimento suave nas bordas para focar no centro da ação", defaultIntensity: 1 },
  { type: "invert", name: "Negativo / Inversão", category: "light", icon: "🌓", description: "Inversão completa de cores para impacto visual ou pesadelo", defaultIntensity: 1 },

  // Cinema & Estilização
  { type: "tealOrange", name: "Teal & Orange", category: "stylize", icon: "🎬", description: "Color grading moderno de Hollywood (sombras ciano, tons quentes)", defaultIntensity: 1 },
  { type: "cyberpunk", name: "Cyberpunk Neon", category: "stylize", icon: "🌆", description: "Contraste vibrante azul ciano e rosa magenta futurista", defaultIntensity: 1 },
  { type: "goldenHour", name: "Golden Hour (Pôr do Sol)", category: "stylize", icon: "🌅", description: "Iluminação cinematográfica quente e tons dourados", defaultIntensity: 1 },
  { type: "noir", name: "Preto & Branco Noir", category: "stylize", icon: "🎩", description: "Preto e branco dramático de alto contraste com pretos profundos", defaultIntensity: 1 },
  { type: "duotone", name: "Duotone Pop", category: "stylize", icon: "🎨", description: "Bicolorização artística moderna de duas tonalidades", defaultIntensity: 1 },
  { type: "neonEdge", name: "Contorno Neon / Cyber", category: "stylize", icon: "⚡", description: "Detecção de bordas brilhantes estilo raio-x futurista", defaultIntensity: 1 },
  { type: "mirror", name: "Espelho Caledoscópio", category: "stylize", icon: "🪞", description: "Reflexão simétrica quádrupla hipnotizante", defaultIntensity: 1 },
  { type: "tiltShift", name: "Miniatura Tilt-Shift", category: "stylize", icon: "📸", description: "Desfoque seletivo superior/inferior simulando mundo miniatura", defaultIntensity: 1 },
  { type: "fisheye", name: "Lente Olho de Peixe", category: "stylize", icon: "🐟", description: "Curvatura convexa de lente ultra-angular estilo GoPro", defaultIntensity: 1 },
  { type: "thermal", name: "Visão Térmica", category: "stylize", icon: "🌡️", description: "Mapa de calor infravermelho simulando câmera militar", defaultIntensity: 1 },
  { type: "emboss", name: "Relevo 3D Metálico", category: "stylize", icon: "🗿", description: "Textura escultural em baixo-relevo de metal escovado", defaultIntensity: 1 },

  // Pessoas & Beleza (v9.2 — presets pra retrato: homem, mulher, criança…)
  { type: "skinSmooth", name: "Pele Suave (Beleza)", category: "people", icon: "🧖", description: "Filtro de beleza: suaviza a pele mantendo os detalhes dos olhos e do cabelo", defaultIntensity: 1 },
  { type: "beautyGlow", name: "Glow de Beleza", category: "people", icon: "💫", description: "Luz difusa quente que ilumina o rosto e disfarça imperfeições", defaultIntensity: 1 },
  { type: "manGrade", name: "Homem Cinema", category: "people", icon: "🕴️", description: "Cor masculina de cinema: aço frio, contraste forte e saturação contida", defaultIntensity: 1 },
  { type: "womanGrade", name: "Mulher Glow", category: "people", icon: "👩", description: "Tom rosado quente com bloom suave — pele iluminada estilo beauty", defaultIntensity: 1 },
  { type: "kidPop", name: "Criança Vibrante", category: "people", icon: "🧒", description: "Cores saltadas e brilho alto, visual alegre pra vídeos infantis", defaultIntensity: 1 },
  { type: "clarity", name: "Retrato Nítido", category: "people", icon: "🔎", description: "Clareza: realça contornos e olhar sem exagerar na saturação", defaultIntensity: 1 },

  // Clima & Impacto (v9.2)
  { type: "lightning", name: "Raio / Relâmpago", category: "motion", icon: "🌩️", description: "Descargas elétricas com clarões rápidos para cortes de tensão", defaultIntensity: 1 },
  { type: "godRays", name: "Raios de Luz (God Rays)", category: "light", icon: "🌞", description: "Feixes de luz diagonais atravessando a cena, estilo cinematográfico", defaultIntensity: 1 },
  { type: "rain", name: "Chuva na Tela", category: "motion", icon: "🌧️", description: "Gotas caindo com rincoins de vidro — clima melancólico/dramático", defaultIntensity: 1 },
  { type: "snowfall", name: "Neve", category: "motion", icon: "❄️", description: "Flocos de neve flutuando com profundidade, estilo natal/winter", defaultIntensity: 1 },
  { type: "sciFiScan", name: "Varredura Sci-Fi", category: "retro", icon: "🛸", description: "Linha de varredura futurista com brilho ciano estilo interface alienígena", defaultIntensity: 1 },
  { type: "halftone", name: "Quadrinho (Halftone)", category: "retro", icon: "🖨️", description: "Retícula de pontos de impressão estilo graphic novel retrô", defaultIntensity: 1 },

  // Clima & Celebração (v9.4)
  { type: "fog", name: "Névoa", category: "motion", icon: "🌫️", description: "Bancos de névoa derivando devagar — clima de mistério/suspense", defaultIntensity: 1 },
  { type: "sparks", name: "Faíscas / Fagulhas", category: "light", icon: "✨", description: "Fagulhas subindo com brilho quente — solda, fogueira, magia", defaultIntensity: 1 },
  { type: "confetti", name: "Confete", category: "motion", icon: "🎉", description: "Confete caindo colorido — celebração, aniversário, conquista", defaultIntensity: 1 },
  { type: "bubbles", name: "Bolhas", category: "motion", icon: "🫧", description: "Bolhas transparentes subindo — festa, sonho, infância", defaultIntensity: 1 },

  // Estilização (v9.4)
  { type: "neonGrid", name: "Grid Retrô (Synthwave)", category: "retro", icon: "🌇", description: "Grade em perspectiva com sol neon dos anos 80 (synthwave/vaporwave)", defaultIntensity: 1 },
  { type: "mirrorV", name: "Espelho Vertical", category: "stylize", icon: "🪞", description: "Reflexo simétrico no meio — efeito de água/espelho do chão", defaultIntensity: 1 },
  { type: "filmBurn", name: "Queimadura de Filme", category: "retro", icon: "🔥", description: "Vinheta quente pulsando com queimados de película antiga", defaultIntensity: 1 },
];

export interface AudioFilterConfig {
  enabled: boolean;
  // 1. Passa-Alta (High-Pass / Corte de Ruído Grave)
  highpassEnabled: boolean;
  highpassFrequency: number; // Hz (20..300, padrão OBS 85)
  // 2. Compressor de Dinâmica (Estilo OBS Studio)
  compressorEnabled: boolean;
  compressorThreshold: number; // dB (-60..0, padrão OBS -24)
  compressorRatio: number; // 1..20 (padrão OBS 3.5)
  compressorAttack: number; // ms (1..100, padrão OBS 6)
  compressorRelease: number; // ms (10..1000, padrão OBS 250)
  compressorMakeupGain: number; // dB (0..24, padrão OBS 2)
  // 3. Limitador de Picos (Evita Distorção / Limiter)
  limiterEnabled: boolean;
  limiterThreshold: number; // dB (-20..0, padrão OBS -1.5)
  limiterRelease: number; // ms (10..500, padrão OBS 100)
  // 4. Ganho em dB
  gainDb: number; // dB (-20..+20, padrão 0)
  // 5. Portão de Ruído (Noise Gate)
  noiseGateEnabled: boolean;
  noiseGateThreshold: number; // dB (-60..-10, padrão -40)
}

export const DEFAULT_AUDIO_FILTERS: AudioFilterConfig = {
  enabled: true,
  highpassEnabled: true,
  highpassFrequency: 85,
  compressorEnabled: true,
  compressorThreshold: -24,
  compressorRatio: 3.5,
  compressorAttack: 6,
  compressorRelease: 250,
  compressorMakeupGain: 2,
  limiterEnabled: true,
  limiterThreshold: -1.5,
  limiterRelease: 100,
  gainDb: 0,
  noiseGateEnabled: false,
  noiseGateThreshold: -40,
};

/** M-10: parâmetros da cadeia OBS numa fonte só — prévia (audio.ts) e
 *  exportação (exportEngine) consomem daqui, sem divergir. */
export interface ObsParams {
  gateOn: boolean;
  gateThreshold: number;
  hpFreq: number;
  compThreshold: number;
  compRatio: number;
  compAttack: number;
  compRelease: number;
  compKnee: number;
  limiterThreshold: number;
  limiterRatio: number;
  limiterRelease: number;
  makeup: number;
}
export function obsParamsFor(filters: AudioFilterConfig | undefined, enhance: boolean): ObsParams {
  const f = filters && filters.enabled ? filters : enhance ? DEFAULT_AUDIO_FILTERS : null;
  if (!f) {
    return {
      gateOn: false, gateThreshold: -40, hpFreq: 20,
      compThreshold: 0, compRatio: 1, compAttack: 0.006, compRelease: 0.25, compKnee: 0,
      limiterThreshold: 0, limiterRatio: 1, limiterRelease: 0.1, makeup: 1,
    };
  }
  return {
    gateOn: !!f.noiseGateEnabled,
    gateThreshold: Math.max(-90, Math.min(0, f.noiseGateThreshold ?? -40)),
    hpFreq: f.highpassEnabled ? Math.max(20, Math.min(1000, f.highpassFrequency || 85)) : 20,
    compThreshold: f.compressorEnabled ? (f.compressorThreshold ?? -24) : 0,
    compRatio: f.compressorEnabled ? (f.compressorRatio ?? 3.5) : 1,
    compAttack: Math.max(0.001, (f.compressorAttack ?? 6) / 1000),
    compRelease: Math.max(0.01, (f.compressorRelease ?? 250) / 1000),
    compKnee: f.compressorEnabled ? 14 : 0,
    limiterThreshold: f.limiterEnabled ? (f.limiterThreshold ?? -1.5) : 0,
    limiterRatio: f.limiterEnabled ? 20 : 1,
    limiterRelease: Math.max(0.01, (f.limiterRelease ?? 100) / 1000),
    makeup: f.compressorEnabled ? Math.pow(10, (f.compressorMakeupGain ?? 2) / 20) : 1,
  };
}

export interface ClipCrop { left: number; right: number; top: number; bottom: number }
export type BlendMode = "normal" | "screen" | "multiply" | "overlay" | "soft-light" | "difference" | "lighter";
export const BLEND_MODES: BlendMode[] = ["normal","screen","multiply","overlay","soft-light","difference","lighter"];
export function normalizeCrop(c?: Partial<ClipCrop> | null): ClipCrop {
  const cl = (v: unknown) => Math.max(0, Math.min(0.45, typeof v === "number" && Number.isFinite(v) ? v : 0));
  return { left: cl(c?.left), right: cl(c?.right), top: cl(c?.top), bottom: cl(c?.bottom) };
}
export function cropSourceRect(sw: number, sh: number, crop?: Partial<ClipCrop> | null) {
  const c = normalizeCrop(crop);
  return { sx: sw*c.left, sy: sh*c.top, sw: Math.max(1, sw*(1-c.left-c.right)), sh: Math.max(1, sh*(1-c.top-c.bottom)) };
}
export function blendToComposite(m?: BlendMode): GlobalCompositeOperation {
  return !m || m === "normal" ? "source-over" : m;
}

export type MaskShape = "none" | "circle" | "rounded" | "diamond" | "triangle";
/** Fase 2: máscara completa — centro/tamanho em fração do clipe desenhado,
 *  feather em fração de min(dw,dh): unidades relativas = paridade
 *  preview reduzido × export full. */
export interface ClipMask {
  shape: MaskShape;
  x: number; // centro 0..1
  y: number;
  width: number; // fração 0.05..2
  height: number;
  rotation: number; // graus
  feather: number; // 0..0.5
  invert?: boolean;
}
export function normalizeMask(m?: Partial<ClipMask> | null): ClipMask {
  const num=(v:unknown,d:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,typeof v==="number"&&Number.isFinite(v)?v:d));
  const shapes:MaskShape[]=["none","circle","rounded","diamond","triangle"];
  return {
    shape: shapes.includes(m?.shape as MaskShape)?(m!.shape as MaskShape):"none",
    x:num(m?.x,0.5,-0.5,1.5), y:num(m?.y,0.5,-0.5,1.5),
    width:num(m?.width,1,0.05,2), height:num(m?.height,1,0.05,2),
    rotation:num(m?.rotation,0,-180,180), feather:num(m?.feather,0,0,0.5),
    invert:!!m?.invert,
  };
}
/** Máscara efetiva: `mask` novo manda; `maskShape` legado sintetiza. */
export function effectiveMask(c: Pick<Clip,"mask"|"maskShape">): ClipMask | null {
  if (c.mask) { const m=normalizeMask(c.mask); return m.shape==="none"?null:m; }
  if (c.maskShape && c.maskShape!=="none") return normalizeMask({shape:c.maskShape});
  return null;
}
export interface VolumePoint { time: number; value: number }
export function volumeAt(c: Pick<Clip,"volume"|"volumeEnvelope"|"start">, t: number): number {
  const pts=[...(c.volumeEnvelope||[])].sort((a,b)=>a.time-b.time);
  if(!pts.length) return c.volume;
  const rel=t-c.start;
  if(rel<=pts[0].time) return pts[0].value;
  for(let i=1;i<pts.length;i++){ if(rel<=pts[i].time){ const a=pts[i-1],b=pts[i]; const k=(rel-a.time)/Math.max(.0001,b.time-a.time); return a.value+(b.value-a.value)*k; } }
  return pts[pts.length-1].value;
}

export interface Clip {
  id: string;
  kind: ClipKind;
  mediaId?: string;
  trackId: string;
  start: number; // segundos na timeline
  duration: number; // segundos na timeline (já com speed aplicada)
  inPoint: number; // segundos na fonte
  outPoint: number; // segundos na fonte
  x: number; // -1..1
  y: number; // -1..1
  /** legendas: true = posição própria (ignora a posição global das legendas) */
  posLock?: boolean;
  /** true = é legenda gerada (segue a posição global das legendas) */
  isCaption?: boolean;
  /** vídeo: true = o áudio foi destacado pra uma faixa de áudio (clipes extraídos não mostram waveform) */
  audioDetached?: boolean;
  /** vídeo: true = não desenha o quadro (só o áudio toca) — usado pelo detector de silêncio */
  videoHidden?: boolean;
  /** detector de silêncio: true = ESTE pedaço é um trecho sem som (a seleção
   *  pós-detecção marca só esses — Delete apaga o silêncio, não a faixa toda) */
  silenceMark?: boolean;
  scale: number;
  rotation: number; // graus
  opacity: number; // 0..1
  brightness: number; // 1 = original
  contrast: number;
  saturation: number;
  blur: number; // px @1080
  hue: number; // graus
  sepia: number; // 0..1
  grayscale: number; // 0..1
  speed: number; // 0.25..4 (0 = freeze frame: quadro congelado, inPoint===outPoint)
  /** Fase 1: curva de velocidade (speed ramp) — quando presente com >=2
   *  pontos, manda no mapa de tempo (ver timeMap.ts); `speed` vira reserva */
  speedCurve?: SpeedCurvePoint[];
  /** Fase 1: reproduz o trecho de trás pra frente (in<out intactos);
   *  áudio mudo na v1 (preview e exportação) */
  reversed?: boolean;
  fadeIn: number; // segundos
  fadeOut: number;
  volume: number; // 0..2
  muted: boolean;
  enhance: boolean; // melhoria de áudio (highpass + compressor)
  audioFilters?: AudioFilterConfig; // filtros de áudio estilo OBS Studio
  voiceFx?: VoiceFxId; // efeito de voz (robô, rádio, megafone, eco) — preview E exportação
  voiceFxParams?: VoiceFxParams; // intensidade (0..1) e tonalidade (±semitons) do efeito de voz
  transitionIn?: Transition; // transição na entrada (na junção com o clipe anterior da faixa)
  text?: TextProps;
  keyframes?: Keyframe[]; // CapCut Keyframes (losangos ◆)
  animation?: ClipAnimation; // Animações de Entrada / Saída / Combo
  effects?: ClipEffect[]; // Efeitos Visuais Contínuos (Shake, Glitch, VHS, RGB, etc.)
  /** marca de origem (ex.: "shorts-auto" = montado pelo GalaxyCut AI;
      remontar substitui só os marcados, nunca o trabalho manual) */
  tag?: string;
  crop?: ClipCrop;
  flipH?: boolean;
  flipV?: boolean;
  blendMode?: BlendMode;
  maskShape?: MaskShape;
  /** Fase 2: máscara completa (feather/posição/tamanho/rotação/inverter) */
  mask?: ClipMask;
  /** Fase 2: chroma key (cor/tolerância/suavidade/spill) */
  chromaKey?: ChromaKeyParams;
  /** Fase 3: temperatura/tint/exposição/vibrance/HSL/LUT .cube */
  colorGrade?: ColorGrade;
  /** Fase 4: estabilização (correções densas + força + zoom de margem) */
  stabilize?: StabilizeData;
  /** Fase 5: compound clip — filhos com tempos relativos ao início dele */
  children?: Clip[];
  compoundName?: string;
  volumeEnvelope?: VolumePoint[];
  duckUnderVoice?: boolean;
}

/** Fase 5: marcador na régua da timeline */
export interface Marker { id: string; time: number; label?: string; color?: string }

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
}

// C-01: só formatos reais (sem MP3/MOV/MKV/AVI renomeados) — ver exporter.ts
export type VideoFormat = "mp4" | "webm9" | "webm8" | "gif" | "wav" | "png" | "jpg";

export interface ProjectMeta {
  name: string;
  width: number;
  height: number;
  fps: number;
}

export interface MediaFolder {
  id: string;
  name: string;
  parentId: string | null; // null = raiz
  createdAt: number;
}

export interface MediaClipboard {
  mode: "cut" | "copy";
  mediaId: string;
  sourceFolderId: string | null;
}

export interface MediaMeta {
  id: string;
  name: string;
  kind: "video" | "image" | "audio";
  duration: number;
  width: number;
  height: number;
  thumbnail?: string; // dataURL
  peaks?: number[]; // picos de áudio 0..1
  /** v9.4: últimos trechos escolhidos no diálogo de corte (por mídia — volta
   *  prontinho quando reabrir, sem reimportar o arquivo) */
  parts?: { inPoint: number; outPoint: number }[];
  missing?: boolean; // blob não disponível (após recarregar)
  decodeError?: boolean; // o navegador não consegue decodificar este arquivo (formato/exceção)
  animated?: boolean; // GIF/WebP animado: prévia anima, exportação usa o quadro atual
  source?: "local" | "stock" | "sticker";
  stockUrl?: string;
  folderId?: string | null; // id da pasta onde esta mídia está guardada (null = raiz)
  // ---- licença / direitos autorais ----
  license?: string; // "cc0", "by", "by-nc", "pdm", "pexels", "unknown"...
  licenseLabel?: string; // texto curto p/ exibir
  creator?: string; // autor (pra dar crédito)
}

/** Nível de risco de direito autoral → cor do selo. */
export type LicenseLevel = "free" | "credit" | "nc" | "unknown";
export const LICENSE_STYLE: Record<LicenseLevel, { label: string; cls: string; title: string }> = {
  free: { label: "Livre", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400", title: "Licença aberta — pode usar (CC0/domínio público e afins)" },
  credit: { label: "Crédito", cls: "border-amber-500/40 bg-amber-500/10 text-amber-400", title: "Creative Commons com atribuição — cite o autor na descrição" },
  nc: { label: "Não comercial", cls: "border-orange-500/40 bg-orange-500/10 text-orange-400", title: "CC não-comercial — cuidado se o vídeo for monetizado" },
  unknown: { label: "Possível ©", cls: "border-red-500/40 bg-red-500/10 text-red-400", title: "Licença desconhecida — trate como possíveis direitos autorais" },
};

export function licenseLevel(license?: string): LicenseLevel {
  if (!license) return "unknown";
  const l = license.toLowerCase();
  // M-11: classifica por TOKEN — "by" dentro de outra palavra ("standby")
  // não vira "Crédito", "nc" solto dentro de palavra também não
  const tokens = new Set(l.split(/[^a-zà-ÿ0-9]+/).filter(Boolean));
  if (tokens.has("cc0") || tokens.has("pdm") || l.includes("public domain") || l.includes("domínio público") || tokens.has("pexels") || tokens.has("pixabay")) return "free";
  if (tokens.has("nc") || l.includes("non-commercial") || l.includes("noncommercial") || l.includes("não comercial") || l.includes("nao comercial")) return "nc";
  if (tokens.has("by") || tokens.has("cc") || tokens.has("credit") || l.includes("creative commons")) return "credit";
  return "unknown";
}

export const ASPECTS: Record<string, { w: number; h: number; label: string }> = {
  "9:16": { w: 1080, h: 1920, label: "Vertical (Shorts/Reels/TikTok)" },
  "1:1": { w: 1080, h: 1080, label: "Quadrado (feed)" },
  "16:9": { w: 1920, h: 1080, label: "Horizontal (YouTube)" },
};

/** Todos os formatos de projeto disponíveis na criação (com quadradinho visual). */
export interface AspectChoice {
  key: string;
  w: number;
  h: number;
  label: string;
  hint: string;
  main?: boolean; // aparece como "principal" na tela de novo projeto
}

export const ASPECT_CHOICES: AspectChoice[] = [
  { key: "9:16", w: 1080, h: 1920, label: "9:16", hint: "Shorts · Reels · TikTok", main: true },
  { key: "16:9", w: 1920, h: 1080, label: "16:9", hint: "YouTube · widescreen", main: true },
  { key: "1:1", w: 1080, h: 1080, label: "1:1", hint: "Quadrado (feed)", main: true },
  { key: "4:5", w: 1080, h: 1350, label: "4:5", hint: "Feed do Instagram" },
  { key: "4:3", w: 1440, h: 1080, label: "4:3", hint: "Clássico / gameplay antigo" },
  { key: "3:2", w: 1620, h: 1080, label: "3:2", hint: "Foto / documentary" },
  { key: "21:9", w: 2560, h: 1080, label: "21:9", hint: "Cinema ultrawide" },
  { key: "5:4", w: 1350, h: 1080, label: "5:4", hint: "Retrato suave" },
];

/** chave do ASPECTS que melhor casa com uma proporção w/h (ou null se nenhuma bate). */
export function aspectKeyOf(w: number, h: number): string | null {
  if (!w || !h) return null;
  const r = w / h;
  for (const a of ASPECT_CHOICES) {
    if (Math.abs(r - a.w / a.h) < 0.02) return a.key;
  }
  for (const [k, a] of Object.entries(ASPECTS)) {
    if (Math.abs(r - a.w / a.h) < 0.02) return k;
  }
  return null;
}

/** diferença relativa entre duas proporções (0 = idênticas). */
export function aspectDiff(w1: number, h1: number, w2: number, h2: number): number {
  if (!w1 || !h1 || !w2 || !h2) return 0;
  return Math.abs(w1 / h1 - w2 / h2) / Math.max(w1 / h1, w2 / h2);
}

/** Fontes que já vêm no sistema/Google Fonts — o preview mostra o jeitão real. */
export const FONTS = [
  { value: "Impact, Haettenschweiler, 'Arial Black', sans-serif", label: "Impact (thumbnail)" },
  { value: "Anton, Impact, sans-serif", label: "Anton" },
  { value: "Bangers, Impact, cursive", label: "Bangers (quadrinho)" },
  { value: "'Luckiest Guy', cursive", label: "Luckiest Guy (gordinho)" },
  { value: "'Bebas Neue', Arial, sans-serif", label: "Bebas Neue" },
  { value: "'Arial Black', Arial, sans-serif", label: "Arial Black" },
  { value: "Arial, Helvetica, sans-serif", label: "Arial" },
  { value: "Verdana, Geneva, sans-serif", label: "Verdana" },
  { value: "Georgia, 'Times New Roman', serif", label: "Georgia" },
  { value: "'Courier New', Courier, monospace", label: "Courier New" },
  { value: "'Trebuchet MS', sans-serif", label: "Trebuchet MS" },
  { value: "'Comic Sans MS', 'Comic Sans', cursive", label: "Comic Sans" },
];

export const TEXT_PRESETS: { name: string; props: Partial<TextProps> }[] = [
  {
    name: "Estilo thumbnail",
    props: {
      font: FONTS[0].value,
      size: 96,
      color: "#FACC15",
      strokeColor: "#000000",
      strokeW: 12,
      shadow: true,
      bold: true,
    },
  },
  {
    name: "Legenda padrão",
    props: {
      font: FONTS[6].value,
      size: 64,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 4,
      shadow: false,
      bg: "#00000099",
      bgPad: 18,
      bold: true,
    },
  },
  {
    name: "Destaque verde",
    props: {
      font: FONTS[5].value,
      size: 72,
      color: "#0B1220",
      bg: "#22C55E",
      bgPad: 22,
      strokeW: 0,
      shadow: true,
    },
  },
];

/**
 * Estilos de LEGENDA estilo CapCut — usados nas legendas automáticas.
 * Cada um define o look + como a palavra atual "dança".
 */
export interface CaptionPreset {
  id: string;
  name: string;
  props: Partial<TextProps>;
}

export const CAPTION_PRESETS: CaptionPreset[] = [
  {
    id: "seca",
    name: "Seca (Sem Saltos)",
    props: {
      font: "Anton, Impact, sans-serif",
      size: 68,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 8,
      shadow: true,
      bold: true,
      highlight: false,
      highlightScale: 1.0,
      highlightAnim: "none",
    },
  },
  {
    id: "karaoke-suave",
    name: "Karaokê Suave",
    props: {
      font: "Anton, Impact, sans-serif",
      size: 70,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 8,
      shadow: true,
      bold: true,
      highlight: true,
      highlightColor: "#FACC15",
      highlightScale: 1.0,
      highlightAnim: "colorOnly",
    },
  },
  {
    id: "amarelo",
    name: "TikTok Reels",
    props: {
      font: "Anton, Impact, sans-serif",
      size: 72,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 10,
      shadow: true,
      bold: true,
      highlight: true,
      highlightColor: "#FACC15",
      highlightScale: 1.18,
      highlightAnim: "pop",
    },
  },
  {
    id: "box-word",
    name: "Caixa na Palavra",
    props: {
      font: "Impact, Haettenschweiler, 'Arial Black', sans-serif",
      size: 70,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 0,
      shadow: true,
      bold: true,
      highlight: true,
      highlightColor: "#000000",
      highlightBg: "#FACC15",
      highlightBgPad: 8,
      highlightBgRadius: 6,
      highlightScale: 1.12,
      highlightAnim: "box",
    },
  },
  {
    id: "hormozi",
    name: "Viral Hormozi",
    props: {
      font: "Impact, Haettenschweiler, 'Arial Black', sans-serif",
      size: 74,
      color: "#000000",
      strokeColor: "#000000",
      strokeW: 0,
      shadow: false,
      bg: "#FACC15",
      bgPad: 20,
      bgRadius: 8,
      bold: true,
      highlight: true,
      highlightColor: "#FFFFFF",
      highlightScale: 1.25,
      highlightAnim: "pop",
    },
  },
  {
    id: "typewriterStyle",
    name: "Máquina de Escrever",
    props: {
      font: "'Courier New', Courier, monospace",
      size: 58,
      color: "#34D399",
      bg: "#064E3BCC",
      bgPad: 16,
      bgRadius: 6,
      strokeW: 0,
      bold: true,
      typewriter: true,
      highlight: false,
    },
  },
  {
    id: "cinema-box",
    name: "Tarja de Cinema",
    props: {
      font: "Arial, Helvetica, sans-serif",
      size: 54,
      color: "#FFFFFF",
      strokeW: 0,
      shadow: false,
      bg: "#000000B3",
      bgPad: 18,
      bgRadius: 8,
      bold: true,
      highlight: false,
    },
  },
  {
    id: "comic",
    name: "Comic / HQ",
    props: {
      font: "Bangers, Impact, cursive",
      size: 76,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 10,
      shadow: true,
      bold: true,
      highlight: true,
      highlightColor: "#EF4444",
      highlightScale: 1.25,
      highlightAnim: "bounce",
    },
  },
  {
    id: "neon-glow",
    name: "Neon Cyber Glow",
    props: {
      font: "Bebas Neue, Arial, sans-serif",
      size: 76,
      color: "#38BDF8",
      strokeColor: "#0369A1",
      strokeW: 6,
      shadow: true,
      highlight: true,
      highlightColor: "#38BDF8",
      highlightScale: 1.15,
      highlightAnim: "glow",
    },
  },
  {
    id: "karaoke-verde",
    name: "Karaokê Verde",
    props: {
      font: "Anton, Impact, sans-serif",
      size: 72,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 9,
      shadow: true,
      highlight: true,
      highlightColor: "#22C55E",
      highlightScale: 1.12,
      highlightAnim: "bounce",
    },
  },
  {
    id: "minimal",
    name: "Minimalista Clean",
    props: {
      font: "Arial, Helvetica, sans-serif",
      size: 60,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 4,
      shadow: true,
      bold: false,
      highlight: false,
    },
  },
  {
    id: "vermelho",
    name: "Alerta Vermelho",
    props: {
      font: "'Luckiest Guy', cursive",
      size: 66,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeW: 10,
      shadow: true,
      highlight: true,
      highlightColor: "#EF4444",
      highlightScale: 1.2,
      highlightAnim: "bounce",
    },
  },
];

/** Estilo de legenda padrão (escolhido nas configurações). */
export const DEFAULT_CAPTION_PRESET = CAPTION_PRESETS[0];

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultTextProps(): TextProps {
  return {
    content: "Seu texto aqui",
    font: FONTS[6].value,
    size: 64,
    color: "#FFFFFF",
    bold: true,
    italic: false,
    align: "center",
    strokeColor: "#000000",
    strokeW: 4,
    shadow: true,
    bg: "",
    bgPad: 14,
    bgRadius: 10,
    highlight: false,
    highlightColor: "#FACC15",
    highlightGradient: "",
    highlightScale: 1.15,
    highlightAnim: "pop",
  };
}

export function makeClip(partial: Partial<Clip> & Pick<Clip, "kind" | "trackId" | "start" | "duration">): Clip {
  return {
    id: uid(),
    mediaId: undefined,
    inPoint: 0,
    outPoint: 0,
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    opacity: 1,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    blur: 0,
    hue: 0,
    sepia: 0,
    grayscale: 0,
    speed: 1,
    fadeIn: 0,
    fadeOut: 0,
    volume: 1,
    muted: false,
    enhance: false,
    ...partial,
  };
}

export function defaultTracks(): Track[] {
  return [
    { id: "T-texto", kind: "text", name: "Texto", muted: false, hidden: false },
    { id: "V3", kind: "video", name: "Vídeo 3", muted: false, hidden: false },
    { id: "V2", kind: "video", name: "Vídeo 2", muted: false, hidden: false },
    { id: "V1", kind: "video", name: "Vídeo 1 (principal)", muted: false, hidden: false },
    { id: "A3", kind: "audio", name: "Áudio 3", muted: false, hidden: false },
    { id: "A2", kind: "audio", name: "Áudio 2", muted: false, hidden: false },
    { id: "A1", kind: "audio", name: "Áudio 1 (música)", muted: false, hidden: false },
  ];
}

export function clipEnd(c: Clip): number {
  return c.start + c.duration;
}

/** M-05: cópia PROFUNDA de clipe (effects/keyframes/text/animation/filtros
 *  não são compartilhados — editar a cópia nunca vaza pro original). */
export function cloneClip(c: Clip, patch: Partial<Clip> = {}): Clip {
  const merged: Clip = { ...c, ...patch };
  return {
    ...merged,
    transitionIn: merged.transitionIn ? { ...merged.transitionIn } : undefined,
    animation: merged.animation ? { ...merged.animation } : undefined,
    audioFilters: merged.audioFilters ? { ...merged.audioFilters } : undefined,
    voiceFxParams: merged.voiceFxParams ? { ...merged.voiceFxParams } : undefined,
    keyframes: merged.keyframes?.map((k) => ({ ...k })),
    effects: merged.effects?.map((e) => ({ ...e, params: e.params ? { ...e.params } : undefined })),
    crop: merged.crop ? { ...merged.crop } : undefined,
    mask: merged.mask ? { ...merged.mask } : undefined,
    chromaKey: merged.chromaKey ? { ...merged.chromaKey } : undefined,
    colorGrade: merged.colorGrade ? { ...merged.colorGrade,
      hsl: merged.colorGrade.hsl ? Object.fromEntries(Object.entries(merged.colorGrade.hsl).map(([k, v]) => [k, v ? { ...v } : v])) : undefined,
      lut: merged.colorGrade.lut ? { ...merged.colorGrade.lut, data: [...merged.colorGrade.lut.data] } : undefined } : undefined,
    stabilize: merged.stabilize ? { ...merged.stabilize, points: merged.stabilize.points.map((pt) => ({ ...pt })) } : undefined,
    children: merged.children?.map((ch) => cloneClip(ch)),
    volumeEnvelope: merged.volumeEnvelope?.map((v) => ({ ...v })),
    speedCurve: merged.speedCurve?.map((pt) => ({ ...pt })),
    text: merged.text ? { ...merged.text, words: merged.text.words?.map((w) => ({ ...w })) } : undefined,
  };
}

/**
 * A-02/A-03: recorta o trecho [relStart, relEnd] (segundos relativos ao
 * início do clipe) repartindo tudo que é relativo ao tempo:
 * - transição/fadeIn/animação-in só sobrevivem no pedaço que contém o
 *   começo original; fadeOut/animação-out só no que contém o fim;
 * - keyframes dentro do trecho, rebaseados (o do ponto de corte vai pro
 *   pedaço da direita, em 0);
 * - efeitos com janela própria são intersectados e rebaseados; efeito sem
 *   janela (clipe inteiro) continua nos dois pedaços;
 * - palavras de karaokê dentro do trecho, rebaseadas e clampadas, e o
 *   texto é reconstruído a partir delas quando o corte é parcial.
 */
export function sliceClip(c: Clip, relStart: number, relEnd: number, patch: Partial<Clip> = {}): Clip {
  const rs = Math.max(0, Math.min(c.duration, relStart));
  const re = Math.max(rs, Math.min(c.duration, relEnd));
  const dur = Math.max(0.001, re - rs);
  const atStart = rs <= 0.001;
  const atEnd = re >= c.duration - 0.001;
  // Fase 1: in/out/curva do pedaço vêm do mapa de tempo (curva remapeada,
  // reverso troca as pontas, freeze mantém in===out)
  const tm = trimmedTimeMap(c, rs, re);
  const out = cloneClip(c, {
    start: c.start + rs,
    duration: dur,
    inPoint: tm.inPoint,
    outPoint: tm.outPoint,
    speedCurve: tm.speedCurve,
    fadeIn: atStart ? Math.min(c.fadeIn, dur) : 0,
    fadeOut: atEnd ? Math.min(c.fadeOut, dur) : 0,
    transitionIn: atStart ? c.transitionIn : undefined,
    ...patch,
  });
  if (out.stabilize?.points?.length) {
    // pontos rebaseados pro pedaço (interpola nas pontas via amostra)
    const kept = out.stabilize.points.filter((pt) => pt.t >= rs && pt.t <= re)
      .map((pt) => ({ ...pt, t: pt.t - rs }));
    out.stabilize = { ...out.stabilize, points: kept.length >= 2 ? kept : [
      { t: 0, dx: 0, dy: 0 }, { t: dur, dx: 0, dy: 0 }] };
  }
  if (out.animation) {
    out.animation = {
      ...out.animation,
      inType: atStart ? out.animation.inType : undefined,
      inDuration: atStart ? out.animation.inDuration : undefined,
      outType: atEnd ? out.animation.outType : undefined,
      outDuration: atEnd ? out.animation.outDuration : undefined,
    };
    if (!out.animation.inType && !out.animation.outType && !out.animation.comboType) out.animation = undefined;
  }
  if (c.keyframes?.length) {
    const kfs = c.keyframes
      .filter((k) => (atEnd ? k.time >= rs - 0.001 && k.time <= re + 0.001 : k.time >= rs - 0.001 && k.time < re - 0.001))
      .map((k) => ({ ...k, time: Math.max(0, Math.min(dur, k.time - rs)) }));
    out.keyframes = kfs.length ? kfs : undefined;
  }
  if (c.effects?.length) {
    const effs: ClipEffect[] = [];
    for (const e of c.effects) {
      if (e.start == null && e.duration == null) {
        effs.push({ ...e, params: e.params ? { ...e.params } : undefined });
        continue;
      }
      const es = e.start ?? 0;
      const ee = es + (e.duration ?? c.duration - es);
      const is = Math.max(es, rs);
      const ie = Math.min(ee, re);
      if (ie - is <= 0.001) continue;
      effs.push({ ...e, params: e.params ? { ...e.params } : undefined, start: is - rs, duration: ie - is });
    }
    out.effects = effs.length ? effs : undefined;
  }
  if (out.text?.words?.length && !(atStart && atEnd)) {
    const words = c.text!.words!
      .filter((w) => w.e > rs + 0.001 && w.s < re - 0.001)
      .map((w) => ({
        w: w.w,
        s: Math.max(0, Math.min(dur, w.s - rs)),
        e: Math.max(0, Math.min(dur, w.e - rs)),
      }));
    out.text = { ...out.text, words, content: words.length ? words.map((w) => w.w).join(" ") : out.text.content };
  }
  return out;
}

/**
 * M-03: trim pela esquerda desloca o conteúdo interno junto — keyframes,
 * palavras de karaokê e janelas de efeito andam -delta (o que cai fora
 * do novo começo sai, clampado). delta>0 = cortou o começo; delta<0 =
 * estendeu pra trás (conteúdo anda pra frente).
 */
export function retimeClipContent(c: Clip, delta: number): Partial<Clip> {
  const patch: Partial<Clip> = {};
  if (c.keyframes?.length) {
    const kfs = c.keyframes
      .map((k) => ({ ...k, time: k.time - delta }))
      .filter((k) => k.time >= -0.001)
      .map((k) => ({ ...k, time: Math.max(0, k.time) }));
    patch.keyframes = kfs.length ? kfs : undefined;
  }
  if (c.effects?.length) {
    const effs: ClipEffect[] = [];
    for (const e of c.effects) {
      if (e.start == null && e.duration == null) { effs.push({ ...e }); continue; }
      const es = (e.start ?? 0) - delta;
      const ee = es + (e.duration ?? c.duration - (e.start ?? 0));
      if (ee <= 0.001) continue;
      effs.push({ ...e, start: Math.max(0, es), duration: ee - Math.max(0, es) });
    }
    patch.effects = effs.length ? effs : undefined;
  }
  if (c.text?.words?.length) {
    const words = c.text.words
      .map((w) => ({ w: w.w, s: w.s - delta, e: w.e - delta }))
      .filter((w) => w.e > 0.001)
      .map((w) => ({ ...w, s: Math.max(0, w.s) }));
    patch.text = {
      ...c.text,
      words,
      content: delta > 0.001 && words.length ? words.map((w) => w.w).join(" ") : c.text.content,
    };
  }
  return patch;
}

export function fadeEnvelope(c: Clip, t: number): number {
  const a = c.fadeIn > 0 ? (t - c.start) / c.fadeIn : 1;
  const b = c.fadeOut > 0 ? (clipEnd(c) - t) / c.fadeOut : 1;
  return Math.max(0, Math.min(1, a, b));
}

export function fmtTime(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const d = Math.floor((t % 1) * 10);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${d}`;
}

export function fmtSrtTime(t: number): string {
  if (!isFinite(t) || t < 0) t = 0;
  // M-01: arredonda em ms TOTAIS pra o carry subir (1.9999 → 00:00:02,000,
  // nunca "00:00:01,1000", que os players rejeitam)
  const totalMs = Math.round(t * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

// ============================================================================
// MATEMÁTICA DE KEYFRAMES & ANIMAÇÕES (Curvas de interpolação & Easing)
// ============================================================================

export function applyEasing(p: number, easing?: KeyframeEasing): number {
  const t = Math.max(0, Math.min(1, p));
  switch (easing) {
    case "linear":
      return t;
    case "easeIn":
      return t * t * t;
    case "easeOut":
      return 1 - Math.pow(1 - t, 3);
    case "easeInOut":
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case "spring": {
      const c4 = (2 * Math.PI) / 3;
      return t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
    }
    case "bounce": {
      const n1 = 7.5625;
      const d1 = 2.75;
      let cur = t;
      if (cur < 1 / d1) return n1 * cur * cur;
      if (cur < 2 / d1) return n1 * (cur -= 1.5 / d1) * cur + 0.75;
      if (cur < 2.5 / d1) return n1 * (cur -= 2.25 / d1) * cur + 0.9375;
      return n1 * (cur -= 2.625 / d1) * cur + 0.984375;
    }
    default:
      // Padrão suave (easeInOut) estilo CapCut
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }
}

export function easeOutBack(x: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function easeOutBounce(t: number): number {
  return applyEasing(t, "bounce");
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function easeInCubic(t: number): number {
  return t * t * t;
}

export interface EvaluatedTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  blur: number;
  brightness: number;
  contrast: number;
  saturation: number;
  hue: number;
  sepia: number;
  grayscale: number;
  // Modificadores adicionais de animações/efeitos
  extraDx: number;
  extraDy: number;
  extraScale: number;
  extraScaleX: number;
  extraScaleY: number;
  extraRot: number;
  extraAlpha: number;
  extraBlur: number;
  shakeOffsetX: number;
  shakeOffsetY: number;
  shakeRot: number;
  flashAlpha: number;
}

/**
 * Avalia o estado exato de transformação e filtros de um clipe no tempo `t` da timeline.
 * Combina:
 * 1. Base values do Clip
 * 2. Interpolação suave de Keyframes (losangos ◆) se existirem
 * 3. Animações de Entrada / Saída / Combo estilo CapCut
 * 4. Efeitos contínuos de movimento (Shake, Flash)
 */
export function evaluateClipState(c: Clip, t: number): EvaluatedTransform {
  const tRel = Math.max(0, Math.min(c.duration, t - c.start));

  let x = c.x;
  let y = c.y;
  let scale = c.scale;
  let rotation = c.rotation;
  let opacity = c.opacity;
  let blur = c.blur;
  let brightness = c.brightness;
  let contrast = c.contrast;
  let saturation = c.saturation;
  let hue = c.hue;
  const sepia = c.sepia;
  const grayscale = c.grayscale;

  // 1. Interpolação de Keyframes ◆ (M-06)
  // Semântica: cada propriedade interpola entre os keyframes QUE A DEFINEM.
  // Antes do 1º, sai do valor base do clipe (em t=0) até ele — o clipe não
  // nasce deslocado. Depois do último, segura o valor. Propriedade ausente
  // num keyframe do meio não puxa o valor pra base: o vizinho que a define
  // é quem manda.
  const kfs = (c.keyframes || []).slice().sort((a, b) => a.time - b.time);
  if (kfs.length > 0) {
    const propAt = (key: "x" | "y" | "scale" | "rotation" | "opacity" | "blur" | "brightness" | "contrast" | "saturation" | "hue", base: number): number => {
      const pts = kfs.filter((k) => k[key] !== undefined);
      if (!pts.length) return base;
      const first = pts[0];
      if (tRel <= first.time) {
        if (first.time <= 0.001) return first[key]!;
        const p = applyEasing(tRel / first.time, first.easing || "easeInOut");
        return base + (first[key]! - base) * p;
      }
      const last = pts[pts.length - 1];
      if (tRel >= last.time) return last[key]!;
      for (let i = 0; i < pts.length - 1; i++) {
        if (tRel >= pts[i].time && tRel <= pts[i + 1].time) {
          const dt = pts[i + 1].time - pts[i].time;
          const p = applyEasing(dt > 0.0001 ? (tRel - pts[i].time) / dt : 1, pts[i].easing || "easeInOut");
          return pts[i][key]! + (pts[i + 1][key]! - pts[i][key]!) * p;
        }
      }
      return base;
    };
    x = propAt("x", c.x);
    y = propAt("y", c.y);
    scale = propAt("scale", c.scale);
    rotation = propAt("rotation", c.rotation);
    opacity = propAt("opacity", c.opacity);
    blur = propAt("blur", c.blur);
    brightness = propAt("brightness", c.brightness);
    contrast = propAt("contrast", c.contrast);
    saturation = propAt("saturation", c.saturation);
    hue = propAt("hue", c.hue);
  }

  let extraDx = 0;
  let extraDy = 0;
  let extraScale = 1;
  let extraScaleX = 1;
  let extraScaleY = 1;
  let extraRot = 0;
  let extraAlpha = 1;
  let extraBlur = 0;

  // 2. Animação de Entrada (In)
  const anim = c.animation;
  if (anim?.inType && anim.inType !== "none") {
    const inDur = Math.min(c.duration * 0.95, anim.inDuration ?? 0.5);
    if (tRel < inDur && inDur > 0.001) {
      const p = Math.max(0, Math.min(1, tRel / inDur));
      switch (anim.inType) {
        case "zoomIn":
          extraScale *= 0.15 + 0.85 * easeOutBack(p);
          extraAlpha *= Math.min(1, p * 2);
          break;
        case "zoomOut":
          extraScale *= 1.8 - 0.8 * easeOutCubic(p);
          extraAlpha *= Math.min(1, p * 2);
          break;
        case "slideLeft":
          extraDx += (1 - easeOutCubic(p)) * 2;
          break;
        case "slideRight":
          extraDx -= (1 - easeOutCubic(p)) * 2;
          break;
        case "slideUp":
          extraDy += (1 - easeOutCubic(p)) * 2;
          break;
        case "slideDown":
          extraDy -= (1 - easeOutCubic(p)) * 2;
          break;
        case "spinIn":
          extraRot += (1 - easeOutCubic(p)) * 360;
          extraScale *= p;
          break;
        case "bounceIn":
          extraScale *= easeOutBounce(p);
          break;
        case "fadeIn":
          extraAlpha *= applyEasing(p, "easeInOut");
          break;
        case "dropIn":
          extraDy -= (1 - easeOutBounce(p)) * 2;
          break;
        case "popIn":
          extraScale *= easeOutBack(p);
          break;
        case "blurIn":
          extraBlur += (1 - p) * 20;
          extraAlpha *= Math.min(1, p * 1.5);
          break;
        case "shakeIn":
          extraDx += Math.sin(p * Math.PI * 8) * (1 - p) * 0.15;
          extraScale *= 0.7 + 0.3 * p;
          break;
        case "flipInX":
          extraScaleY *= Math.max(0.001, Math.cos((1 - p) * Math.PI * 0.5));
          extraRot += Math.sin((1 - p) * Math.PI * 0.5) * 18;
          extraAlpha *= Math.min(1, p * 2.5);
          break;
        case "flipInY":
          extraScaleX *= Math.max(0.001, Math.cos((1 - p) * Math.PI * 0.5));
          extraRot += Math.sin((1 - p) * Math.PI * 0.5) * -18;
          extraAlpha *= Math.min(1, p * 2.5);
          break;
        case "wipeRight":
          extraDx -= (1 - easeOutCubic(p)) * 1.5;
          extraAlpha *= p;
          break;
        // ---- v9.4 ----
        case "elasticIn": {
          // elástica: overshoot decaindo (padrão easeOutElastic)
          const c4 = (2 * Math.PI) / 3;
          const e = p === 0 ? 0 : p === 1 ? 1 : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * c4) + 1;
          extraScale *= e;
          extraAlpha *= Math.min(1, p * 2.2);
          break;
        }
        case "sideBounce":
          extraDx -= (1 - easeOutCubic(p)) * 1.6;
          extraScaleX *= 1 + 0.25 * Math.sin((1 - p) * Math.PI) * (1 - p);
          extraAlpha *= Math.min(1, p * 1.8);
          break;
        case "swingIn":
          extraRot += (1 - easeOutCubic(p)) * -28 + Math.sin(p * Math.PI * 2.5) * (1 - p) * 14;
          extraAlpha *= Math.min(1, p * 1.6);
          break;
        case "zoomBlurIn":
          extraScale *= 1.55 - 0.55 * easeOutCubic(p);
          extraBlur += (1 - easeOutCubic(p)) * 18;
          extraAlpha *= Math.min(1, p * 1.5);
          break;
      }
    }
  }

  // 3. Animação de Saída (Out)
  if (anim?.outType && anim.outType !== "none") {
    const outDur = Math.min(c.duration * 0.95, anim.outDuration ?? 0.5);
    const timeLeft = c.duration - tRel;
    if (timeLeft < outDur && outDur > 0.001) {
      const p = Math.max(0, Math.min(1, (outDur - timeLeft) / outDur)); // 0 no início da saída, 1 no final
      switch (anim.outType) {
        case "zoomOut":
          extraScale *= Math.max(0.01, 1 - p * 0.85);
          extraAlpha *= Math.max(0, 1 - p * 1.5);
          break;
        case "slideLeft":
          extraDx -= easeInCubic(p) * 2;
          break;
        case "slideRight":
          extraDx += easeInCubic(p) * 2;
          break;
        case "slideUp":
          extraDy -= easeInCubic(p) * 2;
          break;
        case "slideDown":
          extraDy += easeInCubic(p) * 2;
          break;
        case "spinOut":
          extraRot += easeInCubic(p) * 360;
          extraScale *= Math.max(0.01, 1 - p);
          break;
        case "fadeOut":
          extraAlpha *= Math.max(0, 1 - p);
          break;
        case "sinkDown":
          extraDy += easeInCubic(p) * 2;
          extraAlpha *= Math.max(0, 1 - p);
          break;
        case "blurOut":
          extraBlur += p * 24;
          extraAlpha *= Math.max(0, 1 - p);
          break;
        case "popOut":
          extraScale *= Math.max(0.01, 1 - p * 1.1);
          break;
        // ---- v9.4 ----
        case "shrinkSpin":
          extraScale *= Math.max(0.01, 1 - easeInCubic(p));
          extraRot += easeInCubic(p) * 200;
          extraAlpha *= Math.max(0, 1 - p);
          break;
        case "fallOut":
          extraDy += easeInCubic(p) * 1.9;
          extraRot += easeInCubic(p) * 30;
          extraAlpha *= Math.max(0, 1 - p * 1.2);
          break;
        case "flipOut":
          extraScaleX *= Math.max(0.001, Math.cos(p * Math.PI * 0.5));
          extraRot += Math.sin(p * Math.PI * 0.5) * 18;
          extraAlpha *= Math.max(0, 1 - p * 1.2);
          break;
      }
    }
  }

  // 4. Animação Combo / Loop
  if (anim?.comboType && anim.comboType !== "none") {
    const spd = anim.comboSpeed ?? 1;
    const phase = tRel * spd * Math.PI * 2;
    switch (anim.comboType) {
      case "pulse":
        extraScale *= 1 + 0.09 * Math.sin(phase * 1.8);
        break;
      case "float":
        extraDy += Math.sin(phase * 0.8) * 0.04;
        extraDx += Math.cos(phase * 0.4) * 0.02;
        break;
      case "shake":
        extraDx += Math.sin(phase * 8) * 0.025;
        extraDy += Math.cos(phase * 9.5) * 0.025;
        extraRot += Math.sin(phase * 7) * 1.8;
        break;
      case "swing":
        extraRot += Math.sin(phase * 1.2) * 8;
        break;
      case "spin":
        extraRot += (tRel * spd * 90) % 360;
        break;
      case "heartbeat": {
        const hb = Math.sin(phase * 2);
        extraScale *= 1 + (hb > 0.4 ? 0.12 * Math.sin((hb - 0.4) * Math.PI * 1.66) : 0);
        break;
      }
      case "glitchHop": {
        const step = Math.floor(tRel * spd * 6);
        const rnd = Math.sin(step * 999);
        if (rnd > 0.6) {
          extraDx += (rnd - 0.6) * 0.15;
          extraDy += Math.cos(step * 777) * 0.08;
        }
        break;
      }
      case "wave":
        extraDy += Math.sin(phase * 1.5) * 0.05;
        extraRot += Math.cos(phase * 1.2) * 3.5;
        break;
      case "breathe":
        extraScale *= 1 + 0.06 * Math.sin(phase * 0.6);
        break;
      case "pendulum":
        extraDx += Math.sin(phase) * 0.1;
        extraRot += Math.sin(phase) * 6;
        break;
      // ---- v9.4 ----
      case "spring": {
        // mola: a cada ciclo, overshoot que assenta (pulsos elásticos)
        const cyc = (tRel * spd * 0.9) % 1;
        const decay = 1 - cyc;
        extraScale *= 1 + 0.2 * decay * Math.cos(cyc * Math.PI * 4.5);
        break;
      }
      case "wobbleX":
        extraDx += Math.sin(phase * 2.2) * 0.06;
        extraScaleX *= 1 + 0.06 * Math.sin(phase * 2.2 + Math.PI / 2);
        extraScaleY *= 1 - 0.04 * Math.sin(phase * 2.2 + Math.PI / 2);
        break;
      case "jelly":
        extraScaleX *= 1 + 0.1 * Math.sin(phase * 3.2);
        extraScaleY *= 1 - 0.1 * Math.sin(phase * 3.2);
        break;
    }
  }

  // Fase 4: estabilização — correção interpolada vira deslocamento
  // (dx é fração da largura; extraDx é em meias-larguras, daí ×2)
  if (c.stabilize?.points?.length) {
    const corr = sampleCorrection(c.stabilize, tRel);
    extraDx += corr.dx * 2;
    extraDy += corr.dy * 2;
    extraScale *= 1 + Math.max(0, Math.min(0.3, c.stabilize.zoom || 0)) * Math.max(0, Math.min(1, c.stabilize.strength));
  }

  // 5. Efeitos contínuos de movimento (Shake / Flash)
  let shakeOffsetX = 0;
  let shakeOffsetY = 0;
  let shakeRot = 0;
  let flashAlpha = 0;

  const effects = c.effects || [];
  for (const eff of effects) {
    if (!eff.enabled) continue;
    const effStart = eff.start ?? 0;
    const effDur = eff.duration != null ? eff.duration : (c.duration - effStart);
    if (tRel < effStart || tRel > effStart + effDur) continue;

    const intensity = eff.intensity ?? 1;
    const spd = eff.speed ?? 1;
    if (eff.type === "shake") {
      const p1 = tRel * spd * 28;
      const p2 = tRel * spd * 34;
      shakeOffsetX += (Math.sin(p1) * 0.6 + Math.cos(p2 * 1.4) * 0.4) * 0.06 * intensity;
      shakeOffsetY += (Math.cos(p1 * 1.2) * 0.6 + Math.sin(p2) * 0.4) * 0.06 * intensity;
      shakeRot += (Math.sin(p1 * 0.8) * 3) * intensity;
    } else if (eff.type === "flash") {
      const fPhase = (tRel * spd * 2.5) % 1;
      if (fPhase < 0.25) {
        flashAlpha = Math.max(flashAlpha, Math.sin(fPhase * 4 * Math.PI * 0.5) * 0.8 * intensity);
      }
    }
  }

  return {
    x,
    y,
    scale,
    rotation,
    opacity,
    blur,
    brightness,
    contrast,
    saturation,
    hue,
    sepia,
    grayscale,
    extraDx,
    extraDy,
    extraScale,
    extraScaleX,
    extraScaleY,
    extraRot,
    extraAlpha,
    extraBlur,
    shakeOffsetX,
    shakeOffsetY,
    shakeRot,
    flashAlpha,
  };
}
