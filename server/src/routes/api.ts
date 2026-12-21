// Rotas da API (plano MIN-2, seção 3.4).
import { createHash } from "node:crypto";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type {
  CreateJobResponse,
  DeleteLibraryResponse,
  Disk,
  Episode,
  JellyfinTestResult,
  LibraryMetaResponse,
  MediaType,
  MetaResponse,
  Season,
  SettingsUpdate,
  SettingsView,
  Title,
} from "@goanime-web/shared";
import { BridgeError, type BridgeTitle, type GoAnime } from "../goanime/index.ts";
import { testConnection, type JellyfinOptions, type RefreshResult } from "../jellyfin/index.ts";
import { FolderBusyError, type JobManager } from "../jobs/index.ts";
import type { MetaQuery, MetaService } from "../meta/index.ts";
import type { WikiService } from "../meta/wiki.ts";
import { deleteFromLibrary, LibraryError, listLibrary, NameError, rootFor } from "../library/index.ts";
import { LibraryMetaService, type LibraryQuery } from "../library/meta.ts";
import { minFreeBytesOf, rootsOf, SettingsError, type SettingsStore } from "../settings/index.ts";

export interface ApiDeps {
  goanime: GoAnime;
  jobs: JobManager;
  settings: SettingsStore;
  disk: () => Promise<{ freeBytes: number; totalBytes: number }>;
  /** Teste de conexão com o Jellyfin (padrão: `testConnection`). */
  testJellyfin?: (opts: JellyfinOptions) => Promise<JellyfinTestResult>;
  /** Refresh do Jellyfin depois de apagar algo da biblioteca. Sem ele, não avisa. */
  refresh?: (type: MediaType) => Promise<RefreshResult>;
  /** Metadados (AniList). Sem ele, `/api/meta` devolve tudo sem dados. */
  meta?: MetaService;
  /** Filmes e séries da biblioteca que o Jellyfin não tem (Wikidata e Wikipédia). */
  wiki?: WikiService;
  /** Capa e sinopse da biblioteca (padrão: Jellyfin salvo nas configurações, com o AniList para anime e a Wikipédia para o resto). */
  libraryMeta?: LibraryMetaService;
  /** Validade do cache `id → ref` (padrão 1 h). */
  titleTtlMs?: number;
  now?: () => number;
}

const MEDIA_TYPES = ["anime", "series", "movie"] as const;

const searchQuery = z.object({
  q: z.string().trim().min(1, "Digite o que buscar").max(200),
  scope: z.enum(["all", "ptbr", "movietv"]).default("all"),
});
const episodesQuery = z.object({
  season: z.coerce.number().int().min(0).max(999).optional(),
  audio: z.string().max(40).optional(),
});
const EPISODE_RE = /^\d+(?:[.,]\d+)?$/;
const episodeNumber = z.string().trim().regex(EPISODE_RE, "Número de episódio inválido");
const createJobBody = z.object({
  titleId: z.string().min(1),
  mediaType: z.enum(MEDIA_TYPES),
  showName: z.string().trim().min(1, "Informe o nome no Jellyfin").max(200),
  season: z.number().int().min(0).max(999).default(1),
  sourceSeason: z.number().int().min(1).max(999).optional(),
  audio: z.string().max(40).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  episodes: z.union([z.literal("all"), z.array(episodeNumber).min(1).max(2000)]),
});
const metaBody = z.object({ ids: z.array(z.string().max(40)).max(200) });
const libraryQuery = z.object({ type: z.enum(MEDIA_TYPES).optional() });
const libraryMetaBody = z.object({ keys: z.array(z.string().max(300)).max(1000) });
const LIBRARY_KEY = /^(anime|series|movie)\/(.+)$/;
const imageParams = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/i),
  tag: z.string().regex(/^[\w-]{1,64}$/).optional(),
});
const deleteLibraryBody = z.object({
  type: z.enum(MEDIA_TYPES),
  name: z.string().min(1, "Informe o título").max(300),
  episodes: z
    .array(z.object({ season: z.number().int().min(0).max(999), episode: episodeNumber }))
    .min(1, "Escolha ao menos um episódio")
    .max(5000)
    .optional(),
});
const jellyfinTestBody = z.object({
  url: z.string().trim().max(500),
  apiKey: z.string().trim().max(200).optional(),
});

