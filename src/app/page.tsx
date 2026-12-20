"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useSettings } from "@/lib/editor/settings";
const GalaxyIntro = dynamic(() => import("@/components/intro/GalaxyIntro").then((m) => m.GalaxyIntro), { ssr: false });
const LanguageMenu = dynamic(() => import("@/components/intro/LanguageMenu").then((m) => m.LanguageMenu), { ssr: false });

const GalaxyCutApp = dynamic(() => import("@/components/editor/GalaxyCutApp").then((m) => m.GalaxyCutApp), {
  ssr: false,
  loading: () => (
    <div className="flex gc-h-dvh w-full items-center justify-center bg-[#080b11]">
      <div className="gc-rise flex flex-col items-center gap-3">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-[var(--gc-accent)] border-t-transparent" />
        <p className="text-sm text-zinc-500">Loading GalaxyCut…</p>
      </div>
    </div>
  ),
});

export default function Page() {
  // Intro v3 repete em TODA entrada (pedido do Lucas); Skip/Esc saem na
  // hora e o app carrega por baixo, direto na tela do app — sem menu de
  // idioma depois da intro (o app já tem a tela de idioma).
  const [introDone, setIntroDone] = useState(() => !useSettings.getState().introEnabled);
  const finishIntro = () => setIntroDone(true);
  return (
    <>
      <GalaxyCutApp />
      {!introDone && <GalaxyIntro ready onDone={finishIntro} />}
      <LanguageMenu />
    </>
  );
}
