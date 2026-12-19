// Integração com o Jellyfin: teste de conexão e refresh da biblioteca
// (plano MIN-2, seção 4.4; issue #6).
import { z } from "zod";
import type { JellyfinLibrary, JellyfinRefreshMode, JellyfinTestResult, MediaType } from "@goanime-web/shared";

export interface JellyfinOptions {
  url: string;
  apiKey: string;
  timeoutMs?: number;
  log?: (msg: string) => void;
}

/** Configuração da integração (com a API key de verdade; nunca sai na API). */
export interface JellyfinSettings {
  enabled: boolean;
  url: string;
  apiKey: string;
  refreshMode: JellyfinRefreshMode;
  libraryIds: Partial<Record<MediaType, string>>;
}

export type RefreshResult = { ok: true } | { ok: false; skipped: boolean; error: string };

/** `{url}/{path}` mantendo o caminho base da URL (Jellyfin atrás de proxy em `/jellyfin`). */
function endpoint(base: string, path: string): URL {
  const u = new URL(base);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new TypeError("protocolo não suportado");
  u.pathname = `${u.pathname.replace(/\/+$/, "")}/${path}`;
  return u;
}

const authHeader = (apiKey: string) => ({ Authorization: `MediaBrowser Token="${apiKey}"` });

const systemInfo = z.object({ ServerName: z.string(), Version: z.string() });
const virtualFolders = z.array(
  z.object({ Name: z.string(), ItemId: z.string(), CollectionType: z.string().nullish() }),
);

class JellyfinHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/**
 * Confere URL e API key (`GET /System/Info`) e lista as bibliotecas
 * (`GET /Library/VirtualFolders`) para o mapeamento por tipo. Nunca lança erro.
 */
export async function testConnection(opts: JellyfinOptions): Promise<JellyfinTestResult> {
  if (!opts.apiKey) return { ok: false, error: "Informe a API key" };
  let info: URL, folders: URL;
  try {
    info = endpoint(opts.url, "System/Info");
    folders = endpoint(opts.url, "Library/VirtualFolders");
  } catch {
    return { ok: false, error: "URL inválida" };
  }
  const get = async (u: URL): Promise<unknown> => {
    const res = await fetch(u, { headers: authHeader(opts.apiKey), signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
    if (!res.ok) throw new JellyfinHttpError(res.status);
    return res.json();
  };
  try {
    const i = systemInfo.safeParse(await get(info));
    if (!i.success) return { ok: false, error: "A resposta não parece ser de um Jellyfin" };
    const f = virtualFolders.safeParse(await get(folders));
    if (!f.success) return { ok: false, error: "A resposta não parece ser de um Jellyfin" };
    const libraries = f.data.map((l): JellyfinLibrary => {
      const lib: JellyfinLibrary = { id: l.ItemId, name: l.Name };
      if (l.CollectionType) lib.collectionType = l.CollectionType;
      return lib;
    });
    return { ok: true, serverName: i.data.ServerName, version: i.data.Version, libraries };
  } catch (err) {
    if (err instanceof JellyfinHttpError) {
      return err.status === 401 || err.status === 403
        ? { ok: false, error: `O Jellyfin recusou a API key (HTTP ${err.status})` }
        : { ok: false, error: `O Jellyfin respondeu HTTP ${err.status}` };
    }
    if (err instanceof SyntaxError) return { ok: false, error: "A resposta não parece ser de um Jellyfin" };
    return { ok: false, error: `Sem resposta de ${opts.url}` };
  }
}

const ITEM_REFRESH_QUERY =
  "Recursive=true&MetadataRefreshMode=Default&ImageRefreshMode=Default&ReplaceAllMetadata=false&ReplaceAllImages=false";

/**
 * `POST {url}/Library/Refresh` (ou `/Items/{itemId}/Refresh`, só uma biblioteca) com `Authorization: MediaBrowser Token="…"`.
 * Sem API key não faz request: o monitoramento/scan do Jellyfin pega os arquivos.
 * Nunca lança erro; o resultado vira aviso no job.
 */
export async function refreshLibrary(opts: JellyfinOptions & { itemId?: string }): Promise<RefreshResult> {
  const log = opts.log ?? console.warn;
  if (!opts.apiKey) {
    log("jellyfin: sem API key, refresh pulado");
    return { ok: false, skipped: true, error: "refresh do Jellyfin pulado (sem API key)" };
  }
  try {
    const u = endpoint(opts.url, opts.itemId ? `Items/${encodeURIComponent(opts.itemId)}/Refresh` : "Library/Refresh");
    // Os mesmos parâmetros do "Escanear biblioteca" da interface do Jellyfin.
    if (opts.itemId) u.search = ITEM_REFRESH_QUERY;
    const res = await fetch(u, {
      method: "POST",
      headers: authHeader(opts.apiKey),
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

/**
 * Refresh depois de um job com arquivo novo, conforme a configuração: nada com a
 * integração desativada; no modo `library`, só a biblioteca mapeada para o tipo
 * (sem mapeamento, refresh geral).
 */
export function refreshAfterDownload(
  s: JellyfinSettings,
  type: MediaType,
  opts: Pick<JellyfinOptions, "timeoutMs" | "log"> = {},
): Promise<RefreshResult> {
  if (!s.enabled) return Promise.resolve({ ok: false, skipped: true, error: "integração com o Jellyfin desativada" });
  const itemId = s.refreshMode === "library" ? s.libraryIds[type] : undefined;
  return refreshLibrary({ ...opts, url: s.url, apiKey: s.apiKey, itemId });
}
