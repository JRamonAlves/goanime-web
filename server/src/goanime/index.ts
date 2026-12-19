// Interface GoAnime + adaptador que roda o goanime-bridge (plano MIN-2, seção 2.3).
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";
import type { Scope } from "@goanime-web/shared";

export const bridgeTitleSchema = z.object({
  ref: z.string().min(1),
  name: z.string(),
  source: z.string(),
  imageUrl: z.string().catch(""),
  kind: z.enum(["anime", "catalog"]),
  language: z.enum(["ptbr", "en", "unknown"]).catch("unknown"),
});
export const seasonSchema = z.object({ number: z.number().int(), audios: z.array(z.string()).catch([]) });
export const episodeSchema = z.object({
  number: z.string(),
  num: z.number().catch(0),
  title: z.string().catch(""),
  durationSec: z.number().catch(0),
});
export const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("resolving") }),
  z.object({
    type: z.literal("progress"),
    pct: z.number().optional(),
    bytes: z.number().optional(),
    totalBytes: z.number().optional(),
  }),
  z.object({ type: z.literal("done"), durationSec: z.number().optional(), bytes: z.number().optional() }),
  z.object({ type: z.literal("error"), message: z.string(), retryable: z.boolean().optional() }),
]);

export type BridgeTitle = z.infer<typeof bridgeTitleSchema>;
export type BridgeSeason = z.infer<typeof seasonSchema>;
export type BridgeEpisode = z.infer<typeof episodeSchema>;
export type BridgeEvent = z.infer<typeof eventSchema>;
export type DoneEvent = Extract<BridgeEvent, { type: "done" }>;

export interface DownloadRequest {
  ref: string;
  episode: string;
  season?: number;
  audio?: string;
  out: string;
}

export interface GoAnime {
  search(query: string, scope: Scope): Promise<BridgeTitle[]>;
  seasons(ref: string): Promise<BridgeSeason[]>;
  episodes(ref: string, season?: number, audio?: string): Promise<BridgeEpisode[]>;
  /** Baixa um episódio para `out`. `signal` cancela (SIGTERM ao bridge). */
  download(req: DownloadRequest, onEvent: (e: BridgeEvent) => void, signal?: AbortSignal): Promise<DoneEvent>;
}

/** Códigos de saída do bridge. */
export const EXIT = { usage: 2, notFound: 3, source: 4, canceled: 5 } as const;

export type BridgeErrorKind = "exit" | "invalid-output" | "timeout" | "canceled" | "spawn";

export class BridgeError extends Error {
  constructor(
    message: string,
    readonly kind: BridgeErrorKind,
    readonly exitCode: number | null = null,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "BridgeError";
  }
}

export interface BridgeOptions {
  bridge: string;
  timeoutMs: number;
  /** Sem evento por esse tempo durante o download = mata o processo. */
  idleMs: number;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
}

const MAX_STDERR = 8 * 1024;
const KILL_GRACE_MS = 5000;

function lastErrorLine(stdout: string): string | undefined {
  const lines = stdout.trim().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(lines[i]!) as unknown;
      if (v && typeof v === "object" && "error" in v && typeof v.error === "string") return v.error;
      if (v && typeof v === "object" && "type" in v && v.type === "error" && "message" in v) return String(v.message);
    } catch {
      // linha não-JSON
    }
  }
  return undefined;
}

function killTree(p: ReturnType<typeof spawn>) {
  if (p.exitCode !== null || p.signalCode !== null) return;
  p.kill("SIGTERM");
  setTimeout(() => {
    if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  }, KILL_GRACE_MS).unref();
}

/** Adaptador que roda o goanime-bridge com stdin fechado, timeout e validação zod. */
export class BridgeGoAnime implements GoAnime {
  private readonly opts: BridgeOptions;

  constructor(opts: BridgeOptions) {
    this.opts = { ...opts };
  }

  /** Troca os tempos limite (tela Configurações); vale para os próximos processos. */
  configure(t: Pick<BridgeOptions, "timeoutMs" | "idleMs">): void {
    this.opts.timeoutMs = t.timeoutMs;
    this.opts.idleMs = t.idleMs;
  }

  private log(msg: string) {
    (this.opts.log ?? console.error)(msg);
  }

