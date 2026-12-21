// Fila de downloads com 1 worker (plano MIN-2, seção 3.5).
import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Job, JobItem, JobStatus, MediaType } from "@goanime-web/shared";
import { BridgeError, type BridgeEvent, type GoAnime } from "../goanime/index.ts";
import type { RefreshResult } from "../jellyfin/index.ts";
import { episodePath, moviePath, rootFor, safeName, type LibraryRoots } from "../library/index.ts";
import type { JobStore, StoredJob } from "./store.ts";

export { JobStore, type StoredJob } from "./store.ts";

export interface JobDeps {
  goanime: GoAnime;
  store: JobStore;
  /** Pastas atuais das bibliotecas (lidas a cada episódio: mudam pela tela Configurações). */
  roots: () => LibraryRoots;
  tmpDir: string;
  /** Espaço livre mínimo atual para começar um episódio. */
  minFreeBytes: () => number;
  freeBytes: (path: string) => Promise<number>;
  /** Refresh do Jellyfin depois de um job com arquivo novo do tipo dado. */
  refresh: (type: MediaType) => Promise<RefreshResult>;
  /** Espera antes da 2ª e da 3ª tentativa. */
  retryDelaysMs?: number[];
  /** Pausa entre episódios. */
  pauseMs?: number;
  /** Intervalo mínimo entre gravações do store durante o progresso. */
  progressSaveMs?: number;
  log?: (msg: string) => void;
}

export interface NewJob {
  title: { name: string; source: string; imageUrl: string; ref: string };
  mediaType: MediaType;
  showName: string;
  season: number;
  sourceSeason?: number;
  audio?: string;
  year?: number;
  episodes: string[];
}

export const MAX_ATTEMPTS = 3;

/** A pasta está sendo apagada, ou tem download na fila e não pode ser apagada (409). */
export class FolderBusyError extends Error {}
const GB = 1024 ** 3;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function toPublic(job: StoredJob): Job {
  const { ref: _ref, pendingRefresh: _p, ...pub } = job;
  return structuredClone(pub);
}

/** Amostra de progresso: bytes baixados até o instante `at` (ms). */
export interface SpeedSample {
  bytes: number;
  at: number;
}

/**
 * Velocidade (bytes/s) entre duas amostras, em média móvel com a anterior para
 * não pular a cada evento. Sem tempo decorrido, mantém a anterior.
 */
export function nextSpeed(prev: number | undefined, from: SpeedSample, to: SpeedSample): number | undefined {
  const dt = (to.at - from.at) / 1000;
  if (dt <= 0 || to.bytes < from.bytes) return prev;
  const sample = (to.bytes - from.bytes) / dt;
  return prev === undefined ? sample : prev * 0.7 + sample * 0.3;
}

const gb = (n: number) => (n / GB).toFixed(1).replace(".", ",");

/** Pasta do job na biblioteca, como `<tipo>/<pasta>` (a pasta do filme inclui o ano). */
function folderKey(job: Pick<NewJob, "mediaType" | "showName" | "year">): string {
  const name = safeName(job.showName);
  return `${job.mediaType}/${job.mediaType === "movie" && job.year ? `${name} (${job.year})` : name}`;
}

export class JobManager {
  private jobs: StoredJob[] = [];
  /**
   * Download em curso. `requeue` diz o que fazer quando ele for interrompido:
   * pausa devolve o episódio à fila, cancelar não. Fica no próprio download
   * porque o bridge pode demorar a sair, e até lá o job já pode ter sido
   * retomado ou cancelado.
   */
  private current?: { job: StoredJob; item: JobItem; abort: AbortController; requeue: boolean };
  /** Job que o worker está processando (fica "running" também na pausa entre episódios). */
  private activeJob?: StoredJob;
  private loop?: Promise<void>;
  private lastProgressSave = 0;
  /** Pastas `<tipo>/<pasta>` sendo apagadas da biblioteca agora. */
  private readonly deleting = new Set<string>();
  /** Última amostra de bytes de cada item em download (para a velocidade). */
  private samples = new WeakMap<JobItem, SpeedSample>();
  /** Desligando: não começa itens novos e devolve o atual para a fila. */
  private stopping = false;
  private readonly retryDelays: number[];
  private readonly pauseMs: number;
  private readonly progressSaveMs: number;
  private readonly log: (msg: string) => void;

  constructor(private readonly deps: JobDeps) {
    this.retryDelays = deps.retryDelaysMs ?? [10_000, 30_000];
    this.pauseMs = deps.pauseMs ?? 2000;
    this.progressSaveMs = deps.progressSaveMs ?? 5000;
    this.log = deps.log ?? console.error;
  }