type CachedTitle = BridgeTitle & { expires: number };

function titleId(ref: string): string {
  return createHash("sha256").update(ref).digest("base64url").slice(0, 12);
}

/** Fontes em que `--season` escolhe a temporada na própria fonte. */
function hasSourceSeasons(t: BridgeTitle): boolean {
  return t.kind === "catalog" || /animesfhd/i.test(t.source);
}

/** Id do AniList guardado no ref do bridge (o `types.Anime` do GoAnime em base64). */
function anilistIdOf(ref: string): number | undefined {
  try {
    const v = JSON.parse(Buffer.from(ref, "base64url").toString("utf8")) as { AnilistID?: unknown };
    return typeof v.AnilistID === "number" && v.AnilistID > 0 ? v.AnilistID : undefined;
  } catch {
    return undefined;
  }
}

function zodMessage(err: z.ZodError): string {
  return err.issues.map((i) => i.message).join("; ");
}

/** Converte erro do bridge em resposta HTTP com mensagem em PT-BR. */
function bridgeFailure(c: Context, err: unknown) {
  if (!(err instanceof BridgeError)) throw err;
  switch (err.kind) {
    case "timeout":
      return c.json({ error: `A fonte demorou demais para responder` }, 504);
    case "invalid-output":
      return c.json({ error: `Resposta inesperada da fonte: ${err.message}` }, 502);
    case "spawn":
      return c.json({ error: "O goanime-bridge não está disponível" }, 502);
    default:
      if (err.exitCode === 3) return c.json({ error: `Não encontrado: ${err.message}` }, 404);
      if (err.exitCode === 2) return c.json({ error: `Pedido inválido: ${err.message}` }, 400);
      return c.json({ error: `A fonte falhou: ${err.message}` }, 502);
  }
}

/**
 * Pedido que muda algo só vale vindo da própria interface. Sem login, uma
 * página de outro site aberta no mesmo navegador poderia mandar um POST
 * `text/plain` (que não passa pelo CORS) e apagar a biblioteca. O navegador
 * diz de onde o pedido veio em `Sec-Fetch-Site` e `Origin`; curl e scripts
 * não mandam nenhum dos dois e passam. Corpo, só em JSON.
 */
export const sameOriginOnly: MiddlewareHandler = async (c, next) => {
  if (/^(GET|HEAD|OPTIONS)$/.test(c.req.method)) return next();
  const site = c.req.header("sec-fetch-site");
  const origin = c.req.header("origin");
  const foreign = site ? site !== "same-origin" && site !== "none" : origin !== undefined && origin !== ownOrigin(c);
  if (foreign) return c.json({ error: "Pedido de outro site recusado" }, 403);
  const type = c.req.header("content-type");
  if (type && !isJson(type)) return notJson(c);
  return next();
};

const isJson = (type: string) => /^application\/json\b/i.test(type);
const notJson = (c: Context) => c.json({ error: "Envie o corpo em JSON (Content-Type: application/json)" }, 415);
const firstValue = (v: string | undefined) => v?.split(",")[0]?.trim() || undefined;

/**
 * Origem pública do servidor (esquema, host e porta), como o navegador a vê.
 * Atrás de um proxy reverso com HTTPS, vem de `X-Forwarded-Proto` e
 * `X-Forwarded-Host`: um site de fora não consegue pôr esses cabeçalhos num
 * pedido sem preflight do CORS.
 */
function ownOrigin(c: Context): string | undefined {
  const url = new URL(c.req.url);
  const proto = firstValue(c.req.header("x-forwarded-proto")) ?? url.protocol.slice(0, -1);
  const host = firstValue(c.req.header("x-forwarded-host")) ?? c.req.header("host") ?? url.host;
  try {
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return undefined;
  }
}

/** Corpo JSON do pedido; `NOT_JSON` se o Content-Type não for JSON (um `Blob` sem tipo de outro site, por exemplo). */
const NOT_JSON = Symbol("not-json");
async function readJson(c: Context): Promise<unknown> {
  if (!isJson(c.req.header("content-type") ?? "")) return NOT_JSON;
  return c.req.json().catch(() => undefined);
}

