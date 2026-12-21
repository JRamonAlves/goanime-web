import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanTitle,
  deleteFromLibrary,
  diskSpace,
  episodePath,
  LibraryError,
  listLibrary,
  moviePath,
  NameError,
  parseEpisodeFile,
  safeName,
} from "../src/library/index.ts";

describe("cleanTitle (nome sugerido na UI)", () => {
  it.each([
    ["Frieren [PT-BR]", "Frieren"],
    ["[PT-BR] Frieren e a Jornada para o Além", "Frieren e a Jornada para o Além"],
    ["Naruto (Dublado)", "Naruto"],
    ["Naruto (Legendado) [English]", "Naruto"],
    ["One Piece (dub)", "One Piece"],
    ["Steins;Gate 0 (2018)", "Steins;Gate 0 (2018)"],
  ])("%s → %s", (input, want) => expect(cleanTitle(input)).toBe(want));
});

describe("safeName (pasta/arquivo)", () => {
  it.each([
    ["Frieren [PT-BR]", "Frieren"],
    ["Re:Zero", "Re - Zero"],
    ["Fate/stay night", "Fate stay night"],
    ['A*B?C"D<E>F|G\\H', "A B C D E F G H"],
    ["  Muitos    espaços  ", "Muitos espaços"],
    ["Termina com ponto...", "Termina com ponto"],
    ["...oculto", "oculto"],
    ["Frieren (Legendado)", "Frieren (Legendado)"],
    ["Mob: Psycho: 100", "Mob - Psycho - 100"],
  ])("%s → %s", (input, want) => expect(safeName(input)).toBe(want));
});

describe("caminhos Jellyfin", () => {
  it("S01E01", () => {
    expect(episodePath("/media/anime", "Frieren [PT-BR]", 1, "1")).toBe(
      "/media/anime/Frieren/Season 01/Frieren S01E01.mp4",
    );
  });
  it("S01E100 usa 3 dígitos", () => {
    expect(episodePath("/media/anime", "One Piece", 1, "100")).toBe(
      "/media/anime/One Piece/Season 01/One Piece S01E100.mp4",
    );
  });
  it("temporada ≥ 100 também usa 3 dígitos", () => {
    expect(episodePath("/media/series", "X", 100, "7")).toBe("/media/series/X/Season 100/X S100E07.mp4");
  });
  it("episódio 1.5 vira especial na Season 00", () => {
    expect(episodePath("/media/anime", "Frieren", 1, "1.5")).toBe(
      "/media/anime/Frieren/Season 00/Frieren S00E01 - 1.5.mp4",
    );
  });
  it("filme sem ano", () => {
    expect(moviePath("/media/movie", "Divertida Mente [PT-BR]")).toBe(
      "/media/movie/Divertida Mente/Divertida Mente.mp4",
    );
  });
  it("filme com ano", () => {
    expect(moviePath("/media/movie", "Divertida Mente", 2015)).toBe(
      "/media/movie/Divertida Mente (2015)/Divertida Mente (2015).mp4",
    );
  });
  it("nome vazio depois da sanitização é recusado", () => {
    expect(() => episodePath("/media/anime", "[PT-BR]", 1, "1")).toThrow(NameError);
    expect(() => episodePath("/media/anime", "Ok", 1, "abc")).toThrow(NameError);
  });
});

describe("parseEpisodeFile", () => {
  it.each([
    ["Frieren S01E05.mp4", { season: 1, episode: "5" }],
    ["Frieren S00E01 - 1.5.mp4", { season: 0, episode: "1.5" }],
    ["show.s02e10.mkv", { season: 2, episode: "10" }],
    ["capa.jpg", null],
  ])("%s", (file, want) => expect(parseEpisodeFile(file)).toEqual(want));
});

