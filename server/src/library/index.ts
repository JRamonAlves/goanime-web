// Biblioteca do Jellyfin: caminhos, espaço livre e listagem (plano MIN-2, seção 4).
import { readdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import type { LibraryItem, LibrarySeason, MediaType } from "@goanime-web/shared";
import { pad, safeName } from "@goanime-web/shared/names";

export { cleanTitle, safeName } from "@goanime-web/shared/names";

export interface LibraryRoots {
  libAnime: string;
  libSeries: string;
  libMovie: string;
}

export function rootFor(roots: LibraryRoots, type: MediaType): string {
  return type === "anime" ? roots.libAnime : type === "series" ? roots.libSeries : roots.libMovie;
}

export class NameError extends Error {}

function requireName(name: string): string {
  const n = safeName(name);
  if (!n) throw new NameError("Nome inválido para o Jellyfin");
  return n;
}

/**
 * Caminho final de um episódio:
 * `<raiz>/<Nome>/Season NN/<Nome> SNNEEE.mp4`. Episódio fracionário ("1.5")
 * vira especial: `Season 00/<Nome> S00E01 - 1.5.mp4`.
 */
export function episodePath(root: string, name: string, season: number, episode: string): string {
  const n = requireName(name);
  const value = Number(episode.replace(",", "."));
  if (!Number.isFinite(value) || value < 0) throw new NameError(`Episódio inválido: ${episode}`);
  if (Number.isInteger(value)) {
    return join(root, n, `Season ${pad(season)}`, `${n} S${pad(season)}E${pad(value)}.mp4`);
  }
  return join(root, n, "Season 00", `${n} S00E${pad(Math.floor(value))} - ${value}.mp4`);
}

/** Caminho final de um filme: `<raiz>/<Nome> (<Ano>)/<Nome> (<Ano>).mp4`. */
export function moviePath(root: string, name: string, year?: number): string {
  const n = requireName(name);
  const base = year ? `${n} (${year})` : n;
  return join(root, base, `${base}.mp4`);
}

export interface DiskSpace {
  freeBytes: number;
  totalBytes: number;
}

export async function diskSpace(path: string): Promise<DiskSpace> {
  const s = await statfs(path);
  return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
}

const VIDEO_EXT = /\.(mp4|mkv|avi|m4v|webm|ts)$/i;
const EPISODE_RE = /S(\d+)E(\d+)(?: - (\d+(?:\.\d+)?))?\.[^.]+$/i;

/** Número do episódio pelo nome do arquivo (`S01E05`, `S00E01 - 1.5`). */
export function parseEpisodeFile(file: string): { season: number; episode: string } | null {
  const m = EPISODE_RE.exec(file);
  if (!m) return null;
  return { season: Number(m[1]), episode: m[3] ?? String(Number(m[2])) };
}

interface Acc {
  size: number;
  mtime: number;
}

async function entries(dir: string) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((e) => !e.name.startsWith("."));
  } catch {
    return [];
  }
}

async function addFile(path: string, acc: Acc) {
  try {
    const s = await stat(path);
    acc.size += s.size;
    acc.mtime = Math.max(acc.mtime, s.mtimeMs);
  } catch {
    // arquivo sumiu durante a listagem
  }
}

function sortEpisodes(list: string[]): string[] {
  return [...new Set(list)].sort((a, b) => Number(a) - Number(b));
}

/** Lista uma biblioteca lendo até 3 níveis (título / temporada / arquivo), sem ffprobe. */
export async function listLibrary(root: string, type: MediaType): Promise<LibraryItem[]> {
  const items: LibraryItem[] = [];
  for (const t of await entries(root)) {
    if (!t.isDirectory()) continue;
    const titleDir = join(root, t.name);
    const acc: Acc = { size: 0, mtime: 0 };
    const seasons = new Map<number, string[]>();
    const addEpisode = (file: string) => {
      const ep = parseEpisodeFile(file);
      if (ep) seasons.set(ep.season, [...(seasons.get(ep.season) ?? []), ep.episode]);
    };
    let videos = 0;
    for (const e of await entries(titleDir)) {
      const p = join(titleDir, e.name);
      if (e.isFile() && VIDEO_EXT.test(e.name)) {
        videos++;
        await addFile(p, acc);
        if (type !== "movie") addEpisode(e.name);
      } else if (e.isDirectory() && type !== "movie") {
        for (const f of await entries(p)) {
          if (!f.isFile() || !VIDEO_EXT.test(f.name)) continue;
          videos++;
          await addFile(join(p, f.name), acc);
          addEpisode(f.name);
        }
      }
    }
    if (videos === 0) continue;
    const seasonList: LibrarySeason[] = [...seasons.entries()]
      .sort(([a], [b]) => a - b)
      .map(([number, eps]) => ({ number, episodes: sortEpisodes(eps) }));
    items.push({
      type,
      name: t.name,
      seasons: seasonList,
      sizeBytes: acc.size,
      updatedAt: new Date(acc.mtime || Date.now()).toISOString(),
    });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
