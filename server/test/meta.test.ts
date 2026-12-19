import { describe, expect, it } from "vitest";
import { MetaService, type MetaQuery } from "../src/meta/index.ts";

interface Call {
  query: string;
  variables: Record<string, unknown>;
}

/**
 * fetch falso do AniList: responde cada alias pelo nome buscado ou pelo id.
 * Como o real: `Media(...)` sem resultado derruba o lote inteiro (404 e tudo
 * null); `Page { media }` devolve lista vazia.
 */
function fakeAniList(media: Record<string, unknown>, opts: { status?: number; retryAfter?: number } = {}) {
  const calls: Call[] = [];
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Call;
    calls.push(body);
    if (opts.status && opts.status !== 200) {
      const headers: Record<string, string> = opts.retryAfter ? { "retry-after": String(opts.retryAfter) } : {};
      return new Response("{}", { status: opts.status, headers });
    }
    const paged = body.query.includes("Page(");
    const data: Record<string, unknown> = {};
    let missing = false;
    for (const [k, v] of Object.entries(body.variables)) {
      const alias = k.replace(/^[si]/, "m");
      const hit = media[String(v)];
      if (!hit) missing = true;
      data[alias] = paged ? { media: Array.isArray(hit) ? hit : hit ? [hit] : [] } : (hit ?? null);
    }
    if (missing && !paged) {
      for (const k of Object.keys(data)) data[k] = null;
      return Response.json({ errors: [{ message: "Not Found.", status: 404 }], data }, { status: 404 });
    }
    return Response.json({ data });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

const FRIEREN = {
  seasonYear: 2023,
  startDate: { year: 2023 },
  averageScore: 91,
  description: "A elfa Frieren<br>\nviaja.<br><br>\n(Source: Crunchyroll)",
  genres: ["Adventure", "Drama", "Fantasy"],
  episodes: 28,
  status: "FINISHED",
  format: "TV",
};

const q = (key: string, name: string, extra: Partial<MetaQuery> = {}): MetaQuery => ({ key, name, ...extra });

describe("MetaService", () => {
  it("lê ano, nota de 0 a 10, sinopse sem HTML, gêneros e situação", async () => {
    const { fetch } = fakeAniList({ Frieren: FRIEREN });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([q("a", "[PT-BR] Frieren (Dublado)")]);
    expect(out.get("a")).toEqual({
      year: 2023,
      rating: 9.1,
      synopsis: "A elfa Frieren viaja.",
      genres: ["Adventure", "Drama", "Fantasy"],
      episodes: 28,
      status: "Finalizado",
      format: "TV",
    });
  });

  it("não deixa sobrar pedaço de tag na sinopse", async () => {
    const { fetch } = fakeAniList({ Frieren: { ...FRIEREN, description: "A <scr<script>ipt>elfa</i> viaja &lt;b&gt;." } });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([q("a", "Frieren")]);
    expect(out.get("a")?.synopsis).toBe("A elfa viaja b.");
  });

  it("busca vários títulos numa requisição só e guarda em cache", async () => {
    const { fetch, calls } = fakeAniList({ Frieren: FRIEREN, Naruto: { ...FRIEREN, seasonYear: 2002, averageScore: 80 } });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([q("a", "Frieren"), q("b", "Naruto"), q("c", "Não existe")]);
    expect(calls).toHaveLength(1);
    expect(out.get("b")).toMatchObject({ year: 2002, rating: 8 });
    expect(out.get("c")).toBeNull();

    // Segunda vez: tudo do cache, inclusive o "não encontrado".
    const again = await meta.lookup([q("x", "frieren"), q("y", "Não existe")]);
    expect(calls).toHaveLength(1);
    expect(again.get("x")).toMatchObject({ year: 2023 });
    expect(again.get("y")).toBeNull();
  });

  it("busca pelo nome da fonte sem tags, mantendo dois-pontos e apóstrofo", async () => {
    const { fetch, calls } = fakeAniList({ "Frieren: Beyond Journey's End": FRIEREN, "Naruto Shippuden": FRIEREN });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([
      q("a", "[English] Frieren: Beyond Journey's End"),
      q("b", "Naruto Shippuden Dublado"),
      q("c", "[PT-BR] Sousou no Frieren – Todos os Episódios"),
    ]);
    expect(calls[0]!.variables).toEqual({
      s0: "Frieren: Beyond Journey's End",
      s1: "Naruto Shippuden",
      s2: "Sousou no Frieren",
    });
    expect(out.get("a")).toMatchObject({ year: 2023 });
  });

  it("entre vários candidatos, prefere o título igual e depois o mais popular", async () => {
    const mini = { ...FRIEREN, seasonYear: 2025, averageScore: 71, format: "ONA", popularity: 4878, title: { romaji: "Sousou no Frieren: ●● no Mahou Part 2" } };
    const main = { ...FRIEREN, popularity: 508854, title: { romaji: "Sousou no Frieren", english: "Frieren: Beyond Journey’s End" } };
    const s2 = { ...FRIEREN, seasonYear: 2026, popularity: 242976, title: { romaji: "Sousou no Frieren 2nd Season" } };
    const { fetch } = fakeAniList({ "Frieren: Beyond Journey's End": [mini, main], Frieren: [mini, s2, main] });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([q("a", "Frieren: Beyond Journey's End"), q("b", "Frieren")]);
    expect(out.get("a")).toMatchObject({ year: 2023, format: "TV" });
    // Sem título igual: o mais popular.
    expect(out.get("b")).toMatchObject({ year: 2023 });
  });

  it("pedidos simultâneos do mesmo título fazem uma consulta só", async () => {
    const { fetch, calls } = fakeAniList({ Frieren: FRIEREN });
    const meta = new MetaService({ fetch });
    const [a, b] = await Promise.all([meta.lookup([q("a", "Frieren")]), meta.lookup([q("b", "[PT-BR] Frieren")])]);
    expect(calls).toHaveLength(1);
    expect(a.get("a")?.year).toBe(2023);
    expect(b.get("b")?.year).toBe(2023);
  });

  it("alias que voltou null (erro do GraphQL) fica sem resposta e não vai para o cache", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls++;
      return Response.json({ data: { m0: null }, errors: [{ message: "Internal" }] });
    }) as typeof globalThis.fetch;
    const meta = new MetaService({ fetch, log: () => undefined });
    expect((await meta.lookup([q("a", "Frieren")])).has("a")).toBe(false);
    await meta.lookup([q("a", "Frieren")]);
    expect(calls).toBe(2);
  });

  it("usa o id do AniList quando a fonte informa", async () => {
    const { fetch, calls } = fakeAniList({ "154587": FRIEREN });
    const meta = new MetaService({ fetch });
    const out = await meta.lookup([q("a", "Sousou no Frieren", { anilistId: 154587 })]);
    expect(out.get("a")).toMatchObject({ year: 2023 });
    expect(calls[0]!.query).toContain("media(id: $i0");
  });

  it("falha do AniList deixa o título sem resposta e não grava no cache", async () => {
    const down = fakeAniList({}, { status: 500 });
    const meta = new MetaService({ fetch: down.fetch, log: () => undefined });
    expect((await meta.lookup([q("a", "Frieren")])).has("a")).toBe(false);
    await meta.lookup([q("a", "Frieren")]);
    expect(down.calls).toHaveLength(2);
  });

  it("respeita o limite do AniList: no máximo 25 títulos por minuto, o resto fica para depois", async () => {
    const names = Array.from({ length: 30 }, (_, i) => `Anime ${i}`);
    const { fetch, calls } = fakeAniList(Object.fromEntries(names.map((n) => [n, FRIEREN])));
    let now = 0;
    const meta = new MetaService({ fetch, now: () => now });
    const first = await meta.lookup(names.map((n, i) => q(String(i), n)));
    // Na ordem pedida: os primeiros vêm, os últimos ainda não foram consultados.
    expect(first.get("0")).toMatchObject({ year: 2023 });
    expect(first.get("24")).toMatchObject({ year: 2023 });
    expect(first.has("25")).toBe(false);
    expect(calls.flatMap((c) => Object.keys(c.variables))).toHaveLength(25);

    now += 30_000;
    expect((await meta.lookup([q("25", "Anime 25")])).has("25")).toBe(false);
    now += 31_000;
    expect((await meta.lookup([q("25", "Anime 25")])).get("25")).toMatchObject({ year: 2023 });
  });

  it("HTTP 429 pausa as consultas pelo tempo do retry-after", async () => {
    const limited = fakeAniList({}, { status: 429, retryAfter: 40 });
    let now = 0;
    const meta = new MetaService({ fetch: limited.fetch, now: () => now, log: () => undefined });
    expect((await meta.lookup([q("a", "Frieren")])).has("a")).toBe(false);
    now += 20_000;
    await meta.lookup([q("a", "Frieren")]);
    expect(limited.calls).toHaveLength(1);
    now += 21_000;
    await meta.lookup([q("a", "Frieren")]);
    expect(limited.calls).toHaveLength(2);
  });

  it("desligado não consulta nada", async () => {
    const { fetch, calls } = fakeAniList({ Frieren: FRIEREN });
    const meta = new MetaService({ fetch, enabled: false });
    expect((await meta.lookup([q("a", "Frieren")])).get("a")).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
