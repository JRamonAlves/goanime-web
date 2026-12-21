// Lógica pura da UI (filtros, intervalos, "já baixado"), testada no vitest.
import type {
  DeleteLibraryResponse,
  Job,
  JobItem,
  LibraryEpisodeRef,
  LibraryItem,
  MediaType,
  Season,
  Title,
  TitleKind,
  TitleMeta,
} from "@goanime-web/shared";
import { cleanTitle, safeName } from "@goanime-web/shared/names";

export type LangFilter = "all" | "ptbr" | "en";
export type KindFilter = "all" | TitleKind;
export type SortOrder = "relevance" | "name" | "rating" | "year";

export interface TitleFilters {
  text: string;
  sources: string[];
  language: LangFilter;
  kind: KindFilter;
  /** Ano de lançamento (dos metadados); `undefined` = qualquer. */
  year?: number;
  sort: SortOrder;
}

export const emptyFilters: TitleFilters = { text: "", sources: [], language: "all", kind: "all", sort: "relevance" };

/** Metadados por id de título (`null` = sem dados). */
export type MetaMap = Partial<Record<string, TitleMeta | null>>;

/** Minúsculas e sem acentos, para comparar textos. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/**
 * Filtra e ordena os resultados no cliente, sem nova busca. Ano e nota vêm dos
 * metadados; títulos sem o dado ficam no fim ao ordenar por ele.
 */
export function filterTitles(titles: Title[], f: TitleFilters, meta: MetaMap = {}): Title[] {
  const words = fold(f.text).split(/\s+/).filter(Boolean);
  const out = titles.filter((t) => {
    if (f.sources.length > 0 && !f.sources.includes(t.source)) return false;
    if (f.language !== "all" && t.language !== f.language) return false;
    if (f.kind !== "all" && t.kind !== f.kind) return false;
    if (f.year !== undefined && meta[t.id]?.year !== f.year) return false;
    const name = fold(t.name);
    return words.every((w) => name.includes(w));
  });
  const by = (key: "rating" | "year") => (t: Title) => meta[t.id]?.[key] ?? -Infinity;
  if (f.sort === "name") out.sort((a, b) => cleanForSort(a.name).localeCompare(cleanForSort(b.name), "pt-BR"));
  if (f.sort === "rating" || f.sort === "year") {
    const v = by(f.sort);
    out.sort((a, b) => v(b) - v(a));
  }
  return out;
}

