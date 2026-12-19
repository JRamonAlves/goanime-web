// Configurações editáveis pela interface (issue #6). As variáveis de ambiente
// são o padrão; o que o usuário salva fica em DATA_DIR/settings.json e vale por
// cima delas. Só o que foi salvo vai para o arquivo: mudar uma variável de
// ambiente continua valendo para o resto.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { z } from "zod";
import type { MediaType, SettingsUpdate, SettingsView } from "@goanime-web/shared";
import type { Config } from "../config.ts";
import type { JellyfinSettings } from "../jellyfin/index.ts";
import type { LibraryRoots } from "../library/index.ts";

export interface Settings {
  jellyfin: JellyfinSettings;
  folders: Record<MediaType, string>;
  minFreeGb: number;
  bridgeTimeoutS: number;
  downloadIdleS: number;
}

/** O que foi salvo pela interface (mesmo formato do `PUT`, com a API key de verdade). */
type Overrides = SettingsUpdate;

/** Entrada inválida; a mensagem vai para o usuário. */
export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

const GB = 1024 ** 3;

export function defaultSettings(cfg: Config): Settings {
  return {
    jellyfin: {
      enabled: cfg.jellyfinApiKey !== "",
      url: cfg.jellyfinUrl.trim(),
      apiKey: cfg.jellyfinApiKey,
      refreshMode: "all",
      libraryIds: {},
    },
    folders: { anime: cfg.libAnime, series: cfg.libSeries, movie: cfg.libMovie },
    minFreeGb: cfg.minFreeBytes / GB,
    bridgeTimeoutS: cfg.bridgeTimeoutMs / 1000,
    downloadIdleS: cfg.downloadIdleMs / 1000,
  };
}

export const rootsOf = (s: Settings): LibraryRoots => ({
  libAnime: s.folders.anime,
  libSeries: s.folders.series,
  libMovie: s.folders.movie,
});

export const minFreeBytesOf = (s: Settings) => s.minFreeGb * GB;

/** Só os 4 últimos caracteres (chave curta: nenhum). */
export function maskKey(key: string): string {
  if (!key) return "";
  return `••••${key.length > 8 ? key.slice(-4) : ""}`;
}

const folder = z
  .string()
  .trim()
  .max(500)
  .refine((p) => isAbsolute(p), "As pastas precisam ser caminhos absolutos (ex.: /media/anime)");
const libraryId = z.string().regex(/^[\w-]{1,64}$/, "Biblioteca do Jellyfin inválida");
const jellyfinUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === "" || (/^https?:\/\/[^/]/i.test(v) && URL.canParse(v)), "URL do Jellyfin inválida (ex.: http://jellyfin:8096)");

/** Número entre `min` e `max`, com uma só mensagem para qualquer erro. */
function range(min: number, max: number, integer: boolean, error: string) {
  const n = z.number({ error }).min(min, error).max(max, error);
  return integer ? n.int(error) : n;
}

const overridesSchema = z
  .object({
    jellyfin: z
      .object({
        enabled: z.boolean({ error: "Valor inválido para ativar a integração" }),
        url: jellyfinUrl,
        apiKey: z.string().trim().max(200, "API key longa demais"),
        refreshMode: z.enum(["all", "library"], { error: "Modo de refresh inválido" }),
        libraryIds: z
          .object({ anime: libraryId, series: libraryId, movie: libraryId })
          .partial()
          .strict(),
      })
      .partial()
      .strict(),
    folders: z.object({ anime: folder, series: folder, movie: folder }).partial().strict(),
    minFreeGb: range(0, 100_000, false, "Espaço livre mínimo inválido"),
    bridgeTimeoutS: range(5, 3600, true, "Tempo limite das fontes inválido (5 a 3600 s)"),
    downloadIdleS: range(30, 86_400, true, "Tempo sem progresso inválido (30 a 86400 s)"),
  })
  .partial()
  .strict();

