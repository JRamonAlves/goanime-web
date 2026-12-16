#!/usr/bin/env node
// Sobe o ambiente de desenvolvimento: backend (tsx watch) + front (Vite) com
// hot reload, pastas locais em .dev/ e o bridge escolhido.
//
//   npm run dev               bridge falso (sem rede, sem Go)
//   npm run dev -- --real     compila bridge/ e usa o GoAnime de verdade
//   npm run dev -- --reset    apaga .dev/ (fila e "biblioteca") antes de subir
//
// Qualquer variável do README já definida no ambiente tem prioridade.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const flags = new Set(process.argv.slice(2));
const unknown = [...flags].filter((f) => !["--real", "--reset"].includes(f));
if (unknown.length) {
  console.error(`opção desconhecida: ${unknown.join(" ")} (use --real e/ou --reset)`);
  process.exit(2);
}
const real = flags.has("--real");
const devDir = join(root, ".dev");

if (flags.has("--reset")) rmSync(devDir, { recursive: true, force: true });
const dirs = { DATA_DIR: "data", LIB_ANIME: "anime", LIB_SERIES: "series", LIB_MOVIE: "movie", TMP_DIR: "tmp" };
const env = { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? "1" };
for (const [key, name] of Object.entries(dirs)) {
  env[key] ??= join(devDir, name);
  mkdirSync(env[key], { recursive: true });
}
env.MIN_FREE_GB ??= "0";
// O front de dev vem do Vite; :8282 serve o último `npm run build`, se houver.
env.PUBLIC_DIR ??= join(root, "web", "dist");
mkdirSync(env.PUBLIC_DIR, { recursive: true });
env.PORT ??= "8282";

if (real && !env.GOANIME_BRIDGE) {
  const bin = join(root, ".bin", "goanime-bridge");
  console.log("compilando o bridge (go build)...");
  const build = spawnSync("go", ["build", "-o", bin, "."], { cwd: join(root, "bridge"), stdio: "inherit" });
  if (build.error || build.status !== 0) {
    console.error(build.error ? `não foi possível rodar o go: ${build.error.message}` : "go build falhou");
    process.exit(1);
  }
  env.GOANIME_BRIDGE = bin;
}
env.GOANIME_BRIDGE ??= join(root, "server", "test", "fake-bridge.mjs");

const bins = join(root, "node_modules", ".bin");
const procs = [
  { name: "server", color: 36, cmd: join(bins, "tsx"), args: ["watch", "src/index.ts"], cwd: join(root, "server") },
  { name: "web", color: 35, cmd: join(bins, "vite"), args: [], cwd: join(root, "web") },
];

console.log(
  [
    "",
    `  bridge:  ${env.GOANIME_BRIDGE}${real ? "" : " (falso)"}`,
    `  dados:   ${env.DATA_DIR}`,
    `  mídia:   ${devDir}/{anime,series,movie}`,
    `  front:   http://localhost:5173  (hot reload, /api → :${env.PORT})`,
    `  api:     http://localhost:${env.PORT}`,
    "",
  ].join("\n"),
);

let stopping = false;
let exitCode = 0;
const prefix = (p, chunk, out) => {
  const tag = `\x1b[${p.color}m[${p.name}]\x1b[0m `;
  const lines = chunk.toString().split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) out.write(tag + line + "\n");
};
const stopAll = (sig) => {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (!p.done) p.child.kill(sig);
};
const finish = (p, code) => {
  if (p.done) return;
  p.done = true;
  if (!stopping) {
    console.error(`[${p.name}] saiu (código ${code}); encerrando o resto`);
    exitCode = code || 1;
    stopAll("SIGTERM");
  }
  if (procs.every((q) => q.done)) process.exit(exitCode);
};

for (const p of procs) {
  p.child = spawn(p.cmd, p.args, { cwd: p.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  p.child.stdout.on("data", (c) => prefix(p, c, process.stdout));
  p.child.stderr.on("data", (c) => prefix(p, c, process.stderr));
  p.child.on("error", (err) => {
    console.error(`[${p.name}] não foi possível iniciar: ${err.message} (rodou npm ci?)`);
    finish(p, 1);
  });
  p.child.on("exit", (code) => finish(p, code));
}

process.on("SIGINT", () => stopAll("SIGINT"));
process.on("SIGTERM", () => stopAll("SIGTERM"));
