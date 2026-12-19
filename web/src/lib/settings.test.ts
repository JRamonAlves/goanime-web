import { describe, expect, it } from "vitest";
import type { SettingsView } from "@goanime-web/shared";
import { buildUpdate, formFromView, type SettingsForm } from "./settings.ts";

const view: SettingsView = {
  jellyfin: {
    enabled: true,
    url: "http://jellyfin:8096",
    apiKey: "••••cdef",
    apiKeySet: true,
    refreshMode: "all",
    libraryIds: { anime: "a1" },
  },
  folders: { anime: "/media/anime", series: "/media/series", movie: "/media/movie" },
  minFreeGb: 20,
  bridgeTimeoutS: 90,
  downloadIdleS: 600,
};

const edit = (f: (form: SettingsForm) => void) => {
  const form = formFromView(view);
  f(form);
  return buildUpdate(view, form);
};

describe("buildUpdate", () => {
  it("formulário sem mudança não manda nada", () => {
    expect(buildUpdate(view, formFromView(view))).toEqual({ ok: true, update: {} });
  });

  it("manda só os campos que mudaram", () => {
    expect(
      edit((f) => {
        f.folders.series = " /outro/series ";
        f.minFreeGb = "2,5";
        f.refreshMode = "library";
      }),
    ).toEqual({
      ok: true,
      update: { folders: { series: "/outro/series" }, minFreeGb: 2.5, jellyfin: { refreshMode: "library" } },
    });
  });

  it("API key: vazia mantém, digitada troca, remover manda vazio", () => {
    expect(edit((f) => (f.apiKey = "  "))).toEqual({ ok: true, update: {} });
    expect(edit((f) => (f.apiKey = " nova "))).toEqual({ ok: true, update: { jellyfin: { apiKey: "nova" } } });
    expect(edit((f) => (f.removeKey = true))).toEqual({ ok: true, update: { jellyfin: { apiKey: "" } } });
  });

  it("URL nova vai junto com a chave digitada", () => {
    expect(
      edit((f) => {
        f.url = "http://outro:8096/";
        f.apiKey = "k";
      }),
    ).toEqual({ ok: true, update: { jellyfin: { url: "http://outro:8096/", apiKey: "k" } } });
  });

  it("bibliotecas: manda o mapa inteiro, sem as vazias", () => {
    expect(edit((f) => (f.libraryIds = { anime: "a1", series: "", movie: "m1" }))).toEqual({
      ok: true,
      update: { jellyfin: { libraryIds: { anime: "a1", movie: "m1" } } },
    });
    expect(edit((f) => (f.libraryIds = { anime: "a1", series: "" }))).toEqual({ ok: true, update: {} });
  });

  it("número inválido vira erro antes de mandar", () => {
    expect(edit((f) => (f.minFreeGb = "muito"))).toEqual({ ok: false, error: "Espaço livre mínimo inválido" });
    expect(edit((f) => (f.bridgeTimeoutS = ""))).toEqual({ ok: false, error: "Tempo limite das fontes inválido" });
    expect(edit((f) => (f.downloadIdleS = "1.5"))).toEqual({ ok: false, error: "Tempo sem progresso inválido" });
  });
});
