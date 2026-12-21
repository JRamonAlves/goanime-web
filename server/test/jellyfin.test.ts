import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fetchPrimaryImage,
  listItems,
  refreshAfterDownload,
  refreshLibrary,
  testConnection,
  type JellyfinSettings,
} from "../src/jellyfin/index.ts";

let requests: IncomingMessage[] = [];
let status = 204;
/** Corpo JSON por caminho (GET); sem entrada, responde só o status. */
let bodies: Record<string, unknown> = {};
const server = createServer((req, res) => {
  requests.push(req);
  const body = bodies[req.url!.split("?")[0]!];
  if (body === undefined) return res.writeHead(status).end();
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
});
let url = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const quiet = () => undefined;

describe("refreshLibrary", () => {
  it("POST /Library/Refresh com o header MediaBrowser Token", async () => {
    requests = [];
    status = 204;
    expect(await refreshLibrary({ url, apiKey: "abc123", log: quiet })).toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.method).toBe("POST");
    expect(requests[0]!.url).toBe("/Library/Refresh");
    expect(requests[0]!.headers.authorization).toBe('MediaBrowser Token="abc123"');
  });

  it("sem API key não faz request", async () => {
    requests = [];
    expect(await refreshLibrary({ url, apiKey: "", log: quiet })).toMatchObject({ ok: false, skipped: true });
    expect(requests).toHaveLength(0);
  });

  it("HTTP de erro vira resultado, não exceção", async () => {
    status = 401;
    expect(await refreshLibrary({ url, apiKey: "x", log: quiet })).toEqual({
      ok: false,
      skipped: false,
      error: "refresh do Jellyfin falhou (HTTP 401)",
    });
  });

  it("servidor fora do ar vira resultado, não exceção", async () => {
    const r = await refreshLibrary({ url: "http://127.0.0.1:1", apiKey: "x", timeoutMs: 1000, log: quiet });
    expect(r).toMatchObject({ ok: false, skipped: false });
  });
});

describe("testConnection", () => {
  const info = { ServerName: "casa", Version: "10.10.7", Id: "x" };
  const folders = [
    { Name: "Animes", ItemId: "a1", CollectionType: "tvshows", Locations: ["/media/anime"] },
    { Name: "Filmes", ItemId: "m1", CollectionType: "movies" },
  ];

  it("lê /System/Info e lista as bibliotecas com o token", async () => {
    requests = [];
    status = 200;
    bodies = { "/System/Info": info, "/Library/VirtualFolders": folders };
    expect(await testConnection({ url, apiKey: "abc" })).toEqual({
      ok: true,
      serverName: "casa",
      version: "10.10.7",
      libraries: [
        { id: "a1", name: "Animes", collectionType: "tvshows" },
        { id: "m1", name: "Filmes", collectionType: "movies" },
      ],
    });
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual(["GET /System/Info", "GET /Library/VirtualFolders"]);
    expect(requests[0]!.headers.authorization).toBe('MediaBrowser Token="abc"');
  });

  it("mantém o caminho base da URL (Jellyfin atrás de proxy)", async () => {
    requests = [];
    status = 200;
    bodies = { "/jf/System/Info": info, "/jf/Library/VirtualFolders": [] };
    expect(await testConnection({ url: `${url}/jf/`, apiKey: "abc" })).toMatchObject({ ok: true, libraries: [] });
  });

  it("API key recusada, sem resposta e URL inválida viram mensagem", async () => {
    bodies = {};
    status = 401;
    expect(await testConnection({ url, apiKey: "errada" })).toEqual({
      ok: false,
      error: "O Jellyfin recusou a API key (HTTP 401)",
    });
    status = 500;
    expect(await testConnection({ url, apiKey: "x" })).toEqual({ ok: false, error: "O Jellyfin respondeu HTTP 500" });
    expect(await testConnection({ url: "http://127.0.0.1:1", apiKey: "x", timeoutMs: 1000 })).toEqual({
      ok: false,
      error: "Sem resposta de http://127.0.0.1:1",
    });
    expect(await testConnection({ url: "jellyfin:8096", apiKey: "x" })).toEqual({ ok: false, error: "URL inválida" });
    expect(await testConnection({ url, apiKey: "" })).toEqual({ ok: false, error: "Informe a API key" });
  });

  it("resposta que não é do Jellyfin vira erro", async () => {
    status = 200;
    bodies = { "/System/Info": { ola: 1 } };
    expect(await testConnection({ url, apiKey: "x" })).toEqual({
      ok: false,
      error: "A resposta não parece ser de um Jellyfin",
    });
  });
});

