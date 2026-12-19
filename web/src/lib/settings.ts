// Formulário da aba Configurações: estado editável e o corpo do PUT (só o que mudou).
import type { JellyfinRefreshMode, MediaType, SettingsUpdate, SettingsView } from "@goanime-web/shared";

export interface SettingsForm {
  enabled: boolean;
  url: string;
  /** Chave digitada; vazia mantém a salva. */
  apiKey: string;
  /** Remover a chave salva. */
  removeKey: boolean;
  refreshMode: JellyfinRefreshMode;
  libraryIds: Partial<Record<MediaType, string>>;
  folders: Record<MediaType, string>;
  /** Números como texto (aceita vírgula). */
  minFreeGb: string;
  bridgeTimeoutS: string;
  downloadIdleS: string;
}

export function formFromView(v: SettingsView): SettingsForm {
  return {
    enabled: v.jellyfin.enabled,
    url: v.jellyfin.url,
    apiKey: "",
    removeKey: false,
    refreshMode: v.jellyfin.refreshMode,
    libraryIds: { ...v.jellyfin.libraryIds },
    folders: { ...v.folders },
    minFreeGb: String(v.minFreeGb).replace(".", ","),
    bridgeTimeoutS: String(v.bridgeTimeoutS),
    downloadIdleS: String(v.downloadIdleS),
  };
}

function parseNumber(text: string, integer: boolean): number | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return undefined;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) return undefined;
  return n;
}

/** Mapa sem as entradas vazias ("nenhuma biblioteca"). */
function cleanIds(ids: Partial<Record<MediaType, string>>): Partial<Record<MediaType, string>> {
  return Object.fromEntries(Object.entries(ids).filter(([, id]) => id)) as Partial<Record<MediaType, string>>;
}

const sameIds = (a: Partial<Record<MediaType, string>>, b: Partial<Record<MediaType, string>>) => {
  const ca = cleanIds(a);
  const cb = cleanIds(b);
  const keys = new Set([...Object.keys(ca), ...Object.keys(cb)] as MediaType[]);
  return [...keys].every((k) => ca[k] === cb[k]);
};

export type BuildResult = { ok: true; update: SettingsUpdate } | { ok: false; error: string };

/** Corpo do `PUT /api/settings` com só o que mudou em relação a `v`. */
export function buildUpdate(v: SettingsView, f: SettingsForm): BuildResult {
  const numbers = [
    ["minFreeGb", f.minFreeGb, false, "Espaço livre mínimo inválido"],
    ["bridgeTimeoutS", f.bridgeTimeoutS, true, "Tempo limite das fontes inválido"],
    ["downloadIdleS", f.downloadIdleS, true, "Tempo sem progresso inválido"],
  ] as const;
  const update: SettingsUpdate = {};
  for (const [key, text, integer, error] of numbers) {
    const n = parseNumber(text, integer);
    if (n === undefined) return { ok: false, error };
    if (n !== v[key]) update[key] = n;
  }

  const folders: Partial<Record<MediaType, string>> = {};
  for (const type of ["anime", "series", "movie"] as const) {
    const p = f.folders[type].trim();
    if (p !== v.folders[type]) folders[type] = p;
  }
  if (Object.keys(folders).length > 0) update.folders = folders;

  const j: NonNullable<SettingsUpdate["jellyfin"]> = {};
  if (f.enabled !== v.jellyfin.enabled) j.enabled = f.enabled;
  const url = f.url.trim();
  if (url !== v.jellyfin.url) j.url = url;
  if (f.removeKey) j.apiKey = "";
  else if (f.apiKey.trim()) j.apiKey = f.apiKey.trim();
  if (f.refreshMode !== v.jellyfin.refreshMode) j.refreshMode = f.refreshMode;
  if (!sameIds(f.libraryIds, v.jellyfin.libraryIds)) j.libraryIds = cleanIds(f.libraryIds);
  if (Object.keys(j).length > 0) update.jellyfin = j;

  return { ok: true, update };
}
