import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { CreateJobRequest, MediaType, Season, Title, TitleMeta } from "@goanime-web/shared";
import { cleanTitle, safeName } from "@goanime-web/shared/names";
import { useCreateJob, useEpisodes, useLibrary, useMeta, useSeasons } from "../api.ts";
import {
  defaultMediaType,
  downloadedEpisodes,
  episodeNum,
  formatDuration,
  formatRating,
  imageAt,
  markRange,
  movieDownloaded,
  spanBetween,
  titleAudios,
  titleBadges,
} from "../lib/logic.ts";
import { Button, Chip, Cover, cx, ErrorBox, Icon, inputClass, Notice, Spinner, Tag, useDialog } from "../ui.tsx";

const TYPES: { value: MediaType; label: string }[] = [
  { value: "anime", label: "Anime" },
  { value: "series", label: "Série" },
  { value: "movie", label: "Filme" },
];

export function TitlePanel({ title, onClose, onGoDownloads }: { title: Title; onClose: () => void; onGoDownloads: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose);
  const meta = useMeta([title.id]).data?.[title.id] ?? undefined;
  const name = cleanTitle(title.name) || title.name;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="painel-titulo"
        tabIndex={-1}
        data-autofocus
        className="relative flex h-full w-full max-w-3xl flex-col overflow-hidden bg-bg shadow-2xl outline-none sm:border-l sm:border-line"
      >
        <div className="flex-1 overflow-y-auto overscroll-contain">
          <Hero title={title} name={name} meta={meta} onClose={onClose} />
          <PanelBody key={title.id} title={title} meta={meta} onGoDownloads={onGoDownloads} />
        </div>
      </div>
    </div>
  );
}

function Hero({ title, name, meta, onClose }: { title: Title; name: string; meta?: TitleMeta; onClose: () => void }) {
  const [more, setMore] = useState(false);
  const facts = [
    meta?.year,
    meta?.status,
    meta?.episodes ? `${meta.episodes} episódios` : undefined,
    ...titleBadges(title),
  ].filter(Boolean);
  const long = (meta?.synopsis?.length ?? 0) > 320;
  return (
    <header className="relative isolate overflow-hidden border-b border-line">
      {title.imageUrl && (
        <img
          src={imageAt(title.imageUrl, 342)}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 -z-10 h-full w-full scale-110 object-cover opacity-30 blur-2xl"
        />
      )}
      <div className="absolute inset-0 -z-10 bg-gradient-to-b from-bg/40 via-bg/80 to-bg" />
      <div className="flex items-center justify-between px-4 pt-3 sm:px-6">
        <Button variant="ghost" size="sm" onClick={onClose} className="-ml-2 sm:hidden">
          <Icon.Back size={18} /> Voltar
        </Button>
        <span className="hidden sm:block" />
        <Button variant="ghost" onClick={onClose} aria-label="Fechar" className="hidden w-10 px-0 sm:inline-flex">
          <Icon.Close size={20} />
        </Button>
      </div>
      <div className="flex gap-4 px-4 pb-6 pt-2 sm:gap-6 sm:px-6">
        <Cover src={title.imageUrl} label={name} className="aspect-[2/3] w-28 shrink-0 rounded-xl ring-1 ring-line sm:w-40" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <h2 id="painel-titulo" className="text-2xl font-semibold leading-tight tracking-tight text-balance sm:text-[28px]">
            {name}
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {meta?.rating !== undefined && (
              <span className="font-semibold text-ink">
                <span aria-hidden="true" className="text-accent-text">
                  ★{" "}
                </span>
                {formatRating(meta.rating)}
                <span className="font-normal text-muted">/10</span>
              </span>
            )}
            {facts.length > 0 && <span>{facts.join(" · ")}</span>}
          </div>
          <p className="text-[13px] text-faint">
            Fonte: <span className="text-muted">{title.source}</span>
          </p>
          {meta?.genres && (
            <div className="flex flex-wrap gap-1.5">
              {meta.genres.slice(0, 6).map((g) => (
                <Tag key={g}>{g}</Tag>
              ))}
            </div>
          )}
        </div>
      </div>
      {meta?.synopsis && (
        <div className="px-4 pb-6 sm:px-6">
          <p className={cx("max-w-prose text-[15px] leading-relaxed text-muted", !more && long && "line-clamp-4")} lang="en">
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
          <p className="mt-2 text-xs text-faint">Sinopse, nota e ano do AniList.</p>
        </div>
      )}
    </header>
  );
}

