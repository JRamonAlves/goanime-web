import { describe, expect, it } from "vitest";
import type { Job, LibraryItem, Title } from "@goanime-web/shared";
import {
  availableYears,
  defaultMediaType,
  deletedSummary,
  emptiedFolders,
  episodeKey,
  episodeRefs,
  toggleAll,
  describeError,
  etaSeconds,
  formatEta,
  formatRating,
  formatSpeed,
  groupJobs,
  imageAt,
  libraryMatch,
  needsPolling,
  nextMetaPoll,
  markRange,
  spanBetween,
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

describe("velocidade e tempo restante", () => {
  it("formata a velocidade em unidades por segundo", () => {
    expect(formatSpeed(2.5 * 1024 * 1024)).toBe("2,5 MB/s");
    expect(formatSpeed(800 * 1024)).toBe("800 KB/s");
    // Sem "1.017 KB/s": acima de 999 já passa para a unidade seguinte.
    expect(formatSpeed(1017 * 1024)).toBe("1 MB/s");
    expect(formatSpeed(undefined)).toBe("");
    expect(formatSpeed(0)).toBe("");
  });

  it("tempo restante do episódio pelos bytes que faltam e a velocidade", () => {
    expect(etaSeconds({ bytes: 100, totalBytes: 1100, speedBps: 10 })).toBe(100);
    expect(etaSeconds({ bytes: 100, speedBps: 10 })).toBeUndefined();
    expect(etaSeconds({ bytes: 100, totalBytes: 1100 })).toBeUndefined();
  });

  it("estima o total pela porcentagem quando a fonte não diz o tamanho (HLS)", () => {
    // 100 bytes são 10%: faltam 900 a 10 B/s.
    expect(etaSeconds({ bytes: 100, pct: 10, speedBps: 10 })).toBe(90);
    expect(etaSeconds({ bytes: 100, pct: 0, speedBps: 10 })).toBeUndefined();
  });

  it("formata o tempo restante em português", () => {
    expect(formatEta(30)).toBe("menos de 1 min");
    expect(formatEta(5 * 60 + 20)).toBe("6 min");
    expect(formatEta(65 * 60)).toBe("1 h 5 min");
    expect(formatEta(undefined)).toBe("");
  });
});

const job = (id: string, showName: string, over: Partial<Job> = {}): Job => ({
  id,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  title: { name: showName, source: "Animefire.io", imageUrl: `img-${id}` },
  mediaType: "anime",
  showName,
  season: 1,
  items: [],
  status: "done",
  ...over,
});

describe("groupJobs", () => {
  it("junta jobs do mesmo título e destino, na ordem em que chegaram", () => {
    const jobs = [
      job("c", "Frieren", { season: 2 }),
      job("b", "Naruto"),
      job("a", "Frieren [PT-BR]"),
      job("d", "Frieren", { mediaType: "series" }),
    ];
    const groups = groupJobs(jobs);
    expect(groups.map((g) => [g.showName, g.jobs.map((j) => j.id)])).toEqual([
      ["Frieren", ["c", "a"]],
      ["Naruto", ["b"]],
      ["Frieren", ["d"]],
    ]);
    expect(groups[0]!.imageUrl).toBe("img-c");
  });

  it("paused conta como pendente e entra em Ativos", () => {
    const jobs = [job("p", "X", { status: "paused", paused: true }), job("d", "Y")];
    expect(filterJobs(jobs, "active").map((j) => j.id)).toEqual(["p"]);
  });
});

describe("markRange e spanBetween", () => {
  const eps = ["1", "2", "3", "4", "5", "Especial", "6"];
  it("marca os episódios da faixa, menos os já baixados e os sem número", () => {
    expect(markRange(eps, "2-4, 6", new Set(["3"]))).toEqual(["2", "4", "6"]);
    expect(markRange(eps, "5-", new Set())).toEqual(["5", "6"]);
    expect(markRange(eps, "x", new Set())).toBeNull();
  });

  it("shift+clique: todos os episódios entre dois, em qualquer ordem", () => {
    expect(spanBetween(eps, "5", "2")).toEqual(["2", "3", "4", "5"]);
    expect(spanBetween(eps, "4", "6")).toEqual(["4", "5", "6"]);
    expect(spanBetween(eps, "9", "2")).toEqual(["2"]);
  });
});

describe("describeError", () => {
  it("explica o que aconteceu e o que fazer", () => {
    expect(describeError(new Error("Sem conexão com o servidor"))).toEqual({
      title: "Sem conexão com o GoAnime Web",
      hint: "Confira se o container está rodando e recarregue a página.",
    });
    expect(describeError("Título expirado ou desconhecido. Faça a busca de novo.").hint).toBe(
      "A busca guarda os títulos por 1 hora. Busque de novo e abra o título outra vez.",
    );
    expect(describeError("A fonte demorou demais para responder").hint).toMatch(/outra fonte/);
    expect(describeError("Pouco espaço em disco: 1,0 GB livres, o mínimo é 20,0 GB").hint).toMatch(/Configurações/);
    expect(describeError("A fonte falhou: search failed: HTTP 503").title).toBe("A fonte falhou");
  });

  it("mensagem desconhecida vira o título, sem dica", () => {
    expect(describeError("algo estranho")).toEqual({ title: "algo estranho" });
  });
});

describe("libraryMatch", () => {
  const lib: LibraryItem[] = [
    { type: "anime", name: "Frieren e a Jornada para o Além", seasons: [], sizeBytes: 1, updatedAt: "" },
    { type: "movie", name: "Divertida Mente (2015)", seasons: [], sizeBytes: 1, updatedAt: "" },
    { type: "series", name: "Breaking Bad", seasons: [], sizeBytes: 1, updatedAt: "" },
  ];
  it("acha o título da busca na biblioteca pelo nome limpo", () => {
    expect(libraryMatch(t("[PT-BR] Frieren e a Jornada para o Além", "A", "ptbr"), lib)?.name).toBe(
      "Frieren e a Jornada para o Além",
    );
    expect(libraryMatch(t("Divertida Mente", "StartFlix", "ptbr", "catalog"), lib)?.type).toBe("movie");
    expect(libraryMatch(t("Breaking Bad", "StartFlix", "ptbr", "catalog"), lib)?.type).toBe("series");
    // Anime não casa com série de mesmo nome.
    expect(libraryMatch(t("Breaking Bad", "X", "ptbr", "anime"), lib)).toBeUndefined();
    expect(libraryMatch(t("Naruto", "X", "ptbr"), lib)).toBeUndefined();
  });
});

describe("filterTitles com metadados", () => {
  const meta = { "Naruto": { year: 2002, rating: 8 }, "[PT-BR] Frieren e a Jornada para o Além": { year: 2023, rating: 9.1 } };
  it("filtra por ano e ordena por nota ou ano", () => {
    expect(names(filterTitles(titles, { ...emptyFilters, year: 2002 }, meta))).toEqual(["Naruto"]);
    expect(names(filterTitles(titles, { ...emptyFilters, sort: "rating" }, meta)).slice(0, 2)).toEqual([
      "[PT-BR] Frieren e a Jornada para o Além",
      "Naruto",
    ]);
    expect(names(filterTitles(titles, { ...emptyFilters, sort: "year" }, meta))[0]).toBe(
      "[PT-BR] Frieren e a Jornada para o Além",
    );
  });

  it("anos disponíveis vêm dos metadados, do mais novo ao mais antigo", () => {
    expect(availableYears(titles, meta)).toEqual([2023, 2002]);
  });
});

describe("imageAt", () => {
  it("pede ao TMDB uma largura menor em vez do original", () => {
    expect(imageAt("https://image.tmdb.org/t/p/original/abc.jpg", 342)).toBe("https://image.tmdb.org/t/p/w342/abc.jpg");
    expect(imageAt("https://image.tmdb.org/t/p/w1280/abc.jpg", 780)).toBe("https://image.tmdb.org/t/p/w780/abc.jpg");
  });
  it("deixa outros endereços como estão", () => {
    expect(imageAt("https://s4.anilist.co/file/x/large/1.jpg", 342)).toBe("https://s4.anilist.co/file/x/large/1.jpg");
    expect(imageAt(undefined, 342)).toBeUndefined();
  });
});

describe("formatRating", () => {
  it("mostra a nota com uma casa e vírgula", () => {
    expect(formatRating(9)).toBe("9,0");
    expect(formatRating(8.66)).toBe("8,7");
  });
});

describe("libraryMatch com ano no nome", () => {
  it("acha a pasta de anime cujo nome já termina com um ano", () => {
    const lib: LibraryItem[] = [
      { type: "anime", name: "Steins;Gate 0 (2018)", seasons: [], sizeBytes: 1, updatedAt: "" },
    ];
    expect(libraryMatch(t("Steins;Gate 0 (2018)", "A", "ptbr"), lib)?.name).toBe("Steins;Gate 0 (2018)");
  });
});

describe("needsPolling", () => {
  it("segue atualizando enquanto um episódio de job pausado ainda está rodando", () => {
    const running = { status: "paused", items: [{ episode: "1", status: "running", attempts: 1 }] } as unknown as Job;
    const parked = { status: "paused", items: [{ episode: "1", status: "queued", attempts: 0 }] } as unknown as Job;
    expect(needsPolling(running)).toBe(true);
    expect(needsPolling(parked)).toBe(false);
    expect(needsPolling({ status: "queued", items: [] } as unknown as Job)).toBe(true);
  });
});

describe("nextMetaPoll", () => {
  const ids = Array.from({ length: 300 }, (_, i) => `t${i}`);
  const answered = (n: number) => Object.fromEntries(ids.slice(0, n).map((id) => [id, null]));

  it("continua pedindo enquanto cada minuto traz títulos novos, mesmo numa busca enorme", () => {
    let poll;
    // 25 títulos por minuto = uma volta com novidade a cada três.
    for (let round = 1; round <= 36; round++) {
      const n = Math.min(300, Math.ceil(round / 3) * 25);
      const r = nextMetaPoll(poll, "k", ids, answered(n), round);
      poll = r.poll;
      expect(r.delay).toBe(n < 300 ? 20_000 : false);
    }
  });

  it("desiste depois de 2 min sem nenhum título novo", () => {
    let poll;
    const delays = [];
    for (let round = 1; round <= 8; round++) {
      const r = nextMetaPoll(poll, "k", ids, answered(10), round);
      poll = r.poll;
      delays.push(r.delay);
    }
    expect(delays.slice(0, 6)).toEqual(Array(6).fill(20_000));
    expect(delays[6]).toBe(false);
  });

  it("chamado de novo sem resposta nova não conta como volta parada", () => {
    let r = nextMetaPoll(undefined, "k", ids, answered(10), 1);
    for (let i = 0; i < 10; i++) r = nextMetaPoll(r.poll, "k", ids, answered(10), 1);
    expect(r.delay).toBe(20_000);
  });

  it("outra lista de ids recomeça a contagem", () => {
    let r = nextMetaPoll(undefined, "a", ids, answered(10), 1);
    for (let n = 2; n <= 7; n++) r = nextMetaPoll(r.poll, "a", ids, answered(10), n);
    expect(r.delay).toBe(false);
    expect(nextMetaPoll(r.poll, "b", ids, answered(10), 1).delay).toBe(20_000);
  });
});

describe("exclusão na Biblioteca", () => {
  it("episodeRefs desfaz episodeKey, inclusive especial", () => {
    expect(episodeRefs([episodeKey(1, "12"), episodeKey(0, "1.5")])).toEqual([
      { season: 1, episode: "12" },
      { season: 0, episode: "1.5" },
    ]);
  });

  it("toggleAll marca o que falta e desmarca quando já estava tudo marcado", () => {
    const some = toggleAll(new Set(["1/1"]), ["1/1", "1/2"]);
    expect([...some].sort()).toEqual(["1/1", "1/2"]);
    expect([...toggleAll(new Set([...some, "2/1"]), ["1/1", "1/2"])]).toEqual(["2/1"]);
    expect([...toggleAll(new Set(["2/1"]), [])]).toEqual(["2/1"]);
  });

  it("emptiedFolders: temporada sem episódio e título sem episódio", () => {
    const item: LibraryItem = {
      type: "anime",
      name: "Frieren",
      sizeBytes: 0,
      updatedAt: "",
      seasons: [
        { number: 0, episodes: ["1.5"] },
        { number: 1, episodes: ["1", "2"] },
      ],
    };
    expect(emptiedFolders(item, ["1/1"])).toEqual({ title: false, seasons: [] });
    expect(emptiedFolders(item, ["0/1.5", "1/1"])).toEqual({ title: false, seasons: [0] });
    expect(emptiedFolders(item, ["0/1.5", "1/1", "1/2"])).toEqual({ title: true, seasons: [] });
  });

  it("deletedSummary", () => {
    expect(deletedSummary("Frieren", { deletedFiles: 1, freedBytes: 512, removedTitle: false })).toBe(
      "1 episódio apagado de Frieren · 512 B liberados",
    );
    expect(deletedSummary("Frieren", { deletedFiles: 3, freedBytes: 2048, removedTitle: false })).toBe(
      "3 episódios apagados de Frieren · 2 KB liberados",
    );
    expect(deletedSummary("Frieren", { deletedFiles: 28, freedBytes: 2048, removedTitle: true })).toBe(
      "Frieren saiu da biblioteca · 2 KB liberados",
    );
  });
});
