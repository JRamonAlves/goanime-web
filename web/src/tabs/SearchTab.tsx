import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { LibraryItem, Scope, Title, TitleMeta } from "@goanime-web/shared";
import { cleanTitle } from "@goanime-web/shared/names";
import { useLibrary, useMeta, useSearch } from "../api.ts";
import {
  availableYears,
  emptyFilters,
  filterTitles,
  formatRating,
  libraryMatch,
  sourceCounts,
  titleBadges,
  type KindFilter,
  type LangFilter,
  type SortOrder,
  type TitleFilters,
} from "../lib/logic.ts";
import { Button, Chip, Cover, cx, Empty, ErrorBox, Icon, inputClass } from "../ui.tsx";

const SCOPES: { value: Scope; label: string }[] = [
  { value: "all", label: "Todas as fontes" },
  { value: "ptbr", label: "Só PT-BR" },
  { value: "movietv", label: "Filmes e séries" },
];

const KINDS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "Tudo" },
  { value: "anime", label: "Anime" },
  { value: "catalog", label: "Filmes e séries" },
];

const LANGS: { value: LangFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "ptbr", label: "PT-BR" },
  { value: "en", label: "Inglês" },
];

const SORTS: { value: SortOrder; label: string }[] = [
  { value: "relevance", label: "Relevância" },
  { value: "rating", label: "Nota" },
  { value: "year", label: "Mais novos" },
  { value: "name", label: "Nome" },
];

