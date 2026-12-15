// Lógica pura da UI (filtros, intervalos, "já baixado"), testada no vitest.
import type { Job, LibraryItem, MediaType, Season, Title, TitleKind } from "@goanime-web/shared";
import { safeName } from "@goanime-web/shared/names";

export type LangFilter = "all" | "ptbr" | "en";
export type KindFilter = "all" | TitleKind;
export type SortOrder = "relevance" | "name";

export interface TitleFilters {
  text: string;
  sources: string[];
  language: LangFilter;
  kind: KindFilter;
  sort: SortOrder;
}

export const emptyFilters: TitleFilters = { text: "", sources: [], language: "all", kind: "all", sort: "relevance" };

/** Minúsculas e sem acentos, para comparar textos. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** Filtra e ordena os resultados no cliente, sem nova busca. */
export function filterTitles(titles: Title[], f: TitleFilters): Title[] {
  const words = fold(f.text).split(/\s+/).filter(Boolean);
  const out = titles.filter((t) => {
    if (f.sources.length > 0 && !f.sources.includes(t.source)) return false;
    if (f.language !== "all" && t.language !== f.language) return false;
    if (f.kind !== "all" && t.kind !== f.kind) return false;
    const name = fold(t.name);
    return words.every((w) => name.includes(w));
  });
  if (f.sort === "name") out.sort((a, b) => cleanForSort(a.name).localeCompare(cleanForSort(b.name), "pt-BR"));
  return out;
}

const cleanForSort = (name: string) => fold(name.replace(/\[[^\]]*\]/g, ""));

/** Fontes presentes nos resultados, com contagem, em ordem alfabética. */
export function sourceCounts(titles: Title[]): { source: string; count: number }[] {
  const m = new Map<string, number>();
  for (const t of titles) m.set(t.source, (m.get(t.source) ?? 0) + 1);
  return [...m].map(([source, count]) => ({ source, count })).sort((a, b) => a.source.localeCompare(b.source));
}

/** Selos do card: idioma e, se o nome indicar, Dublado/Legendado. */
export function titleBadges(t: Title): string[] {
  const badges: string[] = [];
  if (t.language === "ptbr") badges.push("PT-BR");
  else if (t.language === "en") badges.push("Inglês");
  const n = fold(t.name);
  if (/\bdublad[oa]\b|\bdub\b/.test(n)) badges.push("Dublado");
  else if (/\blegendad[oa]\b|\bleg\b/.test(n)) badges.push("Legendado");
  return badges;
}

/** Tipo de destino sugerido (seção 3.6). */
export function defaultMediaType(kind: TitleKind, seasons: Season[]): MediaType {
  if (kind === "anime") return "anime";
  return seasons.length > 0 ? "series" : "movie";
}

/**
 * Áudios oferecidos no painel. Filme de catálogo (StartFlix etc.) não tem temporadas, então
 * `seasons` não traz áudios; a fonte aceita `--audio` mesmo assim e, sem ele, entrega o
 * legendado. Por isso o filme de catálogo oferece os dois.
 */
export function titleAudios(kind: TitleKind, seasons: Season[], sourceSeason: number | undefined): string[] {
  if (seasons.length === 0) return kind === "catalog" ? ["Dublado", "Legendado"] : [];
  return seasons.find((s) => s.number === sourceSeason)?.audios ?? [];
}

/**
 * Lê um filtro de episódios como `1-12`, `3, 5, 7-9` ou `1.5` (vírgula separa). Devolve
 * `undefined` para texto vazio (sem filtro) e `null` se for inválido.
 */
export function parseRange(input: string): ((n: number) => boolean) | undefined | null {
  const s = input.trim();
  if (!s) return undefined;
  const parts = s.split(/[,;\s]+/).filter(Boolean);
  const tests: ((n: number) => boolean)[] = [];
  for (const p of parts) {
    const m = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?)?)?$/.exec(p);
    if (!m) return null;
    const a = Number(m[1]);
    if (p.includes("-")) {
      const b = m[2] === undefined ? Infinity : Number(m[2]);
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      tests.push((n) => n >= lo && n <= hi);
    } else {
      tests.push((n) => n === a);
    }
  }
  return (n) => tests.some((t) => t(n));
}

/** Número de um rótulo de episódio, ou NaN se não tiver ("Especial"). */
export function episodeNum(label: string): number {
  return /^\d+(?:[.,]\d+)?$/.test(label.trim()) ? Number(label.trim().replace(",", ".")) : NaN;
}

const sameName = (a: string, b: string) => fold(safeName(a)) === fold(b);

/**
 * Episódios que já existem na biblioteca para o destino escolhido (mesmo
 * tipo, nome sanitizado e temporada). Episódio fracionário (`1.5`) é
 * gravado em `Season 00`; ver seção 4.2.
 */
export function downloadedEpisodes(
  library: LibraryItem[] | undefined,
  type: MediaType,
  showName: string,
  season: number,
): Set<string> {
  const out = new Set<string>();
  if (!library || type === "movie") return out;
  const item = library.find((l) => l.type === type && sameName(showName, l.name));
  if (!item) return out;
  for (const s of item.seasons) {
    for (const e of s.episodes) {
      if (s.number === season) out.add(String(Number(e)));
      if (s.number === 0 && e.includes(".")) out.add(e);
    }
  }
  return out;
}

/** O filme já está na biblioteca (pasta `<Nome>` ou `<Nome> (<Ano>)`)? */
export function movieDownloaded(library: LibraryItem[] | undefined, showName: string, year?: number): boolean {
  if (!library) return false;
  const name = year ? `${showName} (${year})` : showName;
  return library.some((l) => l.type === "movie" && sameName(name, l.name));
}

export type JobFilter = "active" | "done" | "failed" | "all";

export const isActive = (j: Job) => j.status === "queued" || j.status === "running";

export function filterJobs(jobs: Job[], f: JobFilter): Job[] {
  switch (f) {
    case "active":
      return jobs.filter(isActive);
    case "done":
      return jobs.filter((j) => j.status === "done");
    case "failed":
      return jobs.filter((j) => j.status === "failed" || j.status === "partial" || j.status === "canceled");
    default:
      return jobs;
  }
}

/** Progresso do job inteiro em %: itens concluídos + parcial do atual, sobre todos os itens. */
export function jobProgress(job: Job): number {
  const items = job.items;
  if (items.length === 0) return 0;
  const sum = items.reduce((acc, i) => acc + (i.status === "done" ? 100 : i.status === "running" ? (i.pct ?? 0) : 0), 0);
  return Math.round(sum / items.length);
}

export function formatBytes(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: i >= 3 ? 1 : 0 })} ${units[i]}`;
}

export function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}
