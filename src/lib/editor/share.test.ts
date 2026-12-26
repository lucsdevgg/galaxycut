// Codec do link de compartilhar: a fronteira de confiança do GalaxyCut.
// Tudo que pode dar errado num link forjado precisa falhar AQUI, não no editor.
import { describe, expect, it } from "vitest";
import { makeClip, type Clip } from "./types";
import {
  buildShareLink,
  MAX_ENCODED_CHARS,
  parseShareLink,
  shareFragmentFromLocation,
  validateSharePayload,
  type SharePayload,
} from "./share";

function samplePayload(lvl: "view" | "edit" | "copy" = "view"): SharePayload {
  return {
    v: 1,
    lvl,
    name: "Minha edição",
    made: 1730000000000,
    app: "9.0.0",
    project: { name: "Minha edição", width: 1080, height: 1920, fps: 30 },
    tracks: [{ id: "V1", kind: "video", name: "Vídeo 1", muted: false, hidden: false }],
    clips: [makeClip({ kind: "text", trackId: "V1", start: 0, duration: 2 })],
    folders: [],
    media: [],
  };
}

describe("codec do link", () => {
  it("faz roundtrip ida e volta sem perder nada", async () => {
    const payload = samplePayload("edit");
    const link = await buildShareLink(payload);
    expect(link.startsWith("https://galaxycut.vercel.app/#s=")).toBe(true);
    const decoded = await parseShareLink(link.split("#s=")[1]);
    expect(decoded).toEqual(payload);
  });

  it("usa só caracteres URL-safe no fragmento", async () => {
    const link = await buildShareLink(samplePayload());
    const frag = link.split("#s=")[1];
    expect(frag).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("rejeita fragmento com caracteres inválidos", async () => {
    await expect(parseShareLink("não-válido!!")).rejects.toThrow();
  });

  it("rejeita gzip corrompido (link cortado/editado no meio)", async () => {
    const link = await buildShareLink(samplePayload());
    const frag = link.split("#s=")[1];
    const mangled = frag.slice(0, Math.floor(frag.length / 2)) + frag.slice(Math.floor(frag.length / 2) + 3);
    await expect(parseShareLink(mangled)).rejects.toThrow();
  });

  it("recusa edições grandes demais pro link (cap de 2,5 MB)", async () => {
    // conteúdo de alta entropia: gzip não consegue comprimir, então estoura o cap
    const big = Array.from({ length: 700_000 }, () => Math.floor(Math.random() * 1e9).toString(36)).join("");
    const payload = samplePayload();
    payload.clips = [{ ...payload.clips[0], note: big } as Clip];
    await expect(buildShareLink(payload)).rejects.toThrow("share/too-big");
  });
});

describe("validateSharePayload (link forjado)", () => {
  it("aceita payload bem-formado", () => {
    expect(validateSharePayload(samplePayload())).toBeTruthy();
  });

  it("rejeita versão desconhecida", () => {
    const p = samplePayload() as unknown as Record<string, unknown>;
    p.v = 2;
    expect(() => validateSharePayload(p)).toThrow();
  });

  it("rejeita nível inválido", () => {
    const p = samplePayload() as unknown as Record<string, unknown>;
    p.lvl = "admin";
    expect(() => validateSharePayload(p)).toThrow();
  });

  it("rejeita estrutura sem arrays", () => {
    const p = samplePayload() as unknown as Record<string, unknown>;
    p.clips = "não sou array";
    expect(() => validateSharePayload(p)).toThrow();
  });

  it("derruba clipes órfãos (faixa que não existe)", () => {
    const p = samplePayload();
    const orphan = makeClip({ kind: "text", trackId: "FAIXA-FANTASMA", start: 5, duration: 1 });
    p.clips = [...p.clips, orphan];
    const out = validateSharePayload(p);
    expect(out.clips.every((c) => c.trackId !== "FAIXA-FANTASMA")).toBe(true);
  });

  it("saneia clipes com tempo inválido (NaN/infinito não podem chegar ao motor)", () => {
    const p = samplePayload();
    p.clips = [{ ...p.clips[0], start: Number.NaN, duration: Number.POSITIVE_INFINITY } as Clip];
    const out = validateSharePayload(p);
    expect(out.clips[0].start).toBe(0);
    expect(Number.isFinite(out.clips[0].duration)).toBe(true);
  });

  it("revisamento #3: curva com milhares de pontos é saneada pro teto de 32", () => {
    const p = samplePayload();
    const many = Array.from({ length: 5000 }, (_, i) => ({ u: i / 4999, speed: 1 + (i % 7) }));
    p.clips = [{ ...p.clips[0], speedCurve: many } as Clip];
    const out = validateSharePayload(p);
    expect(out.clips[0].speedCurve).toHaveLength(32);
    expect(out.clips[0].speedCurve![0].u).toBe(0);
    expect(out.clips[0].speedCurve![31].u).toBe(1);
    // curva inválida some em vez de quebrar o mapa de tempo
    p.clips = [{ ...p.clips[0], speedCurve: "rampa" } as unknown as Clip];
    expect(validateSharePayload(p).clips[0].speedCurve).toBeUndefined();
    p.clips = [{ ...p.clips[0], speedCurve: [{ u: 0, speed: 1 }] } as Clip];
    expect(validateSharePayload(p).clips[0].speedCurve).toBeUndefined();
  });

  it("limita a quantidade de clipes", () => {
    const p = samplePayload();
    p.clips = Array.from({ length: 2001 }, () => makeClip({ kind: "text", trackId: "V1", start: 0, duration: 1 }));
    expect(() => validateSharePayload(p)).toThrow();
  });
});

describe("shareFragmentFromLocation", () => {
  it("devolve null fora do navegador", () => {
    expect(shareFragmentFromLocation()).toBeNull();
  });
});

describe("caps", () => {
  it("cap de link codificado é razoável (2,5 MB)", () => {
    expect(MAX_ENCODED_CHARS).toBe(2_500_000);
  });
});

// ---- v9.2: IDs estáveis (sid/oid) — o round-trip da edição ----
describe("share v2 — sid/oid", () => {
  it("roundtrip preserva sid e oid", async () => {
    const payload = samplePayload("edit");
    payload.sid = "abc123def456";
    payload.oid = "proj_original_1";
    const link = await buildShareLink(payload);
    const decoded = await parseShareLink(link.split("#s=")[1]);
    expect(decoded.sid).toBe("abc123def456");
    expect(decoded.oid).toBe("proj_original_1");
  });

  it("sid sujo é descartado (charset restrito), link ainda vale", () => {
    const p = samplePayload("edit");
    (p as unknown as Record<string, unknown>).sid = "!!!invalido!!!";
    const out = validateSharePayload(p);
    expect(out.sid).toBeUndefined();
  });

  it("oid malformado não passa", () => {
    const p = samplePayload("edit");
    (p as unknown as Record<string, unknown>).oid = "oid com espaço";
    expect(validateSharePayload(p).oid).toBeUndefined();
  });

  it("links v1 (sem sid) continuam válidos — nada quebra pra quem já tem link", () => {
    const out = validateSharePayload(samplePayload("edit"));
    expect(out.sid).toBeUndefined();
    expect(out.oid).toBeUndefined();
    expect(out.lvl).toBe("edit");
  });
});

// ---- Fase 1: bomba de descompressão (A-08) ----
// Payload malicioso PEQUENO e controlado: o link cabe em poucos KB, mas o
// conteúdo expandido é ordens de magnitude maior. A rejeição tem que vir
// DURANTE a descompressão (stream com teto), não depois de materializar tudo.
describe("share — bomba de descompressão", () => {
  async function linkComNota(note: string): Promise<string> {
    const payload = samplePayload();
    payload.clips = [{ ...payload.clips[0], note } as Clip];
    return (await buildShareLink(payload)).split("#s=")[1];
  }

  it("rejeita razão de compressão absurda (bomba) com erro claro", async () => {
    const frag = await linkComNota("a".repeat(200_000));
    expect(frag.length).toBeLessThan(5_000); // link minúsculo…
    await expect(parseShareLink(frag)).rejects.toThrow("share/bomb"); // …conteúdo gigante
  }, 30_000); // B-10: descompressão sob carga não é flake

  it("rejeita pelo teto de tamanho descomprimido, durante o stream", async () => {
    // padrão pseudo-aleatório repetido: razão baixa (~12×), mas o total
    // descomprimido passa do teto injetado pro teste
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed);
    const bloco = Array.from({ length: 10_000 }, () => "abcdefghij"[rnd() % 10]).join("");
    const frag = await linkComNota(bloco.repeat(12)); // ~120 KB descomprimidos
    await expect(parseShareLink(frag, { maxDecompressedBytes: 50_000 })).rejects.toThrow("share/too-big");
  }, 30_000);

  it("rejeita descompressão que estoura o prazo", async () => {
    const frag = await linkComNota("conteúdo normal");
    await expect(parseShareLink(frag, { timeoutMs: 0 })).rejects.toThrow("share/timeout");
  });

  it("edição legítima repetitiva (300 clipes iguais) continua abrindo", async () => {
    const payload = samplePayload("edit");
    payload.clips = Array.from({ length: 300 }, (_, i) =>
      makeClip({ kind: "text", trackId: "V1", start: i * 2, duration: 2 })
    );
    const link = await buildShareLink(payload);
    const decoded = await parseShareLink(link.split("#s=")[1]);
    expect(decoded.clips.length).toBe(300);
  });

  it("limita a quantidade de pastas (itens)", () => {
    const p = samplePayload();
    p.folders = Array.from({ length: 513 }, (_, i) => ({
      id: `pasta-${i}`,
      name: `Pasta ${i}`,
      parentId: null,
      createdAt: 0,
    }));
    expect(() => validateSharePayload(p)).toThrow("share/too-many");
  });

  it("stockUrl pra rede local/loopback/metadata é descartada (mídia vira placeholder)", () => {
    for (const url of [
      "http://169.254.169.254/latest/meta-data/",
      "http://192.168.1.10/video.mp4",
      "http://127.0.0.1:8080/video.mp4",
      "http://localhost/video.mp4",
      "http://servidor.internal/video.mp4",
      "file:///etc/passwd",
      "https://usuario:senha@exemplo.com/video.mp4",
    ]) {
      const p = samplePayload();
      p.media = [{ id: "m1", name: "x", kind: "video", duration: 5, width: 0, height: 0, stockUrl: url }];
      const out = validateSharePayload(p);
      expect(out.media[0].stockUrl, url).toBeUndefined();
    }
  });

  it("stockUrl pública https continua valendo (stock de verdade não quebra)", () => {
    const p = samplePayload();
    p.media = [
      { id: "m1", name: "x", kind: "video", duration: 5, width: 0, height: 0, stockUrl: "https://videos.pexels.com/video.mp4" },
    ];
    expect(validateSharePayload(p).media[0].stockUrl).toBe("https://videos.pexels.com/video.mp4");
  });
});