function zodMessage(err: z.ZodError): string {
  const issue = err.issues[0]!;
  if (issue.code === "unrecognized_keys") return `Campo desconhecido: ${issue.keys.join(", ")}`;
  return issue.message;
}

function merge(base: Settings | Overrides, o: Overrides) {
  return {
    ...base,
    ...o,
    jellyfin: { ...base.jellyfin, ...o.jellyfin },
    folders: { ...base.folders, ...o.folders },
  };
}

export class SettingsStore {
  private overrides: Overrides = {};
  private current: Settings;
  private updating: Promise<unknown> = Promise.resolve();
  private seq = 0;
  private readonly listeners: ((s: Settings) => void)[] = [];

  constructor(
    readonly file: string,
    private readonly defaults: Settings,
    private readonly log: (msg: string) => void = console.warn,
  ) {
    this.current = structuredClone(defaults);
  }

  /** Lê o settings.json. Arquivo ausente ou inválido: valem os padrões. */
  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") this.log(`settings: não foi possível ler ${this.file}: ${(err as Error).message}`);
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      this.log(`settings: ${this.file} não é JSON válido, usando as variáveis de ambiente`);
      return;
    }
    const parsed = overridesSchema.safeParse(data);
    if (!parsed.success) {
      this.log(`settings: ${this.file} inválido (${zodMessage(parsed.error)}), usando as variáveis de ambiente`);
      return;
    }
    this.overrides = parsed.data;
    this.current = merge(this.defaults, this.overrides) as Settings;
  }

  get(): Settings {
    return structuredClone(this.current);
  }

  /** Configurações para a interface, com a API key mascarada. */
  view(): SettingsView {
    const { apiKey, ...jellyfin } = this.current.jellyfin;
    return structuredClone({
      ...this.current,
      jellyfin: { ...jellyfin, apiKey: maskKey(apiKey), apiKeySet: apiKey !== "" },
    });
  }

  onChange(fn: (s: Settings) => void): void {
    this.listeners.push(fn);
  }

  /** Valida, aplica e grava. Lança `SettingsError` sem mudar nada se a entrada for inválida. */
  update(patch: SettingsUpdate): Promise<Settings> {
    // Uma de cada vez: cada uma parte do estado deixado pela anterior.
    const run = this.updating.catch(() => undefined).then(() => this.apply(patch));
    this.updating = run;
    return run;
  }

  private async apply(patch: SettingsUpdate): Promise<Settings> {
    const parsed = overridesSchema.safeParse(patch);
    if (!parsed.success) throw new SettingsError(zodMessage(parsed.error));
    const p = parsed.data;
    const j = this.current.jellyfin;
    if (p.jellyfin?.url !== undefined && p.jellyfin.url !== j.url && j.apiKey !== "" && p.jellyfin.apiKey === undefined) {
      // Senão a chave salva iria para um servidor que o usuário não confirmou.
      throw new SettingsError("Ao trocar a URL do Jellyfin, informe a API key de novo");
    }
    const overrides = merge(this.overrides, p) as Overrides;
    const next = merge(this.defaults, overrides) as Settings;
    if (next.jellyfin.enabled && next.jellyfin.url === "") {
      throw new SettingsError("Informe a URL do Jellyfin ou desative a integração");
    }
    if (next.jellyfin.enabled && next.jellyfin.apiKey === "") {
      // Sem chave o refresh seria pulado em silêncio.
      throw new SettingsError("Informe a API key do Jellyfin ou desative a integração");
    }
    if (new Set(Object.values(next.folders)).size !== 3) {
      throw new SettingsError("As pastas de anime, séries e filmes precisam ser diferentes");
    }
    await this.save(overrides);
    this.overrides = overrides;
    this.current = next;
    for (const fn of this.listeners) fn(this.get());
    return this.get();
  }

  /** Arquivo novo + rename (atômico). */
  private async save(o: Overrides): Promise<void> {
    const tmp = `${this.file}.${process.pid}.${++this.seq}.tmp`;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(tmp, JSON.stringify(o, null, 1));
    await rename(tmp, this.file);
  }
}
