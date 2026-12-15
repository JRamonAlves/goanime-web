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

export type JobStatus = "queued" | "running" | "done" | "partial" | "failed" | "canceled";
export type ItemStatus = "queued" | "running" | "done" | "failed" | "canceled";

export interface JobItem {
  episode: string;
  status: ItemStatus;
  pct?: number;
  bytes?: number;
  totalBytes?: number;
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
}

export interface Disk {
  freeBytes: number;
  totalBytes: number;
  minFreeBytes: number;
}

export interface ApiError {
  error: string;
}
