import { useMemo, useState } from "react";
import type { LibraryEpisodeRef, LibraryItem, LibraryMeta, MediaType } from "@goanime-web/shared";
import { pad } from "@goanime-web/shared/names";
import { useDeleteMedia, useLibrary, useLibraryMeta } from "../api.ts";
import {
  deletedSummary,
  emptiedFolders,
  episodeKey,
  episodeNum,
  episodeRefs,
  fold,
  formatBytes,
  formatRating,
  toggleAll,
} from "../lib/logic.ts";
import { Button, Chip, ConfirmDialog, Cover, cx, Empty, ErrorBox, Icon, inputClass, Notice, Spinner, Tag } from "../ui.tsx";

const TYPES: { value: MediaType | "all"; label: string }[] = [
  { value: "all", label: "Tudo" },
  { value: "anime", label: "Anime" },
  { value: "series", label: "Séries" },
  { value: "movie", label: "Filmes" },
];
const TYPE_LABEL: Record<MediaType, string> = { anime: "Anime", series: "Série", movie: "Filme" };
const keyOf = (l: LibraryItem) => `${l.type}/${l.name}`;
const episodeCount = (l: LibraryItem) => l.seasons.reduce((n, s) => n + s.episodes.length, 0);
/** A capa do download (a que foi escolhida na busca) vence a do Jellyfin ou do AniList. */
const coverOf = (l: LibraryItem, meta?: LibraryMeta) => l.imageUrl ?? meta?.imageUrl;
/** O ano já está no nome da pasta de filme (`Nome (2018)`): não repete. */
const yearLabel = (l: LibraryItem, meta?: LibraryMeta) =>
  meta?.year && !l.name.includes(`(${meta.year})`) ? meta.year : undefined;

