// Ano, resumo e capa de filmes e séries pelo Wikidata e pela Wikipédia, sem
// chave de API: a reserva da biblioteca para o que o Jellyfin não tem.
//
// O título é procurado no Wikidata (rótulos e apelidos, em português e inglês)
// e, sem resultado, na busca da Wikipédia em português. Só vale um item que é
// filme (tem id de filme no TMDB e não de série) ou série (id de série no
// TMDB), com o ano da pasta quando ela tem. O resumo vem da Wikipédia em
// português; sem artigo em português, da inglesa. Série sem capa vertical na
// Wikipédia (em geral lá só tem o logotipo) usa a do TVmaze, pelo id que o
// Wikidata guarda.

export interface WikiQuery {
  key: string;
  kind: "movie" | "show";
  /** Nome da pasta sem o ano. */
  name: string;
  /** Ano da pasta (`Nome (2018)`), quando tem. */
  year?: number;
}

export interface WikiMeta {
  year?: number;
  synopsis?: string;
  imageUrl?: string;
  /** Idioma do resumo. */
  lang: "pt" | "en";
}

export interface WikiOptions {
  fetch?: typeof globalThis.fetch;
  /** `false` desliga as consultas (variável METADATA=off). */
  enabled?: boolean;
  ttlMs?: number;
  /** Depois de "não achado", quanto esperar para procurar de novo (padrão 1 dia). */
  missTtlMs?: number;
  now?: () => number;
  timeoutMs?: number;
  /** Títulos procurados por chamada; o resto fica para a próxima (padrão 12). */
  perCall?: number;
  log?: (msg: string) => void;
}

// A política da Wikimedia pede que scripts digam quem são no User-Agent.
const UA = "goanime-web (https://github.com/JRamonAlves/goanime-web)";
const WIKIDATA = "https://www.wikidata.org/w/api.php";
const CONCURRENCY = 4;

const TMDB_MOVIE = "P4947";
const TMDB_SHOW = "P4983";
const PUBLISHED = "P577";
const STARTED = "P580";
const TVMAZE = "P8600";

interface Claim {
  mainsnak?: { datavalue?: { value?: unknown } };
}
interface Entity {
  claims?: Record<string, Claim[]>;
  sitelinks?: Record<string, { title: string }>;
}
interface Summary {
  type?: string;
  extract?: string;
  thumbnail?: { source?: string; width?: number; height?: number };
}

/** Capa de verdade é vertical: logotipo e foto de cena ficariam cortados no cartão 2:3. */
const poster = (s?: Summary) => {
  const t = s?.thumbnail;
  return t?.source && t.width && t.height && t.height >= t.width * 1.2 ? t.source.replace(/\?.*$/, "") : undefined;
};

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const ROMAN: Record<string, string> = { II: "2", III: "3", IV: "4", V: "5", VI: "6" };

/**
 * Formas do nome para buscar: a da pasta, com `:` no lugar de ` - ` (o nome
 * de pasta troca `:` por ` - `) e com algarismo no lugar do romano
 * (`Wicked - Parte II` → `Wicked: Parte 2`).
 */
export function nameVariants(name: string): string[] {
  const colon = name.replace(/\s+[-–—]\s+/g, ": ");
  const arabic = colon.replace(/\b(II|III|IV|V|VI)\b/g, (r) => ROMAN[r] ?? r);
  return [...new Set([name, colon, arabic])];
}

/** Título de artigo parecido com o buscado: as palavras do título (antes de `:` e `(`) estão todas no nome. */
export function similarTitle(title: string, wanted: string): boolean {
  const head = norm(title.replace(/\s*\([^)]*\)\s*$/, "").split(":")[0] ?? "");
  if (!head) return false;
  const words = new Set(norm(wanted).split(" "));
  return head.split(" ").every((w) => words.has(w));
}

const years = (e: Entity, prop: string): number[] =>
  (e.claims?.[prop] ?? [])
    .map((c) => (c.mainsnak?.datavalue?.value as { time?: string } | undefined)?.time)
    .map((t) => (t ? Number(/^[+-]?(\d{4})/.exec(t)?.[1]) : NaN))
    .filter((y) => Number.isFinite(y) && y > 0);

const has = (e: Entity, prop: string) => (e.claims?.[prop]?.length ?? 0) > 0;

