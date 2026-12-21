// Tipos da API HTTP (plano MIN-2, seção 3.4), usados pelo server e pelo web.

export type Scope = "all" | "ptbr" | "movietv";
export type MediaType = "anime" | "series" | "movie";
export type TitleKind = "anime" | "catalog";
export type Language = "ptbr" | "en" | "unknown";

/** Resultado de busca. `id` é um hash curto do `ref` do bridge (cache de 1 h no servidor). */
export interface Title {
  id: string;
  name: string;
  source: string;
  imageUrl: string;
  kind: TitleKind;
  language: Language;
}

/** Metadados do título (AniList; só anime por enquanto). Todos os campos são opcionais. */
export interface TitleMeta {
  year?: number;
  /** Nota de 0 a 10, com uma casa. */
  rating?: number;
  synopsis?: string;
  genres?: string[];
  /** Episódios previstos na obra (não na fonte). */
  episodes?: number;
  /** Situação em PT-BR: "Finalizado", "Em exibição"… */
  status?: string;
  /** Formato do AniList: TV, MOVIE, OVA… */
  format?: string;
  /** Capa do AniList. */
  cover?: string;
}

/**
 * `POST /api/meta`: id do título → metadados (`null` = sem dados). Ficam de fora
 * os ids expirados e os que ainda não foram consultados (limite de 30 por minuto
 * do AniList): peça de novo depois.
 */
export type MetaResponse = Record<string, TitleMeta | null>;

/** Temporada. Lista vazia em `/seasons` = filme. */
export interface Season {
  number: number;
  audios: string[];
}

export interface Episode {
  number: string;
  title: string;
  durationSec: number;
}

export interface CreateJobRequest {
  titleId: string;
  mediaType: MediaType;
  /** Nome da pasta no Jellyfin (o servidor sanitiza). */
  showName: string;
  /** Temporada de destino no Jellyfin (ignorada em filme). */
  season: number;
  /** Temporada na fonte, passada ao bridge (`--season`). Padrão: igual a `season` quando o título tem temporadas. */
  sourceSeason?: number;
  audio?: string;
  /** Ano do filme, se conhecido: `<Nome> (<Ano>)`. */
  year?: number;
  episodes: string[] | "all";
}

export interface CreateJobResponse {
  jobId: string;
  /** Com `episodes: "all"`: episódios da fonte sem número (ex.: "Especial") que foram pulados. */
  skipped?: number;
}

export type JobStatus = "queued" | "running" | "paused" | "done" | "partial" | "failed" | "canceled";
export type ItemStatus = "queued" | "running" | "done" | "failed" | "canceled";

export interface JobItem {
  episode: string;
  status: ItemStatus;
  pct?: number;
  bytes?: number;
  totalBytes?: number;
  /** Velocidade atual do download (bytes/s, média móvel), só enquanto `running`. */
  speedBps?: number;
  attempts: number;
  error?: string;
  /** Caminho final no disco (preenchido quando `done`). */
  path?: string;
  /** `true` quando o arquivo já existia e não foi baixado de novo. */
  existed?: boolean;
}

export interface Job {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: { name: string; source: string; imageUrl: string };
  mediaType: MediaType;
  showName: string;
  season: number;
  sourceSeason?: number;
  audio?: string;
  year?: number;
  items: JobItem[];
  status: JobStatus;
  /** Pausado pelo usuário: a fila pula o job até ele ser retomado. */
  paused?: boolean;
  /** Aviso que não falha o job (ex.: refresh do Jellyfin). */
  warning?: string;
}

export interface LibrarySeason {
  number: number;
  /** Números de episódio encontrados (ex.: "1", "12", "1.5"). */
  episodes: string[];
}

export interface LibraryItem {
  type: MediaType;
  name: string;
  seasons: LibrarySeason[];
  sizeBytes: number;
  updatedAt: string;
  /**
   * Capa sugerida pela fila: a do job mais recente com episódio concluído numa
   * pasta com este tipo e nome. É só uma dica visual; ausente se não houver job.
   */
  imageUrl?: string;
}