  /** Carrega o store, recupera jobs interrompidos e limpa parciais. */
  async init(): Promise<void> {
    this.jobs = await this.deps.store.load();
    for (const job of this.jobs) {
      for (const item of job.items) {
        if (item.status === "running") {
          item.status = "queued";
          item.pct = undefined;
        }
      }
      job.status = this.statusOf(job);
    }
    try {
      await mkdir(this.deps.tmpDir, { recursive: true });
      for (const f of await readdir(this.deps.tmpDir)) {
        if (f.endsWith(".part")) await rm(join(this.deps.tmpDir, f), { force: true });
      }
    } catch (err) {
      this.log(`jobs: não foi possível preparar ${this.deps.tmpDir}: ${(err as Error).message}`);
    }
    await this.save();
    this.kick();
  }

  list(): Job[] {
    return [...this.jobs].reverse().map(toPublic);
  }

  get(id: string): Job | undefined {
    const j = this.find(id);
    return j && toPublic(j);
  }

  /**
   * Capa de cada pasta da biblioteca, pelo job mais recente que gravou nela.
   * Chave: `<tipo>/<pasta>` (a pasta do filme inclui o ano).
   */
  covers(): Map<string, string> {
    const out = new Map<string, string>();
    for (const job of this.jobs) {
      if (!job.title.imageUrl || !job.items.some((i) => i.status === "done")) continue;
      out.set(folderKey(job), job.title.imageUrl);
    }
    return out;
  }

  /**
   * Algum job ainda vai gravar na pasta `<tipo>/<pasta>`. Conta também o
   * download em curso de um job já removido, até o worker largar o episódio.
   */
  writesTo(type: MediaType, folder: string): boolean {
    const key = `${type}/${folder}`;
    if (this.current && folderKey(this.current.job) === key) return true;
    return this.jobs.some(
      (j) => folderKey(j) === key && j.items.some((i) => i.status === "queued" || i.status === "running"),
    );
  }

  /**
   * Roda `fn` (a exclusão) com a pasta reservada: enquanto ela roda, nenhum
   * job novo nem "tentar de novo" grava na mesma pasta. Lança
   * `FolderBusyError` se já houver download na fila para ela.
   */
  async withFolderReserved<T>(type: MediaType, folder: string, fn: () => Promise<T>): Promise<T> {
    const key = `${type}/${folder}`;
    if (this.deleting.has(key) || this.writesTo(type, folder)) {
      throw new FolderBusyError("Este título tem download na fila. Cancele ou remova o download antes de apagar.");
    }
    this.deleting.add(key);
    try {
      return await fn();
    } finally {
      this.deleting.delete(key);
    }
  }

  private refuseIfDeleting(job: Pick<NewJob, "mediaType" | "showName" | "year">) {
    if (this.deleting.has(folderKey(job))) {
      throw new FolderBusyError("Este título está sendo apagado da biblioteca. Tente de novo daqui a pouco.");
    }
  }

  /** Caminho final de um item; lança `NameError` se o nome for inválido. */
  destPath(job: Pick<NewJob, "mediaType" | "showName" | "season" | "year">, episode: string): string {
    const roots = this.deps.roots();
    if (job.mediaType === "movie") return moviePath(roots.libMovie, job.showName, job.year);
    return episodePath(rootFor(roots, job.mediaType), job.showName, job.season, episode);
  }

  async create(n: NewJob): Promise<Job> {
    const episodes = [...new Set(n.episodes)];
    if (episodes.length === 0) throw new RangeError("Nenhum episódio selecionado");
    for (const ep of episodes) this.destPath(n, ep); // valida nome e números antes de enfileirar
    this.refuseIfDeleting(n);
    const now = new Date().toISOString();
    const job: StoredJob = {
      id: randomUUID().slice(0, 8),
      createdAt: now,
      updatedAt: now,
      title: { name: n.title.name, source: n.title.source, imageUrl: n.title.imageUrl },
      ref: n.title.ref,
      mediaType: n.mediaType,
      showName: n.showName,
      season: n.season,
      sourceSeason: n.sourceSeason,
      audio: n.audio,
      year: n.year,
      items: episodes.map((episode) => ({ episode, status: "queued", attempts: 0 })),
      status: "queued",
    };
    this.jobs.push(job);
    await this.save();
    this.kick();
    return toPublic(job);
  }

  async cancel(id: string): Promise<Job | undefined> {
    const job = this.find(id);
    if (!job) return undefined;
    for (const item of job.items) if (item.status === "queued") item.status = "canceled";
    job.paused = undefined;
    this.interrupt(job, false);
    this.touch(job);
    await this.save();
    // Job parado (pausado) não volta ao worker: o refresh do que já baixou sai daqui.
    if (this.current?.job !== job) await this.finishIfDone(job);
    return toPublic(job);
  }

