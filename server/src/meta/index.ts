// Metadados de anime (ano, nota, sinopse) pelo AniList, para a busca e o painel
// do título (issue #4). Uma requisição GraphQL por lote, com cache em memória.
import type { TitleMeta } from "@goanime-web/shared";

export interface MetaQuery {
  /** Chave de retorno (o id do título na API). */
  key: string;
  name: string;
  /** Id do AniList, quando a fonte informa: mais preciso que buscar pelo nome. */
  anilistId?: number;
}

export interface MetaOptions {
  fetch?: typeof globalThis.fetch;
  /** `false` desliga as consultas (variável METADATA=off). */
  enabled?: boolean;
  ttlMs?: number;
  now?: () => number;
  timeoutMs?: number;
  log?: (msg: string) => void;
}

const ENDPOINT = "https://graphql.anilist.co";
const BATCH = 25;
/** Títulos por minuto: o AniList aceita 30 (cada alias conta como uma requisição); sobra folga. */
const PER_MINUTE = 25;
const FIELDS =
  "seasonYear startDate { year } averageScore description(asHtml: false) genres episodes status format popularity title { romaji english } synonyms coverImage { large }";
/** Candidatos por busca: a ordem do AniList às vezes põe um especial antes da série. */
const CANDIDATES = 5;

const STATUS: Record<string, string> = {
  FINISHED: "Finalizado",
  RELEASING: "Em exibição",
  NOT_YET_RELEASED: "Ainda não lançado",
  CANCELLED: "Cancelado",
  HIATUS: "Em hiato",
};

interface Media {
  seasonYear?: number | null;
  startDate?: { year?: number | null } | null;
  averageScore?: number | null;
  description?: string | null;
  genres?: string[] | null;
  episodes?: number | null;
  status?: string | null;
  format?: string | null;
  popularity?: number | null;
  title?: { romaji?: string | null; english?: string | null } | null;
  synonyms?: string[] | null;
  coverImage?: { large?: string | null } | null;
}

/** Título comparável: minúsculas, sem acentos, aspas e pontuação. */
const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** O candidato com título igual ao buscado; sem nenhum igual, o mais popular. */
export function pickMedia(list: Media[], wanted: string): Media | undefined {
  const w = norm(wanted);
  const exact = list.find((m) =>
    [m.title?.romaji, m.title?.english, ...(m.synonyms ?? [])].some((t) => t && norm(t) === w),
  );
  if (exact) return exact;
  return [...list].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))[0];
}

/**
 * Tira as tags sem regex: o que está entre "<" e ">" some (também em tags
 * quebradas ou aninhadas, como "<scr<script>ipt>") e "<"/">" soltos também.
 * Assim o resultado nunca forma uma tag. `<br>` vira espaço.
 */
function stripTags(html: string): string {
  let out = "";
  let tag = "";
  let depth = 0;
  for (const ch of html) {
    if (ch === "<") {
      depth++;
      tag = "";
    } else if (ch === ">") {
      if (depth > 0 && --depth === 0 && /^br\b/i.test(tag)) out += " ";
    } else if (depth > 0) tag += ch;
    else out += ch;
  }
  return out;
}

/** Texto do AniList (ou do Jellyfin) sem HTML, sem a linha "(Source: …)" e com espaços juntos. */
export function plain(html: string): string {
  return stripTags(html)
    .replace(/&lt;|&gt;/gi, "")
    .replace(/\(Source:[^)]*\)/gi, "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function toMeta(m: Media): TitleMeta {
  const meta: TitleMeta = {};
  const year = m.seasonYear ?? m.startDate?.year;
  if (year) meta.year = year;
  if (m.averageScore) meta.rating = Math.round(m.averageScore) / 10;
  if (m.description) meta.synopsis = plain(m.description);
  if (m.genres?.length) meta.genres = m.genres;
  if (m.episodes) meta.episodes = m.episodes;
  if (m.status) meta.status = STATUS[m.status] ?? m.status;
  if (m.format) meta.format = m.format;
  if (m.coverImage?.large) meta.cover = m.coverImage.large;
  return meta;
}

const LANG = String.raw`(?:pt-?br|english|ingl[eê]s|dublado|legendado|dub|leg|sub|legendas?)`;
const PAREN_LANG = new RegExp(String.raw`\(\s*${LANG}\s*\)`, "gi");
const TRAILING_LANG = new RegExp(String.raw`\s+${LANG}$`, "i");

/**
 * Nome para buscar no AniList: o da fonte sem tags de idioma (`[PT-BR]`,
 * `(Dublado)`, "… Dublado"). Mantém `:` e `'`, que ajudam a achar o título
 * certo (o nome de pasta troca `:` por ` - `).
 */
export function searchName(name: string): string {
  return name
    .replace(/\[[^\]]*\]/g, " ")
    .replace(PAREN_LANG, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(TRAILING_LANG, "")
    .replace(/\s+[–—-]\s+todos os epis[oó]dios$/i, "")
    .trim();
}

const cacheKey = (q: MetaQuery) => (q.anilistId ? `id:${q.anilistId}` : `q:${searchName(q.name).toLowerCase()}`);

