// Metadados dos títulos da biblioteca: capa, ano, nota, gêneros e sinopse.
// Vêm do Jellyfin, que já catalogou as mesmas pastas (inclusive o que não foi
// baixado por aqui). Sem o Jellyfin, ou se ele não achou o anime, o AniList.
import type { LibraryMeta, MediaType, TitleMeta } from "@goanime-web/shared";
import {
  fetchPrimaryImage,
  listItems,
  type JellyfinItem,
  type JellyfinOptions,
  type JellyfinSettings,
} from "../jellyfin/index.ts";
import { plain, type MetaService } from "../meta/index.ts";

export interface LibraryQuery {
  /** Chave de retorno (`tipo/nome da pasta`). */
  key: string;
  type: MediaType;
  /** Nome da pasta no disco. */
  name: string;
}

export interface LibraryMetaOptions {
  jellyfin: () => JellyfinSettings;
  anilist?: MetaService;
  listItems?: (opts: JellyfinOptions) => Promise<JellyfinItem[]>;
  fetchImage?: (opts: JellyfinOptions, id: string, tag?: string) => Promise<Response>;
  /** Validade da lista do Jellyfin (padrão 10 min). */
  ttlMs?: number;
  /** Depois de uma falha, quanto esperar para pedir a lista de novo (padrão 1 min). */
  retryMs?: number;
  now?: () => number;
  log?: (msg: string) => void;
}

/** Comparável: sem acentos, pontuação e caixa (`Batman: Knightfall` = `Batman - Knightfall`). */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Nome da pasta sem o ano no fim: `Batman Ninja (2018)` → `Batman Ninja`. */
export const withoutYear = (name: string) => name.replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim() || name;

const kindOf = (t: MediaType | JellyfinItem["type"]) => (t === "movie" || t === "Movie" ? "movie" : "show");

interface Index {
  byFolder: Map<string, JellyfinItem>;
  byName: Map<string, JellyfinItem>;
}

function buildIndex(items: JellyfinItem[]): Index {
  const byFolder = new Map<string, JellyfinItem>();
  const byName = new Map<string, JellyfinItem>();
  const add = (m: Map<string, JellyfinItem>, k: string, i: JellyfinItem) => {
    if (!m.has(k)) m.set(k, i);
  };
  for (const i of items) {
    const kind = kindOf(i.type);
    if (i.folder) add(byFolder, `${kind}:${norm(i.folder)}`, i);
    if (i.name) {
      add(byName, `${kind}:${norm(i.name)}`, i);
      if (i.year) add(byName, `${kind}:${norm(`${i.name} ${i.year}`)}`, i);
    }
  }
  return { byFolder, byName };
}

function fromJellyfin(i: JellyfinItem): LibraryMeta {
  const meta: LibraryMeta = { source: "jellyfin" };
  if (i.year) meta.year = i.year;
  if (i.rating) meta.rating = i.rating;
  const synopsis = i.overview && plain(i.overview);
  if (synopsis) meta.synopsis = synopsis;
  if (i.genres?.length) meta.genres = i.genres;
  if (i.imageTag) meta.imageUrl = `/api/library/image/${i.id}?tag=${encodeURIComponent(i.imageTag)}`;
  return meta;
}

function fromAnilist(m: TitleMeta): LibraryMeta {
  const meta: LibraryMeta = { source: "anilist" };
  if (m.year) meta.year = m.year;
  if (m.rating) meta.rating = m.rating;
  if (m.synopsis) meta.synopsis = m.synopsis;
  if (m.genres?.length) meta.genres = m.genres;
  if (m.cover) meta.imageUrl = m.cover;
  return meta;
}

const configured = (s: JellyfinSettings) => s.enabled && s.url !== "" && s.apiKey !== "";

export class LibraryMetaService {
  private cached?: { config: string; index?: Index; expires: number };
  private inflight?: { config: string; done: Promise<Index | undefined> };
  private readonly now: () => number;

  constructor(private readonly opts: LibraryMetaOptions) {
    this.now = opts.now ?? Date.now;
  }

  /** Lista do Jellyfin indexada, com cache; `undefined` = o Jellyfin não respondeu. */
  private async index(s: JellyfinSettings): Promise<Index | undefined> {
    const config = `${s.url}\n${s.apiKey}`;
    if (this.cached?.config === config && this.cached.expires > this.now()) return this.cached.index;
    if (this.inflight?.config === config) return this.inflight.done;
    const done = (this.opts.listItems ?? listItems)({ url: s.url, apiKey: s.apiKey })
      .then((items) => {
        const index = buildIndex(items);
        this.cached = { config, index, expires: this.now() + (this.opts.ttlMs ?? 10 * 60_000) };
        return index;
      })
      .catch((err: Error) => {
        (this.opts.log ?? console.error)(`biblioteca: Jellyfin não listou os itens: ${err.message}`);
        this.cached = { config, expires: this.now() + (this.opts.retryMs ?? 60_000) };
        return undefined;
      })
      .finally(() => {
        if (this.inflight?.done === done) this.inflight = undefined;
      });
    this.inflight = { config, done };
    return done;
  }

  /**
   * Metadados por chave: `null` = sem dados. Chave ausente = ainda sem resposta
   * (Jellyfin fora do ar ou limite do AniList); peça de novo mais tarde.
   */
  async lookup(queries: LibraryQuery[]): Promise<Map<string, LibraryMeta | null>> {
    const out = new Map<string, LibraryMeta | null>();
    const s = this.opts.jellyfin();
    const useJellyfin = configured(s);
    const index = useJellyfin ? await this.index(s) : undefined;
    const anime: LibraryQuery[] = [];
    for (const q of queries) {
      const kind = kindOf(q.type);
      const hit =
        index?.byFolder.get(`${kind}:${norm(q.name)}`) ?? index?.byName.get(`${kind}:${norm(q.name)}`);
      if (hit) out.set(q.key, fromJellyfin(hit));
      // O AniList só tem anime: filme e série sem o Jellyfin ficam sem dados.
      else if (q.type === "anime" && this.opts.anilist) anime.push(q);
      // Jellyfin configurado mas fora do ar: sem resposta, o front pede de novo.
      else if (!useJellyfin || index) out.set(q.key, null);
    }
    if (anime.length > 0 && this.opts.anilist) {
      const found = await this.opts.anilist.lookup(anime.map((q) => ({ key: q.key, name: withoutYear(q.name) })));
      for (const [key, meta] of found) out.set(key, meta ? fromAnilist(meta) : null);
    }
    return out;
  }

  /** Capa de um item do Jellyfin; `undefined` com a integração desligada. */
  async image(id: string, tag?: string): Promise<Response | undefined> {
    const s = this.opts.jellyfin();
    if (!configured(s)) return undefined;
    return (this.opts.fetchImage ?? fetchPrimaryImage)({ url: s.url, apiKey: s.apiKey }, id, tag);
  }
}