  private spawn(args: string[]) {
    return spawn(this.opts.bridge, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: this.opts.env ?? process.env,
    });
  }

  private run<T>(args: string[], schema: z.ZodType<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const p = this.spawn(args);
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      p.stdout!.setEncoding("utf8").on("data", (d: string) => (stdout += d));
      p.stderr!.setEncoding("utf8").on("data", (d: string) => {
        if (stderr.length < MAX_STDERR) stderr += d;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(p);
      }, this.opts.timeoutMs);
      let spawnFailed = false;
      p.on("error", (err) => {
        spawnFailed = true;
        clearTimeout(timer);
        reject(new BridgeError(`não foi possível rodar o bridge: ${err.message}`, "spawn"));
      });
      p.on("close", (code) => {
        clearTimeout(timer);
        if (spawnFailed) return;
        const cmd = args[0];
        if (timedOut) {
          this.log(`bridge ${cmd}: timeout após ${this.opts.timeoutMs} ms\n${stderr}`);
          return reject(new BridgeError("a fonte demorou demais para responder", "timeout", code, true));
        }
        if (code !== 0) {
          this.log(`bridge ${cmd}: saiu com código ${code}\n${stderr}`);
          const msg = lastErrorLine(stdout) ?? `bridge saiu com código ${code}`;
          return reject(new BridgeError(msg, "exit", code, code === EXIT.source));
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(stdout);
        } catch {
          this.log(`bridge ${cmd}: saída não é JSON: ${stdout.slice(0, 500)}\n${stderr}`);
          return reject(new BridgeError("resposta inválida do bridge", "invalid-output"));
        }
        const r = schema.safeParse(parsed);
        if (!r.success) {
          this.log(`bridge ${cmd}: JSON inesperado: ${r.error.message}\n${stderr}`);
          return reject(new BridgeError("resposta inesperada do bridge", "invalid-output"));
        }
        resolve(r.data);
      });
    });
  }

  search(query: string, scope: Scope) {
    return this.run(["search", "--query", query, "--scope", scope], z.array(bridgeTitleSchema));
  }

  seasons(ref: string) {
    return this.run(["seasons", "--ref", ref], z.array(seasonSchema));
  }

  episodes(ref: string, season?: number, audio?: string) {
    const args = ["episodes", "--ref", ref];
    if (season) args.push("--season", String(season));
    if (audio) args.push("--audio", audio);
    return this.run(args, z.array(episodeSchema));
  }

  download(req: DownloadRequest, onEvent: (e: BridgeEvent) => void, signal?: AbortSignal): Promise<DoneEvent> {
    const args = ["download", "--ref", req.ref, "--episode", req.episode, "--out", req.out];
    if (req.season) args.push("--season", String(req.season));
    if (req.audio) args.push("--audio", req.audio);
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new BridgeError("cancelado", "canceled", null));
      const p = this.spawn(args);
      let stderr = "";
      let done: DoneEvent | undefined;
      let lastError: Extract<BridgeEvent, { type: "error" }> | undefined;
      let invalid = false;
      let idle = false;
      let canceled = false;
      let idleTimer: NodeJS.Timeout | undefined;
      const armIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idle = true;
          killTree(p);
        }, this.opts.idleMs);
      };
      const onAbort = () => {
        canceled = true;
        killTree(p);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      armIdle();

      p.stderr!.setEncoding("utf8").on("data", (d: string) => {
        stderr = (stderr + d).slice(-MAX_STDERR);
      });
      createInterface({ input: p.stdout! }).on("line", (line) => {
        if (!line.trim()) return;
        armIdle();
        let ev: BridgeEvent;
        try {
          const r = eventSchema.safeParse(JSON.parse(line));
          if (!r.success) {
            // `{"error": "..."}` final do contrato também cai aqui; ignora.
            if (!/^\{"error":/.test(line)) invalid = true;
            return;
          }
          ev = r.data;
        } catch {
          invalid = true;
          return;
        }
        if (ev.type === "done") done = ev;
        if (ev.type === "error") lastError = ev;
        onEvent(ev);
      });
      let spawnFailed = false;
      p.on("error", (err) => {
        spawnFailed = true;
        clearTimeout(idleTimer);
        signal?.removeEventListener("abort", onAbort);
        reject(new BridgeError(`não foi possível rodar o bridge: ${err.message}`, "spawn"));
      });
      p.on("close", (code) => {
        clearTimeout(idleTimer);
        signal?.removeEventListener("abort", onAbort);
        if (spawnFailed) return;
        if (canceled) return reject(new BridgeError("cancelado", "canceled", code));
        // O watchdog também manda SIGTERM (o bridge sai com 5), mas isso é falha, não cancelamento.
        if (idle) {
          this.log(`bridge download: sem eventos por ${this.opts.idleMs} ms, processo morto\n${stderr}`);
          return reject(new BridgeError("o download travou (sem progresso)", "timeout", code, true));
        }
        if (code === EXIT.canceled) return reject(new BridgeError("cancelado", "canceled", code));
        if (code === 0 && done) return resolve(done);
        this.log(`bridge download ep ${req.episode}: código ${code}\n${stderr}`);
        if (lastError) {
          return reject(new BridgeError(lastError.message, "exit", code, lastError.retryable ?? false));
        }
        if (invalid || code === 0) {
          return reject(new BridgeError("resposta inválida do bridge", "invalid-output", code, true));
        }
        reject(new BridgeError(`bridge saiu com código ${code}`, "exit", code, true));
      });
    });
  }
}
