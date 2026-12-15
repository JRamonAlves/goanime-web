import { useMemo, useState } from "react";
import type { LibraryItem, MediaType } from "@goanime-web/shared";
import { pad } from "@goanime-web/shared/names";
import { useLibrary } from "../api.ts";
import { episodeNum, fold, formatBytes } from "../lib/logic.ts";
import { Badge, Button, Chip, Empty, ErrorBox, inputClass, Spinner } from "../ui.tsx";

const TYPES: { value: MediaType | "all"; label: string }[] = [
  { value: "all", label: "Tudo" },
  { value: "anime", label: "Anime" },
  { value: "series", label: "Séries" },
  { value: "movie", label: "Filmes" },
];
const TYPE_LABEL: Record<MediaType, string> = { anime: "Anime", series: "Série", movie: "Filme" };

export function LibraryTab() {
  const library = useLibrary();
  const [type, setType] = useState<MediaType | "all">("all");
  const [text, setText] = useState("");
  const list = useMemo(() => {
    const words = fold(text).split(/\s+/).filter(Boolean);
    return (library.data ?? [])
      .filter((l) => type === "all" || l.type === type)
      .filter((l) => words.every((w) => fold(l.name).includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [library.data, type, text]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {TYPES.map((t) => (
          <Chip key={t.value} active={type === t.value} onClick={() => setType(t.value)}>
            {t.label}
          </Chip>
        ))}
        <input
          className={`${inputClass} w-full sm:ml-auto sm:w-56`}
          placeholder="Filtrar por nome"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Filtrar biblioteca"
        />
        <Button variant="ghost" onClick={() => library.refetch()} disabled={library.isFetching}>
          Atualizar
        </Button>
      </div>
      {library.isLoading && <Spinner />}
      <ErrorBox error={library.error} />
      {library.isSuccess && list.length === 0 && <Empty>Nada na biblioteca com esse filtro.</Empty>}
      <ul className="grid gap-3 md:grid-cols-2">
        {list.map((l) => (
          <li key={`${l.type}/${l.name}`}>
            <LibraryCard item={l} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function LibraryCard({ item }: { item: LibraryItem }) {
  const count = item.seasons.reduce((n, s) => n + s.episodes.length, 0);
  return (
    <article className="h-full rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{item.name}</h3>
        <Badge tone={item.type === "movie" ? "sky" : item.type === "anime" ? "violet" : "zinc"}>{TYPE_LABEL[item.type]}</Badge>
      </div>
      <p className="mt-0.5 text-xs text-zinc-500">
        {item.type !== "movie" && `${count} episódio(s) · `}
        {formatBytes(item.sizeBytes)} · atualizado em {new Date(item.updatedAt).toLocaleDateString("pt-BR")}
      </p>
      {item.seasons.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {item.seasons.map((s) => (
            <div key={s.number} className="flex gap-2 text-xs">
              <span className="w-12 shrink-0 text-zinc-400">{s.number === 0 ? "Extras" : `T${pad(s.number)}`}</span>
              <div className="flex flex-wrap gap-1">
                {[...s.episodes]
                  .sort((a, b) => episodeNum(a) - episodeNum(b))
                  .map((e) => (
                    <span key={e} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-300">
                      {e}
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