describe("listLibrary", () => {
  const root = mkdtempSync(join(tmpdir(), "gaw-lib-"));
  const touch = (rel: string, size = 10) => {
    const p = join(root, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, Buffer.alloc(size));
  };
  touch("anime/Frieren/Season 01/Frieren S01E02.mp4", 100);
  touch("anime/Frieren/Season 01/Frieren S01E01.mp4", 100);
  touch("anime/Frieren/Season 01/Frieren S01E10.mp4", 100);
  touch("anime/Frieren/Season 00/Frieren S00E01 - 1.5.mp4", 50);
  touch("anime/Frieren/Season 01/poster.jpg", 999);
  touch("anime/Vazio/Season 01/notas.txt");
  touch("anime/.goanime-tmp/x.mp4.part");
  touch("movie/Divertida Mente (2015)/Divertida Mente (2015).mp4", 300);

  it("lista anime com temporadas e episódios ordenados", async () => {
    const items = await listLibrary(join(root, "anime"), "anime");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: "anime",
      name: "Frieren",
      sizeBytes: 350,
      seasons: [
        { number: 0, episodes: ["1.5"] },
        { number: 1, episodes: ["1", "2", "10"] },
      ],
    });
  });

  it("lista filmes sem temporadas", async () => {
    const items = await listLibrary(join(root, "movie"), "movie");
    expect(items).toEqual([
      expect.objectContaining({ type: "movie", name: "Divertida Mente (2015)", seasons: [], sizeBytes: 300 }),
    ]);
  });

  it("pasta inexistente = lista vazia", async () => {
    expect(await listLibrary(join(root, "series"), "series")).toEqual([]);
  });

  it("espaço livre via statfs", async () => {
    const d = await diskSpace(root);
    expect(d.totalBytes).toBeGreaterThan(0);
    expect(d.freeBytes).toBeGreaterThan(0);
  });
});

