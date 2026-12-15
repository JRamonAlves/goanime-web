import { useMemo, useState, type FormEvent } from "react";
import type { Scope, Title } from "@goanime-web/shared";
import { useSearch } from "../api.ts";
import {
  emptyFilters,
  filterTitles,
  sourceCounts,
  titleBadges,
  type KindFilter,
  type LangFilter,
  type SortOrder,
  type TitleFilters,
} from "../lib/logic.ts";
import { Badge, Button, Chip, Empty, ErrorBox, inputClass, Spinner } from "../ui.tsx";

const SCOPES: { value: Scope; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "ptbr", label: "PT-BR" },
  { value: "movietv", label: "Filmes e Séries" },
];

export function SearchTab({ onOpen }: { onOpen: (t: Title) => void }) {
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState<{ q: string; scope: Scope }>({ q: "", scope: "all" });
  const [filters, setFilters] = useState<TitleFilters>(emptyFilters);
  const search = useSearch(query.q, query.scope);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q) return;
    setFilters(emptyFilters);
    setQuery({ q, scope });
  };

  const results = useMemo(() => search.data ?? [], [search.data]);
  const visible = useMemo(() => filterTitles(results, filters), [results, filters]);
  const sources = useMemo(() => sourceCounts(results), [results]);
  const set = (p: Partial<TitleFilters>) => setFilters((f) => ({ ...f, ...p }));
  const toggleSource = (s: string) =>
    set({ sources: filters.sources.includes(s) ? filters.sources.filter((x) => x !== s) : [...filters.sources, s] });

  return (
    <section className="space-y-4">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <input
          className={`${inputClass} min-w-0 flex-1`}
          placeholder="Nome do anime, série ou filme"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          aria-label="Buscar"
          autoFocus
        />
        <select
          className={inputClass}
          value={scope}
          onChange={(e) => setScope(e.target.value as Scope)}
          aria-label="Escopo"
        >
          {SCOPES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <Button variant="primary" type="submit" disabled={!input.trim() || search.isFetching}>
          Buscar
        </Button>
      </form>

      {search.isFetching && <Spinner label="Buscando nas fontes… (pode levar alguns segundos)" />}
      <ErrorBox error={search.error} />

      {results.length > 0 && (
        <div className="space-y-3 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputClass} w-full sm:w-56`}
              placeholder="Filtrar resultados"
              value={filters.text}
              onChange={(e) => set({ text: e.target.value })}
              aria-label="Filtrar resultados"
            />
            <select
              className={inputClass}
              value={filters.language}
              onChange={(e) => set({ language: e.target.value as LangFilter })}
              aria-label="Idioma"
            >
              <option value="all">Todos os idiomas</option>
              <option value="ptbr">PT-BR</option>
              <option value="en">Inglês</option>
            </select>
            <select
              className={inputClass}
              value={filters.kind}
              onChange={(e) => set({ kind: e.target.value as KindFilter })}
              aria-label="Tipo"
            >
              <option value="all">Todos os tipos</option>
              <option value="anime">Anime</option>
              <option value="catalog">Catálogo (filmes e séries)</option>
            </select>
            <select
              className={inputClass}
              value={filters.sort}
              onChange={(e) => set({ sort: e.target.value as SortOrder })}
              aria-label="Ordenar"
            >
              <option value="relevance">Relevância</option>
              <option value="name">Nome</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-zinc-500">Fontes:</span>
            {sources.map((s) => (
              <Chip key={s.source} active={filters.sources.includes(s.source)} onClick={() => toggleSource(s.source)}>
                {s.source} <span className="text-zinc-500">{s.count}</span>
              </Chip>
            ))}
            {JSON.stringify(filters) !== JSON.stringify(emptyFilters) && (
              <Button variant="ghost" className="ml-auto text-xs" onClick={() => setFilters(emptyFilters)}>
                Limpar filtros
              </Button>
            )}
          </div>
        </div>
      )}

      {search.isSuccess && !search.isFetching && (
        <p className="text-xs text-zinc-500">
          {visible.length === results.length
            ? `${results.length} resultado(s)`
            : `${visible.length} de ${results.length} resultado(s)`}
        </p>
      )}
      {search.isSuccess && results.length === 0 && <Empty>Nada encontrado para “{query.q}”.</Empty>}
      {results.length > 0 && visible.length === 0 && <Empty>Nenhum resultado com esses filtros.</Empty>}

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {visible.map((t) => (
          <li key={t.id}>
            <TitleCard title={t} onClick={() => onOpen(t)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function TitleCard({ title, onClick }: { title: Title; onClick: () => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex h-full w-full flex-col overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 text-left transition-colors hover:border-violet-500"
    >
      <div className="aspect-[2/3] w-full bg-zinc-800">
        {title.imageUrl && !broken ? (
          <img
            src={title.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center p-2 text-center text-xs text-zinc-500">sem capa</div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <p className="line-clamp-2 text-sm font-medium group-hover:text-violet-200">{title.name}</p>
        <p className="text-xs text-zinc-500">{title.source}</p>
        <div className="mt-auto flex flex-wrap gap-1">
          {title.kind === "catalog" && <Badge tone="sky">Catálogo</Badge>}
          {titleBadges(title).map((b) => (
            <Badge key={b} tone={b === "Dublado" ? "violet" : b === "PT-BR" ? "green" : "zinc"}>
              {b}
            </Badge>
          ))}
        </div>
      </div>
    </button>
  );
}
