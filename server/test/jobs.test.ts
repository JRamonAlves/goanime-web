import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BridgeError, type BridgeEvent, type DownloadRequest, type GoAnime } from "../src/goanime/index.ts";
import type { MediaType } from "@goanime-web/shared";
import type { RefreshResult } from "../src/jellyfin/index.ts";
import { FolderBusyError, JobManager, JobStore, nextSpeed, type NewJob, type StoredJob } from "../src/jobs/index.ts";
import { waitFor } from "./helpers.ts";

const GB = 1024 ** 3;

/** GoAnime falso: grava um "vídeo" e permite simular falhas e travamentos. */
class FakeGoAnime implements GoAnime {
  calls: DownloadRequest[] = [];
  /** episódio → quantas vezes ainda falha (Infinity = sempre). */
  failures = new Map<string, number>();
  fatal = new Set<string>();
  hang = new Set<string>();
  /** Atraso (ms) entre o abort e o fim do bridge, como um processo que demora a sair. */
  abortDelayMs = 0;
  /** episódio → só termina (com sucesso, mesmo depois de um abort) quando a promessa resolver. */
  holdDone = new Map<string, Promise<void>>();

  async search() {
    return [];
  }
  async seasons() {
    return [];
  }
  async episodes() {
    return [];
  }
  download(req: DownloadRequest, onEvent: (e: BridgeEvent) => void, signal?: AbortSignal) {
    this.calls.push(req);
    return new Promise<{ type: "done"; durationSec: number; bytes: number }>((resolve, reject) => {
      onEvent({ type: "resolving" });
      writeFileSync(req.out, "parcial");
      if (this.hang.has(req.episode)) {
        signal?.addEventListener("abort", () =>
          setTimeout(() => reject(new BridgeError("cancelado", "canceled", 5)), this.abortDelayMs),
        );
        return;
      }
      const left = this.failures.get(req.episode) ?? 0;
      if (left > 0) {
        this.failures.set(req.episode, left - 1);
        return reject(new BridgeError("GET: HTTP 502", "exit", 4, true));
      }
      if (this.fatal.has(req.episode)) return reject(new BridgeError("episode not found", "exit", 3, false));
      onEvent({ type: "progress", pct: 50, bytes: 5, totalBytes: 10 });
      writeFileSync(req.out, `video ${req.episode}`);
      const hold = this.holdDone.get(req.episode);
      if (hold) void hold.then(() => resolve({ type: "done", durationSec: 1420, bytes: 10 }));
      else resolve({ type: "done", durationSec: 1420, bytes: 10 });
    });
  }
  count(ep: string) {
    return this.calls.filter((c) => c.episode === ep).length;
  }
}

function setup(opts: { free?: number; refresh?: RefreshResult; jobs?: StoredJob[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "gaw-jobs-"));
  const roots = { libAnime: join(root, "anime"), libSeries: join(root, "series"), libMovie: join(root, "movie") };
  const tmpDir = join(root, ".goanime-tmp");
  const storeFile = join(root, "data", "jobs.json");
  if (opts.jobs) {
    mkdirSync(join(root, "data"));
    writeFileSync(storeFile, JSON.stringify(opts.jobs));
  }
  const goanime = new FakeGoAnime();
  const refreshes: MediaType[] = [];
  /** Configurações atuais (a tela Configurações muda em tempo de execução). */
  const live = { roots, minFreeBytes: 20 * GB };
  const manager = new JobManager({
    goanime,
    store: new JobStore(storeFile),
    roots: () => live.roots,
    tmpDir,
    minFreeBytes: () => live.minFreeBytes,
    freeBytes: async () => opts.free ?? 100 * GB,
    refresh: async (type) => {
      refreshes.push(type);
      return opts.refresh ?? { ok: true };
    },
    retryDelaysMs: [1, 1],
    pauseMs: 1,
    log: () => undefined,
  });
  return { root, roots, live, tmpDir, storeFile, goanime, manager, refreshes };
}

const anime = (episodes: string[], over: Partial<NewJob> = {}): NewJob => ({
  title: { name: "[PT-BR] Frieren", source: "Animefire.io", imageUrl: "", ref: "REF" },
  mediaType: "anime",
  showName: "Frieren [PT-BR]",
  season: 1,
  episodes,
  ...over,
});