describe("deleteFromLibrary", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "gaw-del-"));
    const touch = (rel: string, size = 10) => {
      const p = join(root, rel);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, Buffer.alloc(size));
    };
    const has = (rel: string) => existsSync(join(root, rel));
    touch("Frieren/Season 01/Frieren S01E01.mp4", 100);
    touch("Frieren/Season 01/Frieren S01E01.nfo");
    touch("Frieren/Season 01/Frieren S01E01-thumb.jpg");
    touch("Frieren/Season 01/Frieren S01E01.pt.srt");
    touch("Frieren/Season 01/Frieren S01E10.mp4", 100);
    touch("Frieren/Season 01/Frieren S01E02.mp4", 100);
    touch("Frieren/Season 00/Frieren S00E01 - 1.5.mp4", 50);
    touch("Frieren/Season 00/season.nfo");
    touch("Frieren/tvshow.nfo");
    return { root, has };
  };

  it("apaga o título inteiro, com o que tiver dentro", async () => {
    const { root, has } = setup();
    // 350 de vídeo + 5 arquivos de 10 (legenda, .nfo, miniatura, season.nfo, tvshow.nfo).
    expect(await deleteFromLibrary(root, "anime", "Frieren")).toEqual({
      deletedFiles: 4,
      freedBytes: 400,
      removedTitle: true,
    });
    expect(has("Frieren")).toBe(false);
    expect(await listLibrary(root, "anime")).toEqual([]);
  });

  it("apaga episódios com legenda, .nfo e miniatura, e deixa o resto", async () => {
    const { root, has } = setup();
    const r = await deleteFromLibrary(root, "anime", "Frieren", [{ season: 1, episode: "1" }]);
    expect(r).toEqual({ deletedFiles: 1, freedBytes: 130, removedTitle: false });
    expect(has("Frieren/Season 01/Frieren S01E01.mp4")).toBe(false);
    expect(has("Frieren/Season 01/Frieren S01E01.nfo")).toBe(false);
    expect(has("Frieren/Season 01/Frieren S01E01-thumb.jpg")).toBe(false);
    expect(has("Frieren/Season 01/Frieren S01E01.pt.srt")).toBe(false);
    expect(has("Frieren/Season 01/Frieren S01E10.mp4")).toBe(true);
    expect((await listLibrary(root, "anime"))[0]!.seasons).toEqual([
      { number: 0, episodes: ["1.5"] },
      { number: 1, episodes: ["2", "10"] },
    ]);
  });

  it("temporada sem vídeo some, com o que sobrou nela", async () => {
    const { root, has } = setup();
    const r = await deleteFromLibrary(root, "anime", "Frieren", [{ season: 0, episode: "1,5" }]);
    expect(r).toEqual({ deletedFiles: 1, freedBytes: 60, removedTitle: false });
    expect(has("Frieren/Season 00")).toBe(false);
    expect(has("Frieren/tvshow.nfo")).toBe(true);
  });

  it("não apaga outro vídeo que começa com o mesmo nome", async () => {
    const { root, has } = setup();
    writeFileSync(join(root, "Frieren/Season 01/Frieren S01E01-S01E04.mp4"), Buffer.alloc(100));
    const r = await deleteFromLibrary(root, "anime", "Frieren", [{ season: 1, episode: "1" }]);
    expect(r).toEqual({ deletedFiles: 1, freedBytes: 130, removedTitle: false });
    expect(has("Frieren/Season 01/Frieren S01E01.mp4")).toBe(false);
    expect(has("Frieren/Season 01/Frieren S01E01-S01E04.mp4")).toBe(true);
  });

  it("apagar todos os episódios apaga o título", async () => {
    const { root, has } = setup();
    const r = await deleteFromLibrary(root, "anime", "Frieren", [
      { season: 0, episode: "1.5" },
      { season: 1, episode: "1" },
      { season: 1, episode: "2" },
      { season: 1, episode: "10" },
    ]);
    expect(r.removedTitle).toBe(true);
    expect(has("Frieren")).toBe(false);
  });

  it("recusa nome fora da raiz, pasta escondida e link simbólico", async () => {
    const { root, has } = setup();
    const outside = mkdtempSync(join(tmpdir(), "gaw-fora-"));
    writeFileSync(join(outside, "x.mp4"), "x");
    symlinkSync(outside, join(root, "Link"));
    for (const name of ["..", "../x", "Frieren/Season 01", ".", ".goanime-tmp", "", "a\\b"]) {
      await expect(deleteFromLibrary(root, "anime", name)).rejects.toMatchObject({ kind: "invalid" });
    }
    await expect(deleteFromLibrary(root, "anime", "Link")).rejects.toMatchObject({ kind: "not-found" });
    expect(existsSync(join(outside, "x.mp4"))).toBe(true);
    expect(has("Frieren/Season 01/Frieren S01E02.mp4")).toBe(true);
  });

  it("título ou episódio que não está no disco", async () => {
    const { root } = setup();
    await expect(deleteFromLibrary(root, "anime", "Naruto")).rejects.toBeInstanceOf(LibraryError);
    await expect(deleteFromLibrary(root, "anime", "Frieren", [{ season: 2, episode: "1" }])).rejects.toMatchObject({
      kind: "not-found",
    });
  });

  it("filme só sai inteiro", async () => {
    const root = mkdtempSync(join(tmpdir(), "gaw-del-"));
    mkdirSync(join(root, "Divertida Mente (2015)"));
    writeFileSync(join(root, "Divertida Mente (2015)", "Divertida Mente (2015).mp4"), Buffer.alloc(300));
    await expect(
      deleteFromLibrary(root, "movie", "Divertida Mente (2015)", [{ season: 1, episode: "1" }]),
    ).rejects.toMatchObject({ kind: "invalid" });
    expect(await deleteFromLibrary(root, "movie", "Divertida Mente (2015)")).toEqual({
      deletedFiles: 1,
      freedBytes: 300,
      removedTitle: true,
    });
  });
});
