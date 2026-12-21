// Biblioteca do Jellyfin: caminhos, espaço livre, listagem e exclusão (plano MIN-2, seção 4).
import { lstat, readdir, rm, stat, statfs } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { LibraryEpisodeRef, LibraryItem, LibrarySeason, MediaType } from "@goanime-web/shared";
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

/** Pedido de exclusão inválido (400) ou título/episódio que não está no disco (404). */
export class LibraryError extends Error {
  constructor(
    readonly kind: "invalid" | "not-found",
    message: string,
  ) {
    super(message);
  }
}

export interface DeleteResult {
  deletedFiles: number;
  freedBytes: number;
  /** Não sobrou vídeo: a pasta do título foi apagada inteira. */
  removedTitle: boolean;
}

interface VideoFile {
  path: string;
  dir: string;
  name: string;
  size: number;
  /** `"<temporada>/<episódio>"`, para série e anime com nome no padrão SxxEyy. */
  key?: string;
}

const episodeKey = (season: number, episode: string) => `${season}/${episode}`;

/** Vídeos de um título, nos mesmos dois níveis que `listLibrary` lê. */
async function titleVideos(titleDir: string, type: MediaType): Promise<VideoFile[]> {
  const out: VideoFile[] = [];
  const add = async (dir: string, name: string) => {
    const path = join(dir, name);
    const acc: Acc = { size: 0, mtime: 0 };
    await addFile(path, acc);
    const ep = type === "movie" ? null : parseEpisodeFile(name);
    out.push({ path, dir, name, size: acc.size, key: ep ? episodeKey(ep.season, ep.episode) : undefined });
  };
  for (const e of await entries(titleDir)) {
    if (e.isFile() && VIDEO_EXT.test(e.name)) await add(titleDir, e.name);
    else if (e.isDirectory() && type !== "movie") {
      const dir = join(titleDir, e.name);
      for (const f of await entries(dir)) if (f.isFile() && VIDEO_EXT.test(f.name)) await add(dir, f.name);
    }
  }
  return out;
}

/** Pasta de um título da biblioteca. O nome vem do navegador: só uma pasta logo abaixo da raiz. */
async function titleDirOf(root: string, name: string): Promise<string> {
  if (!name || name !== basename(name) || name.startsWith(".") || name.includes("\\")) {
    throw new LibraryError("invalid", "Nome de pasta inválido");
  }
  const dir = join(root, name);
  // lstat: um link simbólico não aparece na biblioteca e não é seguido.
  const s = await lstat(dir).catch(() => undefined);
  if (!s?.isDirectory()) throw new LibraryError("not-found", `${name} não está na biblioteca`);
  return dir;
}

/**
 * Apaga do disco um título inteiro (`episodes` ausente) ou só alguns episódios.
 * Junto do vídeo vão os arquivos com o mesmo nome (legenda, `.nfo` e miniatura
 * do Jellyfin). Pasta de temporada sem vídeo some; título sem vídeo também,
 * com tudo o que sobrou dentro.
 */
export async function deleteFromLibrary(
  root: string,
  type: MediaType,
  name: string,
  episodes?: LibraryEpisodeRef[],
): Promise<DeleteResult> {
  const titleDir = await titleDirOf(root, name);
  const videos = await titleVideos(titleDir, type);
  const removeTitle = async (): Promise<DeleteResult> => {
    const freedBytes = await treeSize(titleDir);
    await rm(titleDir, { recursive: true, force: true });
    return { deletedFiles: videos.length, freedBytes, removedTitle: true };
  };
  if (!episodes) return removeTitle();
  if (type === "movie") throw new LibraryError("invalid", "Filme não tem episódios: apague o título inteiro");

  const wanted = new Set(episodes.map((e) => episodeKey(e.season, e.episode.replace(",", "."))));
  const targets = videos.filter((v) => v.key && wanted.has(v.key));
  if (targets.length === 0) throw new LibraryError("not-found", "Nenhum desses episódios está no disco");
  if (targets.length === videos.length) return removeTitle();

  const targetPaths = new Set(targets.map((v) => v.path));
  const removed = new Set<string>();
  let freedBytes = 0;
  for (const v of targets) {
    const stem = v.name.slice(0, -extname(v.name).length);
    for (const e of await entries(v.dir)) {
      const path = join(v.dir, e.name);
      if (!e.isFile() || removed.has(path)) continue;
      if (!e.name.startsWith(`${stem}.`) && !e.name.startsWith(`${stem}-`)) continue;
      // Outro vídeo com o mesmo começo (`S01E01-S01E02.mp4`) só sai se foi escolhido.
      if (VIDEO_EXT.test(e.name) && !targetPaths.has(path)) continue;
      freedBytes += await treeSize(path);
      await rm(path, { force: true });
      removed.add(path);
    }
  }
  const touched = new Set(targets.map((v) => v.dir));
  touched.delete(titleDir);
  for (const dir of touched) {
    if (videos.some((v) => v.dir === dir && !targetPaths.has(v.path))) continue;
    freedBytes += await treeSize(dir);
    await rm(dir, { recursive: true, force: true });
  }
  return { deletedFiles: targets.length, freedBytes, removedTitle: false };
}

/** Bytes de um arquivo ou de uma pasta inteira, sem seguir links simbólicos. */
async function treeSize(path: string): Promise<number> {
  const s = await lstat(path).catch(() => undefined);
  if (!s) return 0;
  if (!s.isDirectory()) return s.isFile() ? s.size : 0;
  let n = 0;
  for (const e of await readdir(path).catch(() => [])) n += await treeSize(join(path, e));
  return n;
}
