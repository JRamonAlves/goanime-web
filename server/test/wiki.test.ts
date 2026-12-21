import { describe, expect, it } from "vitest";
import { entityYear, nameVariants, similarTitle, WikiService } from "../src/meta/wiki.ts";

const quiet = () => undefined;
const claim = (value: unknown) => [{ mainsnak: { datavalue: { value } } }];
const time = (y: number) => claim({ time: `+${y}-01-01T00:00:00Z` });

const film = (year: number, extra: Record<string, unknown> = {}) => ({
  claims: { P4947: claim("1"), P577: time(year) },
  ...extra,
});
const show = (year: number, tvmaze?: string) => ({
  claims: { P4983: claim("2"), P580: time(year), ...(tvmaze ? { P8600: claim(tvmaze) } : {}) },
  sitelinks: { ptwiki: { title: "Ruptura (série)" } },
});
const portrait = { source: "https://img/p.jpg?x=1", width: 200, height: 300 };
const logo = { source: "https://img/logo.png", width: 300, height: 100 };

/** fetch falso: responde por host/ação; conta os pedidos. */
function fake(routes: {
  search?: Record<string, string[]>;
  text?: Record<string, { title: string; id: string }[]>;
  entities?: Record<string, unknown>;
  summaries?: Record<string, unknown>;
  tvmaze?: Record<string, unknown>;
  fail?: boolean;
}) {
  const calls: string[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(u.toString());
    expect(new Headers(init?.headers).get("user-agent")).toContain("goanime-web");
    if (routes.fail) throw new Error("ECONNRESET");
    const p = u.searchParams;
    if (u.host === "www.wikidata.org" && p.get("action") === "wbsearchentities") {
      return Response.json({ search: (routes.search?.[p.get("search")!] ?? []).map((id) => ({ id })) });
    }
    if (u.host === "www.wikidata.org" && p.get("action") === "wbgetentities") {
      const ids = p.get("ids")!.split("|");
      return Response.json({ entities: Object.fromEntries(ids.map((id) => [id, routes.entities?.[id] ?? {}])) });
    }
    if (u.host === "pt.wikipedia.org" && u.pathname === "/w/api.php") {
      const pages = (routes.text?.[p.get("gsrsearch")!] ?? []).map((r, index) => ({
        index: index + 1,
        title: r.title,
        pageprops: { wikibase_item: r.id },
      }));
      return Response.json({ query: { pages } });
    }
    const sum = /^\/api\/rest_v1\/page\/summary\/(.+)$/.exec(u.pathname);
    if (sum) {
      const body = routes.summaries?.[`${u.host.split(".")[0]}:${decodeURIComponent(sum[1]!)}`];
      return body ? Response.json(body) : new Response("{}", { status: 404 });
    }
    const tv = /^\/shows\/(\d+)$/.exec(u.pathname);
    if (u.host === "api.tvmaze.com" && tv) return Response.json(routes.tvmaze?.[tv[1]!] ?? { image: null });
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

describe("ajudantes", () => {
  it("nameVariants: pasta, com dois-pontos e com algarismo", () => {
    expect(nameVariants("Wicked - Parte II")).toEqual(["Wicked - Parte II", "Wicked: Parte II", "Wicked: Parte 2"]);
    expect(nameVariants("Marty Supreme")).toEqual(["Marty Supreme"]);
  });

  it("similarTitle compara o começo do título com o nome", () => {
    expect(similarTitle("Wicked: For Good", "Wicked - Parte II")).toBe(true);
    expect(similarTitle("Wicked (filme)", "Wicked")).toBe(true);
    expect(similarTitle("Fracture", "Ruptura")).toBe(false);
    expect(similarTitle("The Dark Knight Rises", "Batman - Knightfall Part 1")).toBe(false);
  });

  it("entityYear: filme precisa do id de filme do TMDB e do ano da pasta (±1)", () => {
    expect(entityYear(film(2018), { kind: "movie", year: 2018 })).toEqual({ year: 2018 });
    expect(entityYear(film(2019), { kind: "movie", year: 2018 })).toEqual({ year: 2019 });
    expect(entityYear(film(2003), { kind: "movie", year: 2024 })).toBeUndefined();
    expect(entityYear(film(2003), { kind: "movie" })).toEqual({ year: 2003 });
    expect(entityYear({ claims: {} }, { kind: "movie" })).toBeUndefined();
    // Série com id de filme (acontece no Wikidata) não é filme.
    expect(entityYear({ claims: { ...show(2022).claims, P4947: claim("9") } }, { kind: "movie" })).toBeUndefined();
    expect(entityYear(show(2022), { kind: "show", year: 1990 })).toEqual({ year: 2022 });
    expect(entityYear(film(2022), { kind: "show" })).toBeUndefined();
  });
});

describe("WikiService", () => {
  it("acha pelo Wikidata, pula o que não é filme e usa o resumo e a capa em português", async () => {
    const f = fake({
      search: { Wicked: ["Q1", "Q2"] },
      entities: { Q1: { claims: {} }, Q2: film(2024, { sitelinks: { ptwiki: { title: "Wicked (filme)" } } }) },
      summaries: { "pt:Wicked_(filme)": { extract: "Wicked é um filme.", thumbnail: portrait } },
    });
    const w = new WikiService({ fetch: f.fetch, log: quiet });
    const out = await w.lookup([{ key: "k", kind: "movie", name: "Wicked" }]);
    expect(out.get("k")).toEqual({ lang: "pt", year: 2024, synopsis: "Wicked é um filme.", imageUrl: "https://img/p.jpg" });
    // Cache: a segunda vez não sai nada.
    const n = f.calls.length;
    await w.lookup([{ key: "k", kind: "movie", name: "Wicked" }]);
    expect(f.calls.length).toBe(n);
  });

  it("variantes do nome e, sem resultado, a busca da Wikipédia; capa em inglês quando a portuguesa é logotipo", async () => {
    const f = fake({
      text: { "Wicked - Parte II": [{ title: "Oscar 2025", id: "Q9" }, { title: "Wicked: For Good", id: "Q5" }] },
      entities: { Q5: film(2025, { sitelinks: { ptwiki: { title: "Wicked: For Good" }, enwiki: { title: "Wicked: For Good" } } }) },
      summaries: {
        "pt:Wicked:_For_Good": { extract: "Segunda parte.", thumbnail: logo },
        "en:Wicked:_For_Good": { extract: "Second part.", thumbnail: portrait },
      },
    });
    const out = await new WikiService({ fetch: f.fetch, log: quiet }).lookup([
      { key: "k", kind: "movie", name: "Wicked - Parte II", year: 2025 },
    ]);
    expect(out.get("k")).toEqual({ lang: "pt", year: 2025, synopsis: "Segunda parte.", imageUrl: "https://img/p.jpg" });
    const searched = f.calls.filter((c) => c.includes("wbsearchentities")).map((c) => new URL(c).searchParams.get("search"));
    expect(searched).toEqual(["Wicked - Parte II", "Wicked: Parte II", "Wicked: Parte 2"]);
    // "Oscar 2025" não parece com o nome: nem é consultado.
    expect(f.calls.find((c) => c.includes("wbgetentities"))).toContain("ids=Q5");
  });

  it("série sem capa vertical usa a do TVmaze; sem artigo em português, resumo em inglês", async () => {
    const f = fake({
      search: { Ruptura: ["Q7"] },
      entities: { Q7: { ...show(2022, "44933"), sitelinks: { enwiki: { title: "Severance (TV series)" } } } },
      summaries: { "en:Severance_(TV_series)": { extract: "Severance is a series.", thumbnail: logo } },
      tvmaze: { "44933": { image: { medium: "https://tvmaze/s.jpg" } } },
    });
    const out = await new WikiService({ fetch: f.fetch, log: quiet }).lookup([{ key: "k", kind: "show", name: "Ruptura" }]);
    expect(out.get("k")).toEqual({ lang: "en", year: 2022, synopsis: "Severance is a series.", imageUrl: "https://tvmaze/s.jpg" });
  });

  it("não achado = null; falha de rede fica sem resposta e não entra no cache", async () => {
    const empty = fake({});
    expect((await new WikiService({ fetch: empty.fetch, log: quiet }).lookup([{ key: "k", kind: "movie", name: "Nada" }])).get("k")).toBeNull();
    const down = fake({ fail: true });
    const w = new WikiService({ fetch: down.fetch, log: quiet });
    expect((await w.lookup([{ key: "k", kind: "movie", name: "Nada" }])).has("k")).toBe(false);
    const n = down.calls.length;
    await w.lookup([{ key: "k", kind: "movie", name: "Nada" }]);
    expect(down.calls.length).toBeGreaterThan(n);
  });

  it("procura poucos títulos por chamada; desligado, nada sai", async () => {
    const f = fake({});
    const w = new WikiService({ fetch: f.fetch, perCall: 2, log: quiet });
    const qs = ["A", "B", "C"].map((name) => ({ key: name, kind: "movie" as const, name }));
    expect([...(await w.lookup(qs)).keys()].sort()).toEqual(["A", "B"]);
    expect([...(await w.lookup(qs)).keys()].sort()).toEqual(["A", "B", "C"]);
    const off = fake({});
    expect((await new WikiService({ fetch: off.fetch, enabled: false }).lookup(qs)).get("A")).toBeNull();
    expect(off.calls).toEqual([]);
  });
});