  /** Recoloca na fila só os itens com falha (ou cancelados). Job pausado continua pausado. */
  async retry(id: string): Promise<Job | undefined> {
    const job = this.find(id);
    if (!job) return undefined;
    this.refuseIfDeleting(job);
    for (const item of job.items) {
      if (item.status === "failed" || item.status === "canceled") {
        Object.assign(item, { status: "queued", attempts: 0, error: undefined, pct: undefined, bytes: undefined });
      }
    }
    job.warning = undefined;
    this.touch(job);
    await this.save();
    this.kick();
    return toPublic(job);
  }

  /**
   * Pausa: a fila pula o job. O episódio em download é interrompido (o bridge
   * apaga o parcial) e volta para a fila; ao retomar, ele recomeça do zero.
   */
  async pause(id: string): Promise<Job | undefined> {
    const job = this.find(id);
    if (!job) return undefined;
    if (!job.items.some((i) => i.status === "queued" || i.status === "running")) return toPublic(job);
    job.paused = true;
    this.interrupt(job, true);
    this.touch(job);
    await this.save();
    return toPublic(job);
  }

  async resume(id: string): Promise<Job | undefined> {
    const job = this.find(id);
    if (!job) return undefined;
    job.paused = undefined;
    this.touch(job);
    await this.save();
    this.kick();
    return toPublic(job);
  }

  /**
   * Interrompe o download em curso do job. Cancelar vale por cima de uma pausa
   * pendente; pausar não desfaz um cancelamento que o bridge ainda não concluiu.
   */
  private interrupt(job: StoredJob, requeue: boolean) {
    if (this.current?.job !== job) return;
    if (requeue && this.current.abort.signal.aborted && !this.current.requeue) return;
    this.current.requeue = requeue;
    this.current.abort.abort();
  }

  /** Remove do histórico (não apaga arquivos baixados). */
  async remove(id: string): Promise<boolean> {
    const job = this.find(id);
    if (!job) return false;
    if (this.current?.job === job) this.current.abort.abort();
    this.jobs = this.jobs.filter((j) => j !== job);
    await this.save();
    return true;
  }

  /**
   * Desligamento (SIGTERM): interrompe o download atual (o bridge apaga o
   * parcial), devolve o item para a fila e grava o store. No próximo boot o
   * worker retoma de onde parou.
   */
  async shutdown(): Promise<void> {
    this.stopping = true;
    this.current?.abort.abort();
    await this.whenIdle();
    await this.save();
  }

  /** Resolve quando a fila esvazia (usado nos testes e no desligamento). */
  async whenIdle(): Promise<void> {
    while (this.loop) await this.loop;
  }

  private find(id: string) {
    return this.jobs.find((j) => j.id === id);
  }

  private save() {
    this.lastProgressSave = Date.now();
    return this.deps.store.save(this.jobs).catch((err: Error) => this.log(`jobs: falha ao gravar: ${err.message}`));
  }

  private touch(job: StoredJob) {
    job.status = this.statusOf(job);
    job.updatedAt = new Date().toISOString();
  }

  private statusOf(job: StoredJob): JobStatus {
    const count = (s: JobItem["status"]) => job.items.filter((i) => i.status === s).length;
    if (count("running") + count("queued") > 0) {
      if (job.paused) return "paused";
      return this.activeJob === job ? "running" : "queued";
    }
    const done = count("done");
    if (done === job.items.length) return "done";
    if (done === 0) return count("failed") > 0 ? "failed" : "canceled";
    return "partial";
  }

  private nextItem(): { job: StoredJob; item: JobItem } | undefined {
    for (const job of this.jobs) {
      if (job.paused) continue;
      const item = job.items.find((i) => i.status === "queued");
      if (item) return { job, item };
    }
    return undefined;
  }

  private kick() {
    if (this.loop || this.stopping) return;
    this.loop = this.run()
      .catch((err: Error) => this.log(`jobs: worker parou: ${err.stack ?? err.message}`))
      .finally(() => {
        this.loop = undefined;
      });
  }

  private async run() {
    let first = true;
    for (;;) {
      const next = this.stopping ? undefined : this.nextItem();
      if (!next) {
        const last = this.activeJob;
        this.activeJob = undefined;
        if (last) {
          this.touch(last);
          await this.save();
        }
        return;
      }
      if (!first) {
        await sleep(this.pauseMs);
        if (this.stopping || next.item.status !== "queued" || next.job.paused || !this.jobs.includes(next.job)) continue;
      }
      first = false;
      this.activeJob = next.job;
      await this.processItem(next.job, next.item);
      await this.finishIfDone(next.job);
    }
  }

