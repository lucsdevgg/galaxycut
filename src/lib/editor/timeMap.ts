// GalaxyCut — mapa de tempo do clipe (Fase 1: speed ramp, reverso, freeze).
//
// Invariante antiga: tempoFonte = inPoint + (t - start) * speed, com
// `duration` armazenado. Este módulo é a ÚNICA fonte dessa conversão agora:
// preview (playback.ts), exportação (exportEngine.ts/exporter.ts), corte
// (sliceClip), trim (Timeline) e silêncio (silence.ts) consomem daqui, então
// prévia e exportação não divergem.
//
// Modelo:
// - speedCurve: pontos {u, speed, easing?}; u = progresso 0..1 ao longo da
//   REPRODUÇÃO do trecho da fonte (u=0 é o primeiro quadro exibido — inPoint
//   no sentido normal, outPoint no reverso; u=1 é o último). Assim o desenho
//   da curva na tela significa a mesma coisa com ou sem reverso.
//   A velocidade entre pontos interpola (linear ou easeInOut suave); fora do
//   primeiro/último ponto, segura a velocidade da ponta.
//   Duração da curva = integral ds/speed(s) sobre o trecho da fonte,
//   calculada numericamente; sourceTimeAt inverte a tabela acumulada.
// - reversed: inPoint < outPoint intactos; a reprodução anda de outPoint
//   para inPoint. speedAt devolve a MAGNITUDE (playbackRate nunca é
//   negativo em HTMLMediaElement — o reverso anda por seek-scrub).
// - freeze frame: speed === 0 e inPoint === outPoint (quadro congelado);
//   a duração é a armazenada (a fonte não anda). speedAt = 0 e ninguém
//   divide por ele (líder de relógio ignora freeze/reverso).
//
// Sem curva/reverso/freeze, tudo reduz EXATAMENTE à fórmula antiga.

export interface SpeedCurvePoint {
  /** progresso 0..1 ao longo da reprodução do trecho da fonte */
  u: number;
  /** velocidade neste ponto (0.1..8) */
  speed: number;
  /** suavização do segmento que COMEÇA neste ponto */
  easing?: "linear" | "easeInOut";
}

/** forma estrutural mínima — Clip (types.ts) satisfaz sem import circular */
export interface TimeMapClip {
  inPoint: number;
  outPoint: number;
  duration: number;
  speed: number;
  speedCurve?: SpeedCurvePoint[];
  reversed?: boolean;
}

export const CURVE_SPEED_MIN = 0.1;
export const CURVE_SPEED_MAX = 8;
/** teto de pontos da curva: acima disso a tabela/integral viram custo por
 *  quadro e o desenho deixa de ser editável — validação recusa, share
 *  saneia (downsample) e a UI não adiciona além daqui */
export const MAX_CURVE_POINTS = 32;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function isFreezeClip(c: Pick<TimeMapClip, "speed" | "inPoint" | "outPoint">): boolean {
  return c.speed === 0;
}

export function hasSpeedCurve(c: Pick<TimeMapClip, "speedCurve">): boolean {
  return !!c.speedCurve && c.speedCurve.length >= 2;
}

/** comprimento do trecho da fonte (s), sempre >= 0 */
export function sourceLength(c: Pick<TimeMapClip, "inPoint" | "outPoint">): number {
  return Math.max(0, c.outPoint - c.inPoint);
}

// cache por identidade do array: a UI chama curveSpeedAtU dezenas de vezes
// por render com o MESMO array — ordenar uma vez, não a cada chamada
const sortedCache = new WeakMap<SpeedCurvePoint[], SpeedCurvePoint[]>();

/** pontos ordenados e saneados (u em 0..1 crescente, speed em 0.1..8).
 *  Acima do teto, downsample uniforme preservando as pontas (rede de
 *  segurança pra curva forjada/antiga não travar a tabela — a validação
 *  recusa e o share saneia antes de chegar aqui). */
