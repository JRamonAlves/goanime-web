import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { defaultSettings, SettingsError, SettingsStore } from "../src/settings/index.ts";

const quiet = () => undefined;

const env = {
  LIB_ANIME: "/m/anime",
  LIB_SERIES: "/m/series",
  LIB_MOVIE: "/m/movie",
  MIN_FREE_GB: "20",
  BRIDGE_TIMEOUT_S: "90",
  DOWNLOAD_IDLE_S: "600",
  JELLYFIN_URL: "http://jellyfin:8096",
  JELLYFIN_API_KEY: "0123456789abcdef",
};

let file = "";
beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), "gaw-settings-")), "data", "settings.json");
});

async function open(e: Record<string, string> = env) {
  const store = new SettingsStore(file, defaultSettings(loadConfig(e)), quiet);
  await store.load();
  return store;
}

describe("SettingsStore", () => {
  it("sem settings.json usa as variáveis de ambiente", async () => {
    const s = await open();
    expect(s.get()).toEqual({
      jellyfin: {
        enabled: true,
        url: "http://jellyfin:8096",
        apiKey: "0123456789abcdef",
        refreshMode: "all",
        libraryIds: {},
      },
      folders: { anime: "/m/anime", series: "/m/series", movie: "/m/movie" },
      minFreeGb: 20,
      bridgeTimeoutS: 90,
      downloadIdleS: 600,
    });
    // Sem API key no ambiente, a integração começa desligada.
    expect((await open({ ...env, JELLYFIN_API_KEY: "" })).get().jellyfin.enabled).toBe(false);
    expect((await open({ ...env, JELLYFIN_URL: " http://jellyfin:8096 " })).get().jellyfin.url).toBe("http://jellyfin:8096");
  });

  it("a view mascara a API key", async () => {
    const s = await open();
    expect(s.view().jellyfin).toEqual({
      enabled: true,
      url: "http://jellyfin:8096",
      apiKey: "••••cdef",
      apiKeySet: true,
      refreshMode: "all",
      libraryIds: {},
    });
    expect(JSON.stringify(s.view())).not.toContain("0123456789abcdef");
    await s.update({ jellyfin: { apiKey: "abc" } });
    expect(s.view().jellyfin).toMatchObject({ apiKey: "••••", apiKeySet: true });
    await s.update({ jellyfin: { enabled: false, apiKey: "" } });
    expect(s.view().jellyfin).toMatchObject({ apiKey: "", apiKeySet: false });
  });

  it("grava em settings.json e volta igual; o que não foi salvo segue o ambiente", async () => {
    const s = await open();
    const after = await s.update({
      jellyfin: { refreshMode: "library", libraryIds: { anime: "a1", movie: "m1" } },
      folders: { anime: "/outro/anime" },
      minFreeGb: 5.5,
    });
    expect(after.folders).toEqual({ anime: "/outro/anime", series: "/m/series", movie: "/m/movie" });
    expect(JSON.parse(readFileSync(file, "utf8"))).not.toHaveProperty("bridgeTimeoutS");

    const reopened = await open({ ...env, LIB_SERIES: "/novo/series", BRIDGE_TIMEOUT_S: "30" });
    expect(reopened.get()).toMatchObject({
      jellyfin: { refreshMode: "library", libraryIds: { anime: "a1", movie: "m1" }, apiKey: "0123456789abcdef" },
      folders: { anime: "/outro/anime", series: "/novo/series", movie: "/m/movie" },
      minFreeGb: 5.5,
      bridgeTimeoutS: 30,
    });
  });

  it("libraryIds substitui o mapa inteiro", async () => {
    const s = await open();
    await s.update({ jellyfin: { libraryIds: { anime: "a1", movie: "m1" } } });
    expect((await s.update({ jellyfin: { libraryIds: { series: "s1" } } })).jellyfin.libraryIds).toEqual({ series: "s1" });
  });

  it("trocar a URL com chave salva exige a chave de novo", async () => {
    const s = await open();
    await expect(s.update({ jellyfin: { url: "http://outro:8096" } })).rejects.toThrow(
      new SettingsError("Ao trocar a URL do Jellyfin, informe a API key de novo"),
    );
    expect(s.get().jellyfin.url).toBe("http://jellyfin:8096");
    await s.update({ jellyfin: { url: "http://outro:8096", apiKey: "nova" } });
    expect(s.get().jellyfin).toMatchObject({ url: "http://outro:8096", apiKey: "nova" });
    // Mesma URL, ou sem chave salva: tudo bem.
    await s.update({ jellyfin: { url: "http://outro:8096" } });
    await s.update({ jellyfin: { enabled: false, apiKey: "" } });
    await s.update({ jellyfin: { url: "http://terceiro:8096" } });
  });

  it("valida a entrada e não grava nada quando ela é inválida", async () => {
    const s = await open();
    const bad: [unknown, string][] = [
      [{ folders: { anime: "relativa/anime" } }, "As pastas precisam ser caminhos absolutos (ex.: /media/anime)"],
      [{ folders: { anime: "/m/series" } }, "As pastas de anime, séries e filmes precisam ser diferentes"],
      [{ jellyfin: { url: "jellyfin:8096", apiKey: "x" } }, "URL do Jellyfin inválida (ex.: http://jellyfin:8096)"],
      [{ jellyfin: { url: "", apiKey: "" } }, "Informe a URL do Jellyfin ou desative a integração"],
      [{ jellyfin: { apiKey: "" } }, "Informe a API key do Jellyfin ou desative a integração"],
      [{ jellyfin: { refreshMode: "uma" } }, "Modo de refresh inválido"],
      [{ minFreeGb: -1 }, "Espaço livre mínimo inválido"],
      [{ bridgeTimeoutS: 1 }, "Tempo limite das fontes inválido (5 a 3600 s)"],
      [{ downloadIdleS: 10 }, "Tempo sem progresso inválido (30 a 86400 s)"],
      [{ outra: 1 }, "Campo desconhecido: outra"],
    ];
    for (const [patch, msg] of bad) {
      await expect(s.update(patch as never), JSON.stringify(patch)).rejects.toThrow(new SettingsError(msg));
    }
    expect(() => readFileSync(file)).toThrow();
    expect(s.get().minFreeGb).toBe(20);
  });

  it("settings.json inválido é ignorado (vale o ambiente)", async () => {
    const s = await open();
    await s.update({ minFreeGb: 1 });
    writeFileSync(file, "{ nada");
    expect((await open()).get().minFreeGb).toBe(20);
    writeFileSync(file, JSON.stringify({ minFreeGb: "muito" }));
    expect((await open()).get().minFreeGb).toBe(20);
  });

  it("avisa quem depende das configurações", async () => {
    const s = await open();
    const seen: number[] = [];
    s.onChange((v) => seen.push(v.minFreeGb));
    await s.update({ minFreeGb: 3 });
    expect(seen).toEqual([3]);
  });
});
