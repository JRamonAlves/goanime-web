import { join } from "node:path";
import type { MediaType } from "@goanime-web/shared";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { BridgeGoAnime } from "./goanime/index.ts";
import { refreshAfterDownload } from "./jellyfin/index.ts";
import { JobManager, JobStore } from "./jobs/index.ts";
import { diskSpace } from "./library/index.ts";
import { MetaService } from "./meta/index.ts";
import { WikiService } from "./meta/wiki.ts";
import { defaultSettings, minFreeBytesOf, rootsOf, SettingsStore, type Settings } from "./settings/index.ts";

const cfg = loadConfig();
// Variáveis de ambiente são o padrão; o que foi salvo na tela Configurações vence.
const settings = new SettingsStore(join(cfg.dataDir, "settings.json"), defaultSettings(cfg));
await settings.load();

const timeouts = (s: Settings) => ({ timeoutMs: s.bridgeTimeoutS * 1000, idleMs: s.downloadIdleS * 1000 });
const goanime = new BridgeGoAnime({ bridge: cfg.bridge, ...timeouts(settings.get()) });
settings.onChange((s) => goanime.configure(timeouts(s)));

const refresh = (type: MediaType) => refreshAfterDownload(settings.get().jellyfin, type);
const jobs = new JobManager({
  goanime,
  store: new JobStore(join(cfg.dataDir, "jobs.json")),
  roots: () => rootsOf(settings.get()),
  tmpDir: cfg.tmpDir,
  minFreeBytes: () => minFreeBytesOf(settings.get()),
  freeBytes: async (p) => (await diskSpace(p)).freeBytes,
  refresh,
});
await jobs.init();

const app = createApp({
  bridge: cfg.bridge,
  publicDir: cfg.publicDir,
  goanime,
  jobs,
  settings,
  refresh,
  meta: new MetaService({ enabled: cfg.metadata }),
  wiki: new WikiService({ enabled: cfg.metadata }),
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
