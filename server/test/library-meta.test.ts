import { describe, expect, it } from "vitest";
import type { JellyfinItem, JellyfinSettings } from "../src/jellyfin/index.ts";
import { LibraryMetaService, withoutYear, type LibraryQuery } from "../src/library/meta.ts";
import { MetaService } from "../src/meta/index.ts";
import { WikiService } from "../src/meta/wiki.ts";

const quiet = () => undefined;
const jf: JellyfinSettings = { enabled: true, url: "http://jf", apiKey: "k", refreshMode: "all", libraryIds: {} };

const items: JellyfinItem[] = [
  {
    id: "a".repeat(32),
    type: "Movie",
    name: "Batman: A Queda do Morcego - Parte 1",
    folder: "Batman - A Queda do Morcego – Parte 1",
    year: 2026,
    rating: 7.4,
    overview: "Bane chega a <i>Gotham</i>.<br>E quebra o Batman.",
    genres: ["Animação", "Ação"],
    imageTag: "abc123",
  },
  // Pasta com outro nome no Jellyfin: acha pelo nome + ano.
  { id: "b".repeat(32), type: "Movie", name: "Batman Ninja", folder: "outra", year: 2018 },
  { id: "c".repeat(32), type: "Series", name: "Ruptura", folder: "Ruptura", overview: "Funcionários separam as memórias." },
];

/** AniList falso: só conhece "Haikyuu!!". */
function anilist(searches: string[]) {
  return new MetaService({
    fetch: (async (_u: unknown, init?: RequestInit) => {
      const { variables } = JSON.parse(String(init?.body)) as { variables: Record<string, string> };
      const data: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(variables)) {
        searches.push(v);
        data[k.replace(/^[si]/, "m")] = {
          media:
            v === "Haikyuu!!"
              ? [{ seasonYear: 2014, averageScore: 84, description: "Vôlei.", coverImage: { large: "https://img/h.jpg" } }]
              : [],
        };
      }
      return Response.json({ data });
    }) as typeof fetch,
  });
}

const q = (type: LibraryQuery["type"], name: string): LibraryQuery => ({ key: `${type}/${name}`, type, name });

function setup(opts: { settings?: Partial<JellyfinSettings>; list?: () => Promise<JellyfinItem[]>; now?: () => number } = {}) {
  const searches: string[] = [];
  let calls = 0;
  const svc = new LibraryMetaService({
    jellyfin: () => ({ ...jf, ...opts.settings }),
    anilist: anilist(searches),
    listItems: async () => {
      calls++;
      return (opts.list ?? (async () => items))();
    },
    now: opts.now,
    log: quiet,
  });
  return { svc, searches, calls: () => calls };
}

