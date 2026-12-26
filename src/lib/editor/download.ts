// GalaxyCut — download de Blob no navegador. Módulo próprio (sem importar
// o exporter) pra quem só precisa baixar um arquivo não arrastar
// mediabunny/gifenc pro bundle inicial — desktop.ts é importado pela home.
"use client";

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