export class MetaService {
  private readonly cache = new Map<string, { meta: TitleMeta | null; expires: number }>();
  /** Consultas em andamento, por chave de cache: outra busca espera em vez de gastar o limite de novo. */
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly fetch: typeof globalThis.fetch;
  private readonly now: () => number;
  private readonly ttl: number;
  /** Instantes dos títulos consultados no último minuto (o AniList conta cada alias). */
  private spent: number[] = [];
  /** Depois de um 429, nada é consultado até este instante. */
  private blockedUntil = 0;

  constructor(private readonly opts: MetaOptions = {}) {
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.now = opts.now ?? Date.now;
    this.ttl = opts.ttlMs ?? 24 * 60 * 60 * 1000;
  }

  /** Quantos títulos ainda cabem no minuto atual. */
  private budget(): number {
    const now = this.now();
    if (now < this.blockedUntil) return 0;
    this.spent = this.spent.filter((t) => now - t < 60_000);
    return Math.max(0, PER_MINUTE - this.spent.length);
  }

  /**
   * Metadados por chave: `null` quando o AniList não achou. Chave ausente = ainda
   * sem resposta (limite do AniList ou falha); peça de novo mais tarde. Os
   * títulos são consultados na ordem recebida.
   */
  async lookup(queries: MetaQuery[]): Promise<Map<string, TitleMeta | null>> {
    const out = new Map<string, TitleMeta | null>();
    if (this.opts.enabled === false) {
      for (const q of queries) out.set(q.key, null);
      return out;
    }
    const missing = new Map<string, MetaQuery>();
    const waits = new Set<Promise<void>>();
    for (const q of queries) {
      const ck = cacheKey(q);
      const hit = this.cache.get(ck);
      const running = this.inflight.get(ck);
      if (hit && hit.expires > this.now()) out.set(q.key, hit.meta);
      else if (running) waits.add(running);
      else if (searchName(q.name) || q.anilistId) missing.set(ck, q);
      else out.set(q.key, null);
    }
    // O orçamento (≤ 25 por minuto) cabe num lote só.
    const batch = [...missing.entries()].slice(0, Math.min(this.budget(), BATCH));
    if (batch.length > 0) {
      const at = this.now();
      this.spent.push(...batch.map(() => at));
      const done = this.fetchBatch(batch.map(([, q]) => q)).then((found) => {
        for (const [ck, meta] of found) {
          if (meta !== undefined) this.cache.set(ck, { meta, expires: this.now() + this.ttl });
        }
      });
      const settled = done.finally(() => {
        for (const [ck] of batch) this.inflight.delete(ck);
      });
      for (const [ck] of batch) this.inflight.set(ck, settled);
      waits.add(settled);
    }
    await Promise.all(waits);
    // Entrada vencida que não deu para renovar (limite ou falha) ainda vale:
    // nota e ano quase não mudam, e a próxima busca tenta renovar de novo.
    for (const q of queries) {
      const hit = this.cache.get(cacheKey(q));
      if (!out.has(q.key) && hit) out.set(q.key, hit.meta);
    }
    return out;
  }

  /**
   * Um POST com um alias por título. `undefined` = falhou (não vai para o cache).
   * Cada alias é um `Page`: com `Media(...)` direto, um único título
   * sem resultado faz o AniList responder 404 e anular o lote inteiro.
   */
  private async fetchBatch(batch: MetaQuery[]): Promise<Map<string, TitleMeta | null | undefined>> {
    const result = new Map<string, TitleMeta | null | undefined>();
    const vars: Record<string, string | number> = {};
    const decls: string[] = [];
    const parts = batch.map((q, i) => {
      if (q.anilistId) {
        vars[`i${i}`] = q.anilistId;
        decls.push(`$i${i}: Int`);
        return `m${i}: Page(perPage: 1) { media(id: $i${i}, type: ANIME) { ${FIELDS} } }`;
      }
      vars[`s${i}`] = searchName(q.name);
      decls.push(`$s${i}: String`);
      return `m${i}: Page(perPage: ${CANDIDATES}) { media(search: $s${i}, type: ANIME, sort: [SEARCH_MATCH]) { ${FIELDS} } }`;
    });
    const query = `query (${decls.join(", ")}) { ${parts.join(" ")} }`;
    try {
      const res = await this.fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables: vars }),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 8000),
      });
      const body = (await res.json().catch(() => undefined)) as
        | { data?: Record<string, { media?: Media[] } | null> }
        | undefined;
      if (res.status === 429) {
        const wait = Number(res.headers.get("retry-after"));
        this.blockedUntil = this.now() + (Number.isFinite(wait) && wait > 0 ? wait : 60) * 1000;
      }
      if (!res.ok || !body?.data) throw new Error(`HTTP ${res.status}`);
      batch.forEach((q, i) => {
        const page = body.data![`m${i}`];
        // Alias null = erro do GraphQL nele: sem resposta, não "não achado".
        if (!page) return result.set(cacheKey(q), undefined);
        const list = page.media ?? [];
        const m = q.anilistId ? list[0] : pickMedia(list, searchName(q.name));
        result.set(cacheKey(q), m ? toMeta(m) : null);
      });
    } catch (err) {
      (this.opts.log ?? console.error)(`meta: AniList não respondeu: ${(err as Error).message}`);
      for (const q of batch) result.set(cacheKey(q), undefined);
    }
    return result;
  }
}