describe("JobManager e exclusão da biblioteca", () => {
  it("withFolderReserved recusa pasta com download e segura job novo e retry até acabar", async () => {
    const { manager, goanime } = setup();
    goanime.fatal.add("2");
    await manager.init();
    const failed = await manager.create(anime(["2"]));
    await manager.whenIdle();
    expect(manager.writesTo("anime", "Frieren")).toBe(false);

    let release!: () => void;
    const deleting = manager.withFolderReserved("anime", "Frieren", () => new Promise<void>((r) => (release = r)));
    await expect(manager.create(anime(["1"]))).rejects.toBeInstanceOf(FolderBusyError);
    await expect(manager.retry(failed.id)).rejects.toBeInstanceOf(FolderBusyError);
    await expect(manager.withFolderReserved("anime", "Frieren", async () => 1)).rejects.toBeInstanceOf(FolderBusyError);
    // Outra pasta segue normal.
    await manager.create(anime(["1"], { showName: "Outro" }));
    release();
    await deleting;

    const again = await manager.create(anime(["1"]));
    expect(manager.writesTo("anime", "Frieren")).toBe(true);
    await expect(manager.withFolderReserved("anime", "Frieren", async () => 1)).rejects.toBeInstanceOf(FolderBusyError);
    await manager.whenIdle();
    expect(manager.get(again.id)!.status).toBe("done");
    expect(await manager.withFolderReserved("anime", "Frieren", async () => 1)).toBe(1);
  });

  it("job removido no meio do download conta como gravando até o bridge sair, e não grava", async () => {
    const { manager, goanime, roots } = setup();
    let finish!: () => void;
    goanime.holdDone.set("1", new Promise<void>((r) => (finish = r)));
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await waitFor(() => goanime.count("1") === 1);
    expect(await manager.remove(job.id)).toBe(true);
    expect(manager.writesTo("anime", "Frieren")).toBe(true);
    finish();
    await manager.whenIdle();
    expect(manager.writesTo("anime", "Frieren")).toBe(false);
    expect(existsSync(join(roots.libAnime, "Frieren"))).toBe(false);
  });
});