/** Anos de lançamento presentes nos resultados, do mais novo ao mais antigo. */
export function availableYears(titles: Title[], meta: MetaMap): number[] {
  const years = new Set<number>();
  for (const t of titles) {
    const y = meta[t.id]?.year;
    if (y) years.add(y);
  }
  return [...years].sort((a, b) => b - a);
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

/** O worker ainda vai mexer no job (polling ligado). */
export const isActive = (j: Job) => j.status === "queued" || j.status === "running";
/** Ainda tem episódio por baixar, inclusive pausado. */
export const isPending = (j: Job) => isActive(j) || j.status === "paused";
/** A tela precisa atualizar: job andando ou episódio ainda saindo depois de uma pausa. */
export const needsPolling = (j: Job) => isActive(j) || j.items.some((i) => i.status === "running");

export function filterJobs(jobs: Job[], f: JobFilter): Job[] {
  switch (f) {
    case "active":
      return jobs.filter(isPending);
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
  while (v >= 1000 && i < units.length - 1) {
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

/** Velocidade em unidades por segundo ("2,5 MB/s"); vazio sem velocidade. */
export function formatSpeed(bps: number | undefined): string {
  if (!bps || bps <= 0) return "";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let i = 0;
  let v = bps;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("pt-BR", { maximumFractionDigits: i >= 2 ? 1 : 0 })} ${units[i]}`;
}

/**
 * Segundos até o episódio terminar, pelos bytes que faltam e a velocidade.
 * Sem o tamanho total (HLS não informa), estima pelo que a porcentagem diz.
 */
export function etaSeconds(item: Pick<JobItem, "bytes" | "totalBytes" | "pct" | "speedBps">): number | undefined {
  if (!item.speedBps || item.speedBps <= 0) return undefined;
  const bytes = item.bytes ?? 0;
  const total = item.totalBytes || (item.pct && item.pct > 0 && bytes > 0 ? bytes / (item.pct / 100) : undefined);
  if (!total) return undefined;
  return Math.max(0, (total - bytes) / item.speedBps);
}

/** Nota de 0 a 10 com uma casa: "8,7". */
export function formatRating(r: number): string {
  return r.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function formatEta(sec: number | undefined): string {
  if (sec === undefined || !Number.isFinite(sec)) return "";
  if (sec < 60) return "menos de 1 min";
  const m = Math.ceil(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

export interface JobGroup {
  key: string;
  showName: string;
  mediaType: MediaType;
  imageUrl: string;
  /** Jobs do grupo, do mais recente ao mais antigo (ordem da API). */
  jobs: Job[];
}

/** Agrupa jobs do mesmo título e tipo de destino, na ordem da lista (mais recente primeiro). */
export function groupJobs(jobs: Job[]): JobGroup[] {
  const groups = new Map<string, JobGroup>();
  for (const j of jobs) {
    const key = `${j.mediaType}/${fold(safeName(j.showName))}`;
    const g = groups.get(key);
    if (g) {
      g.jobs.push(j);
      if (!g.imageUrl) g.imageUrl = j.title.imageUrl;
    } else {
      groups.set(key, { key, showName: safeName(j.showName), mediaType: j.mediaType, imageUrl: j.title.imageUrl, jobs: [j] });
    }
  }
  return [...groups.values()];
}

/**
 * Episódios que uma faixa como `1-12, 15, 20-` marca, na ordem da lista, sem os
 * já baixados e os sem número. `null` se a faixa for inválida; `[]` se vazia.
 */
export function markRange(episodes: string[], range: string, have: Set<string>): string[] | null {
  const test = parseRange(range);
  if (test === null) return null;
  if (test === undefined) return [];
  return episodes.filter((e) => {
    const n = episodeNum(e);
    return !Number.isNaN(n) && test(n) && !have.has(String(n));
  });
}

/** Shift+clique: os episódios numerados entre `from` e `to` (inclusive), na ordem da lista. */
export function spanBetween(episodes: string[], from: string, to: string): string[] {
  const numbered = episodes.filter((e) => !Number.isNaN(episodeNum(e)));
  const b = numbered.indexOf(to);
  if (b < 0) return [];
  const a = numbered.indexOf(from);
  if (a < 0) return [to];
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return numbered.slice(lo, hi + 1);
}

export interface ErrorText {
  /** O que aconteceu, em linguagem simples. */
  title: string;
  /** O que a pessoa pode fazer. */
  hint?: string;
}

const ERROR_RULES: { test: RegExp; title?: string; hint: string }[] = [
  {
    test: /^Sem conexão com o servidor/,
    title: "Sem conexão com o GoAnime Web",
    hint: "Confira se o container está rodando e recarregue a página.",
  },
  {
    test: /^Título expirado/,
    title: "Este título expirou",
    hint: "A busca guarda os títulos por 1 hora. Busque de novo e abra o título outra vez.",
  },
  {
    test: /demorou demais|timeout|timed out|parado há|sem resposta/i,
    hint: "Tente de novo em alguns segundos ou escolha o mesmo título em outra fonte.",
  },
  {
    test: /^O goanime-bridge não está disponível/,
    title: "O componente de download não respondeu",
    hint: "Reinicie o container. Se continuar, veja os logs com docker logs.",
  },
  { test: /^Pouco espaço em disco/, hint: "Libere espaço no disco ou reduza o espaço mínimo em Configurações." },
  {
    test: /^Não encontrado/,
    title: "A fonte não tem essa opção",
    hint: "Essa temporada ou esse áudio não existe nesta fonte. Escolha outra opção ou outra fonte.",
  },
  {
    test: /^A fonte falhou|^Resposta inesperada da fonte|HTTP 5\d\d|HTTP 403/,
    title: "A fonte falhou",
    hint: "O site da fonte pode estar fora do ar ou bloqueando. Tente mais tarde ou use outra fonte.",
  },
  { test: /^Nome inválido/, hint: "Use letras ou números no nome da pasta." },
];

/** Mensagem de erro da API em linguagem simples, com o que fazer. */
export function describeError(err: unknown): ErrorText {
  const msg = (err instanceof Error ? err.message : String(err)).trim();
  for (const r of ERROR_RULES) {
    if (r.test.test(msg)) return { title: r.title ?? msg, hint: r.hint };
  }
  return { title: msg };
}

const withoutYear = (name: string) => name.replace(/\s\(\d{4}\)$/, "");

/**
 * Pasta da biblioteca que corresponde a um título da busca: mesmo nome limpo
 * e um tipo compatível (anime → anime; catálogo → série ou filme).
 */
export function libraryMatch(title: Title, library: LibraryItem[] | undefined): LibraryItem | undefined {
  if (!library) return undefined;
  const name = fold(cleanTitle(title.name));
  if (!name) return undefined;
  const types: MediaType[] = title.kind === "anime" ? ["anime"] : ["series", "movie"];
  const candidates = library.filter((l) => types.includes(l.type));
  // Nome igual primeiro; sem o " (Ano)" da pasta de filme só depois.
  return (
    candidates.find((l) => fold(l.name) === name) ?? candidates.find((l) => fold(withoutYear(l.name)) === name)
  );
}

// O TMDB serve várias larguras pelo mesmo caminho; "original" pesa megabytes
// e deixa a grade de capas lenta. Outros endereços passam como estão.
const TMDB_SIZE = /^(https:\/\/image\.tmdb\.org\/t\/p\/)[^/]+\//;
export function imageAt(url: string | undefined, width: 342 | 500 | 780): string | undefined {
  return url?.replace(TMDB_SIZE, `$1w${width}/`);
}

/** Estado do polling de metadados entre uma resposta e outra. */
export interface MetaPoll {
  key: string;
  updateCount: number;
  answered: number;
  idle: number;
}

const META_POLL_MS = 20_000;
/** Voltas seguidas sem título novo antes de desistir (6 × 20 s = 2 min). */
const META_MAX_IDLE = 6;

/**
 * Decide se pede os metadados de novo. O AniList libera 25 títulos por
 * minuto, então numa busca grande várias voltas não trazem nada: só desiste
 * depois de 2 min sem nenhum título novo, não por um número fixo de voltas.
 * `null` conta como respondido (não achado é definitivo).
 */
export function nextMetaPoll(
  prev: MetaPoll | undefined,
  key: string,
  ids: string[],
  data: MetaMap | Record<string, unknown>,
  updateCount: number,
): { poll: MetaPoll; delay: number | false } {
  const answered = ids.filter((id) => id in data).length;
  if (prev && prev.key === key && prev.updateCount === updateCount) {
    return { poll: prev, delay: answered < ids.length && prev.idle < META_MAX_IDLE ? META_POLL_MS : false };
  }
  const same = prev?.key === key;
  const idle = same && answered <= prev.answered ? prev.idle + 1 : 0;
  const poll = { key, updateCount, answered, idle };
  return { poll, delay: answered < ids.length && idle < META_MAX_IDLE ? META_POLL_MS : false };
}

// Exclusão na Biblioteca.

/** Chave de um episódio no disco na seleção da Biblioteca. */
export const episodeKey = (season: number, episode: string) => `${season}/${episode}`;

/** Episódios selecionados, no formato do `POST /api/library/delete`. */
export function episodeRefs(keys: Iterable<string>): LibraryEpisodeRef[] {
  return [...keys].map((k) => {
    const i = k.indexOf("/");
    return { season: Number(k.slice(0, i)), episode: k.slice(i + 1) };
  });
}

/** Marca todas as chaves; se já estavam todas marcadas, desmarca. */
export function toggleAll(selected: ReadonlySet<string>, keys: string[]): Set<string> {
  const next = new Set(selected);
  const all = keys.length > 0 && keys.every((k) => next.has(k));
  for (const k of keys) {
    if (all) next.delete(k);
    else next.add(k);
  }
  return next;
}

/**
 * Pastas que a exclusão dos episódios marcados apaga inteiras, porque ficam
 * sem vídeo: as temporadas, ou o título todo quando não sobra nenhum.
 */
export function emptiedFolders(item: LibraryItem, keys: Iterable<string>): { title: boolean; seasons: number[] } {
  const set = new Set(keys);
  const full = item.seasons.filter((s) => s.episodes.length > 0 && s.episodes.every((e) => set.has(episodeKey(s.number, e))));
  const title = full.length > 0 && full.length === item.seasons.filter((s) => s.episodes.length > 0).length;
  return { title, seasons: title ? [] : full.map((s) => s.number) };
}

/** Frase do que foi apagado, para o aviso depois da exclusão. */
export function deletedSummary(name: string, r: DeleteLibraryResponse): string {
  const freed = `${formatBytes(r.freedBytes)} liberados`;
  if (r.removedTitle) return `${name} saiu da biblioteca · ${freed}`;
  const what = r.deletedFiles === 1 ? "1 episódio apagado" : `${r.deletedFiles} episódios apagados`;
  return `${what} de ${name} · ${freed}`;
}