export function apiRoutes(deps: ApiDeps) {
  const ttl = deps.titleTtlMs ?? 60 * 60 * 1000;
  const now = deps.now ?? Date.now;
  const cache = new Map<string, CachedTitle>();
  const remember = (t: BridgeTitle) => {
    const id = titleId(t.ref);
    cache.set(id, { ...t, expires: now() + ttl });
    return id;
  };
  const lookup = (id: string) => {
    const t = cache.get(id);
    if (!t) return undefined;
    if (t.expires < now()) {
      cache.delete(id);
      return undefined;
    }
    return t;
  };
  const prune = () => {
    for (const [id, t] of cache) if (t.expires < now()) cache.delete(id);
  };
  const expired = (c: Context) => c.json({ error: "Título expirado ou desconhecido. Faça a busca de novo." }, 404);

  const libraryMeta =
    deps.libraryMeta ?? new LibraryMetaService({ jellyfin: () => deps.settings.get().jellyfin, anilist: deps.meta, wiki: deps.wiki });

  const api = new Hono();
  api.use("*", sameOriginOnly);

  api.get("/search", async (c) => {
    const q = searchQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: zodMessage(q.error) }, 400);
    try {
      const results = await deps.goanime.search(q.data.q, q.data.scope);
      prune();
      const titles: Title[] = results.map((t) => ({
        id: remember(t),
        name: t.name,
        source: t.source,
        imageUrl: t.imageUrl,
        kind: t.kind,
        language: t.language,
      }));
      return c.json(titles);
    } catch (err) {
      return bridgeFailure(c, err);
    }
  });

  api.post("/meta", async (c) => {
    const raw = await readJson(c);
    if (raw === NOT_JSON) return notJson(c);
    const body = metaBody.safeParse(raw);
    if (!body.success) return c.json({ error: "Envie { ids: [...] }" }, 400);
    const out: MetaResponse = {};
    const queries: MetaQuery[] = [];
    for (const id of new Set(body.data.ids)) {
      const t = lookup(id);
      if (!t) continue;
      // O AniList só tem anime; filmes e séries ficam sem dados por enquanto.
      if (t.kind === "anime" && deps.meta) queries.push({ key: id, name: t.name, anilistId: anilistIdOf(t.ref) });
      else out[id] = null;
    }
    // Ids sem resposta ainda (limite do AniList) ficam de fora: o front pede de novo.
    if (deps.meta && queries.length > 0) {
      for (const [id, meta] of await deps.meta.lookup(queries)) out[id] = meta;
    }
    return c.json(out);
  });

  api.get("/titles/:id/seasons", async (c) => {
    const t = lookup(c.req.param("id"));
    if (!t) return expired(c);
    try {
      const seasons: Season[] = await deps.goanime.seasons(t.ref);
      return c.json(seasons);
    } catch (err) {
      return bridgeFailure(c, err);
    }
  });

  api.get("/titles/:id/episodes", async (c) => {
    const t = lookup(c.req.param("id"));
    if (!t) return expired(c);
    const q = episodesQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: zodMessage(q.error) }, 400);
    try {
      const eps = await deps.goanime.episodes(t.ref, q.data.season || undefined, q.data.audio || undefined);
      const out: Episode[] = eps.map((e) => ({ number: e.number, title: e.title, durationSec: e.durationSec }));
      return c.json(out);
    } catch (err) {
      return bridgeFailure(c, err);
    }
  });

  api.post("/jobs", async (c) => {
    const raw = await readJson(c);
    if (raw === NOT_JSON) return notJson(c);
    const body = createJobBody.safeParse(raw);
    if (!body.success) return c.json({ error: zodMessage(body.error) }, 400);
    const b = body.data;
    const t = lookup(b.titleId);
    if (!t) return expired(c);
    // Temporada na fonte: explícita, ou a mesma do Jellyfin nas fontes que têm
    // temporadas (catálogo e AnimesFHD). Sem isso o bridge cairia na T1.
    const sourceSeason =
      b.sourceSeason ??
      (b.mediaType !== "movie" && b.season > 0 && hasSourceSeasons(t) ? b.season : undefined);
    let episodes: string[];
    let skipped = 0;
    if (b.episodes === "all") {
      let listed: string[];
      try {
        listed = (await deps.goanime.episodes(t.ref, sourceSeason, b.audio)).map((e) => e.number.trim());
      } catch (err) {
        return bridgeFailure(c, err);
      }
      if (listed.length === 0) return c.json({ error: "A fonte não listou episódios" }, 404);
      // Rótulos sem número ("Especial", "OVA") não viram SxxEyy: pula e avisa.
      episodes = listed.filter((e) => EPISODE_RE.test(e)).map((e) => e.replace(",", "."));
      skipped = listed.length - episodes.length;
      if (episodes.length === 0) return c.json({ error: "A fonte não listou episódios com número" }, 404);
    } else {
      episodes = b.episodes.map((e) => e.replace(",", "."));
    }
    if (b.mediaType === "movie") episodes = episodes.slice(0, 1);
    try {
      const job = await deps.jobs.create({
        title: { name: t.name, source: t.source, imageUrl: t.imageUrl, ref: t.ref },
        mediaType: b.mediaType,
        showName: b.showName,
        season: b.mediaType === "movie" ? 0 : b.season,
        sourceSeason,
        audio: b.audio,
        year: b.year,
        episodes,
      });
      const res: CreateJobResponse = { jobId: job.id };
      if (skipped > 0) res.skipped = skipped;
      return c.json(res, 201);
    } catch (err) {
      if (err instanceof NameError || err instanceof RangeError) return c.json({ error: err.message }, 400);
      if (err instanceof FolderBusyError) return c.json({ error: err.message }, 409);
      throw err;
    }
  });

  api.get("/jobs", (c) => c.json(deps.jobs.list()));

  api.post("/jobs/:id/cancel", async (c) => {
    const job = await deps.jobs.cancel(c.req.param("id"));
    return job ? c.json(job) : c.json({ error: "Job não encontrado" }, 404);
  });

  api.post("/jobs/:id/retry", async (c) => {
    try {
      const job = await deps.jobs.retry(c.req.param("id"));
      return job ? c.json(job) : c.json({ error: "Job não encontrado" }, 404);
    } catch (err) {
      if (err instanceof FolderBusyError) return c.json({ error: err.message }, 409);
      throw err;
    }
  });

  api.post("/jobs/:id/pause", async (c) => {
    const job = await deps.jobs.pause(c.req.param("id"));
    return job ? c.json(job) : c.json({ error: "Job não encontrado" }, 404);
  });

  api.post("/jobs/:id/resume", async (c) => {
    const job = await deps.jobs.resume(c.req.param("id"));
    return job ? c.json(job) : c.json({ error: "Job não encontrado" }, 404);
  });

  api.delete("/jobs/:id", async (c) => {
    const ok = await deps.jobs.remove(c.req.param("id"));
    return ok ? c.body(null, 204) : c.json({ error: "Job não encontrado" }, 404);
  });

  api.get("/library", async (c) => {
    const q = libraryQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: "Tipo inválido (anime, series ou movie)" }, 400);
    const types: MediaType[] = q.data.type ? [q.data.type] : [...MEDIA_TYPES];
    const roots = rootsOf(deps.settings.get());
    const lists = await Promise.all(types.map((t) => listLibrary(rootFor(roots, t), t)));
    const covers = deps.jobs.covers();
    return c.json(
      lists.flat().map((item) => {
        const imageUrl = covers.get(`${item.type}/${item.name}`);
        return imageUrl ? { ...item, imageUrl } : item;
      }),
    );
  });

  api.post("/library/meta", async (c) => {
    const raw = await readJson(c);
    if (raw === NOT_JSON) return notJson(c);
    const body = libraryMetaBody.safeParse(raw);
    if (!body.success) return c.json({ error: "Envie { keys: [...] }" }, 400);
    const out: LibraryMetaResponse = {};
    const queries: LibraryQuery[] = [];
    for (const key of new Set(body.data.keys)) {
      const m = LIBRARY_KEY.exec(key);
      if (m) queries.push({ key, type: m[1] as MediaType, name: m[2]! });
      else out[key] = null;
    }
    for (const [key, meta] of await libraryMeta.lookup(queries)) out[key] = meta;
    return c.json(out);
  });

  // Capa do Jellyfin pelo servidor: o navegador nem sempre alcança o Jellyfin, e a API key não sai daqui.
  api.get("/library/image/:id", async (c) => {
    const p = imageParams.safeParse({ id: c.req.param("id"), tag: c.req.query("tag") });
    if (!p.success) return c.json({ error: "Imagem inválida" }, 400);
    let res: Response | undefined;
    try {
      res = await libraryMeta.image(p.data.id, p.data.tag);
    } catch {
      return c.json({ error: "O Jellyfin não respondeu" }, 502);
    }
    if (!res) return c.json({ error: "Integração com o Jellyfin desativada" }, 404);
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) {
      await res.body?.cancel();
      return c.json({ error: "Capa não encontrada" }, 404);
    }
    return new Response(res.body, {
      headers: {
        "Content-Type": type,
        // Com a tag, a URL muda quando a capa muda.
        "Cache-Control": p.data.tag ? "public, max-age=604800, immutable" : "public, max-age=3600",
      },
    });
  });

  // Apaga do disco. Sem login, como o resto: quem acessa a interface apaga (veja o README).
  api.post("/library/delete", async (c) => {
    const raw = await readJson(c);
    if (raw === NOT_JSON) return notJson(c);
    const body = deleteLibraryBody.safeParse(raw);
    if (!body.success) return c.json({ error: zodMessage(body.error) }, 400);
    const { type, name, episodes } = body.data;
    let res: DeleteLibraryResponse;
    try {
      const root = rootFor(rootsOf(deps.settings.get()), type);
      res = await deps.jobs.withFolderReserved(type, name, () => deleteFromLibrary(root, type, name, episodes));
    } catch (err) {
      if (err instanceof FolderBusyError) return c.json({ error: err.message }, 409);
      if (err instanceof LibraryError) return c.json({ error: err.message }, err.kind === "invalid" ? 400 : 404);
      throw err;
    }
    const r = await deps.refresh?.(type);
    if (r && !r.ok && !r.skipped) res.warning = r.error;
    return c.json(res);
  });

  api.get("/disk", async (c) => {
    try {
      const d = await deps.disk();
      return c.json({ ...d, minFreeBytes: minFreeBytesOf(deps.settings.get()) } satisfies Disk);
    } catch (err) {
      return c.json({ error: `Não foi possível ler o espaço em disco: ${(err as Error).message}` }, 500);
    }
  });

  // Configurações. Sem login: quem acessa a interface muda tudo (veja o README).
  api.get("/settings", (c) => c.json(deps.settings.view() satisfies SettingsView));

  api.put("/settings", async (c) => {
    const body = await readJson(c);
    if (body === NOT_JSON) return notJson(c);
    if (body === undefined) return c.json({ error: "Corpo JSON inválido" }, 400);
    try {
      await deps.settings.update(body as SettingsUpdate); // o store valida
      return c.json(deps.settings.view() satisfies SettingsView);
    } catch (err) {
      if (err instanceof SettingsError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  api.post("/settings/jellyfin/test", async (c) => {
    const raw = await readJson(c);
    if (raw === NOT_JSON) return notJson(c);
    const body = jellyfinTestBody.safeParse(raw);
    if (!body.success) return c.json({ error: "Informe a URL do Jellyfin" }, 400);
    const { url, apiKey } = body.data;
    const saved = deps.settings.get().jellyfin;
    // A chave salva nunca vai para uma URL que não é a salva.
    if (apiKey === undefined && url !== saved.url) {
      return c.json({ ok: false, error: "Para testar outra URL, informe a API key" } satisfies JellyfinTestResult);
    }
    const result = await (deps.testJellyfin ?? testConnection)({ url, apiKey: apiKey ?? saved.apiKey });
    return c.json(result satisfies JellyfinTestResult);
  });

  api.all("*", (c) => c.json({ error: "rota não encontrada" }, 404));
  return api;
}
