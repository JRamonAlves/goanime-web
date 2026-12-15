// Refresh da biblioteca do Jellyfin (plano MIN-2, seção 4.4).

export interface JellyfinOptions {
  url: string;
  apiKey: string;
  timeoutMs?: number;
  log?: (msg: string) => void;
}

export type RefreshResult = { ok: true } | { ok: false; skipped: boolean; error: string };

/**
 * `POST {url}/Library/Refresh` com `Authorization: MediaBrowser Token="…"`.
 * Sem API key não faz request: o monitoramento/scan do Jellyfin pega os arquivos.
 * Nunca lança erro; o resultado vira aviso no job.
 */
export async function refreshLibrary(opts: JellyfinOptions): Promise<RefreshResult> {
  const log = opts.log ?? console.warn;
  if (!opts.apiKey) {
    log("jellyfin: JELLYFIN_API_KEY vazio, refresh pulado");
    return { ok: false, skipped: true, error: "refresh do Jellyfin pulado (sem API key)" };
  }
  try {
    const res = await fetch(new URL("/Library/Refresh", opts.url), {
      method: "POST",
      headers: { Authorization: `MediaBrowser Token="${opts.apiKey}"` },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    if (!res.ok) {
      log(`jellyfin: refresh respondeu HTTP ${res.status}`);
      return { ok: false, skipped: false, error: `refresh do Jellyfin falhou (HTTP ${res.status})` };
    }
    return { ok: true };
  } catch (err) {
    log(`jellyfin: refresh falhou: ${(err as Error).message}`);
    return { ok: false, skipped: false, error: "refresh do Jellyfin falhou (sem resposta)" };
  }
}