describe("refreshAfterDownload", () => {
  const base: JellyfinSettings = {
    enabled: true,
    url: "",
    apiKey: "k",
    refreshMode: "library",
    libraryIds: { anime: "a1", movie: "m1" },
  };
  const run = async (s: Partial<JellyfinSettings>, type: "anime" | "series" | "movie") => {
    requests = [];
    status = 204;
    bodies = {};
    const r = await refreshAfterDownload({ ...base, url, ...s }, type, { log: quiet });
    return { r, sent: requests.map((q) => `${q.method} ${q.url}`) };
  };

  it("modo biblioteca: refresh recursivo só da biblioteca do tipo", async () => {
    const { r, sent } = await run({}, "movie");
    expect(r).toEqual({ ok: true });
    expect(sent).toEqual([
      "POST /Items/m1/Refresh?Recursive=true&MetadataRefreshMode=Default&ImageRefreshMode=Default&ReplaceAllMetadata=false&ReplaceAllImages=false",
    ]);
    expect(requests[0]!.headers.authorization).toBe('MediaBrowser Token="k"');
  });

  it("modo biblioteca sem biblioteca para o tipo cai no refresh geral", async () => {
    expect((await run({}, "series")).sent).toEqual(["POST /Library/Refresh"]);
  });

  it("modo geral faz POST /Library/Refresh", async () => {
    expect((await run({ refreshMode: "all" }, "anime")).sent).toEqual(["POST /Library/Refresh"]);
  });

  it("integração desativada não faz request", async () => {
    const { r, sent } = await run({ enabled: false }, "anime");
    expect(r).toEqual({ ok: false, skipped: true, error: "integração com o Jellyfin desativada" });
    expect(sent).toEqual([]);
  });

  it("refresh da biblioteca que falha vira resultado", async () => {
    requests = [];
    status = 404;
    expect(await refreshAfterDownload({ ...base, url }, "anime", { log: quiet })).toEqual({
      ok: false,
      skipped: false,
      error: "refresh do Jellyfin falhou (HTTP 404)",
    });
  });
});

describe("listItems", () => {
  it("lista filmes e séries com a pasta do título, nota e capa", async () => {
    requests = [];
    status = 200;
    bodies = {
      "/Items": {
        Items: [
          {
            Id: "m1",
            Type: "Movie",
            Name: "Batman Ninja",
            Path: "/media/movie/Batman Ninja (2018)/Batman Ninja (2018).mp4",
            ProductionYear: 2018,
            CommunityRating: 5.834,
            Overview: "Batman no Japão feudal.",
            Genres: ["Animação"],
            ImageTags: { Primary: "t1" },
          },
          { Id: "s1", Type: "Series", Name: "Ruptura", Path: "D:\\Series\\Ruptura", Overview: " ", ImageTags: {} },
          { Id: "x", Type: "BoxSet", Name: "Coleção" },
        ],
      },
    };
    expect(await listItems({ url, apiKey: "abc" })).toEqual([
      {
        id: "m1",
        type: "Movie",
        name: "Batman Ninja",
        folder: "Batman Ninja (2018)",
        year: 2018,
        rating: 5.8,
        overview: "Batman no Japão feudal.",
        genres: ["Animação"],
        imageTag: "t1",
      },
      { id: "s1", type: "Series", name: "Ruptura", folder: "Ruptura" },
    ]);
    const u = new URL(requests[0]!.url!, url);
    expect(u.pathname).toBe("/Items");
    expect(u.searchParams.get("Recursive")).toBe("true");
    expect(u.searchParams.get("IncludeItemTypes")).toBe("Movie,Series");
    expect(u.searchParams.get("Fields")).toBe("Overview,Path,Genres");
    expect(requests[0]!.headers.authorization).toBe('MediaBrowser Token="abc"');
  });

  it("HTTP de erro e resposta estranha lançam erro", async () => {
    status = 401;
    bodies = {};
    await expect(listItems({ url, apiKey: "x" })).rejects.toThrow("HTTP 401");
    status = 200;
    bodies = { "/Items": { ola: 1 } };
    await expect(listItems({ url, apiKey: "x" })).rejects.toThrow("resposta inesperada");
  });
});

describe("fetchPrimaryImage", () => {
  it("pede a capa reduzida, com a tag", async () => {
    requests = [];
    status = 200;
    bodies = {};
    const res = await fetchPrimaryImage({ url, apiKey: "abc" }, "m1", "t1");
    expect(res.status).toBe(200);
    expect(requests[0]!.url).toBe("/Items/m1/Images/Primary?fillHeight=600&quality=90&tag=t1");
  });
});
