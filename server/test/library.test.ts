import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  cleanTitle,
  diskSpace,
  episodePath,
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