function PanelBody({ title, meta, onGoDownloads }: { title: Title; meta?: TitleMeta; onGoDownloads: () => void }) {
  const seasons = useSeasons(title.id);
  const library = useLibrary();
  const create = useCreateJob();

  const list = useMemo(() => seasons.data ?? [], [seasons.data]);
  const [typeChoice, setTypeChoice] = useState<MediaType>();
  const [showName, setShowName] = useState(() => cleanTitle(title.name));
  const [srcChoice, setSrcChoice] = useState<number>();
  const [jfChoice, setJfChoice] = useState<number>();
  const [audioChoice, setAudioChoice] = useState<string>();
  const [yearInput, setYearInput] = useState<string>();
  const [range, setRange] = useState("");
  const [rangeError, setRangeError] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string>();
  const [done, setDone] = useState<string>();

  const mediaType = typeChoice ?? defaultMediaType(title.kind, list);
  const isMovie = mediaType === "movie";
  const sourceSeason = list.length > 0 ? (srcChoice ?? list[0]!.number) : undefined;
  const jfSeason = jfChoice ?? sourceSeason ?? 1;
  const audios = titleAudios(title.kind, list, sourceSeason);
  const audio =
    audioChoice && audios.includes(audioChoice) ? audioChoice : audios.includes("Dublado") ? "Dublado" : audios[0];
  // Ano do filme: o digitado, senão o do AniList.
  const year = yearInput ?? (meta?.year ? String(meta.year) : "");
  const yearNum = /^\d{4}$/.test(year) ? Number(year) : undefined;

  const episodes = useEpisodes(title.id, sourceSeason, audio, seasons.isSuccess && !isMovie);
  const eps = useMemo(() => episodes.data ?? [], [episodes.data]);
  const labels = useMemo(() => eps.map((e) => e.number), [eps]);
  const have = useMemo(
    () => downloadedEpisodes(library.data, mediaType, showName, jfSeason),
    [library.data, mediaType, showName, jfSeason],
  );
  const isHave = (n: string) => have.has(String(episodeNum(n)));
  const selectable = eps.filter((e) => !Number.isNaN(episodeNum(e.number)) && !isHave(e.number));
  const allSelected = selectable.length > 0 && selectable.every((e) => selected.has(e.number));

  // Trocar temporada/áudio muda a lista: limpa a seleção.
  useEffect(() => {
    setSelected(new Set());
    setAnchor(undefined);
  }, [sourceSeason, audio]);

  const nameOk = safeName(showName).length > 0;
  const movieHave = isMovie && movieDownloaded(library.data, safeName(showName), yearNum);

  const submit = (episodesReq: CreateJobRequest["episodes"]) => {
    setDone(undefined);
    const req: CreateJobRequest = {
      titleId: title.id,
      mediaType,
      showName,
      season: isMovie ? 0 : jfSeason,
      sourceSeason: isMovie ? undefined : sourceSeason,
      audio,
      year: isMovie ? yearNum : undefined,
      episodes: episodesReq,
    };
    create.mutate(req, {
      onSuccess: (res) => {
        const n = episodesReq === "all" ? (isMovie ? "o filme" : "a temporada inteira") : `${episodesReq.length} episódio(s)`;
        const skipped = res.skipped ? ` ${res.skipped} episódio(s) sem número ficaram de fora.` : "";
        setDone(`Na fila: ${n}.${skipped}`);
        setSelected(new Set());
      },
    });
  };

  const onEpisodeClick = (e: MouseEvent<HTMLInputElement>, n: string) => {
    if (e.shiftKey && anchor) {
      const span = spanBetween(labels, anchor, n).filter((x) => !isHave(x));
      setSelected((s) => new Set([...s, ...span]));
    } else {
      setSelected((s) => {
        const next = new Set(s);
        if (next.has(n)) next.delete(n);
        else next.add(n);
        return next;
      });
    }
    setAnchor(n);
  };

  const applyRange = () => {
    const marked = markRange(labels, range, have);
    if (marked === null) return setRangeError(true);
    setRangeError(false);
    setSelected((s) => new Set([...s, ...marked]));
  };

  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(selectable.map((e) => e.number)));

  if (seasons.isLoading)
    return (
      <div className="px-4 py-6 sm:px-6">
        <Spinner label="Lendo temporadas na fonte…" />
      </div>
    );
  if (seasons.error)
    return (
      <div className="px-4 py-6 sm:px-6">
        <ErrorBox
          error={seasons.error}
          action={
            <Button size="sm" onClick={() => void seasons.refetch()}>
              <Icon.Retry size={16} /> Tentar de novo
            </Button>
          }
        />
      </div>
    );

  const sorted = [...selected].sort((a, b) => episodeNum(a) - episodeNum(b));

  return (
    <>
      <div className="space-y-8 px-4 py-6 sm:px-6">
        <Section title="Onde salvar">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Tipo">
              <div className="flex flex-wrap gap-1.5">
                {TYPES.map((t) => (
                  <Chip key={t.value} active={mediaType === t.value} onClick={() => setTypeChoice(t.value)}>
                    {t.label}
                  </Chip>
                ))}
              </div>
            </Field>
            <Field
              label="Nome da pasta"
              htmlFor="nome-pasta"
              hint={
                nameOk ? (
                  <>
                    Grava em <span className="font-medium text-ink">{safeName(showName)}{isMovie && yearNum ? ` (${yearNum})` : ""}</span>
                  </>
                ) : (
                  <span className="text-danger">Use letras ou números no nome.</span>
                )
              }
            >
              <input id="nome-pasta" className={cx(inputClass, "w-full")} value={showName} onChange={(e) => setShowName(e.target.value)} />
            </Field>
            {isMovie ? (
              <Field
                label="Ano (opcional)"
                htmlFor="ano-filme"
                hint={yearInput === undefined && meta?.year ? "Preenchido pelo AniList. Confira antes de baixar." : "Vira “Nome (Ano)” na pasta."}
              >
                <input
                  id="ano-filme"
                  className={cx(inputClass, "w-28")}
                  inputMode="numeric"
                  placeholder="2015"
                  value={year}
                  onChange={(e) => setYearInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
                />
              </Field>
            ) : (
              <Field label="Temporada no Jellyfin" htmlFor="temporada-jf" hint={jfSeason === 0 ? "0 = especiais" : undefined}>
                <input
                  id="temporada-jf"
                  type="number"
                  min={0}
                  max={999}
                  className={cx(inputClass, "w-24")}
                  value={jfSeason}
                  onChange={(e) => setJfChoice(Math.max(0, Math.min(999, Number(e.target.value) || 0)))}
                />
              </Field>
            )}
            {audios.length > 0 && (
              <Field label="Áudio">
                <div className="flex flex-wrap gap-1.5">
                  {audios.map((a) => (
                    <Chip key={a} active={audio === a} onClick={() => setAudioChoice(a)}>
                      {a}
                    </Chip>
                  ))}
                </div>
              </Field>
            )}
          </div>
        </Section>

        {!isMovie && (
          <Section title="Episódios">
            {list.length > 1 && (
              <SeasonTabs
                seasons={list}
                value={sourceSeason}
                onChange={(n) => {
                  setSrcChoice(n);
                  setJfChoice(undefined);
                }}
              />
            )}
            <div
              className="space-y-4"
              {...(list.length > 1 && {
                id: "season-panel",
                role: "tabpanel",
                "aria-labelledby": `season-tab-${sourceSeason}`,
              })}
            >
              <div className="flex flex-wrap items-end gap-2">
                <label className="space-y-1.5">
                  <span className="block text-[13px] font-semibold">Marcar faixa</span>
                  <input
                    className={cx(inputClass, "w-40", rangeError && "border-danger")}
                    placeholder="1-12, 15, 20-"
                    value={range}
                    onChange={(e) => {
                      setRange(e.target.value);
                      setRangeError(false);
                    }}
                    onKeyDown={(e: KeyboardEvent) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyRange();
                      }
                    }}
                    aria-invalid={rangeError}
                    aria-describedby="faixa-ajuda"
                  />
                </label>
                <Button onClick={applyRange} disabled={!range.trim() || eps.length === 0}>
                  Marcar
                </Button>
                <Button variant="ghost" onClick={toggleAll} disabled={selectable.length === 0}>
                  {allSelected ? "Desmarcar todos" : "Marcar todos"}
                </Button>
              </div>
              <p id="faixa-ajuda" className={cx("text-[13px]", rangeError ? "text-danger" : "text-faint")}>
                {rangeError
                  ? "Use números e intervalos, ex.: 1-12, 15, 20-"
                  : "Dica: clique num episódio e depois Shift+clique em outro para marcar todos entre eles."}
              </p>

              {episodes.isLoading && <Spinner label="Lendo episódios…" />}
              {episodes.error && (
                <ErrorBox
                  error={episodes.error}
                  action={
                    <Button size="sm" onClick={() => void episodes.refetch()}>
                      <Icon.Retry size={16} /> Tentar de novo
                    </Button>
                  }
                />
              )}
              {episodes.isSuccess && eps.length === 0 && (
                <p className="text-sm text-muted">A fonte não listou episódios para esta temporada e áudio.</p>
              )}
              {eps.length > 0 && (
                <>
                  <p className="text-[13px] text-muted">
                    {eps.length} episódio(s)
                    {have.size > 0 && ` · ${have.size} já na biblioteca`}
                    {selected.size > 0 && ` · ${selected.size} marcado(s)`}
                  </p>
                  <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
                    {eps.map((e) => {
                      const numberless = Number.isNaN(episodeNum(e.number));
                      const already = !numberless && isHave(e.number);
                      const checked = selected.has(e.number);
                      return (
                        <li key={e.number}>
                          <label
                            className={cx(
                              "flex min-h-12 items-center gap-3 px-3.5 py-2 text-sm select-none",
                              numberless || already ? "cursor-default" : "cursor-pointer hover:bg-raised",
                              checked && "bg-accent-soft",
                            )}
                          >
                            <input
                              type="checkbox"
                              className="h-4.5 w-4.5 shrink-0 accent-[var(--c-accent)]"
                              disabled={numberless || already}
                              checked={checked || already}
                              onChange={() => undefined}
                              onClick={(ev) => onEpisodeClick(ev, e.number)}
                            />
                            <span className="w-10 shrink-0 font-semibold tabular-nums text-muted">{e.number}</span>
                            <span className={cx("min-w-0 flex-1 truncate", already && "text-muted")}>{e.title}</span>
                            {already && <span className="shrink-0 text-[13px] font-medium text-ok">Na biblioteca</span>}
                            {numberless && <span className="shrink-0 text-[13px] text-warn">sem número, não baixa</span>}
                            <span className="hidden shrink-0 text-[13px] tabular-nums text-faint sm:inline">
                              {formatDuration(e.durationSec)}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          </Section>
        )}
      </div>

      {/* Ação principal sempre à vista. */}
      <div className="sticky bottom-0 z-10 space-y-3 border-t border-line bg-bg/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:px-6">
        {create.error && <ErrorBox error={create.error} />}
        {done && (
          <Notice
            action={
              <Button variant="ghost" size="sm" onClick={onGoDownloads}>
                Ver downloads <Icon.Chevron size={16} />
              </Button>
            }
          >
            {done}
          </Notice>
        )}
        {isMovie ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="lg" className="w-full sm:w-auto" disabled={!nameOk || create.isPending} onClick={() => submit("all")}>
              <Icon.Download size={18} /> Baixar filme
            </Button>
            {movieHave && <span className="text-sm font-medium text-ok">Já está na biblioteca</span>}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Button
              variant="primary"
              size="lg"
              disabled={!nameOk || selected.size === 0 || create.isPending}
              onClick={() => submit(sorted)}
            >
              <Icon.Download size={18} />
              {selected.size === 0 ? "Baixar marcados" : `Baixar ${selected.size} ep.`}
            </Button>
            <Button size="lg" disabled={!nameOk || eps.length === 0 || create.isPending} onClick={() => submit("all")}>
              Temporada inteira
            </Button>
            {selected.size === 0 && eps.length > 0 && (
              <p className="col-span-2 text-[13px] text-muted sm:col-span-1">Marque episódios na lista ou baixe a temporada toda.</p>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** Temporadas da fonte como abas (setas trocam). */
function SeasonTabs({ seasons, value, onChange }: { seasons: Season[]; value?: number; onChange: (n: number) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent) => {
    const i = seasons.findIndex((s) => s.number === value);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : -2;
    if (next === -2 || next < 0 || next >= seasons.length) return;
    e.preventDefault();
    onChange(seasons[next]!.number);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label="Temporada na fonte" onKeyDown={onKey} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
      {seasons.map((s, i) => {
        const active = s.number === value;
        return (
          <button
            key={s.number}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            id={`season-tab-${s.number}`}
            role="tab"
            aria-selected={active}
            aria-controls="season-panel"
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(s.number)}
            className={cx(
              "min-h-10 shrink-0 rounded-lg px-3.5 text-sm font-medium transition-colors",
              active ? "bg-ink text-bg" : "text-muted hover:bg-raised hover:text-ink",
            )}
          >
            Temporada {s.number}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, hint, htmlFor, children }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
  const Label = htmlFor ? "label" : "p";
  return (
    <div className="space-y-1.5">
      <Label {...(htmlFor ? { htmlFor } : {})} className="block text-[13px] font-semibold">
        {label}
      </Label>
      {children}
      {hint && <p className="text-[13px] text-muted">{hint}</p>}
    </div>
  );
}
