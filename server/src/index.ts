import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { BridgeGoAnime } from "./goanime/index.ts";
import { refreshLibrary } from "./jellyfin/index.ts";
import { JobManager, JobStore } from "./jobs/index.ts";
import { diskSpace } from "./library/index.ts";

const cfg = loadConfig();
const goanime = new BridgeGoAnime({ bridge: cfg.bridge, timeoutMs: cfg.bridgeTimeoutMs, idleMs: cfg.downloadIdleMs });
const roots = { libAnime: cfg.libAnime, libSeries: cfg.libSeries, libMovie: cfg.libMovie };
const jobs = new JobManager({
  goanime,
  store: new JobStore(join(cfg.dataDir, "jobs.json")),
  roots,
  tmpDir: cfg.tmpDir,
  minFreeBytes: cfg.minFreeBytes,
  freeBytes: async (p) => (await diskSpace(p)).freeBytes,
  refresh: () => refreshLibrary({ url: cfg.jellyfinUrl, apiKey: cfg.jellyfinApiKey }),
});
await jobs.init();

const app = createApp({
  bridge: cfg.bridge,
  publicDir: cfg.publicDir,
  goanime,
  jobs,
  roots,
  minFreeBytes: cfg.minFreeBytes,
  // O disco que importa é o das bibliotecas (/media); TMP_DIR fica nele.
  disk: () => diskSpace(cfg.tmpDir),
});

const server = serve({ fetch: app.fetch, port: cfg.port }, (info) => {
  console.log(`goanime-web ouvindo na porta ${info.port}`);
});

// Desligamento limpo (docker stop manda SIGTERM e espera 10 s): cancela o
// download atual, o item volta para a fila e o store é gravado.
let stopping = false;
const stop = (sig: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`goanime-web: ${sig} recebido, encerrando`);
  const force = setTimeout(() => process.exit(1), 8000);
  force.unref();
  server.close();
  jobs
    .shutdown()
    .catch((err: Error) => console.error(`goanime-web: erro ao encerrar: ${err.message}`))
    .finally(() => process.exit(0));
};
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
