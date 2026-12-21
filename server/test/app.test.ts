import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type {
  CreateJobRequest,
  CreateJobResponse,
  DeleteLibraryResponse,
  Disk,
  Episode,
  Job,
  JellyfinTestRequest,
  JellyfinTestResult,
  LibraryItem,
  LibraryMetaResponse,
  MetaResponse,
  Season,
  SettingsView,
  Title,
} from "@goanime-web/shared";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import type { JellyfinOptions, RefreshResult } from "../src/jellyfin/index.ts";
import { defaultSettings, minFreeBytesOf, rootsOf, SettingsStore } from "../src/settings/index.ts";
import { BridgeGoAnime } from "../src/goanime/index.ts";
import { JobManager, JobStore } from "../src/jobs/index.ts";
import { MetaService } from "../src/meta/index.ts";
import { LibraryMetaService } from "../src/library/meta.ts";
import { fakeBridge, waitFor } from "./helpers.ts";

const GB = 1024 ** 3;
const quiet = () => undefined;

async function setup(
  opts: { bridge?: string; env?: NodeJS.ProcessEnv; now?: () => number; refresh?: RefreshResult } = {},
) {
  const images: string[] = [];
  const root = mkdtempSync(join(tmpdir(), "gaw-app-"));
  const publicDir = join(root, "public");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(publicDir);
  writeFileSync(join(publicDir, "index.html"), "<h1>olá</h1>");
  const roots = { libAnime: join(root, "anime"), libSeries: join(root, "series"), libMovie: join(root, "movie") };
  const bridge = opts.bridge ?? fakeBridge;
  const goanime = new BridgeGoAnime({
    bridge,
    timeoutMs: 5000,
    idleMs: 5000,
    log: quiet,
    env: { ...process.env, FAKE_BRIDGE_DELAY_MS: "5", ...opts.env },
  });
  const settings = new SettingsStore(
    join(root, "data", "settings.json"),
    defaultSettings(
      loadConfig({
        LIB_ANIME: roots.libAnime,
        LIB_SERIES: roots.libSeries,
        LIB_MOVIE: roots.libMovie,
        JELLYFIN_URL: "http://jellyfin:8096",
        JELLYFIN_API_KEY: "0123456789abcdef",
      }),
    ),
    quiet,
  );
  await settings.load();
  const refreshes: string[] = [];
  const jobs = new JobManager({
    goanime,
    store: new JobStore(join(root, "data", "jobs.json")),
    roots: () => rootsOf(settings.get()),
    tmpDir: join(root, ".goanime-tmp"),
    minFreeBytes: () => minFreeBytesOf(settings.get()),
    freeBytes: async () => 100 * GB,
    refresh: async () => {
      refreshes.push("x");
      return { ok: true };
    },
    retryDelaysMs: [1, 1],
    pauseMs: 1,
    log: quiet,
  });
  await jobs.init();
  const jellyfinTests: JellyfinOptions[] = [];
  const libraryRefreshes: string[] = [];
  const metaSearches: string[] = [];
  const meta = new MetaService({
    fetch: (async (_u: unknown, init?: RequestInit) => {
      const { variables } = JSON.parse(String(init?.body)) as { variables: Record<string, string> };
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(variables)) {
        metaSearches.push(v);
        data[k.replace(/^[si]/, "m")] = { media: v.startsWith("Frieren") ? [{ seasonYear: 2023, averageScore: 91 }] : [] };
      }
      return Response.json({ data });
    }) as typeof fetch,
  });
  const libraryMeta = new LibraryMetaService({
    jellyfin: () => settings.get().jellyfin,
    anilist: meta,
    listItems: async () => [
      { id: "f".repeat(32), type: "Movie", name: "Batman Ninja", folder: "Batman Ninja (2018)", year: 2018, imageTag: "t1" },
    ],
    fetchImage: async (_o, id, tag) => {
      images.push(`${id}:${tag}`);
      return new Response("png", { headers: { "Content-Type": id.startsWith("f") ? "image/png" : "text/html" } });
    },
    log: quiet,
  });
  const app = createApp({
    meta,
    libraryMeta,
    bridge,
    publicDir,
    goanime,
    jobs,
    settings,
    disk: async () => ({ freeBytes: 100 * GB, totalBytes: 400 * GB }),
    refresh: async (type) => {
      libraryRefreshes.push(type);
      return opts.refresh ?? { ok: true };
    },
    testJellyfin: async (o) => {
      jellyfinTests.push(o);
      return { ok: true, serverName: "casa", version: "10.10.7", libraries: [{ id: "a1", name: "Animes" }] };
    },
    now: opts.now,
  });
  const json = async <T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, init);
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
  };
  const post = <T>(path: string, body?: unknown) =>
    json<T>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const put = <T>(path: string, body: unknown) =>
    json<T>(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const search = async (q = "frieren") => (await json<Title[]>(`/api/search?q=${q}`)).body;
  return {
    root,
    roots,
    app,
    jobs,
    json,
    post,
    put,
    search,
    refreshes,
    libraryRefreshes,
    jellyfinTests,
    metaSearches,
    images,
  };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;
beforeEach(async () => {
  ctx = await setup();
});

const byName = (list: Title[], name: string) => list.find((t) => t.name === name)!;

describe("básico", () => {
  it("healthz = ok com o bridge respondendo", async () => {
    const res = await ctx.app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("healthz = 503 sem bridge", async () => {
    const c = await setup({ bridge: "/nao/existe" });
    expect((await c.app.request("/healthz")).status).toBe(503);
  });

  it("serve o front em / e o fallback da SPA", async () => {
    expect(await (await ctx.app.request("/")).text()).toContain("olá");
    expect(await (await ctx.app.request("/qualquer/coisa")).text()).toContain("olá");
  });

  it("rota /api desconhecida devolve JSON 404", async () => {
    expect(await ctx.json("/api/nada")).toEqual({ status: 404, body: { error: "rota não encontrada" } });
  });
});

describe("GET /api/search", () => {
  it("devolve títulos com id curto, sem o ref", async () => {
    const { status, body } = await ctx.json<Title[]>("/api/search?q=frieren");
    expect(status).toBe(200);
    expect(body.length).toBe(5);
    expect(body[0]).toEqual({
      id: expect.stringMatching(/^[\w-]{12}$/),
      name: "[PT-BR] Frieren e a Jornada para o Além",
      source: "Animefire.io",
      imageUrl: expect.any(String),
      kind: "anime",
      language: "ptbr",
    });
  });

  it("repassa o escopo", async () => {
    const { body } = await ctx.json<Title[]>("/api/search?q=x&scope=movietv");
    expect(body.every((t) => t.kind === "catalog")).toBe(true);
  });

  it("valida a entrada", async () => {
    expect((await ctx.json("/api/search?q=")).status).toBe(400);
    expect((await ctx.json("/api/search?q=a&scope=xx")).status).toBe(400);
  });

  it("erro da fonte → 502, JSON inválido → 502, com mensagem PT-BR", async () => {
    expect(await ctx.json("/api/search?q=falha")).toEqual({
      status: 502,
      body: { error: "A fonte falhou: search failed: fonte fora do ar" },
    });
    const bad = await ctx.json<{ error: string }>("/api/search?q=json-invalido");
    expect(bad.status).toBe(502);
    expect(bad.body.error).toMatch(/^Resposta inesperada da fonte/);
  });
});

describe("títulos", () => {
  it("seasons: série, filme (lista vazia) e anime", async () => {
    const list = await ctx.search();
    const s = await ctx.json<Season[]>(`/api/titles/${byName(list, "Breaking Bad").id}/seasons`);
    expect(s.body).toEqual([
      { number: 1, audios: ["Dublado", "Legendado"] },
      { number: 2, audios: ["Dublado", "Legendado"] },
    ]);
    expect((await ctx.json(`/api/titles/${byName(list, "Divertida Mente").id}/seasons`)).body).toEqual([]);
    expect((await ctx.json(`/api/titles/${list[0]!.id}/seasons`)).body).toEqual([{ number: 1, audios: [] }]);
  });

  it("episodes com temporada e áudio", async () => {
    const id = byName(await ctx.search(), "Breaking Bad").id;
    const { status, body } = await ctx.json<Episode[]>(`/api/titles/${id}/episodes?season=2&audio=Dublado`);
    expect(status).toBe(200);
    expect(body).toHaveLength(7);
    expect(body[0]).toEqual({ number: "1", title: "Episódio 1", durationSec: 1420 });
  });

  it("temporada inexistente → 404 (código 3 do bridge)", async () => {
    const id = byName(await ctx.search(), "Breaking Bad").id;
    expect((await ctx.json(`/api/titles/${id}/episodes?season=9`)).status).toBe(404);
  });

  it("id desconhecido ou expirado → 404", async () => {
    expect((await ctx.json("/api/titles/naoexiste/seasons")).status).toBe(404);
    let t = 0;
    const c = await setup({ now: () => t });
    const id = (await c.search())[0]!.id;
    expect((await c.json(`/api/titles/${id}/seasons`)).status).toBe(200);
    t = 61 * 60 * 1000;
    expect(await c.json(`/api/titles/${id}/seasons`)).toEqual({
      status: 404,
      body: { error: "Título expirado ou desconhecido. Faça a busca de novo." },
    });
  });
});

describe("jobs", () => {
  const waitJob = async (c: Ctx, id: string, status: Job["status"]) => {
    await waitFor(() => c.jobs.get(id)?.status === status);
    return (await c.json<Job[]>("/api/jobs")).body.find((j) => j.id === id)!;
  };

  it("POST /api/jobs baixa episódios no caminho Jellyfin", async () => {
    const t = (await ctx.search())[0]!;
    const req: CreateJobRequest = {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren [PT-BR]",
      season: 1,
      episodes: ["1", "2"],
    };
    const res = await ctx.post<{ jobId: string }>("/api/jobs", req);
    expect(res.status).toBe(201);
    const job = await waitJob(ctx, res.body.jobId, "done");
    expect(job.items.map((i) => i.path)).toEqual([
      join(ctx.roots.libAnime, "Frieren", "Season 01", "Frieren S01E01.mp4"),
      join(ctx.roots.libAnime, "Frieren", "Season 01", "Frieren S01E02.mp4"),
    ]);
    expect(existsSync(job.items[0]!.path!)).toBe(true);
    expect(job).not.toHaveProperty("ref");
    await ctx.jobs.whenIdle();
    expect(ctx.refreshes).toHaveLength(1);
  });

  it('episodes: "all" é expandido pela lista da fonte (temporada da fonte = temporada da série)', async () => {
    const t = byName(await ctx.search(), "Breaking Bad");
    const res = await ctx.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "series",
      showName: "Breaking Bad",
      season: 2,
      audio: "Dublado",
      episodes: "all",
    });
    expect(res.status).toBe(201);
    const job = await waitJob(ctx, res.body.jobId, "done");
    expect(job.items.map((i) => i.episode)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(job.sourceSeason).toBe(2);
    expect(job.items[6]!.path).toBe(join(ctx.roots.libSeries, "Breaking Bad", "Season 02", "Breaking Bad S02E07.mp4"));
  });

  it("anime com temporada da fonte diferente da temporada no Jellyfin", async () => {
    const t = byName(await ctx.search(), "Naruto");
    const res = await ctx.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Naruto",
      season: 1,
      sourceSeason: 2,
      audio: "Dublado",
      episodes: ["3"],
    });
    const job = await waitJob(ctx, res.body.jobId, "done");
    expect(job.items[0]!.path).toBe(join(ctx.roots.libAnime, "Naruto", "Season 01", "Naruto S01E03.mp4"));
  });

  it("AnimesFHD como anime sem sourceSeason usa a temporada escolhida na fonte (--season 2)", async () => {
    const t = byName(await ctx.search(), "Naruto");
    const base = { titleId: t.id, mediaType: "anime", showName: "Naruto", season: 2, audio: "Dublado" };
    // A T2 do bridge falso tem 15 episódios; a T1 (padrão sem --season) tem 12.
    const all = await ctx.post<{ jobId: string }>("/api/jobs", { ...base, episodes: "all" });
    expect(all.status).toBe(201);
    const job = await waitJob(ctx, all.body.jobId, "done");
    expect(job.sourceSeason).toBe(2);
    expect(job.items).toHaveLength(15);
    expect(job.items[14]!.path).toBe(join(ctx.roots.libAnime, "Naruto", "Season 02", "Naruto S02E15.mp4"));
  });

  it('episodes: "all" pula rótulos sem número e informa quantos', async () => {
    const c = await setup({ env: { FAKE_BRIDGE_EXTRA_EPISODES: "Especial" } });
    const t = byName(await c.search(), "Breaking Bad");
    const res = await c.post<CreateJobResponse>("/api/jobs", {
      titleId: t.id,
      mediaType: "series",
      showName: "Breaking Bad",
      season: 1,
      episodes: "all",
    });
    expect(res.status).toBe(201);
    expect(res.body.skipped).toBe(1);
    const job = await waitJob(c, res.body.jobId, "done");
    expect(job.items.map((i) => i.episode)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("filme gera movie/<Nome>/<Nome>.mp4", async () => {
    const t = byName(await ctx.search(), "Divertida Mente");
    const res = await ctx.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "movie",
      showName: "Divertida Mente",
      season: 0,
      audio: "Dublado",
      episodes: "all",
    });
    const job = await waitJob(ctx, res.body.jobId, "done");
    expect(job.items).toHaveLength(1);
    expect(job.items[0]!.path).toBe(join(ctx.roots.libMovie, "Divertida Mente", "Divertida Mente.mp4"));
  });

  it("valida o corpo", async () => {
    const t = (await ctx.search())[0]!;
    const base = { titleId: t.id, mediaType: "anime", showName: "X", season: 1, episodes: ["1"] };
    expect((await ctx.post("/api/jobs", { ...base, episodes: [] })).status).toBe(400);
    expect((await ctx.post("/api/jobs", { ...base, episodes: ["um"] })).status).toBe(400);
    expect((await ctx.post("/api/jobs", { ...base, mediaType: "musica" })).status).toBe(400);
    expect((await ctx.post("/api/jobs", { ...base, showName: "[PT-BR]" })).body).toEqual({
      error: "Nome inválido para o Jellyfin",
    });
    expect((await ctx.post("/api/jobs", { ...base, titleId: "zzz" })).status).toBe(404);
    const jsonType = { "Content-Type": "application/json" };
    expect((await ctx.app.request("/api/jobs", { method: "POST", headers: jsonType, body: "{" })).status).toBe(400);
  });

  it("falha → partial; retry refaz só o que falhou; DELETE remove", async () => {
    const c = await setup({ env: { FAKE_BRIDGE_FAIL_EPISODES: "2" } });
    const t = (await c.search())[0]!;
    const { body } = await c.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes: ["1", "2"],
    });
    const job = await waitJob(c, body.jobId, "partial");
    expect(job.items[1]).toMatchObject({ status: "failed", attempts: 3, error: "GET: HTTP 502" });

    const retried = await c.post<Job>(`/api/jobs/${body.jobId}/retry`);
    expect(retried.status).toBe(200);
    expect(retried.body.items.map((i) => i.status)).toEqual(["done", expect.stringMatching(/queued|running/)]);
    await c.jobs.whenIdle();

    const del = await c.app.request(`/api/jobs/${body.jobId}`, { method: "DELETE" });
    expect(del.status).toBe(204);
    expect((await c.json<Job[]>("/api/jobs")).body).toEqual([]);
    expect((await c.app.request(`/api/jobs/${body.jobId}`, { method: "DELETE" })).status).toBe(404);
  });

  it("cancel interrompe o download em andamento", async () => {
    const c = await setup({ env: { FAKE_BRIDGE_DELAY_MS: "2000" } });
    const t = (await c.search())[0]!;
    const { body } = await c.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes: ["1", "2"],
    });
    await waitFor(() => c.jobs.get(body.jobId)?.status === "running");
    const res = await c.post<Job>(`/api/jobs/${body.jobId}/cancel`);
    expect(res.status).toBe(200);
    const job = await waitJob(c, body.jobId, "canceled");
    expect(job.items.map((i) => i.status)).toEqual(["canceled", "canceled"]);
    expect((await c.post("/api/jobs/naoexiste/cancel")).status).toBe(404);
    expect((await c.post("/api/jobs/naoexiste/retry")).status).toBe(404);
  });

  it("pause e resume seguram e soltam o job", async () => {
    const c = await setup({ env: { FAKE_BRIDGE_DELAY_MS: "2000" } });
    const t = (await c.search())[0]!;
    const { body } = await c.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes: ["1"],
    });
    await waitFor(() => c.jobs.get(body.jobId)?.status === "running");
    const paused = await c.post<Job>(`/api/jobs/${body.jobId}/pause`);
    expect(paused.status).toBe(200);
    expect(paused.body).toMatchObject({ status: "paused", paused: true });
    await c.jobs.whenIdle();
    expect(c.jobs.get(body.jobId)!.items[0]!.status).toBe("queued");
    const resumed = await c.post<Job>(`/api/jobs/${body.jobId}/resume`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.status).not.toBe("paused");
    await c.post(`/api/jobs/${body.jobId}/cancel`);
    await c.jobs.whenIdle();
    expect((await c.post("/api/jobs/naoexiste/pause")).status).toBe(404);
    expect((await c.post("/api/jobs/naoexiste/resume")).status).toBe(404);
  });
});