/** Ano do item, se ele serve para a busca; `undefined` se não serve. */
export function entityYear(e: Entity, q: Pick<WikiQuery, "kind" | "year">): { year?: number } | undefined {
  if (q.kind === "movie" ? !has(e, TMDB_MOVIE) || has(e, TMDB_SHOW) : !has(e, TMDB_SHOW)) return undefined;
  const ys = years(e, q.kind === "movie" ? PUBLISHED : STARTED);
  const year = ys.length > 0 ? Math.min(...ys) : undefined;
  // Filme com ano na pasta: o lançamento varia de um país para outro, então aceita um ano de diferença.
  if (q.kind === "movie" && q.year && (year === undefined || Math.abs(year - q.year) > 1)) return undefined;
  return year ? { year } : {};
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export class WikiService {
  private readonly cache = new Map<string, { meta: WikiMeta | null; expires: number }>();
  private readonly fetch: typeof globalThis.fetch;
  private readonly now: () => number;

  constructor(private readonly opts: WikiOptions = {}) {
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.now = opts.now ?? Date.now;
  }

  /**
   * Metadados por chave: `null` = não achado. Chave ausente = ainda não
   * procurada (limite por chamada) ou falha de rede; peça de novo depois.
   */
  async lookup(queries: WikiQuery[]): Promise<Map<string, WikiMeta | null>> {
    const out = new Map<string, WikiMeta | null>();
    if (this.opts.enabled === false) {
      for (const q of queries) out.set(q.key, null);
      return out;
    }
    const todo: WikiQuery[] = [];
    for (const q of queries) {
      const hit = this.cache.get(cacheKey(q));
      if (hit && hit.expires > this.now()) out.set(q.key, hit.meta);
      else if (!norm(q.name)) out.set(q.key, null);
      else todo.push(q);
    }
    const batch = todo.slice(0, this.opts.perCall ?? 12);
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        const q = batch[next++]!;
        try {
          const meta = await this.find(q);
          const ttl = meta ? (this.opts.ttlMs ?? 7 * 24 * 3600_000) : (this.opts.missTtlMs ?? 24 * 3600_000);
          this.cache.set(cacheKey(q), { meta, expires: this.now() + ttl });
          out.set(q.key, meta);
        } catch (err) {
          (this.opts.log ?? console.error)(`wiki: falhou para "${q.name}": ${(err as Error).message}`);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
    return out;
  }

  private async get<T>(url: string, params: Record<string, string>): Promise<T> {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const res = await this.fetch(u, {
      headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 8000),
    });
    if (!res.ok) throw new HttpError(res.status);
    return (await res.json()) as T;
  }

  /** O primeiro item que serve, na ordem dos ids. */
  private async pick(ids: string[], q: WikiQuery): Promise<{ entity: Entity; year?: number } | undefined> {
    if (ids.length === 0) return undefined;
    const r = await this.get<{ entities?: Record<string, Entity> }>(WIKIDATA, {
      action: "wbgetentities",
      ids: ids.join("|"),
      props: "claims|sitelinks",
      sitefilter: "ptwiki|enwiki",
      format: "json",
    });
    for (const id of ids) {
      const entity = r.entities?.[id];
      const ok = entity && entityYear(entity, q);
      if (entity && ok) return { entity, ...ok };
    }
    return undefined;
  }

  private async find(q: WikiQuery): Promise<WikiMeta | null> {
    let found: { entity: Entity; year?: number } | undefined;
    for (const v of nameVariants(q.name)) {
      const r = await this.get<{ search?: { id: string }[] }>(WIKIDATA, {
        action: "wbsearchentities",
        search: v,
        language: "pt",
        uselang: "pt",
        type: "item",
        limit: "7",
        format: "json",
      });
      found = await this.pick((r.search ?? []).map((s) => s.id), q);
      if (found) break;
    }
    if (!found) {
      // Busca de texto da Wikipédia: acha "Wicked: For Good" por "Wicked - Parte II".
      const r = await this.get<{ query?: { pages?: { index: number; title: string; pageprops?: { wikibase_item?: string } }[] } }>(
        "https://pt.wikipedia.org/w/api.php",
        {
          action: "query",
          generator: "search",
          gsrsearch: q.name,
          gsrlimit: "5",
          prop: "pageprops",
          ppprop: "wikibase_item",
          format: "json",
          formatversion: "2",
        },
      );
      const ids = (r.query?.pages ?? [])
        .sort((a, b) => a.index - b.index)
        .filter((p) => p.pageprops?.wikibase_item && similarTitle(p.title, q.name))
        .map((p) => p.pageprops!.wikibase_item!);
      found = await this.pick(ids, q);
    }
    if (!found) return null;

    const meta: WikiMeta = { lang: "pt" };
    if (found.year) meta.year = found.year;
    const pt = found.entity.sitelinks?.ptwiki?.title;
    const en = found.entity.sitelinks?.enwiki?.title;
    const ptSum = pt ? await this.summary("pt", pt) : undefined;
    // Sem resumo ou capa em português, completa com a Wikipédia em inglês.
    const enSum = en && (!ptSum?.extract || !poster(ptSum)) ? await this.summary("en", en) : undefined;
    if (ptSum?.extract) meta.synopsis = ptSum.extract;
    else if (enSum?.extract) {
      meta.synopsis = enSum.extract;
      meta.lang = "en";
    }
    const image = poster(ptSum) ?? poster(enSum) ?? (q.kind === "show" ? await this.tvmazePoster(found.entity) : undefined);
    if (image) meta.imageUrl = image;
    return meta;
  }

  /** Capa da série no TVmaze (sem chave); sem id ou sem capa, nada. */
  private async tvmazePoster(e: Entity): Promise<string | undefined> {
    const id = e.claims?.[TVMAZE]?.[0]?.mainsnak?.datavalue?.value;
    if (typeof id !== "string" || !/^\d+$/.test(id)) return undefined;
    try {
      const show = await this.get<{ image?: { medium?: string } | null }>(`https://api.tvmaze.com/shows/${id}`, {});
      return show.image?.medium ?? undefined;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return undefined;
      throw err;
    }
  }

  private async summary(lang: "pt" | "en", title: string): Promise<Summary | undefined> {
    try {
      const s = await this.get<Summary>(
        `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`,
        {},
      );
      // Página de desambiguação não é resumo de nada.
      return s.type === "disambiguation" ? undefined : s;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return undefined;
      throw err;
    }
  }
}

const cacheKey = (q: WikiQuery) => `${q.kind}:${norm(q.name)}:${q.year ?? ""}`;