export function sortedCurve(points: SpeedCurvePoint[]): SpeedCurvePoint[] {
  const hit = sortedCache.get(points);
  if (hit) return hit;
  let pts = [...points]
    .filter((p) => p && Number.isFinite(p.u) && Number.isFinite(p.speed))
    .map((p) => ({ ...p, u: clamp(p.u, 0, 1), speed: clamp(p.speed, CURVE_SPEED_MIN, CURVE_SPEED_MAX) }))
    .sort((a, b) => a.u - b.u);
  if (pts.length > MAX_CURVE_POINTS) {
    const kept: SpeedCurvePoint[] = [];
    for (let i = 0; i < MAX_CURVE_POINTS; i++) {
      kept.push(pts[Math.round((i * (pts.length - 1)) / (MAX_CURVE_POINTS - 1))]);
    }
    pts = kept;
  }
  sortedCache.set(points, pts);
  return pts;
}

/** velocidade em u com pontos JÁ ordenados (busca binária, sem reordenar) */
function curveSpeedAtSorted(pts: SpeedCurvePoint[], u: number): number {
  if (!pts.length) return 1;
  if (pts.length === 1 || u <= pts[0].u) return pts[0].speed;
  const last = pts[pts.length - 1];
  if (u >= last.u) return last.speed;
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].u <= u) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const k = b.u - a.u < 1e-9 ? 0 : (u - a.u) / (b.u - a.u);
  const e = a.easing === "easeInOut" ? k * k * (3 - 2 * k) : k;
  return a.speed + (b.speed - a.speed) * e;
}

/** velocidade da curva num progresso u (0..1) da reprodução */
export function curveSpeedAtU(points: SpeedCurvePoint[], u: number): number {
  return curveSpeedAtSorted(sortedCurve(points), u);
}

/** ímã de velocidade da UI: arredonda pra 0.05× com ímã no 1× — mas o
 *  TECLADO anda sem ímã (passo de 0.05 a partir do 1× caía de volta no
 *  ímã e o ponto ficava preso no 1× pra sempre) */
export function snapCurveSpeed(v: number, magnet = true): number {
  const r = Math.round(v * 20) / 20;
  if (magnet && Math.abs(r - 1) <= 0.05 + 1e-9) return 1;
  return clamp(r, CURVE_SPEED_MIN, CURVE_SPEED_MAX);
}

/** clipe pode liderar o relógio do preview? Mudo, freeze e reverso nunca
 *  lideram — e também NÃO contam como "mídia ativa" pro congelamento de
 *  buffering (só freeze/reverso na tela = relógio de parede, sem travar) */
export function canLeadClock(
  c: Pick<TimeMapClip, "speed" | "inPoint" | "outPoint" | "reversed"> & { muted?: boolean }
): boolean {
  return !c.muted && !c.reversed && !isFreezeClip(c);
}

// ---------- tabela acumulada da curva (integral invertível) ----------

interface CurveTable {
  /** amostras de u (0..1) */
  us: number[];
  /** integral de 0 até us[i] de du/speed(u) — tempo de timeline por
   *  segundo de fonte; duração natural = sourceLength * total */
  acc: number[];
  total: number;
}

// cache chaveado pelo ARRAY da curva (não pela identidade do clipe):
// cópias rasas do clipe (flatten/trim/drag) compartilham o mesmo array
// e reusam a tabela; curva nova (edição) = array novo = tabela nova.
const tableCache = new WeakMap<SpeedCurvePoint[], CurveTable>();

