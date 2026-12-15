import { describe, expect, it } from "vitest";
import type { Job, LibraryItem, Title } from "@goanime-web/shared";
import {
  defaultMediaType,
  titleAudios,
  downloadedEpisodes,
  emptyFilters,
  episodeNum,
  filterJobs,
  filterTitles,
  formatBytes,
  jobProgress,
  movieDownloaded,
  parseRange,
  sourceCounts,
  titleBadges,
} from "./logic.ts";

const t = (name: string, source: string, language: Title["language"], kind: Title["kind"] = "anime"): Title => ({
  id: name,
  name,
  source,
  imageUrl: "",
  kind,
  language,
});

const titles = [
  t("[PT-BR] Frieren e a Jornada para o Além", "Animefire.io", "ptbr"),
  t("Naruto", "AnimesFHD", "ptbr"),
  t("Frieren: Beyond Journey's End", "AllAnime", "en"),
  t("Breaking Bad", "StartFlix", "ptbr", "catalog"),
  t("Ação Total (Dublado)", "Animefire.io", "ptbr"),
];
const names = (list: Title[]) => list.map((x) => x.name);

describe("filterTitles", () => {
  it("sem filtros mantém a ordem (relevância)", () => {
    expect(filterTitles(titles, emptyFilters)).toEqual(titles);
  });
  it("texto ignora maiúsculas e acentos e exige todas as palavras", () => {
    expect(names(filterTitles(titles, { ...emptyFilters, text: "frieren jornada" }))).toEqual([titles[0]!.name]);
    expect(names(filterTitles(titles, { ...emptyFilters, text: "acao" }))).toEqual(["Ação Total (Dublado)"]);
  });
  it("fonte com multi-seleção", () => {
    const r = filterTitles(titles, { ...emptyFilters, sources: ["AnimesFHD", "StartFlix"] });
    expect(names(r)).toEqual(["Naruto", "Breaking Bad"]);
  });
  it("idioma e tipo", () => {
    expect(names(filterTitles(titles, { ...emptyFilters, language: "en" }))).toEqual(["Frieren: Beyond Journey's End"]);
    expect(names(filterTitles(titles, { ...emptyFilters, kind: "catalog" }))).toEqual(["Breaking Bad"]);
    expect(filterTitles(titles, { ...emptyFilters, language: "ptbr", kind: "anime" })).toHaveLength(3);
  });
  it("ordena por nome ignorando tags e acentos, sem mudar a lista original", () => {
    const r = filterTitles(titles, { ...emptyFilters, sort: "name" });
    expect(names(r)).toEqual([
      "Ação Total (Dublado)",
      "Breaking Bad",
      "[PT-BR] Frieren e a Jornada para o Além",
      "Frieren: Beyond Journey's End",
      "Naruto",
    ]);
    expect(titles[0]!.name).toMatch(/^\[PT-BR\]/);
  });
});

describe("sourceCounts e selos", () => {
  it("conta por fonte", () => {
    expect(sourceCounts(titles)).toEqual([
      { source: "AllAnime", count: 1 },
      { source: "Animefire.io", count: 2 },
      { source: "AnimesFHD", count: 1 },
      { source: "StartFlix", count: 1 },
    ]);
  });
  it("selos de idioma e áudio", () => {
    expect(titleBadges(titles[4]!)).toEqual(["PT-BR", "Dublado"]);
    expect(titleBadges(titles[2]!)).toEqual(["Inglês"]);
    expect(titleBadges(t("One Piece (Legendado)", "X", "unknown"))).toEqual(["Legendado"]);
  });
});

describe("defaultMediaType", () => {
  it("anime → Anime; catálogo com temporadas → Série; sem temporadas → Filme", () => {
    expect(defaultMediaType("anime", [{ number: 1, audios: [] }])).toBe("anime");
    expect(defaultMediaType("catalog", [{ number: 1, audios: [] }])).toBe("series");
    expect(defaultMediaType("catalog", [])).toBe("movie");
  });
});