export function SearchTab({ onOpen }: { onOpen: (t: Title) => void }) {
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState<{ q: string; scope: Scope }>({ q: "", scope: "all" });
  const [filters, setFilters] = useState<TitleFilters>(emptyFilters);
  const [showFilters, setShowFilters] = useState(false);
  const search = useSearch(query.q, query.scope);
  const library = useLibrary();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q) return;
    setFilters(emptyFilters);
    setQuery({ q, scope });
    if (q === query.q && scope === query.scope) void search.refetch();
  };

  const results = useMemo(() => search.data ?? [], [search.data]);
  // Metadados: primeiro os títulos que passam nos filtros (o AniList libera poucos por minuto).
  const ids = useMemo(() => {
    const first = filterTitles(results, { ...filters, year: undefined, sort: "relevance" }).map((t) => t.id);
    const seen = new Set(first);
    return [...first, ...results.filter((t) => !seen.has(t.id)).map((t) => t.id)];
  }, [results, filters]);
  const meta = useMeta(ids);
  const metaMap = useMemo(() => meta.data ?? {}, [meta.data]);
  const visible = useMemo(() => filterTitles(results, filters, metaMap), [results, filters, metaMap]);
  const sources = useMemo(() => sourceCounts(results), [results]);
  const years = useMemo(() => availableYears(results, metaMap), [results, metaMap]);
  const set = (p: Partial<TitleFilters>) => setFilters((f) => ({ ...f, ...p }));
  const toggleSource = (s: string) =>
    set({ sources: filters.sources.includes(s) ? filters.sources.filter((x) => x !== s) : [...filters.sources, s] });
  const activeFilters =
    (filters.text ? 1 : 0) +
    filters.sources.length +
    (filters.language !== "all" ? 1 : 0) +
    (filters.kind !== "all" ? 1 : 0) +
    (filters.year !== undefined ? 1 : 0);

  const loading = search.isFetching;
  const hasResults = results.length > 0 && !loading;

  return (
    <section aria-label="Buscar títulos" className="space-y-6">
      <form onSubmit={submit} className="space-y-3">
        <div className="flex gap-2">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Nome do anime, série ou filme</span>
            <Icon.Search size={20} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <input
              className={cx(inputClass, "min-h-12 w-full pl-11 text-base")}
              placeholder="Nome do anime, série ou filme"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              enterKeyHint="search"
              autoFocus
            />
          </label>
          <Button variant="primary" size="lg" type="submit" disabled={!input.trim() || loading}>
            Buscar
          </Button>
        </div>
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">Onde buscar</legend>
          {SCOPES.map((s) => (
            <Chip key={s.value} active={scope === s.value} onClick={() => setScope(s.value)}>
              {s.label}
            </Chip>
          ))}
        </fieldset>
      </form>

      <div aria-live="polite" className="sr-only">
        {loading ? "Buscando nas fontes" : search.isSuccess ? `${results.length} resultado(s)` : ""}
      </div>

      {search.error && (
        <ErrorBox
          error={search.error}
          action={
            <Button size="sm" onClick={() => void search.refetch()}>
              <Icon.Retry size={16} /> Tentar de novo
            </Button>
          }
        />
      )}

      {!query.q && (
        <Empty title="Busque um anime, filme ou série">
          A busca procura em todas as fontes do GoAnime de uma vez. Depois abra o título, escolha áudio e temporada e mande
          baixar.
        </Empty>
      )}

      {loading && (
        <div>
          <p className="mb-4 text-sm text-muted">Buscando “{query.q}” nas fontes. Pode levar alguns segundos.</p>
          <ul className={GRID} aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => (
              <li key={i}>
                <div className="skeleton aspect-[2/3] rounded-xl" />
                <div className="skeleton mt-2.5 h-4 w-4/5 rounded" />
                <div className="skeleton mt-1.5 h-3 w-1/2 rounded" />
              </li>
            ))}
          </ul>
        </div>
      )}

      {search.isSuccess && !loading && results.length === 0 && (
        <Empty title={`Nada encontrado para “${query.q}”`}>
          Confira a grafia, tente o nome em inglês ou japonês, ou busque em “Todas as fontes”.
        </Empty>
      )}

      {hasResults && (
        <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8">
          <aside aria-label="Filtros" className="lg:sticky lg:top-20 lg:self-start">
            <div className="flex items-center justify-between gap-2 lg:hidden">
              <Button size="sm" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-controls="filtros">
                Filtros{activeFilters > 0 && ` (${activeFilters})`}
              </Button>
              <SortSelect value={filters.sort} onChange={(sort) => set({ sort })} />
            </div>
            <div id="filtros" className={cx("mt-4 space-y-5 lg:mt-0 lg:block", !showFilters && "hidden")}>
              <input
                className={cx(inputClass, "w-full")}
                placeholder="Filtrar resultados"
                value={filters.text}
                onChange={(e) => set({ text: e.target.value })}
                aria-label="Filtrar resultados por nome"
              />
              <FilterGroup label="Tipo">
                {KINDS.map((k) => (
                  <Chip key={k.value} active={filters.kind === k.value} onClick={() => set({ kind: k.value })}>
                    {k.label}
                  </Chip>
                ))}
              </FilterGroup>
              <FilterGroup label="Idioma">
                {LANGS.map((l) => (
                  <Chip key={l.value} active={filters.language === l.value} onClick={() => set({ language: l.value })}>
                    {l.label}
                  </Chip>
                ))}
              </FilterGroup>
              {years.length > 0 && (
                <label className="block space-y-2">
                  <span className="block text-[13px] font-semibold">Ano</span>
                  <select
                    className={cx(inputClass, "w-full")}
                    value={filters.year ?? ""}
                    onChange={(e) => set({ year: e.target.value ? Number(e.target.value) : undefined })}
                  >
                    <option value="">Qualquer ano</option>
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <FilterGroup label="Fonte">
                {sources.map((s) => (
                  <Chip key={s.source} active={filters.sources.includes(s.source)} onClick={() => toggleSource(s.source)}>
                    {s.source} <span className="tabular-nums text-faint">{s.count}</span>
                  </Chip>
                ))}
              </FilterGroup>
              {activeFilters > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setFilters((f) => ({ ...emptyFilters, sort: f.sort }))}>
                  Limpar filtros
                </Button>
              )}
            </div>
          </aside>

          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm text-muted">
                <span className="font-semibold text-ink tabular-nums">{visible.length}</span>
                {visible.length === results.length ? " resultado(s)" : ` de ${results.length} resultado(s)`} para “
                {query.q}”{meta.isFetching && " · lendo ano e nota…"}
              </p>
              <div className="hidden lg:block">
                <SortSelect value={filters.sort} onChange={(sort) => set({ sort })} />
              </div>
            </div>
            {visible.length === 0 ? (
              <Empty title="Nenhum resultado com esses filtros">
                <Button variant="ghost" size="sm" onClick={() => setFilters((f) => ({ ...emptyFilters, sort: f.sort }))}>
                  Limpar filtros
                </Button>
              </Empty>
            ) : (
              <ul className={GRID}>
                {visible.map((t) => (
                  <li key={t.id}>
                    <TitleCard
                      title={t}
                      meta={metaMap[t.id] ?? undefined}
                      owned={libraryMatch(t, library.data)}
                      onClick={() => onOpen(t)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const GRID = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4";

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[13px] font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </fieldset>
  );
}

function SortSelect({ value, onChange }: { value: SortOrder; onChange: (v: SortOrder) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      Ordenar por
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as SortOrder)}>
        {SORTS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function TitleCard({
  title,
  meta,
  owned,
  onClick,
}: {
  title: Title;
  meta?: TitleMeta;
  owned?: LibraryItem;
  onClick: () => void;
}) {
  const facts = [
    meta?.year,
    title.kind === "catalog" ? "Filme ou série" : undefined,
    ...titleBadges(title),
  ].filter(Boolean);
  return (
    <button type="button" onClick={onClick} className="group block w-full text-left">
      <div className="relative">
        <Cover
          src={title.imageUrl}
          label={cleanTitle(title.name)}
          className="aspect-[2/3] rounded-xl ring-1 ring-line transition group-hover:ring-2 group-hover:ring-accent"
        />
        {meta?.rating !== undefined && (
          <span className="absolute bottom-2 left-2 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-semibold text-white tabular-nums">
            <span aria-hidden="true">★ </span>
            <span className="sr-only">Nota </span>
            {formatRating(meta.rating)}
          </span>
        )}
        {owned && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-semibold text-white">
            <Icon.Check size={13} /> Na biblioteca
          </span>
        )}
      </div>
      <p className="mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug group-hover:text-accent-text">
        {cleanTitle(title.name) || title.name}
      </p>
      <p className="mt-0.5 text-[13px] text-muted">{facts.join(" · ")}</p>
      <p className="text-[13px] text-faint">{title.source}</p>
    </button>
  );
}
