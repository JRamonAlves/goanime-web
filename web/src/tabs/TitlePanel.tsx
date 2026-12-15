import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CreateJobRequest, MediaType, Title } from "@goanime-web/shared";
import { cleanTitle, safeName } from "@goanime-web/shared/names";
import { useCreateJob, useEpisodes, useLibrary, useSeasons } from "../api.ts";
import {
  titleAudios,
  defaultMediaType,
  downloadedEpisodes,
  episodeNum,
  formatDuration,
  movieDownloaded,
  parseRange,
} from "../lib/logic.ts";
import { Badge, Button, Chip, ErrorBox, inputClass, Spinner } from "../ui.tsx";

const TYPES: { value: MediaType; label: string }[] = [
  { value: "anime", label: "Anime" },
  { value: "series", label: "Série" },
  { value: "movie", label: "Filme" },
];

export function TitlePanel({ title, onClose, onGoDownloads }: { title: Title; onClose: () => void; onGoDownloads: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={title.name}>
      <button type="button" aria-label="Fechar" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl flex-col overflow-y-auto border-l border-zinc-800 bg-zinc-950 shadow-2xl">
        <header className="sticky top-0 z-10 flex gap-3 border-b border-zinc-800 bg-zinc-950/95 p-4 backdrop-blur">
          {title.imageUrl && (
            <img src={title.imageUrl} alt="" referrerPolicy="no-referrer" className="h-24 w-16 shrink-0 rounded object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-tight">{title.name}</h2>
            <p className="mt-1 text-sm text-zinc-400">{title.source}</p>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label="Fechar painel" className="self-start text-lg leading-none">
            ×
          </Button>
        </header>
        <PanelBody key={title.id} title={title} onGoDownloads={onGoDownloads} />
      </aside>
    </div>
  );
}

function PanelBody({ title, onGoDownloads }: { title: Title; onGoDownloads: () => void }) {
  const seasons = useSeasons(title.id);
  const library = useLibrary();
  const create = useCreateJob();

  const list = useMemo(() => seasons.data ?? [], [seasons.data]);
  const [typeChoice, setTypeChoice] = useState<MediaType>();
  const [showName, setShowName] = useState(() => cleanTitle(title.name));
  const [srcChoice, setSrcChoice] = useState<number>();
  const [jfChoice, setJfChoice] = useState<number>();
  const [audioChoice, setAudioChoice] = useState<string>();
  const [year, setYear] = useState("");
  const [range, setRange] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string>();

  const mediaType = typeChoice ?? defaultMediaType(title.kind, list);
  const isMovie = mediaType === "movie";
  const sourceSeason = list.length > 0 ? (srcChoice ?? list[0]!.number) : undefined;
  const jfSeason = jfChoice ?? sourceSeason ?? 1;
  const audios = titleAudios(title.kind, list, sourceSeason);
  const audio =
    audioChoice && audios.includes(audioChoice) ? audioChoice : audios.includes("Dublado") ? "Dublado" : audios[0];
  const yearNum = /^\d{4}$/.test(year) ? Number(year) : undefined;

  const episodes = useEpisodes(title.id, sourceSeason, audio, seasons.isSuccess && !isMovie);
  const eps = useMemo(() => episodes.data ?? [], [episodes.data]);
  const have = useMemo(
    () => downloadedEpisodes(library.data, mediaType, showName, jfSeason),
    [library.data, mediaType, showName, jfSeason],
  );
  const rangeTest = parseRange(range);
  const visible = rangeTest ? eps.filter((e) => rangeTest(episodeNum(e.number))) : eps;
  const numbered = visible.filter((e) => !Number.isNaN(episodeNum(e.number)));
  const isHave = (n: string) => have.has(String(episodeNum(n)));
  const selectable = numbered.filter((e) => !isHave(e.number));
  const allSelected = selectable.length > 0 && selectable.every((e) => selected.has(e.number));

  // Trocar temporada/áudio muda a lista: limpa a seleção.
  useEffect(() => {
    setSelected(new Set());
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
        const skipped = res.skipped ? ` ${res.skipped} episódio(s) sem número foram pulados.` : "";
        setDone(`Na fila: ${n}.${skipped}`);
        setSelected(new Set());
      },
    });
  };

  const toggle = (n: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  const toggleAll = () =>
    setSelected((s) => {
      const next = new Set(s);
      for (const e of selectable) {
        if (allSelected) next.delete(e.number);
        else next.add(e.number);
      }
      return next;
    });

  if (seasons.isLoading) return <div className="p-4"><Spinner label="Lendo temporadas na fonte…" /></div>;
  if (seasons.error)
    return (
      <div className="p-4">
        <ErrorBox error={seasons.error} />
      </div>
    );

  return (
    <div className="flex-1 space-y-5 p-4">
      <Field label="Tipo de destino">
        <div className="flex gap-1.5">
          {TYPES.map((t) => (
            <Chip key={t.value} active={mediaType === t.value} onClick={() => setTypeChoice(t.value)}>
              {t.label}
            </Chip>
          ))}
        </div>
      </Field>

      <Field label="Nome no Jellyfin" hint={nameOk ? `Pasta: ${safeName(showName)}${isMovie && yearNum ? ` (${yearNum})` : ""}` : "Nome inválido"}>
        <input className={`${inputClass} w-full`} value={showName} onChange={(e) => setShowName(e.target.value)} />
      </Field>

      {isMovie ? (
        <Field label="Ano (opcional)" hint="Vira “Nome (Ano)” na pasta do filme.">
          <input
            className={`${inputClass} w-28`}
            inputMode="numeric"
            placeholder="2015"
            value={year}
            onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </Field>
      ) : (
        <div className="flex flex-wrap gap-4">
          {list.length > 1 && (
            <Field label="Temporada na fonte">
              <select
                className={inputClass}
                value={sourceSeason}
                onChange={(e) => {
                  setSrcChoice(Number(e.target.value));
                  setJfChoice(undefined);
                }}
              >
                {list.map((s) => (
                  <option key={s.number} value={s.number}>
                    Temporada {s.number}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Temporada no Jellyfin" hint={jfSeason === 0 ? "0 = especiais" : undefined}>
            <input
              type="number"
              min={0}
              max={999}
              className={`${inputClass} w-24`}
              value={jfSeason}
              onChange={(e) => setJfChoice(Math.max(0, Math.min(999, Number(e.target.value) || 0)))}
            />
          </Field>
        </div>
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

      {create.error && <ErrorBox error={create.error} />}
      {done && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-900 bg-emerald-950/50 px-3 py-2 text-sm text-emerald-200">
          <span>{done}</span>
          <Button variant="ghost" className="text-emerald-200" onClick={onGoDownloads}>
            Ver downloads →
          </Button>
        </div>
      )}

      {isMovie ? (
        <div className="space-y-2">
          {movieHave && <Badge tone="green">já baixado</Badge>}
          <Button variant="primary" className="w-full py-2" disabled={!nameOk || create.isPending} onClick={() => submit("all")}>
            Baixar filme
          </Button>
        </div>
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className={`${inputClass} w-40`}
              placeholder="Filtrar: 1-12"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              aria-label="Filtrar episódios por número ou intervalo"
            />
            <Button onClick={toggleAll} disabled={selectable.length === 0}>
              {allSelected ? "Limpar seleção" : "Selecionar todos"}
            </Button>
            <span className="text-xs text-zinc-500">
              {eps.length} episódio(s){have.size > 0 && `, ${[...have].length} já baixado(s)`}
            </span>
          </div>
          {rangeTest === null && <p className="text-xs text-amber-300">Use números e intervalos, ex.: 1-12, 15, 20-</p>}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={!nameOk || selected.size === 0 || create.isPending}
              onClick={() => submit([...selected].sort((a, b) => episodeNum(a) - episodeNum(b)))}
            >
              Baixar selecionados ({selected.size})
            </Button>
            <Button disabled={!nameOk || eps.length === 0 || create.isPending} onClick={() => submit("all")}>
              Baixar temporada inteira
            </Button>
          </div>

          {episodes.isLoading && <Spinner label="Lendo episódios…" />}
          <ErrorBox error={episodes.error} />
          {episodes.isSuccess && eps.length === 0 && <p className="text-sm text-zinc-500">A fonte não listou episódios.</p>}

          <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800">
            {visible.map((e) => {
              const numberless = Number.isNaN(episodeNum(e.number));
              const already = !numberless && isHave(e.number);
              return (
                <li key={e.number}>
                  <label
                    className={`flex items-center gap-3 px-3 py-2 text-sm ${numberless ? "opacity-50" : "cursor-pointer hover:bg-zinc-900"}`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-violet-500"
                      disabled={numberless}
                      checked={selected.has(e.number)}
                      onChange={() => toggle(e.number)}
                    />
                    <span className="w-10 shrink-0 font-mono text-zinc-400">{e.number}</span>
                    <span className="min-w-0 flex-1 truncate">{e.title}</span>
                    {already && <Badge tone="green">já baixado</Badge>}
                    {numberless && <Badge tone="amber">sem número</Badge>}
                    <span className="shrink-0 text-xs text-zinc-500">{formatDuration(e.durationSec)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-400">{label}</p>
      {children}
      {hint && <p className="text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}