  private async processItem(job: StoredJob, item: JobItem) {
    const abort = new AbortController();
    const run = { job, item, abort, requeue: false };
    this.current = run;
    item.status = "running";
    item.error = undefined;
    this.touch(job);
    await this.save();
    const part = join(this.deps.tmpDir, `${job.id}-${item.episode.replace(/[^\w.-]/g, "_")}.mp4.part`);
    try {
      const dest = this.destPath(job, item.episode);
      if (await exists(dest)) {
        Object.assign(item, { status: "done", existed: true, path: dest, pct: 100 });
        return;
      }
      let free = Infinity;
      try {
        free = await this.deps.freeBytes(this.deps.tmpDir);
      } catch (err) {
        this.log(`jobs: não foi possível ler o espaço livre: ${(err as Error).message}`);
      }
      const minFree = this.deps.minFreeBytes();
      if (free < minFree) {
        item.status = "failed";
        item.error = `Pouco espaço em disco: ${gb(free)} GB livres, o mínimo é ${gb(minFree)} GB`;
        return;
      }
      for (let attempt = 1; ; attempt++) {
        item.attempts = attempt;
        try {
          await this.deps.goanime.download(
            { ref: job.ref, episode: item.episode, season: job.sourceSeason, audio: job.audio, out: part },
            (ev) => this.onEvent(item, ev),
            abort.signal,
          );
          // Removido durante o download: não grava na biblioteca (pode estar sendo apagada).
          const removed = () => !this.jobs.includes(job);
          if (!removed()) await mkdir(dirname(dest), { recursive: true });
          const existed = !removed() && (await exists(dest));
          if (removed()) {
            await rm(part, { force: true });
            Object.assign(item, { status: "canceled", error: undefined });
            return;
          }
          if (existed) {
            await rm(part, { force: true }); // nunca sobrescreve
            item.existed = true;
          } else {
            await rename(part, dest);
            job.pendingRefresh = true;
          }
          Object.assign(item, { status: "done", path: dest, pct: 100, error: undefined });
          return;
        } catch (err) {
          await rm(part, { force: true });
          if (this.stopping || (abort.signal.aborted && run.requeue)) {
            Object.assign(item, { status: "queued", attempts: 0, pct: undefined, bytes: undefined, error: undefined });
            return;
          }
          if (abort.signal.aborted || (err instanceof BridgeError && err.kind === "canceled")) {
            Object.assign(item, { status: "canceled", error: undefined });
            return;
          }
          const retryable =
            err instanceof BridgeError && (err.retryable || err.kind === "invalid-output" || err.kind === "timeout");
          const msg = (err as Error).message;
          if (!retryable || attempt >= MAX_ATTEMPTS) {
            Object.assign(item, { status: "failed", error: msg });
            return;
          }
          item.error = `${msg} (tentativa ${attempt} de ${MAX_ATTEMPTS}, tentando de novo)`;
          item.pct = undefined;
          await this.save();
          await sleep(this.retryDelays[attempt - 1] ?? 30_000, abort.signal);
          if (this.stopping || (abort.signal.aborted && run.requeue)) {
            Object.assign(item, { status: "queued", attempts: 0, pct: undefined, bytes: undefined, error: undefined });
            return;
          }
          if (abort.signal.aborted) {
            Object.assign(item, { status: "canceled", error: undefined });
            return;
          }
        }
      }
    } catch (err) {
      await rm(part, { force: true }).catch(() => undefined);
      Object.assign(item, { status: "failed", error: (err as Error).message });
    } finally {
      this.current = undefined;
      item.speedBps = undefined;
      this.samples.delete(item);
      this.touch(job);
      await this.save();
    }
  }

  private onEvent(item: JobItem, ev: BridgeEvent) {
    if (ev.type !== "progress") return;
    item.pct = ev.pct ?? item.pct;
    item.bytes = ev.bytes ?? item.bytes;
    item.totalBytes = ev.totalBytes || item.totalBytes;
    if (ev.bytes !== undefined) {
      const sample = { bytes: ev.bytes, at: Date.now() };
      const prev = this.samples.get(item);
      if (prev) item.speedBps = nextSpeed(item.speedBps, prev, sample);
      this.samples.set(item, sample);
    }
    if (Date.now() - this.lastProgressSave >= this.progressSaveMs) void this.save();
  }

  /** Um único refresh do Jellyfin por job, quando ele termina com algum item novo. */
  private async finishIfDone(job: StoredJob) {
    if (job.items.some((i) => i.status === "queued" || i.status === "running")) return;
    if (!job.pendingRefresh || !this.jobs.includes(job)) return;
    job.pendingRefresh = false;
    const r = await this.deps.refresh(job.mediaType);
    if (!r.ok && !r.skipped) job.warning = r.error;
    this.touch(job);
    await this.save();
  }
}
