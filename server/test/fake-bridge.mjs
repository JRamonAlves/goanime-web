#!/usr/bin/env node
// Bridge falso: mesmo contrato do goanime-bridge (plano MIN-2, seção 2.3), sem
// rede e sem Go. Usado nos testes e no `npm run dev` (GOANIME_BRIDGE=...).
//
// Gatilhos de erro para testes:
//   search --query json-invalido | formato | falha | lento
//   download --episode falha | trava | lixo
//   FAKE_BRIDGE_FAIL_EPISODES="2,3"  → esses episódios falham (retryable)
//   FAKE_BRIDGE_DELAY_MS=200         → intervalo entre eventos de progresso
//   FAKE_BRIDGE_EXTRA_EPISODES="Especial" → rótulos extras no fim de `episodes`
import { copyFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SAMPLE = fileURLToPath(new URL("../../bridge/testdata/sample.mp4", import.meta.url));
const [cmd, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, "")] = rest[i + 1];

const out = (v) => process.stdout.write(JSON.stringify(v) + "\n");
const exit = (code, error) => {
  if (error) out({ error });
  process.exit(code);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const dec = (ref) => {
  try {
    return JSON.parse(Buffer.from(ref ?? "", "base64url").toString());
  } catch {
    return null;
  }
};

const TITLES = [
  { id: "frieren", name: "[PT-BR] Frieren e a Jornada para o Além", source: "Animefire.io", kind: "anime", language: "ptbr", episodes: 28 },
  { id: "naruto", name: "Naruto", source: "AnimesFHD", kind: "anime", language: "ptbr", seasons: 2, audios: ["Dublado", "Legendado"], episodes: 12, seasonEpisodes: { 2: 15 } },
  { id: "frieren-en", name: "Frieren: Beyond Journey's End", source: "AllAnime", kind: "anime", language: "en", episodes: 28 },
  { id: "breaking", name: "Breaking Bad", source: "StartFlix", kind: "catalog", language: "ptbr", seasons: 2, audios: ["Dublado", "Legendado"], episodes: 7 },
  { id: "divertida", name: "Divertida Mente", source: "StartFlix", kind: "catalog", language: "ptbr", seasons: 0 },
];

async function main() {
  switch (cmd) {
    case "--version":
      return out({ version: "fake" });
    case "search": {
      const q = (args.query ?? "").toLowerCase();
      if (!q) return exit(2, "--query is required");
      if (q === "json-invalido") return process.stdout.write("isto não é json\n");
      if (q === "formato") return out([{ nome: "sem ref" }]);
      if (q === "falha") return exit(4, "search failed: fonte fora do ar");
      if (q === "lento") return sleep(60_000);
      const scope = args.scope ?? "all";
      return out(
        TITLES.filter((t) => scope !== "ptbr" || t.language === "ptbr")
          .filter((t) => scope !== "movietv" || t.kind === "catalog")
          .map((t) => ({
            ref: enc({ id: t.id }),
            name: t.name,
            source: t.source,
            imageUrl: `https://picsum.photos/seed/${t.id}/300/420`,
            kind: t.kind,
            language: t.language,
          })),
      );
    }
    case "seasons":
    case "episodes":
    case "download": {
      const t = TITLES.find((x) => x.id === dec(args.ref)?.id);
      if (!t) return exit(2, "invalid ref");
      if (cmd === "seasons") {
        if (t.seasons === 0) return out([]);
        const n = t.seasons ?? 1;
        return out(Array.from({ length: n }, (_, i) => ({ number: i + 1, audios: t.audios ?? [] })));
      }
      const season = Number(args.season ?? 0);
      if (t.seasons && season > t.seasons) return exit(3, `season ${season} not found`);
      // Sem --season a fonte usa a T1 (como o fhdPick do bridge real).
      const count = t.seasons === 0 ? 1 : (t.seasonEpisodes?.[season || 1] ?? t.episodes);
      const eps = Array.from({ length: count }, (_, i) => ({
        number: String(i + 1),
        num: i + 1,
        title: t.seasons === 0 ? t.name : `Episódio ${i + 1}`,
        durationSec: t.seasons === 0 ? 5700 : 1420,
      }));
      for (const label of (process.env.FAKE_BRIDGE_EXTRA_EPISODES ?? "").split(",").filter(Boolean)) {
        eps.push({ number: label, num: 0, title: label, durationSec: 1420 });
      }
      if (cmd === "episodes") return out(eps);
      return download(eps);
    }
    default:
      return exit(2, `unknown command ${cmd}`);
  }
}

async function download(eps) {
  const ep = args.episode;
  const file = args.out;
  if (!ep || !file) return exit(2, "--episode and --out are required");
  const failing = (process.env.FAKE_BRIDGE_FAIL_EPISODES ?? "").split(",").filter(Boolean);
  const delay = Number(process.env.FAKE_BRIDGE_DELAY_MS ?? 200);
  process.on("SIGTERM", () => {
    rmSync(file, { force: true });
    out({ type: "error", message: "canceled" });
    exit(5, "canceled");
  });
  out({ type: "resolving" });
  if (ep === "trava") return sleep(60_000);
  if (ep === "lixo") {
    process.stdout.write("lixo no stdout\n");
    return;
  }
  if (ep === "falha" || failing.includes(ep)) {
    await sleep(delay);
    out({ type: "error", message: "GET: HTTP 502", retryable: true });
    return exit(4, "GET: HTTP 502");
  }
  if (!eps.some((e) => e.number === ep)) {
    out({ type: "error", message: `episode ${ep} not found` });
    return exit(3, `episode ${ep} not found`);
  }
  const total = 43834;
  for (const pct of [25, 50, 75]) {
    await sleep(delay);
    out({ type: "progress", pct, bytes: Math.round((total * pct) / 100), totalBytes: total });
  }
  copyFileSync(SAMPLE, file);
  out({ type: "progress", pct: 100, bytes: total, totalBytes: total });
  out({ type: "done", durationSec: 4, bytes: total });
}

await main();