describe("POST /api/meta", () => {
  it("devolve ano e nota dos animes; catálogo e ids desconhecidos ficam sem dados", async () => {
    const list = await ctx.search();
    const frieren = byName(list, "[PT-BR] Frieren e a Jornada para o Além");
    const breaking = byName(list, "Breaking Bad");
    const res = await ctx.post<MetaResponse>("/api/meta", { ids: [frieren.id, breaking.id, "naoexiste"] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ [frieren.id]: { year: 2023, rating: 9.1 }, [breaking.id]: null });
    // Filmes e séries não vão para o AniList.
    expect(ctx.metaSearches).not.toContain("Breaking Bad");
    expect((await ctx.post("/api/meta", { ids: "x" })).status).toBe(400);
  });
});

describe("biblioteca e disco", () => {
  it("GET /api/library lista o que foi baixado, por tipo", async () => {
    const t = (await ctx.search())[0]!;
    const { body } = await ctx.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes: ["1", "2"],
    });
    await waitFor(() => ctx.jobs.get(body.jobId)?.status === "done");
    const all = await ctx.json<LibraryItem[]>("/api/library");
    expect(all.body).toEqual([
      expect.objectContaining({
        type: "anime",
        name: "Frieren",
        seasons: [{ number: 1, episodes: ["1", "2"] }],
        sizeBytes: 2 * 43834,
        imageUrl: t.imageUrl,
      }),
    ]);
    expect((await ctx.json("/api/library?type=movie")).body).toEqual([]);
    expect((await ctx.json("/api/library?type=x")).status).toBe(400);
  });

  it("POST /api/library/meta: Jellyfin para filme, AniList para anime, chave inválida sem dados", async () => {
    const res = await ctx.post<LibraryMetaResponse>("/api/library/meta", {
      keys: ["movie/Batman Ninja (2018)", "anime/Frieren", "series/Nada", "x"],
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      "movie/Batman Ninja (2018)": {
        source: "jellyfin",
        year: 2018,
        imageUrl: `/api/library/image/${"f".repeat(32)}?tag=t1`,
      },
      "anime/Frieren": { source: "anilist", lang: "en", year: 2023, rating: 9.1 },
      "series/Nada": null,
      x: null,
    });
    expect((await ctx.post("/api/library/meta", { keys: "x" })).status).toBe(400);
  });

  it("GET /api/library/image/:id repassa a capa do Jellyfin, só imagem", async () => {
    const res = await ctx.app.request(`/api/library/image/${"f".repeat(32)}?tag=t1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(await res.text()).toBe("png");
    expect(ctx.images).toEqual([`${"f".repeat(32)}:t1`]);
    expect((await ctx.app.request(`/api/library/image/${"e".repeat(32)}`)).status).toBe(404);
    expect((await ctx.app.request("/api/library/image/..%2Fetc")).status).toBe(400);
    expect((await ctx.app.request(`/api/library/image/${"f".repeat(32)}?tag=a/b`)).status).toBe(400);
  });

  const download = async (c: Ctx, episodes: string[]) => {
    const t = (await c.search())[0]!;
    const { body } = await c.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes,
    });
    return body.jobId;
  };

  it("POST /api/library/delete apaga episódios e depois o título, e avisa o Jellyfin", async () => {
    const id = await download(ctx, ["1", "2"]);
    await waitFor(() => ctx.jobs.get(id)?.status === "done");
    const one = await ctx.post<DeleteLibraryResponse>("/api/library/delete", {
      type: "anime",
      name: "Frieren",
      episodes: [{ season: 1, episode: "2" }],
    });
    expect(one).toEqual({ status: 200, body: { deletedFiles: 1, freedBytes: 43834, removedTitle: false } });
    expect((await ctx.json<LibraryItem[]>("/api/library")).body[0]!.seasons).toEqual([{ number: 1, episodes: ["1"] }]);

    const all = await ctx.post<DeleteLibraryResponse>("/api/library/delete", { type: "anime", name: "Frieren" });
    expect(all.body).toEqual({ deletedFiles: 1, freedBytes: 43834, removedTitle: true });
    expect(existsSync(join(ctx.roots.libAnime, "Frieren"))).toBe(false);
    expect((await ctx.json<LibraryItem[]>("/api/library")).body).toEqual([]);
    expect(ctx.libraryRefreshes).toEqual(["anime", "anime"]);

    expect((await ctx.post("/api/library/delete", { type: "anime", name: "Frieren" })).status).toBe(404);
  });

  it("POST /api/library/delete valida o pedido", async () => {
    expect((await ctx.post("/api/library/delete", { type: "x", name: "Frieren" })).status).toBe(400);
    expect((await ctx.post("/api/library/delete", { type: "anime", name: "../anime" })).status).toBe(400);
    expect((await ctx.post("/api/library/delete", { type: "anime", name: "Frieren", episodes: [] })).status).toBe(400);
    expect(
      (await ctx.post("/api/library/delete", { type: "anime", name: "Frieren", episodes: [{ season: 1, episode: "um" }] }))
        .status,
    ).toBe(400);
    expect(ctx.libraryRefreshes).toEqual([]);
  });

  it("pedido que muda algo vindo de outro site é recusado", async () => {
    const id = await download(ctx, ["1"]);
    await waitFor(() => ctx.jobs.get(id)?.status === "done");
    const body = JSON.stringify({ type: "anime", name: "Frieren" });
    const send = (headers: Record<string, string>) =>
      ctx.json("/api/library/delete", { method: "POST", headers, body });
    // Formulário ou fetch `no-cors` de outra página: text/plain, sem preflight.
    expect((await send({ "Content-Type": "text/plain" })).status).toBe(415);
    expect((await send({ "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await send({ "Content-Type": "application/json", "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    expect((await send({ "Content-Type": "application/json", Origin: "http://mal.example" })).status).toBe(403);
    expect((await send({ "Content-Type": "application/json", Origin: "null" })).status).toBe(403);
    expect((await ctx.json(`/api/jobs/${id}`, { method: "DELETE", headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(403);
    expect(existsSync(join(ctx.roots.libAnime, "Frieren"))).toBe(true);
    // Leitura continua aberta; a própria interface e o curl passam.
    expect((await ctx.json("/api/library", { headers: { "Sec-Fetch-Site": "cross-site" } })).status).toBe(200);
    const ok = await send({ "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", Origin: "http://mal.example" });
    expect(ok.status).toBe(200);
  });

  it("Origin precisa ser a mesma origem inteira, com esquema, inclusive atrás de proxy", async () => {
    const id = await download(ctx, ["1"]);
    await waitFor(() => ctx.jobs.get(id)?.status === "done");
    const send = (origin: string, extra: Record<string, string> = {}) =>
      ctx.app.request("http://casa.lan:8282/api/library/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, Host: "casa.lan:8282", ...extra },
        body: JSON.stringify({ type: "anime", name: "Frieren" }),
      });
    expect((await send("https://casa.lan:8282")).status).toBe(403);
    expect((await send("http://casa.lan:9999")).status).toBe(403);
    expect((await send("https://casa.lan", { "X-Forwarded-Proto": "https", "X-Forwarded-Host": "outro.lan" })).status).toBe(403);
    expect((await send("https://casa.lan", { "X-Forwarded-Proto": "https, http", "X-Forwarded-Host": "casa.lan" })).status).toBe(200);
  });

  it("pedido com Origin igual ao servidor passa", async () => {
    const id = await download(ctx, ["1"]);
    await waitFor(() => ctx.jobs.get(id)?.status === "done");
    const res = await ctx.app.request("http://casa.lan:8282/api/library/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://casa.lan:8282", Host: "casa.lan:8282" },
      body: JSON.stringify({ type: "anime", name: "Frieren" }),
    });
    expect(res.status).toBe(200);
  });

  it("rota que lê JSON recusa corpo sem Content-Type; POST sem corpo segue aceito", async () => {
    const id = await download(ctx, ["1"]);
    await waitFor(() => ctx.jobs.get(id)?.status === "done");
    // `fetch(url, { method: "POST", body: new Blob([json]) })` de outro site: sem Content-Type e sem preflight.
    const body = new Blob([JSON.stringify({ type: "anime", name: "Frieren" })]);
    for (const [path, method] of [
      ["/api/library/delete", "POST"],
      ["/api/jobs", "POST"],
      ["/api/meta", "POST"],
      ["/api/library/meta", "POST"],
      ["/api/settings", "PUT"],
      ["/api/settings/jellyfin/test", "POST"],
    ] as const) {
      const res = await ctx.app.request(path, { method, body });
      expect([path, res.status]).toEqual([path, 415]);
    }
    expect(existsSync(join(ctx.roots.libAnime, "Frieren"))).toBe(true);
    expect((await ctx.app.request(`/api/jobs/${id}/retry`, { method: "POST" })).status).toBe(200);
    expect((await ctx.app.request(`/api/jobs/${id}/cancel`, { method: "POST" })).status).toBe(200);
  });

  it("POST /api/library/delete recusa título com download na fila", async () => {
    const c = await setup({ env: { FAKE_BRIDGE_DELAY_MS: "2000" } });
    const id = await download(c, ["1"]);
    await waitFor(() => c.jobs.get(id)?.status === "running");
    const res = await c.post<{ error: string }>("/api/library/delete", { type: "anime", name: "Frieren" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/download na fila/);
    await c.post(`/api/jobs/${id}/cancel`);
    await c.jobs.whenIdle();
  });

  it("POST /api/library/delete: falha no refresh do Jellyfin vira aviso", async () => {
    const c = await setup({ refresh: { ok: false, skipped: false, error: "refresh do Jellyfin falhou (HTTP 500)" } });
    const id = await download(c, ["1"]);
    await waitFor(() => c.jobs.get(id)?.status === "done");
    const res = await c.post<DeleteLibraryResponse>("/api/library/delete", { type: "anime", name: "Frieren" });
    expect(res.body).toMatchObject({ removedTitle: true, warning: "refresh do Jellyfin falhou (HTTP 500)" });
  });

  it("GET /api/disk", async () => {
    expect((await ctx.json<Disk>("/api/disk")).body).toEqual({
      freeBytes: 100 * GB,
      totalBytes: 400 * GB,
      minFreeBytes: 20 * GB,
    });
  });
});

describe("configurações", () => {
  it("GET /api/settings devolve as configurações com a API key mascarada", async () => {
    const { status, body } = await ctx.json<SettingsView>("/api/settings");
    expect(status).toBe(200);
    expect(body).toEqual({
      jellyfin: {
        enabled: true,
        url: "http://jellyfin:8096",
        apiKey: "••••cdef",
        apiKeySet: true,
        refreshMode: "all",
        libraryIds: {},
      },
      folders: { anime: ctx.roots.libAnime, series: ctx.roots.libSeries, movie: ctx.roots.libMovie },
      minFreeGb: 20,
      bridgeTimeoutS: 90,
      downloadIdleS: 600,
    });
  });

  it("PUT /api/settings aplica na hora (disco, biblioteca) e grava em settings.json", async () => {
    const anime = join(ctx.root, "outra-anime");
    const res = await ctx.put<SettingsView>("/api/settings", {
      folders: { anime },
      minFreeGb: 50,
      jellyfin: { refreshMode: "library", libraryIds: { anime: "a1" } },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ folders: { anime }, minFreeGb: 50, jellyfin: { refreshMode: "library", apiKey: "••••cdef" } });
    expect((await ctx.json<Disk>("/api/disk")).body.minFreeBytes).toBe(50 * GB);
    expect(existsSync(join(ctx.root, "data", "settings.json"))).toBe(true);

    const t = (await ctx.search())[0]!;
    const job = await ctx.post<{ jobId: string }>("/api/jobs", {
      titleId: t.id,
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      episodes: ["1"],
    });
    // 100 GB livres continua acima do novo mínimo; o job vai para a pasta nova.
    await waitFor(() => ctx.jobs.get(job.body.jobId)?.status === "done");
    expect(ctx.jobs.get(job.body.jobId)!.items[0]!.path).toBe(join(anime, "Frieren", "Season 01", "Frieren S01E01.mp4"));
    expect((await ctx.json<LibraryItem[]>("/api/library")).body.map((l) => l.name)).toEqual(["Frieren"]);
  });

  it("PUT inválido → 400 com a mensagem", async () => {
    expect(await ctx.put("/api/settings", { folders: { anime: "relativa" } })).toEqual({
      status: 400,
      body: { error: "As pastas precisam ser caminhos absolutos (ex.: /media/anime)" },
    });
    expect(await ctx.put("/api/settings", { jellyfin: { url: "http://outro:8096" } })).toEqual({
      status: 400,
      body: { error: "Ao trocar a URL do Jellyfin, informe a API key de novo" },
    });
    const jsonType = { "Content-Type": "application/json" };
    expect((await ctx.app.request("/api/settings", { method: "PUT", headers: jsonType, body: "{" })).status).toBe(400);
  });

  it("testar conexão: com a chave digitada, ou com a salva só na URL salva", async () => {
    const test = (body: JellyfinTestRequest) => ctx.post<JellyfinTestResult>("/api/settings/jellyfin/test", body);
    expect((await test({ url: "http://novo:8096", apiKey: "digitada" })).body).toMatchObject({ ok: true, serverName: "casa" });
    expect((await test({ url: "http://jellyfin:8096" })).body).toMatchObject({ ok: true });
    expect(ctx.jellyfinTests.map((o) => [o.url, o.apiKey])).toEqual([
      ["http://novo:8096", "digitada"],
      ["http://jellyfin:8096", "0123456789abcdef"],
    ]);
    expect(await test({ url: "http://outro:8096" })).toEqual({
      status: 200,
      body: { ok: false, error: "Para testar outra URL, informe a API key" },
    });
    expect(ctx.jellyfinTests).toHaveLength(2);
    expect((await ctx.post("/api/settings/jellyfin/test", { url: 1 })).status).toBe(400);
  });
});