/** Metadados de um título da biblioteca, com a capa. */
export interface LibraryMeta {
  /**
   * `jellyfin`: o que o Jellyfin já catalogou; `anilist`: anime; `wikipedia`:
   * filme ou série que o Jellyfin não tem (resumo da Wikipédia, sem nota).
   */
  source: "jellyfin" | "anilist" | "wikipedia";
  /** Idioma da sinopse quando não é o da interface (ex.: `en`). */
  lang?: string;
  year?: number;
  /** Nota de 0 a 10, com uma casa. */
  rating?: number;
  synopsis?: string;
  genres?: string[];
  /** Capa: `/api/library/image/…` (Jellyfin), do AniList ou da Wikipédia. */
  imageUrl?: string;
}

/**
 * `POST /api/library/meta` com `{ keys: ["movie/Nome da pasta", …] }`: chave →
 * metadados (`null` = sem dados). Chave ausente = ainda sem resposta (limite do
 * AniList ou Jellyfin fora do ar): peça de novo depois.
 */
export type LibraryMetaResponse = Record<string, LibraryMeta | null>;

/** Episódio no disco, como `LibraryItem.seasons` lista. */
export interface LibraryEpisodeRef {
  season: number;
  episode: string;
}

/**
 * `POST /api/library/delete`: apaga do disco um título inteiro ou só alguns
 * episódios. Não dá para desfazer. Recusado (409) enquanto houver download na
 * fila para a mesma pasta.
 */
export interface DeleteLibraryRequest {
  type: MediaType;
  /** Pasta do título, como `LibraryItem.name`. */
  name: string;
  /** Só estes episódios (série e anime). Ausente: o título inteiro. */
  episodes?: LibraryEpisodeRef[];
}

export interface DeleteLibraryResponse {
  /** Vídeos apagados. */
  deletedFiles: number;
  freedBytes: number;
  /** Não sobrou vídeo e a pasta do título foi apagada. */
  removedTitle: boolean;
  /** Aviso que não desfaz a exclusão (ex.: refresh do Jellyfin). */
  warning?: string;
}

export interface Disk {
  freeBytes: number;
  totalBytes: number;
  minFreeBytes: number;
}

export interface ApiError {
  error: string;
}

// Configurações (tela Configurações; issue #6).

/** `all`: `POST /Library/Refresh`; `library`: só a biblioteca do tipo baixado (`/Items/{id}/Refresh`). */
export type JellyfinRefreshMode = "all" | "library";

export interface JellyfinLibrary {
  id: string;
  name: string;
  /** `tvshows`, `movies`, `mixed`… (ausente em bibliotecas sem tipo). */
  collectionType?: string;
}

export interface JellyfinSettingsView {
  enabled: boolean;
  url: string;
  /** API key mascarada (só os 4 últimos caracteres); vazia sem chave. */
  apiKey: string;
  apiKeySet: boolean;
  refreshMode: JellyfinRefreshMode;
  /** Biblioteca do Jellyfin (ItemId) de cada tipo, para o refresh por biblioteca. */
  libraryIds: Partial<Record<MediaType, string>>;
}

/** Configurações efetivas (settings.json sobre as variáveis de ambiente). */
export interface SettingsView {
  jellyfin: JellyfinSettingsView;
  /** Pasta de cada biblioteca no disco. */
  folders: Record<MediaType, string>;
  minFreeGb: number;
  bridgeTimeoutS: number;
  downloadIdleS: number;
}

/**
 * Corpo do `PUT /api/settings`: só o que muda. `jellyfin.apiKey` ausente mantém a
 * chave; `""` remove. Trocar a URL com chave salva exige mandar a chave de novo.
 * `jellyfin.libraryIds` substitui o mapa inteiro.
 */
export interface SettingsUpdate {
  jellyfin?: Partial<Omit<JellyfinSettingsView, "apiKeySet">>;
  folders?: Partial<Record<MediaType, string>>;
  minFreeGb?: number;
  bridgeTimeoutS?: number;
  downloadIdleS?: number;
}

/** `POST /api/settings/jellyfin/test`. Sem `apiKey`, usa a salva (só com a URL salva). */
export interface JellyfinTestRequest {
  url: string;
  apiKey?: string;
}

export type JellyfinTestResult =
  | { ok: true; serverName: string; version: string; libraries: JellyfinLibrary[] }
  | { ok: false; error: string };