export function LibraryTab({ onSearch }: { onSearch: () => void }) {
  const library = useLibrary();
  const [type, setType] = useState<MediaType | "all">("all");
  const [text, setText] = useState("");
  const [selectedKey, setSelectedKey] = useState<string>();
  const [deleted, setDeleted] = useState<{ text: string; warning?: string }>();
  // A exclusão fica aqui, e não no detalhe: a biblioteca pode atualizar e fechar
  // o detalhe antes da resposta, e o aviso do que foi apagado não se perde.
  const del = useDeleteMedia();
  const remove = async (item: LibraryItem, episodes?: LibraryEpisodeRef[]) => {
    const r = await del.mutateAsync({ type: item.type, name: item.name, episodes });
    setDeleted({ text: deletedSummary(item.name, r), warning: r.warning });
  };
  const all = useMemo(() => library.data ?? [], [library.data]);
  const list = useMemo(() => {
    const words = fold(text).split(/\s+/).filter(Boolean);
    return all
      .filter((l) => type === "all" || l.type === type)
      .filter((l) => words.every((w) => fold(l.name).includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [all, type, text]);
  // Só vale o que ainda passa pelos filtros: trocar o tipo ou a busca não deixa um detalhe escondido na frente.
  const selected = list.find((l) => keyOf(l) === selectedKey);
  // Na ordem da tela: o AniList responde aos poucos, e o que está visível vem primeiro.
  const keys = useMemo(() => list.map(keyOf), [list]);
  const metaMap = useLibraryMeta(keys).data ?? {};
  const totalSize = all.reduce((n, l) => n + l.sizeBytes, 0);

  return (
    <section aria-label="Biblioteca" className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5">
          {TYPES.map((t) => (
            <Chip key={t.value} active={type === t.value} onClick={() => setType(t.value)}>
              {t.label}{" "}
              <span className="tabular-nums text-faint">
                {t.value === "all" ? all.length : all.filter((l) => l.type === t.value).length}
              </span>
            </Chip>
          ))}
        </div>
        <label className="relative w-full sm:ml-auto sm:w-64">
          <span className="sr-only">Buscar na biblioteca</span>
          <Icon.Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input
            className={cx(inputClass, "w-full pl-9")}
            placeholder="Buscar na biblioteca"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <Button variant="ghost" onClick={() => void library.refetch()} disabled={library.isFetching}>
          <Icon.Retry size={16} /> Atualizar
        </Button>
      </div>

      {deleted && (
        <Notice
          tone={deleted.warning ? "warn" : "ok"}
          action={
            <Button variant="ghost" size="sm" onClick={() => setDeleted(undefined)} aria-label="Fechar aviso" className="w-8 px-0">
              <Icon.Close size={16} />
            </Button>
          }
        >
          <p className="font-medium">{deleted.text}</p>
          {deleted.warning && <p className="mt-0.5 text-muted">Os arquivos foram apagados, mas o Jellyfin não foi avisado: {deleted.warning}</p>}
        </Notice>
      )}

      {library.isSuccess && all.length > 0 && (
        <p className="text-sm text-muted">
          <span className="font-semibold text-ink tabular-nums">{all.length}</span> título(s) ·{" "}
          <span className="tabular-nums">{formatBytes(totalSize)}</span> no disco
        </p>
      )}

      {library.isLoading && <Spinner label="Lendo as pastas da biblioteca…" />}
      {library.error && <ErrorBox error={library.error} />}
      {library.isSuccess && all.length === 0 && (
        <Empty title="A biblioteca está vazia">
          <p>O que você baixar aparece aqui, lido direto das pastas de anime, séries e filmes.</p>
          <Button variant="primary" className="mt-4" onClick={onSearch}>
            <Icon.Search size={16} /> Ir para a busca
          </Button>
        </Empty>
      )}
      {library.isSuccess && all.length > 0 && list.length === 0 && <Empty title="Nada com esse filtro" />}

      {list.length > 0 && (
        <div className={cx("grid gap-6", selected && "lg:grid-cols-[minmax(0,1fr)_24rem]")}>
          <ul
            className={cx(
              "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4",
              selected ? "max-lg:hidden xl:grid-cols-4 lg:grid-cols-3" : "xl:grid-cols-6 lg:grid-cols-5",
            )}
          >
            {list.map((l) => {
              const k = keyOf(l);
              const isSel = k === selectedKey;
              const meta = metaMap[k] ?? undefined;
              const facts = [
                TYPE_LABEL[l.type],
                yearLabel(l, meta),
                l.type !== "movie" ? `${episodeCount(l)} ep.` : undefined,
                formatBytes(l.sizeBytes),
              ].filter(Boolean);
              return (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => setSelectedKey(isSel ? undefined : k)}
                    aria-pressed={isSel}
                    className="group block w-full text-left"
                  >
                    <div className="relative">
                      <Cover
                        src={coverOf(l, meta)}
                        label={l.name}
                        className={cx(
                          "aspect-[2/3] rounded-xl ring-1 ring-line transition group-hover:ring-2 group-hover:ring-accent",
                          isSel && "ring-2 ring-accent",
                        )}
                      />
                      {meta?.rating !== undefined && (
                        <span className="absolute bottom-2 left-2 rounded-md bg-black/75 px-1.5 py-0.5 text-xs font-semibold text-white tabular-nums">
                          <span aria-hidden="true">★ </span>
                          <span className="sr-only">Nota </span>
                          {formatRating(meta.rating)}
                        </span>
                      )}
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug">{l.name}</p>
                    <p className="mt-0.5 text-[13px] text-muted">{facts.join(" · ")}</p>
                  </button>
                </li>
              );
            })}
          </ul>
          {selected && (
            <Detail
              key={keyOf(selected)}
              item={selected}
              meta={metaMap[keyOf(selected)] ?? undefined}
              onClose={() => setSelectedKey(undefined)}
              deleting={del.isPending}
              deleteError={del.error}
              onResetDelete={del.reset}
              onDelete={(episodes) => remove(selected, episodes)}
            />
          )}
        </div>
      )}
    </section>
  );
}

const SOURCE_NOTE: Record<LibraryMeta["source"], string> = {
  jellyfin: "Sinopse e nota do Jellyfin.",
  anilist: "Sinopse e nota do AniList.",
  wikipedia: "Resumo da Wikipédia.",
};

function Detail({
  item,
  meta,
  onClose,
  deleting,
  deleteError,
  onResetDelete,
  onDelete,
}: {
  item: LibraryItem;
  meta?: LibraryMeta;
  onClose: () => void;
  deleting: boolean;
  deleteError: unknown;
  onResetDelete: () => void;
  /** Rejeita com o erro, que também chega em `deleteError`. */
  onDelete: (episodes?: LibraryEpisodeRef[]) => Promise<void>;
}) {
  const [marked, setMarked] = useState<Set<string>>(() => new Set());
  const [confirm, setConfirm] = useState<"title" | "episodes">();
  // Episódio que saiu do disco por fora (outra aba, Atualizar) sai da seleção.
  const onDisk = useMemo(
    () => new Set(item.seasons.flatMap((s) => s.episodes.map((e) => episodeKey(s.number, e)))),
    [item.seasons],
  );
  const picked = [...marked].filter((k) => onDisk.has(k));
  const count = episodeCount(item);
  const [more, setMore] = useState(false);
  const long = (meta?.synopsis?.length ?? 0) > 280;
  const year = yearLabel(item, meta);

  const openConfirm = (what: "title" | "episodes") => {
    onResetDelete();
    setConfirm(what);
  };
  const run = () =>
    onDelete(confirm === "episodes" ? episodeRefs(picked) : undefined).then(
      () => {
        setConfirm(undefined);
        setMarked(new Set());
      },
      () => undefined, // o erro aparece no diálogo
    );

  return (
    <aside
      aria-label={item.name}
      className="relative self-start rounded-2xl border border-line bg-surface p-5 lg:sticky lg:top-20"
    >
      <Button variant="ghost" size="sm" onClick={onClose} className="-ml-2 mb-3 lg:hidden">
        <Icon.Back size={18} /> Voltar
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={onClose}
        aria-label="Fechar detalhes"
        className="absolute right-3 top-3 hidden w-8 px-0 lg:inline-flex"
      >
        <Icon.Close size={18} />
      </Button>
      <div className="flex gap-4 lg:pr-8">
        <Cover src={coverOf(item, meta)} label="" className="aspect-[2/3] w-20 shrink-0 rounded-lg ring-1 ring-line" />
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-tight">{item.name}</h3>
          <p className="mt-1 text-[13px] text-muted">
            {meta?.rating !== undefined && (
              <span className="font-semibold text-ink">
                <span aria-hidden="true" className="text-accent-text">
                  ★{" "}
                </span>
                {formatRating(meta.rating)}
                <span className="font-normal text-muted">/10</span>
                {" · "}
              </span>
            )}
            {TYPE_LABEL[item.type]}
            {year && ` · ${year}`}
            {item.type !== "movie" && ` · ${count} episódio(s)`}
          </p>
          <p className="text-[13px] text-muted">
            {formatBytes(item.sizeBytes)} · atualizado em {new Date(item.updatedAt).toLocaleDateString("pt-BR")}
          </p>
        </div>
      </div>
      {meta?.genres && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {meta.genres.slice(0, 5).map((g) => (
            <Tag key={g}>{g}</Tag>
          ))}
        </div>
      )}
      {meta?.synopsis && (
        <div className="mt-4">
          <p
            className={cx("text-sm leading-relaxed text-muted", !more && long && "line-clamp-5")}
            lang={meta.lang}
          >
            {meta.synopsis}
          </p>
          {long && (
            <button
              type="button"
              onClick={() => setMore((v) => !v)}
              className="mt-1 text-sm font-medium text-accent-text underline-offset-2 hover:underline"
              aria-expanded={more}
            >
              {more ? "Mostrar menos" : "Ler sinopse inteira"}
            </button>
          )}
          <p className="mt-2 text-xs text-faint">{SOURCE_NOTE[meta.source]}</p>
        </div>
      )}
      {item.seasons.length > 0 && (
        <div className="mt-5 space-y-4">
          <p className="text-[13px] text-muted">Toque nos episódios para escolher quais apagar.</p>
          {item.seasons.map((s) => {
            const keys = s.episodes.map((e) => episodeKey(s.number, e));
            const allMarked = keys.every((k) => marked.has(k));
            const label = s.number === 0 ? "Especiais" : `Temporada ${pad(s.number)}`;
            return (
              <div key={s.number}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="text-[13px] font-semibold">
                    {label}
                    <span className="font-normal text-muted"> · {s.episodes.length} ep.</span>
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-mr-2"
                    onClick={() => setMarked((m) => toggleAll(m, keys))}
                    aria-label={`${allMarked ? "Desmarcar" : "Marcar"} todos de ${label}`}
                  >
                    {allMarked ? "Desmarcar" : "Marcar todos"}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {[...s.episodes]
                    .sort((a, b) => episodeNum(a) - episodeNum(b))
                    .map((e) => {
                      const k = episodeKey(s.number, e);
                      const on = marked.has(k);
                      return (
                        <button
                          key={e}
                          type="button"
                          aria-pressed={on}
                          aria-label={`Episódio ${e}, ${label}`}
                          onClick={() => setMarked((m) => toggleAll(m, [k]))}
                          className={cx(
                            "min-h-8 min-w-9 rounded-md border px-1.5 text-center text-xs font-medium tabular-nums transition-colors",
                            on ? "border-danger bg-danger-soft text-danger" : "border-transparent bg-raised hover:border-line-strong",
                          )}
                        >
                          {e}
                        </button>
                      );
                    })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {picked.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2">
          <p className="mr-auto text-[13px] font-medium tabular-nums">
            {picked.length === 1 ? "1 episódio marcado" : `${picked.length} episódios marcados`}
          </p>
          <Button variant="ghost" size="sm" onClick={() => setMarked(new Set())}>
            Limpar
          </Button>
          <Button variant="danger" size="sm" onClick={() => openConfirm("episodes")}>
            <Icon.Trash size={15} /> Apagar
          </Button>
        </div>
      )}

      <div className="mt-5 border-t border-line pt-4">
        <Button variant="danger" size="sm" onClick={() => openConfirm("title")}>
          <Icon.Trash size={15} /> {item.type === "movie" ? "Apagar filme do disco" : "Apagar título do disco"}
        </Button>
      </div>

      {confirm && (
        <ConfirmDialog
          title={
            confirm === "title"
              ? `Apagar ${item.name}?`
              : `Apagar ${picked.length === 1 ? "1 episódio" : `${picked.length} episódios`} de ${item.name}?`
          }
          confirmLabel="Apagar do disco"
          busyLabel="Apagando…"
          busy={deleting}
          error={deleteError}
          onConfirm={run}
          onClose={() => setConfirm(undefined)}
        >
          {confirm === "title" ? (
            <p>
              A pasta inteira sai do disco
              {item.type !== "movie" && <>, com {count === 1 ? "1 episódio" : `${count} episódios`}</>} (
              {formatBytes(item.sizeBytes)}), e com ela pôster, metadados e o que mais tiver dentro.
            </p>
          ) : (
            <>
              <MarkedList item={item} keys={picked} />
              <p>Legendas e arquivos do Jellyfin com o mesmo nome vão junto.</p>
              <FolderCleanup item={item} keys={picked} />
            </>
          )}
          <p>Não dá para desfazer.</p>
        </ConfirmDialog>
      )}
    </aside>
  );
}

/** Aviso de pasta que sai inteira porque fica sem vídeo (temporada ou o título todo). */
function FolderCleanup({ item, keys }: { item: LibraryItem; keys: string[] }) {
  const { title, seasons } = emptiedFolders(item, keys);
  const tail = "com pôster, metadados e o que mais tiver dentro.";
  if (title) {
    return <p className="font-medium text-warn">São todos os episódios: a pasta do título sai inteira, {tail}</p>;
  }
  // A tela agrupa por número no nome do arquivo; o servidor limpa por pasta. Sem
  // como saber a pasta de cada vídeo aqui, a regra vai escrita sempre, junto do
  // aviso das temporadas que dá para ver pela listagem.
  const rule = <p>Uma pasta que ficar sem nenhum vídeo sai inteira, {tail}</p>;
  if (seasons.length === 0) return rule;
  const names = seasons.map((n) => (n === 0 ? "Especiais" : `Temporada ${pad(n)}`));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`;
  return (
    <>
      <p className="font-medium text-warn">
        {list} {names.length === 1 ? "fica sem episódio: a pasta sai inteira" : "ficam sem episódio: as pastas saem inteiras"},{" "}
        {tail}
      </p>
      {rule}
    </>
  );
}

/** Episódios marcados, por temporada: "Temporada 01: 1, 2, 10". */
function MarkedList({ item, keys }: { item: LibraryItem; keys: string[] }) {
  const set = new Set(keys);
  return (
    <ul className="space-y-0.5 text-ink">
      {item.seasons.map((s) => {
        const eps = s.episodes.filter((e) => set.has(episodeKey(s.number, e))).sort((a, b) => episodeNum(a) - episodeNum(b));
        if (eps.length === 0) return null;
        return (
          <li key={s.number}>
            <span className="font-medium">{s.number === 0 ? "Especiais" : `Temporada ${pad(s.number)}`}:</span>{" "}
            <span className="tabular-nums">{eps.join(", ")}</span>
          </li>
        );
      })}
    </ul>
  );
}