describe("parseRange", () => {
  const pick = (s: string) => {
    const f = parseRange(s);
    if (!f) return f;
    return [1, 1.5, 2, 3, 5, 7, 8, 9, 12, 13, 100].filter(f);
  };
  it("intervalos, listas e abertos", () => {
    expect(pick("1-12")).toEqual([1, 1.5, 2, 3, 5, 7, 8, 9, 12]);
    expect(pick("3, 5, 7-9")).toEqual([3, 5, 7, 8, 9]);
    expect(pick("12-")).toEqual([12, 13, 100]);
    expect(pick("9-7")).toEqual([7, 8, 9]);
    expect(pick("1,5")).toEqual([1, 5]);
    expect(pick("1.5")).toEqual([1.5]);
  });
  it("vazio = sem filtro; inválido = null", () => {
    expect(parseRange("  ")).toBeUndefined();
    expect(parseRange("abc")).toBeNull();
    expect(parseRange("1-2-3")).toBeNull();
  });
  it("episodeNum", () => {
    expect(episodeNum("12")).toBe(12);
    expect(episodeNum("1,5")).toBe(1.5);
    expect(episodeNum("Especial")).toBeNaN();
  });
});

describe("já baixado", () => {
  const lib: LibraryItem[] = [
    {
      type: "anime",
      name: "Frieren",
      seasons: [
        { number: 0, episodes: ["1.5"] },
        { number: 1, episodes: ["1", "2"] },
        { number: 2, episodes: ["1"] },
      ],
      sizeBytes: 1,
      updatedAt: "",
    },
    { type: "series", name: "Frieren", seasons: [{ number: 1, episodes: ["3"] }], sizeBytes: 1, updatedAt: "" },
    { type: "movie", name: "Divertida Mente (2015)", seasons: [], sizeBytes: 1, updatedAt: "" },
  ];
  it("cruza tipo, nome sanitizado e temporada", () => {
    expect([...downloadedEpisodes(lib, "anime", "frieren [PT-BR]", 1)].sort()).toEqual(["1", "1.5", "2"]);
    expect([...downloadedEpisodes(lib, "anime", "Frieren", 2)].sort()).toEqual(["1", "1.5"]);
    expect([...downloadedEpisodes(lib, "series", "Frieren", 1)]).toEqual(["3"]);
    expect(downloadedEpisodes(lib, "anime", "Naruto", 1).size).toBe(0);
    expect(downloadedEpisodes(undefined, "anime", "Frieren", 1).size).toBe(0);
  });
  it("filme com e sem ano", () => {
    expect(movieDownloaded(lib, "Divertida Mente", 2015)).toBe(true);
    expect(movieDownloaded(lib, "Divertida Mente")).toBe(false);
  });
});

describe("jobs", () => {
  const job = (status: Job["status"], items: Partial<Job["items"][number]>[] = []): Job => ({
    id: status,
    createdAt: "",
    updatedAt: "",
    title: { name: "", source: "", imageUrl: "" },
    mediaType: "anime",
    showName: "X",
    season: 1,
    items: items.map((i) => ({ episode: "1", status: "queued", attempts: 0, ...i })),
    status,
  });
  const all = (["queued", "running", "done", "partial", "failed", "canceled"] as const).map((s) => job(s));
  it("filtro por status", () => {
    expect(filterJobs(all, "active").map((j) => j.id)).toEqual(["queued", "running"]);
    expect(filterJobs(all, "done").map((j) => j.id)).toEqual(["done"]);
    expect(filterJobs(all, "failed").map((j) => j.id)).toEqual(["partial", "failed", "canceled"]);
    expect(filterJobs(all, "all")).toHaveLength(6);
  });
  it("progresso soma concluídos e o parcial do atual sobre todos os itens", () => {
    const j = job("running", [{ status: "done" }, { status: "running", pct: 50 }, { status: "queued" }, { status: "canceled" }]);
    expect(jobProgress(j)).toBe(38);
    expect(jobProgress(job("queued"))).toBe(0);
  });
  it("formatBytes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(102 * 1024 ** 2)).toBe("102 MB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1,5 GB");
    expect(formatBytes(undefined)).toBe("—");
  });
});

describe("titleAudios", () => {
  it("filme de catálogo oferece Dublado e Legendado", () => {
    expect(titleAudios("catalog", [], undefined)).toEqual(["Dublado", "Legendado"]);
  });
  it("filme de anime não tem escolha de áudio", () => {
    expect(titleAudios("anime", [], undefined)).toEqual([]);
  });
  it("série usa os áudios da temporada na fonte", () => {
    const seasons = [{ number: 1, audios: ["Legendado"] }, { number: 2, audios: ["Dublado", "Legendado"] }];
    expect(titleAudios("catalog", seasons, 2)).toEqual(["Dublado", "Legendado"]);
    expect(titleAudios("catalog", seasons, 3)).toEqual([]);
  });
});
