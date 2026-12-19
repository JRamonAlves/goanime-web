// Configuração por variáveis de ambiente (plano MIN-2, seção 3.3).

export interface Config {
  port: number;
  publicDir: string;
  dataDir: string;
  libAnime: string;
  libSeries: string;
  libMovie: string;
  tmpDir: string;
  minFreeBytes: number;
  bridge: string;
  bridgeTimeoutMs: number;
  /** Sem evento do bridge por esse tempo durante um download = processo travado. */
  downloadIdleMs: number;
  jellyfinUrl: string;
  jellyfinApiKey: string;
  /** Busca ano, nota e sinopse no AniList (METADATA=off desliga). */
  metadata: boolean;
}

const GB = 1024 ** 3;

function num(v: string | undefined, def: number): number {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? n : def;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: num(env.PORT, 8282),
    publicDir: env.PUBLIC_DIR ?? "/app/public",
    dataDir: env.DATA_DIR ?? "/data",
    libAnime: env.LIB_ANIME ?? "/media/anime",
    libSeries: env.LIB_SERIES ?? "/media/series",
    libMovie: env.LIB_MOVIE ?? "/media/movie",
    tmpDir: env.TMP_DIR ?? "/media/.goanime-tmp",
    minFreeBytes: num(env.MIN_FREE_GB, 20) * GB,
    bridge: env.GOANIME_BRIDGE ?? "/usr/local/bin/goanime-bridge",
    bridgeTimeoutMs: num(env.BRIDGE_TIMEOUT_S, 90) * 1000,
    downloadIdleMs: num(env.DOWNLOAD_IDLE_S, 600) * 1000,
    jellyfinUrl: env.JELLYFIN_URL ?? "http://jellyfin:8096",
    jellyfinApiKey: env.JELLYFIN_API_KEY ?? "",
    metadata: !/^(off|false|0|no)$/i.test(env.METADATA ?? ""),
  };
}
