// GalaxyCut — fontes de legenda/thumbnail (Anton, Bangers, Bebas Neue,
// Luckiest Guy) fora do caminho crítico: o layout não carrega mais o CSS
// do Google Fonts na abertura; ele entra quando o editor (ou o player
// compartilhado) abre, que é onde texto é desenhado no canvas.
"use client";

let loading: Promise<void> | null = null;

export function loadCaptionFonts(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    if (typeof document === "undefined") return;
    if (!document.getElementById("gc-caption-fonts")) {
      const pre1 = document.createElement("link");
      pre1.rel = "preconnect";
      pre1.href = "https://fonts.googleapis.com";
      const pre2 = document.createElement("link");
      pre2.rel = "preconnect";
      pre2.href = "https://fonts.gstatic.com";
      pre2.crossOrigin = "anonymous";
      const link = document.createElement("link");
      link.id = "gc-caption-fonts";
      link.rel = "stylesheet";
      link.href =
        "https://fonts.googleapis.com/css2?family=Anton&family=Bangers&family=Bebas+Neue&family=Luckiest+Guy&display=swap";
      const loaded = new Promise<void>((resolve) => {
        link.onload = () => resolve();
        link.onerror = () => resolve(); // sem rede: fallback, sem travar
      });
      document.head.append(pre1, pre2, link);
      await loaded;
    }
    const fonts = ["700 40px Anton", "400 40px Bangers", "400 40px 'Luckiest Guy'", "400 40px 'Bebas Neue'"];
    const f = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (f) await Promise.all(fonts.map((x) => f.load(x).catch(() => undefined)));
  })();
  return loading;
}