function curveTable(c: TimeMapClip): CurveTable {
  if (c.speedCurve) {
    const cached = tableCache.get(c.speedCurve);
    if (cached) return cached;
  }
  const pts = sortedCurve(c.speedCurve ?? []);
  // Simpson ADAPTATIVO por segmento: subdivisão uniforme (48/segmento)
  // errava ~40ms de duração numa curva íngreme 0.1×→8× easeInOut (o
  // integrando 1/speed despenca perto da ponta lenta) — e esse erro
  // vazava pra split/trim/áudio. Aqui subdivide onde o erro estimado
  // passa da tolerância; as folhas viram as amostras da tabela.
  const breaks = [0, ...pts.map((p) => p.u), 1].filter((v, i, arr) => i === 0 || v > arr[i - 1] + 1e-9);
  const us: number[] = [0];
  const acc: number[] = [0];
  let total = 0;
  const f = (u: number) => 1 / curveSpeedAtSorted(pts, u);
  const simpson = (a: number, b: number, fa: number, fm: number, fb: number) =>
    ((b - a) / 6) * (fa + 4 * fm + fb);
  const MAX_LEAVES = 20000;
  for (let s = 0; s < breaks.length - 1; s++) {
    const a0 = breaks[s];
    const b0 = breaks[s + 1];
    // pilha de intervalos [a, b, fa, fm, fb, tol, profundidade]
    const stack: [number, number, number, number, number, number, number][] = [
      // tolerância 5e-10 (era 1e-10): 1e-7 errava ~5ms no corte de curva
      // íngreme e 1e-9 estourava 1ms nos nós de áudio — 5e-10 é o maior
      // valor com margem que passa na suíte (folhas mais grossas =
      // interpolação linear do uAtRel mais grosseira, não só a integral)
      [a0, b0, f(a0), f((a0 + b0) / 2), f(b0), 5e-10, 0],
    ];
    while (stack.length) {
      const [a, b, fa, fm, fb, tol, depth] = stack.pop()!;
      const m = (a + b) / 2;
      const lm = (a + m) / 2;
      const rm = (m + b) / 2;
      const flm = f(lm);
      const frm = f(rm);
      const left = simpson(a, m, fa, flm, fm);
      const right = simpson(m, b, fm, frm, fb);
      const whole = simpson(a, b, fa, fm, fb);
      const err = Math.abs(left + right - whole) / 15;
      if ((err <= tol || depth >= 24 || us.length >= MAX_LEAVES) && depth >= 2) {
        // folha: integral corrigida (extrapolação de Richardson)
        total += left + right + (left + right - whole) / 15;
        us.push(b);
        acc.push(total);
      } else {
        // empilha direita antes pra processar esquerda primeiro (ordem)
        stack.push([m, b, fm, frm, fb, tol / 2, depth + 1]);
        stack.push([a, m, fa, flm, fm, tol / 2, depth + 1]);
      }
    }
  }
  const table: CurveTable = { us, acc, total };
  if (c.speedCurve) tableCache.set(c.speedCurve, table);
  return table;
}