describe("JobManager", () => {
  it("pausar devolve o episódio atual à fila e retomar baixa de onde parou", async () => {
    const { manager, goanime } = setup();
    goanime.hang.add("2");
    await manager.init();
    const job = await manager.create(anime(["1", "2", "3"]));
    await waitFor(() => goanime.count("2") === 1);

    const paused = (await manager.pause(job.id))!;
    await manager.whenIdle();
    expect(paused.status).toBe("paused");
    let j = manager.get(job.id)!;
    expect(j.status).toBe("paused");
    expect(j.items.map((i) => i.status)).toEqual(["done", "queued", "queued"]);
    expect(goanime.count("3")).toBe(0);

    // Outro job anda enquanto este está pausado.
    const other = await manager.create(anime(["1"], { showName: "Outro" }));
    await manager.whenIdle();
    expect(manager.get(other.id)!.status).toBe("done");

    goanime.hang.delete("2");
    await manager.resume(job.id);
    await manager.whenIdle();
    j = manager.get(job.id)!;
    expect(j.status).toBe("done");
    expect(goanime.count("2")).toBe(2);
  });

  it("pausar e retomar antes de o bridge sair não cancela o episódio", async () => {
    const { manager, goanime } = setup();
    goanime.hang.add("1");
    goanime.abortDelayMs = 30;
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("1") === 1);

    await manager.pause(job.id);
    goanime.hang.delete("1");
    await manager.resume(job.id);
    await manager.whenIdle();

    const j = manager.get(job.id)!;
    expect(j.items.map((i) => i.status)).toEqual(["done", "done"]);
    expect(j.status).toBe("done");
  });

  it("cancelar um job pausado antes de o bridge sair não volta o episódio para a fila", async () => {
    const { manager, goanime } = setup();
    goanime.hang.add("1");
    goanime.abortDelayMs = 30;
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("1") === 1);

    await manager.pause(job.id);
    await manager.cancel(job.id);
    await manager.whenIdle();

    expect(manager.get(job.id)!.items.map((i) => i.status)).toEqual(["canceled", "canceled"]);
    expect(goanime.count("1")).toBe(1);
  });

  it("pausar depois de cancelar, antes de o bridge sair, não devolve o episódio à fila", async () => {
    const { manager, goanime } = setup();
    goanime.hang.add("1");
    goanime.abortDelayMs = 30;
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("1") === 1);

    await manager.cancel(job.id);
    await manager.pause(job.id);
    await manager.whenIdle();
    goanime.hang.delete("1");
    await manager.resume(job.id);
    await manager.whenIdle();

    expect(manager.get(job.id)!.items.map((i) => i.status)).toEqual(["canceled", "canceled"]);
    expect(goanime.count("1")).toBe(1);
  });

  it("tentar de novo num job pausado não tira a pausa", async () => {
    const { manager, goanime } = setup();
    goanime.fatal.add("1");
    goanime.hang.add("2");
    await manager.init();
    const job = await manager.create(anime(["1", "2", "3"]));
    await waitFor(() => goanime.count("2") === 1);
    await manager.pause(job.id);
    await manager.whenIdle();

    goanime.fatal.delete("1");
    await manager.retry(job.id);
    await manager.whenIdle();

    const j = manager.get(job.id)!;
    expect(j.status).toBe("paused");
    expect(j.items.map((i) => i.status)).toEqual(["queued", "queued", "queued"]);
    expect(goanime.count("1")).toBe(1);
  });

  it("cancelar um job pausado avisa o Jellyfin do que já foi baixado", async () => {
    const { manager, goanime, refreshes } = setup();
    goanime.hang.add("2");
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("2") === 1);
    await manager.pause(job.id);
    await manager.whenIdle();
    expect(refreshes).toEqual([]);

    await manager.cancel(job.id);
    await manager.whenIdle();
    expect(refreshes).toEqual(["anime"]);
  });

  it("job pausado continua pausado depois de reiniciar", async () => {
    const now = new Date().toISOString();
    const stored: StoredJob = {
      id: "p1",
      createdAt: now,
      updatedAt: now,
      title: { name: "Frieren", source: "Animefire.io", imageUrl: "" },
      ref: "REF",
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      items: [{ episode: "1", status: "queued", attempts: 0 }],
      status: "paused",
      paused: true,
    };
    const { manager, goanime } = setup({ jobs: [stored] });
    await manager.init();
    await manager.whenIdle();
    expect(goanime.count("1")).toBe(0);
    expect(manager.get("p1")!.status).toBe("paused");
  });

  it("velocidade do episódio vem dos bytes por segundo entre eventos", () => {
    expect(nextSpeed(undefined, { bytes: 0, at: 0 }, { bytes: 1000, at: 1000 })).toBe(1000);
    // Média móvel: suaviza picos.
    const s = nextSpeed(1000, { bytes: 1000, at: 1000 }, { bytes: 4000, at: 2000 });
    expect(s).toBeGreaterThan(1000);
    expect(s).toBeLessThan(3000);
    // Sem tempo decorrido, mantém a anterior.
    expect(nextSpeed(500, { bytes: 0, at: 10 }, { bytes: 10, at: 10 })).toBe(500);
  });

  it("job de 3 episódios termina done, nos caminhos do Jellyfin, com 1 refresh", async () => {
    const { manager, roots, refreshes, storeFile } = setup();
    await manager.init();
    const job = await manager.create(anime(["1", "2", "3"]));
    await manager.whenIdle();
    const j = manager.get(job.id)!;
    expect(j.status).toBe("done");
    for (const ep of ["1", "2", "3"]) {
      const p = join(roots.libAnime, "Frieren", "Season 01", `Frieren S01E0${ep}.mp4`);
      expect(readFileSync(p, "utf8")).toBe(`video ${ep}`);
      expect(j.items.find((i) => i.episode === ep)).toMatchObject({ status: "done", path: p, pct: 100 });
    }
    expect(refreshes).toHaveLength(1);
    const stored = JSON.parse(readFileSync(storeFile, "utf8")) as StoredJob[];
    expect(stored[0]).toMatchObject({ id: job.id, status: "done", ref: "REF" });
    expect(j).not.toHaveProperty("ref");
  });

  it("falha no episódio 2 deixa partial e o retry só refaz o 2", async () => {
    const { manager, goanime, refreshes } = setup();
    goanime.failures.set("2", Infinity);
    await manager.init();
    const job = await manager.create(anime(["1", "2", "3"]));
    await manager.whenIdle();
    let j = manager.get(job.id)!;
    expect(j.status).toBe("partial");
    expect(j.items[1]).toMatchObject({ status: "failed", attempts: 3, error: "GET: HTTP 502" });
    expect(goanime.count("2")).toBe(3);

    goanime.failures.delete("2");
    await manager.retry(job.id);
    await manager.whenIdle();
    j = manager.get(job.id)!;
    expect(j.status).toBe("done");
    expect([goanime.count("1"), goanime.count("2"), goanime.count("3")]).toEqual([1, 4, 1]);
    expect(refreshes).toHaveLength(2);
  });

  it("falha passageira é tentada de novo com processo novo", async () => {
    const { manager, goanime } = setup();
    goanime.failures.set("1", 1);
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(manager.get(job.id)!.items[0]).toMatchObject({ status: "done", attempts: 2 });
  });

  it("erro não-retryable falha na 1ª tentativa", async () => {
    const { manager, goanime } = setup();
    goanime.fatal.add("1");
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(manager.get(job.id)).toMatchObject({ status: "failed", items: [{ attempts: 1, status: "failed" }] });
  });

  it("store reiniciado com item running volta a queued e termina; parciais são apagados", async () => {
    const now = new Date().toISOString();
    const stale: StoredJob = {
      id: "abc12345",
      createdAt: now,
      updatedAt: now,
      title: { name: "Frieren", source: "Animefire.io", imageUrl: "" },
      ref: "REF",
      mediaType: "anime",
      showName: "Frieren",
      season: 1,
      items: [
        { episode: "1", status: "done", attempts: 1, path: "/x" },
        { episode: "2", status: "running", attempts: 1, pct: 40 },
      ],
      status: "running",
    };
    const { manager, goanime, tmpDir } = setup({ jobs: [stale] });
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, "abc12345-2.mp4.part"), "lixo");
    goanime.hang.add("2");
    await manager.init();
    await waitFor(() => goanime.count("2") === 1);
    expect(existsSync(join(tmpDir, "abc12345-2.mp4.part"))).toBe(true); // o novo download recriou
    expect(goanime.count("1")).toBe(0);
    expect(manager.get("abc12345")!.items[1]!.pct).toBeUndefined();
    await manager.cancel("abc12345");
    await manager.whenIdle();
  });

  it("recuperação: running → queued antes do worker voltar", async () => {
    const now = new Date().toISOString();
    const stale = {
      id: "j1",
      createdAt: now,
      updatedAt: now,
      title: { name: "F", source: "s", imageUrl: "" },
      ref: "REF",
      mediaType: "anime",
      showName: "F",
      season: 1,
      items: [{ episode: "1", status: "running", attempts: 1 }],
      status: "running",
    } satisfies StoredJob;
    const { manager, goanime, storeFile, tmpDir } = setup({ jobs: [stale] });
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(tmpDir, "j1-1.mp4.part"), "lixo");
    goanime.fatal.add("1");
    await manager.init();
    await manager.whenIdle();
    // o item foi re-tentado (fatal → failed com attempts 1) e o parcial antigo sumiu
    expect(manager.get("j1")!.items[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(existsSync(join(tmpDir, "j1-1.mp4.part"))).toBe(false);
    expect((JSON.parse(readFileSync(storeFile, "utf8")) as StoredJob[])[0]!.status).toBe("failed");
  });

  it("disco cheio falha com mensagem clara, sem baixar", async () => {
    const { manager, goanime } = setup({ free: 5 * GB });
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    const item = manager.get(job.id)!.items[0]!;
    expect(item.status).toBe("failed");
    expect(item.error).toBe("Pouco espaço em disco: 5,0 GB livres, o mínimo é 20,0 GB");
    expect(goanime.calls).toHaveLength(0);
  });

  it("arquivo que já existe não é baixado de novo (idempotência) e não sobrescreve", async () => {
    const { manager, goanime, roots, refreshes } = setup();
    const p = join(roots.libAnime, "Frieren", "Season 01", "Frieren S01E01.mp4");
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, "original");
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(manager.get(job.id)!.items[0]).toMatchObject({ status: "done", existed: true, path: p });
    expect(readFileSync(p, "utf8")).toBe("original");
    expect(goanime.calls).toHaveLength(0);
    expect(refreshes).toHaveLength(0);
  });

  it("cancelar mata o download, apaga o parcial e cancela o resto", async () => {
    const { manager, goanime, tmpDir } = setup();
    goanime.hang.add("1");
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("1") === 1);
    expect(manager.get(job.id)!.status).toBe("running");
    await manager.cancel(job.id);
    await manager.whenIdle();
    const j = manager.get(job.id)!;
    expect(j.status).toBe("canceled");
    expect(j.items.map((i) => i.status)).toEqual(["canceled", "canceled"]);
    expect(goanime.count("2")).toBe(0);
    expect(existsSync(join(tmpDir, `${job.id}-1.mp4.part`))).toBe(false);
  });

  it("shutdown interrompe o download, devolve o item à fila e o próximo boot retoma", async () => {
    const { manager, goanime, tmpDir, storeFile, roots } = setup();
    goanime.hang.add("1");
    await manager.init();
    const job = await manager.create(anime(["1", "2"]));
    await waitFor(() => goanime.count("1") === 1);
    await manager.shutdown();
    expect(goanime.count("2")).toBe(0);
    expect(existsSync(join(tmpDir, `${job.id}-1.mp4.part`))).toBe(false);
    const stored = JSON.parse(readFileSync(storeFile, "utf8")) as StoredJob[];
    expect(stored[0]!.items.map((i) => i.status)).toEqual(["queued", "queued"]);

    goanime.hang.clear();
    const again = new JobManager({
      goanime,
      store: new JobStore(storeFile),
      roots: () => roots,
      tmpDir,
      minFreeBytes: () => 0,
      freeBytes: async () => 100 * GB,
      refresh: async () => ({ ok: true }),
      pauseMs: 1,
      log: () => undefined,
    });
    await again.init();
    await again.whenIdle();
    expect(again.get(job.id)!.status).toBe("done");
  });

  it("remover tira do histórico sem apagar arquivos", async () => {
    const { manager, roots } = setup();
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(await manager.remove(job.id)).toBe(true);
    expect(manager.list()).toEqual([]);
    expect(existsSync(join(roots.libAnime, "Frieren", "Season 01", "Frieren S01E01.mp4"))).toBe(true);
    expect(await manager.remove(job.id)).toBe(false);
  });

  it("jobs são processados em ordem FIFO, um por vez", async () => {
    const { manager, goanime } = setup();
    await manager.init();
    await manager.create(anime(["1", "2"]));
    await manager.create(anime(["5"], { showName: "Outro" }));
    await manager.whenIdle();
    expect(goanime.calls.map((c) => c.episode)).toEqual(["1", "2", "5"]);
  });

  it("filme vai para movie/<Nome> (<Ano>)/", async () => {
    const { manager, roots } = setup();
    await manager.init();
    const job = await manager.create(
      anime(["1"], { mediaType: "movie", showName: "Divertida Mente", year: 2015, season: 0 }),
    );
    await manager.whenIdle();
    expect(manager.get(job.id)!.items[0]!.path).toBe(
      join(roots.libMovie, "Divertida Mente (2015)", "Divertida Mente (2015).mp4"),
    );
  });

  it("usa as pastas e o espaço mínimo atuais; o refresh recebe o tipo do job", async () => {
    const { manager, root, live, refreshes } = setup({ free: 10 * GB });
    await manager.init();
    const first = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(manager.get(first.id)!.items[0]!.error).toMatch(/^Pouco espaço em disco/);

    live.minFreeBytes = 5 * GB;
    live.roots = { ...live.roots, libMovie: join(root, "filmes") };
    const movie = await manager.create(anime(["1"], { mediaType: "movie", showName: "Divertida Mente", season: 0 }));
    await manager.whenIdle();
    expect(manager.get(movie.id)!.items[0]!.path).toBe(join(root, "filmes", "Divertida Mente", "Divertida Mente.mp4"));
    expect(refreshes).toEqual(["movie"]);
  });

  it("refresh do Jellyfin que falha vira aviso, sem falhar o job", async () => {
    const { manager } = setup({ refresh: { ok: false, skipped: false, error: "refresh do Jellyfin falhou (HTTP 401)" } });
    await manager.init();
    const job = await manager.create(anime(["1"]));
    await manager.whenIdle();
    expect(manager.get(job.id)).toMatchObject({ status: "done", warning: "refresh do Jellyfin falhou (HTTP 401)" });
  });

  it("passa temporada da fonte e áudio ao bridge", async () => {
    const { manager, goanime } = setup();
    await manager.init();
    await manager.create(anime(["1"], { sourceSeason: 2, audio: "Dublado" }));
    await manager.whenIdle();
    expect(goanime.calls[0]).toMatchObject({ ref: "REF", episode: "1", season: 2, audio: "Dublado" });
  });
});