describe("LibraryMetaService", () => {
  it("acha no Jellyfin pela pasta ou pelo nome + ano, com capa pelo servidor e sinopse sem HTML", async () => {
    const { svc, searches } = setup();
    const out = await svc.lookup([
      q("movie", "Batman - A Queda do Morcego – Parte 1"),
      q("movie", "Batman Ninja (2018)"),
      q("series", "Ruptura"),
      q("movie", "Wicked"),
    ]);
    expect(out.get("movie/Batman - A Queda do Morcego – Parte 1")).toEqual({
      source: "jellyfin",
      year: 2026,
      rating: 7.4,
      synopsis: "Bane chega a Gotham. E quebra o Batman.",
      genres: ["Animação", "Ação"],
      imageUrl: `/api/library/image/${"a".repeat(32)}?tag=abc123`,
    });
    expect(out.get("movie/Batman Ninja (2018)")).toEqual({ source: "jellyfin", year: 2018 });
    expect(out.get("series/Ruptura")).toMatchObject({ source: "jellyfin", synopsis: "Funcionários separam as memórias." });
    // Filme que o Jellyfin não tem: sem dados, e não vai para o AniList.
    expect(out.get("movie/Wicked")).toBeNull();
    expect(searches).toEqual([]);
  });

  it("anime que o Jellyfin não tem vai para o AniList; série do Jellyfin não vira filme", async () => {
    const { svc, searches } = setup();
    const out = await svc.lookup([q("anime", "Haikyuu!!"), q("movie", "Ruptura")]);
    expect(out.get("anime/Haikyuu!!")).toEqual({
      source: "anilist",
      lang: "en",
      year: 2014,
      rating: 8.4,
      synopsis: "Vôlei.",
      imageUrl: "https://img/h.jpg",
    });
    expect(out.get("movie/Ruptura")).toBeNull();
    expect(searches).toEqual(["Haikyuu!!"]);
  });

  it("sem o Jellyfin configurado: só anime, pelo AniList, sem o ano da pasta", async () => {
    const { svc, searches, calls } = setup({ settings: { apiKey: "" } });
    const out = await svc.lookup([q("anime", "Haikyuu!! (2014)"), q("movie", "Batman Ninja (2018)")]);
    expect(out.get("anime/Haikyuu!! (2014)")).toMatchObject({ source: "anilist" });
    expect(out.get("movie/Batman Ninja (2018)")).toBeNull();
    expect(searches).toEqual(["Haikyuu!!"]);
    expect(calls()).toBe(0);
  });

  it("Jellyfin fora do ar: filme fica sem resposta (o front pede de novo) e tenta outra vez depois", async () => {
    let t = 0;
    let fail = true;
    const { svc, calls } = setup({
      now: () => t,
      list: async () => {
        if (fail) throw new Error("ECONNREFUSED");
        return items;
      },
    });
    const first = await svc.lookup([q("movie", "Batman Ninja (2018)"), q("anime", "Haikyuu!!")]);
    expect(first.has("movie/Batman Ninja (2018)")).toBe(false);
    expect(first.get("anime/Haikyuu!!")).toMatchObject({ source: "anilist" });
    fail = false;
    await svc.lookup([q("movie", "Batman Ninja (2018)")]);
    expect(calls()).toBe(1); // ainda dentro do minuto de espera
    t = 61_000;
    expect((await svc.lookup([q("movie", "Batman Ninja (2018)")])).get("movie/Batman Ninja (2018)")).toMatchObject({
      year: 2018,
    });
    expect(calls()).toBe(2);
  });

  it("guarda a lista do Jellyfin e junta pedidos simultâneos", async () => {
    let t = 0;
    const { svc, calls } = setup({ now: () => t });
    await Promise.all([svc.lookup([q("series", "Ruptura")]), svc.lookup([q("series", "Ruptura")])]);
    await svc.lookup([q("series", "Ruptura")]);
    expect(calls()).toBe(1);
    t = 11 * 60_000;
    await svc.lookup([q("series", "Ruptura")]);
    expect(calls()).toBe(2);
  });

  it("withoutYear", () => {
    expect(withoutYear("Batman Ninja (2018)")).toBe("Batman Ninja");
    expect(withoutYear("Wicked - Parte II")).toBe("Wicked - Parte II");
    expect(withoutYear("(2018)")).toBe("(2018)");
  });
});

describe("LibraryMetaService com a Wikipédia", () => {
  it("filme e série que o Jellyfin não tem vão para a Wikipédia, com o ano da pasta", async () => {
    const asked: string[] = [];
    const wiki = new WikiService({ enabled: true });
    wiki.lookup = async (qs) => {
      asked.push(...qs.map((q) => `${q.kind}:${q.name}:${q.year ?? ""}`));
      return new Map(qs.map((q) => [q.key, q.name === "Wicked" ? { lang: "pt" as const, year: 2024, synopsis: "Oz." } : null]));
    };
    const svc = new LibraryMetaService({ jellyfin: () => jf, listItems: async () => items, wiki, log: quiet });
    const out = await svc.lookup([q("movie", "Wicked"), q("movie", "Marty Supreme (2025)"), q("series", "Ruptura")]);
    expect(out.get("movie/Wicked")).toEqual({ source: "wikipedia", year: 2024, synopsis: "Oz." });
    expect(out.get("movie/Marty Supreme (2025)")).toBeNull();
    expect(out.get("series/Ruptura")).toMatchObject({ source: "jellyfin" });
    expect(asked).toEqual(["movie:Wicked:", "movie:Marty Supreme:2025"]);
  });
});