/** u (progresso na reprodução) correspondente a um tempo relativo do clipe */
function uAtRel(c: TimeMapClip, rel: number): number {
  const dur = c.duration > 0 ? c.duration : durationFor(c);
  const k = dur > 0 ? clamp(rel / dur, 0, 1) : 0;
  if (!hasSpeedCurve(c)) return k;
  const { us, acc, total } = curveTable(c);
  const target = k * total;
  // busca binária na tabela acumulada + interpolação linear no subintervalo
  let lo = 0;
  let hi = acc.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (acc[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  const a0 = acc[lo - 1];
  const a1 = acc[lo];
  const f = a1 - a0 < 1e-12 ? 0 : (target - a0) / (a1 - a0);
  return us[lo - 1] + (us[lo] - us[lo - 1]) * f;
}

/** tempo relativo do clipe em que a reprodução está no progresso u */
export function relAtCurveU(c: TimeMapClip, u: number): number {
  const dur = c.duration > 0 ? c.duration : durationFor(c);
  const uu = clamp(u, 0, 1);
  if (!hasSpeedCurve(c)) return uu * dur;
  const { us, acc, total } = curveTable(c);
  let lo = 0;
  let hi = us.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (us[mid] < uu) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  const u0 = us[lo - 1];
  const u1 = us[lo];
  const f = u1 - u0 < 1e-12 ? 0 : (uu - u0) / (u1 - u0);
  const integral = acc[lo - 1] + (acc[lo] - acc[lo - 1]) * f;
  return total > 0 ? (integral / total) * dur : 0;
}

/**
 * Duração natural na timeline para o trecho/velocidade atuais.
 * Freeze devolve a duração armazenada (a fonte não anda — é o usuário
 * quem decide quanto tempo o quadro fica na tela).
 */
export function durationFor(c: TimeMapClip): number {
  if (isFreezeClip(c)) return Math.max(0, c.duration);
  const len = sourceLength(c);
  if (len <= 0) return Math.max(0, c.duration);
  if (hasSpeedCurve(c)) return len * curveTable(c).total;
  const speed = c.speed || 1;
  return len / speed;
}

/**
 * Tempo na FONTE exibido `rel` segundos depois do início do clipe.
 * rel é clampado pra dentro do clipe; o resultado fica entre in/out.
 */
export function sourceTimeAt(c: TimeMapClip, rel: number): number {
  if (isFreezeClip(c)) return c.inPoint;
  const len = sourceLength(c);
  if (len <= 0) return c.inPoint;
  const dur = c.duration > 0 ? c.duration : durationFor(c);
  const r = clamp(rel, 0, dur);
  if (hasSpeedCurve(c)) {
    const u = uAtRel(c, r);
    return c.reversed ? c.outPoint - u * len : c.inPoint + u * len;
  }
  const speed = c.speed || 1;
  const src = c.reversed ? c.outPoint - r * speed : c.inPoint + r * speed;
  return clamp(src, c.inPoint, c.outPoint);
}

/**
 * Magnitude da velocidade (s de fonte por s de timeline) em `rel`.
 * Freeze = 0; reverso devolve magnitude (a direção é `reversed`).
 * Se a duração armazenada difere da natural da curva (ex.: trim manual),
 * a velocidade efetiva escala junto — sourceTimeAt continua batendo nas
 * pontas e speedAt é a derivada de verdade do mapa.
 */
export function speedAt(c: TimeMapClip, rel: number): number {
  if (isFreezeClip(c)) return 0;
  if (!hasSpeedCurve(c)) return Math.abs(c.speed || 1);
  const natural = durationFor(c);
  const stored = c.duration > 0 ? c.duration : natural;
  const factor = stored > 0 ? natural / stored : 1;
  return curveSpeedAtU(c.speedCurve!, uAtRel(c, rel)) * factor;
}

/** Inverso de sourceTimeAt: tempo relativo do clipe que exibe `src`. */
export function relAtSource(c: TimeMapClip, src: number): number {
  if (isFreezeClip(c)) return 0;
  const len = sourceLength(c);
  if (len <= 0) return 0;
  const s = clamp(src, c.inPoint, c.outPoint);
  const u = c.reversed ? (c.outPoint - s) / len : (s - c.inPoint) / len;
  if (hasSpeedCurve(c)) return relAtCurveU(c, u);
  const speed = Math.abs(c.speed || 1);
  return (u * len) / speed;
}

/**
 * Recorta/estende o mapa de tempo para [relStart, relEnd] relativos ao
 * clipe original (relStart pode ser negativo e relEnd passar da duração
 * quando o trim estende pra fonte que ainda existe — a velocidade da
 * ponta é extrapolada constante). Devolve in/out/duração/curva do novo
 * clipe; a forma da curva dentro do trecho é preservada (pontos
 * remapeados pro novo u 0..1, pontas com a velocidade interpolada).
 */
export function trimmedTimeMap(
  c: TimeMapClip,
  relStart: number,
  relEnd: number
): { inPoint: number; outPoint: number; duration: number; speedCurve?: SpeedCurvePoint[] } {
  const duration = Math.max(0.001, relEnd - relStart);
  if (isFreezeClip(c)) {
    return { inPoint: c.inPoint, outPoint: c.outPoint, duration, speedCurve: undefined };
  }
  const len = sourceLength(c);
  // deslocamento ao longo da reprodução (s de fonte desde o 1º quadro),
  // extrapolando com a velocidade da ponta fora do clipe
  const offsetAt = (rel: number): number => {
    if (rel < 0) return rel * speedAt(c, 0);
    if (rel > c.duration) return len + (rel - c.duration) * speedAt(c, c.duration);
    const src = sourceTimeAt(c, rel);
    return c.reversed ? c.outPoint - src : src - c.inPoint;
  };
  const s1 = offsetAt(relStart);
  const s2 = Math.max(s1, offsetAt(relEnd));
  const newLen = Math.max(0, s2 - s1);
  const inPoint = c.reversed ? c.outPoint - s2 : c.inPoint + s1;
  const outPoint = inPoint + newLen;
  let speedCurve: SpeedCurvePoint[] | undefined;
  if (hasSpeedCurve(c) && len > 0 && newLen > 0) {
    const u1 = s1 / len;
    const u2 = s2 / len;
    const pts = sortedCurve(c.speedCurve!);
    if (u1 <= 0 && u2 >= 1) {
      // sem corte dentro da curva: os pontos originais já são exatos
      speedCurve = pts.map((pt) => ({ ...pt }));
    } else {
      // Corte DENTRO de um segmento easeInOut: remapear só as pontas fazia
      // o easing RECOMEÇAR no subsegmento e o ritmo interior derivava até
      // ~0,3s. Agora amostra a curva ORIGINAL adaptativamente (pontos
      // extras interpolados, easing linear entre amostras) até o erro de
      // integral de cada intervalo ficar abaixo de ~0,25ms de timeline —
      // forma, ritmo e duração das peças somando ≈ original.
      const speedOrig = (u: number) => curveSpeedAtSorted(pts, clamp(u, 0, 1));
      // integral verdadeira de du/speed(u) em [a,b] (Simpson composto)
      const trueIntegral = (a: number, b: number): number => {
        const N = 48;
        const h = (b - a) / N;
        let sum = 0;
        for (let i = 0; i <= N; i++) {
          const w = i === 0 || i === N ? 1 : i % 2 ? 4 : 2;
          sum += w / speedOrig(a + i * h);
        }
        return (sum * h) / 3;
      };
      // integral de du/s_lin(u) com s linear entre as pontas (analítica)
      const linIntegral = (a: number, b: number): number => {
        const sa = speedOrig(a);
        const sb = speedOrig(b);
        if (Math.abs(sb - sa) < 1e-9) return (b - a) / sa;
        return ((b - a) * Math.log(sb / sa)) / (sb - sa);
      };
      // candidatos a quebra: pontos originais e as bordas 0/1 dentro do corte
      const breaks = [0, 1, ...pts.map((pt) => pt.u)].filter((u) => u > u1 + 1e-9 && u < u2 - 1e-9);
      interface Seg { a: number; b: number; err: number }
      const errOf = (a: number, b: number) => Math.abs(trueIntegral(a, b) - linIntegral(a, b)) * len;
      const segs: Seg[] = [{ a: u1, b: u2, err: errOf(u1, u2) }];
      // subdivide o intervalo de maior erro (na quebra original mais perto
      // do meio, senão no meio) até o erro caber ou o teto de pontos chegar
      while (segs.length + 1 < MAX_CURVE_POINTS) {
        let worst = -1;
        let worstErr = 0.00025; // 0,25ms por intervalo (desvio interior máximo)
        segs.forEach((sg, i) => {
          if (sg.err > worstErr && sg.b - sg.a > 1e-7) { worstErr = sg.err; worst = i; }
        });
        if (worst < 0) break;
        const sg = segs[worst];
        const mid = (sg.a + sg.b) / 2;
        const inside = breaks.filter((u) => u > sg.a + 1e-9 && u < sg.b - 1e-9);
        const cut = inside.length
          ? inside.reduce((best, u) => (Math.abs(u - mid) < Math.abs(best - mid) ? u : best), inside[0])
          : mid;
        segs.splice(worst, 1, { a: sg.a, b: cut, err: errOf(sg.a, cut) }, { a: cut, b: sg.b, err: errOf(cut, sg.b) });
      }
      const us = [u1, ...segs.map((sg) => sg.b)];
      // velocidades das amostras resolvidas pra integral de CADA intervalo
      // bater com a curva original (não só speedOrig(u)): com easing linear
      // entre amostras, ∫du/s_lin = Δu·ln(sb/sa)/(sb−sa); resolver sb por
      // intervalo faz a duração da peça ser exata e o ritmo bater em cada
      // amostra — o desvio interior fica abaixo do erro do intervalo.
      const speeds = [speedOrig(us[0])];
      for (let i = 0; i < us.length - 1; i++) {
        const a = us[i];
        const b = us[i + 1];
        const sa = speeds[i];
        const target = trueIntegral(a, b);
        const q = (target * sa) / (b - a); // = ln(sb/sa)/(sb/sa − 1)
        let sb = sa;
        if (Math.abs(q - 1) > 1e-12) {
          // bisseção em y = ln(sb/sa): y/(e^y − 1) é decrescente em y
          let lo = -50;
          let hi = 50;
          for (let it = 0; it < 80; it++) {
            const y = (lo + hi) / 2;
            const val = Math.abs(y) < 1e-9 ? 1 - y / 2 : y / (Math.exp(y) - 1);
            if (val > q) lo = y;
            else hi = y;
          }
          sb = sa * Math.exp((lo + hi) / 2);
        }
        speeds.push(clamp(sb, CURVE_SPEED_MIN, CURVE_SPEED_MAX));
      }
      speedCurve = us.map((u, i) => ({
        u: i === 0 ? 0 : i === us.length - 1 ? 1 : (u - u1) / (u2 - u1),
        speed: speeds[i],
        easing: "linear" as const,
      }));
    }
  }
  return { inPoint, outPoint, duration, speedCurve };
}

/**
 * Limites de trim em tempo relativo: até onde dá pra estender o começo
 * (minRel <= 0) e o fim (maxRel >= duration) sem sair da fonte
 * [0, srcDuration]. Freeze estende livre (quadro parado não consome fonte).
 */
export function trimBoundsRel(c: TimeMapClip, srcDuration: number): { minRel: number; maxRel: number } {
  if (isFreezeClip(c) || !Number.isFinite(srcDuration)) {
    return { minRel: -Infinity, maxRel: Infinity };
  }
  // fonte disponível antes do 1º quadro exibido / depois do último
  const beforeSrc = c.reversed ? Math.max(0, srcDuration - c.outPoint) : Math.max(0, c.inPoint);
  const afterSrc = c.reversed ? Math.max(0, c.inPoint) : Math.max(0, srcDuration - c.outPoint);
  const headSpeed = speedAt(c, 0) || 1;
  const tailSpeed = speedAt(c, c.duration) || 1;
  return {
    minRel: -beforeSrc / headSpeed,
    maxRel: c.duration + afterSrc / tailSpeed,
  };
}

/**
 * Nós de automação de playbackRate pro áudio de um clipe com curva
 * (exportação offline e transcrição). Rampas lineares entre amostras da
 * taxa verdadeira NÃO conservam a integral em curva íngreme: o áudio
 * consumia a fonte cedo demais e terminava até ~128ms antes do clipe
 * (silêncio no rabo). Aqui os nós são adaptativos (subdivide onde a
 * integral desvia) e a taxa de cada nó é CORRIGIDA pela recorrência
 * r[i+1] = 2·Δfonte/Δt − r[i], então a integral da rampa bate EXATAMENTE
 * com a fonte consumida em cada nó — o áudio termina no fim do clipe.
 */
export interface RateKnot {
  /** tempo relativo ao início do clipe (s) */
  rel: number;
  /** playbackRate neste nó (magnitude) */
  rate: number;
}

export function rateAutomationKnots(c: TimeMapClip): RateKnot[] {
  const dur = c.duration > 0 ? c.duration : durationFor(c);
  if (isFreezeClip(c) || dur <= 0) return [{ rel: 0, rate: 0 }];
  if (!hasSpeedCurve(c)) {
    const r = Math.abs(c.speed || 1);
    return [
      { rel: 0, rate: r },
      { rel: dur, rate: r },
    ];
  }
  // fonte consumida (magnitude) até o tempo relativo rel
  const consumedAt = (rel: number): number => {
    const src = sourceTimeAt(c, rel);
    return c.reversed ? c.outPoint - src : src - c.inPoint;
  };
  const MAX_KNOTS = 4096;
  // nós iniciais: pontas + tempos relativos dos pontos da curva
  let rels = [0, dur, ...sortedCurve(c.speedCurve!).map((pt) => relAtCurveU(c, pt.u))]
    .filter((r) => r >= 0 && r <= dur)
    .sort((a, b) => a - b)
    .filter((r, i, arr) => i === 0 || r - arr[i - 1] > 1e-9);
  for (let pass = 0; pass < 24; pass++) {
    // subdivide intervalos cuja rampa linear (taxas verdadeiras) desvia
    // da fonte consumida mais que ~1ms de fonte, ou com taxa mudando demais
    const refined: number[] = [rels[0]];
    let split = false;
    for (let i = 0; i < rels.length - 1; i++) {
      const a = rels[i];
      const b = rels[i + 1];
      const approx = ((speedAt(c, a) + speedAt(c, b)) / 2) * (b - a);
      const err = Math.abs(approx - (consumedAt(b) - consumedAt(a)));
      const ratio = Math.max(speedAt(c, a), speedAt(c, b)) / Math.max(1e-6, Math.min(speedAt(c, a), speedAt(c, b)));
      if ((err > 0.001 || ratio > 1.6) && b - a > dur / MAX_KNOTS && refined.length < MAX_KNOTS) {
        refined.push((a + b) / 2);
        split = true;
      }
      refined.push(b);
    }
    rels = refined;
    // taxas corrigidas pela integral exata de cada intervalo
    const rates = [speedAt(c, 0)];
    let bad = false;
    for (let i = 0; i < rels.length - 1; i++) {
      const dt = rels[i + 1] - rels[i];
      const dSrc = consumedAt(rels[i + 1]) - consumedAt(rels[i]);
      const r = dt > 0 ? (2 * dSrc) / dt - rates[i] : rates[i];
      rates.push(r);
      const truth = speedAt(c, rels[i + 1]);
      if (!(r > 0.02) || r < truth * 0.4 || r > truth * 2.5) bad = true;
    }
    if (!split && !bad) return rels.map((rel, i) => ({ rel, rate: rates[i] }));
    if (!split && bad) {
      // taxa corrigida implausível = intervalo largo demais: corta todos
      // os intervalos ao meio e tenta de novo (converge rápido)
      if (rels.length >= MAX_KNOTS) {
        return rels.map((rel, i) => ({ rel, rate: Math.max(0.0625, rates[i]) }));
      }
      const halved: number[] = [rels[0]];
      for (let i = 0; i < rels.length - 1; i++) halved.push((rels[i] + rels[i + 1]) / 2, rels[i + 1]);
      rels = halved;
    }
  }
  return rels.map((rel) => ({ rel, rate: Math.max(0.0625, speedAt(c, rel)) }));
}

/**
 * Curva → velocidade Normal sem o salto de duração: a média verdadeira da
 * curva pode passar do teto do slider normal (4×) — clampar nela dobrava
 * a duração. A velocidade normal herda a média inteira (0.1..8, a faixa
 * da própria curva) e a duração sai dela, ≈ a duração com curva.
 */
export function normalSpeedForCurve(c: TimeMapClip): { speed: number; duration: number } {
  const len = sourceLength(c);
  const avg = len / Math.max(0.001, c.duration);
  const speed = clamp(Math.round(avg * 20) / 20, CURVE_SPEED_MIN, CURVE_SPEED_MAX);
  return { speed, duration: Math.max(0.1, len / speed) };
}

/**
 * As partes do TrimDialog (trechos da FONTE) preservam curva/reverso da
 * âncora? Só quando toda parte está DENTRO do trecho atual da âncora —
 * aí cada parte é um subsegmento do mapa (trimmedTimeMap) e a forma
 * transfere. Freeze nunca preserva (parte nova é trecho andando, não
 * quadro parado) e parte fora do trecho não tem forma conhecida: nesses
 * casos a UI avisa antes de aplicar que curva/reverso/freeze se perdem.
 */
export function trimPartsPreserveTimeMap(
  anchor: TimeMapClip,
  parts: { inPoint: number; outPoint: number }[]
): boolean {
  if (isFreezeClip(anchor)) return false;
  if (!hasSpeedCurve(anchor) && !anchor.reversed) return true; // nada a perder
  const tol = 1e-6;
  return parts.every(
    (pt) => pt.inPoint >= anchor.inPoint - tol && pt.outPoint <= anchor.outPoint + tol && pt.outPoint > pt.inPoint
  );
}

/** presets de curva estilo CapCut (pontos u/speed prontos pra aplicar) */
export const SPEED_CURVE_PRESETS: { id: string; points: SpeedCurvePoint[] }[] = [
  {
    id: "hero",
    points: [
      { u: 0, speed: 1, easing: "easeInOut" },
      { u: 0.35, speed: 0.3, easing: "easeInOut" },
      { u: 0.65, speed: 0.3, easing: "easeInOut" },
      { u: 1, speed: 1 },
    ],
  },
  {
    id: "bullet",
    points: [
      { u: 0, speed: 2.5, easing: "easeInOut" },
      { u: 0.4, speed: 0.2, easing: "easeInOut" },
      { u: 0.6, speed: 0.2, easing: "easeInOut" },
      { u: 1, speed: 2.5 },
    ],
  },
  {
    id: "montage",
    points: [
      { u: 0, speed: 0.5, easing: "easeInOut" },
      { u: 0.25, speed: 3, easing: "easeInOut" },
      { u: 0.5, speed: 0.5, easing: "easeInOut" },
      { u: 0.75, speed: 3, easing: "easeInOut" },
      { u: 1, speed: 0.5 },
    ],
  },
  {
    id: "rampUp",
    points: [
      { u: 0, speed: 0.3, easing: "easeInOut" },
      { u: 0.5, speed: 1, easing: "easeInOut" },
      { u: 1, speed: 3 },
    ],
  },
  {
    id: "rampDown",
    points: [
      { u: 0, speed: 3, easing: "easeInOut" },
      { u: 0.5, speed: 1, easing: "easeInOut" },
      { u: 1, speed: 0.3 },
    ],
  },
];
