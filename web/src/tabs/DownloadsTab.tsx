import { useMemo, useState } from "react";
import type { Job, JobItem, JobStatus, MediaType } from "@goanime-web/shared";
import { pad } from "@goanime-web/shared/names";
import { useJobAction, useJobs, type JobAction } from "../api.ts";
import {
  describeError,
  etaSeconds,
  filterJobs,
  formatBytes,
  formatEta,
  formatSpeed,
  groupJobs,
  isPending,
  jobProgress,
  type JobFilter,
  type JobGroup,
} from "../lib/logic.ts";
import { Button, Chip, Cover, cx, Empty, ErrorBox, Icon, ProgressBar, Spinner, Status, type Tone } from "../ui.tsx";

const FILTERS: { value: JobFilter; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "active", label: "Em andamento" },
  { value: "done", label: "Concluídos" },
  { value: "failed", label: "Com problema" },
];

const STATUS: Record<JobStatus, { label: string; tone: Tone }> = {
  queued: { label: "Na fila", tone: "neutral" },
  running: { label: "Baixando", tone: "accent" },
  paused: { label: "Pausado", tone: "warn" },
  done: { label: "Concluído", tone: "ok" },
  partial: { label: "Parte falhou", tone: "warn" },
  failed: { label: "Falhou", tone: "danger" },
  canceled: { label: "Cancelado", tone: "neutral" },
};

const ITEM_STATUS: Record<JobItem["status"], { label: string; tone: Tone }> = {
  queued: { label: "na fila", tone: "neutral" },
  running: { label: "baixando", tone: "accent" },
  done: { label: "pronto", tone: "ok" },
  failed: { label: "falhou", tone: "danger" },
  canceled: { label: "cancelado", tone: "neutral" },
};

const TYPE_LABEL: Record<MediaType, string> = { anime: "Anime", series: "Série", movie: "Filme" };

export function DownloadsTab({ onSearch }: { onSearch: () => void }) {
  const jobs = useJobs();
  const [filter, setFilter] = useState<JobFilter>("all");
  const all = useMemo(() => jobs.data ?? [], [jobs.data]);
  const groups = useMemo(() => groupJobs(filterJobs(all, filter)), [all, filter]);

  return (
    <section aria-label="Downloads" className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <Chip key={f.value} active={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label} <span className="tabular-nums text-faint">{filterJobs(all, f.value).length}</span>
          </Chip>
        ))}
      </div>
      {jobs.isLoading && <Spinner />}
      {jobs.error && (
        <ErrorBox
          error={jobs.error}
          action={
            <Button size="sm" onClick={() => void jobs.refetch()}>
              <Icon.Retry size={16} /> Tentar de novo
            </Button>
          }
        />
      )}
      {jobs.isSuccess && groups.length === 0 && (
        filter === "all" ? (
          <Empty title="Nenhum download ainda">
            <p>Busque um título, marque os episódios e eles aparecem aqui.</p>
            <Button variant="primary" className="mt-4" onClick={onSearch}>
              <Icon.Search size={16} /> Ir para a busca
            </Button>
          </Empty>
        ) : (
          <Empty title="Nada nesta lista" />
        )
      )}
      <ul className="space-y-4">
        {groups.map((g) => (
          <li key={g.key}>
            <GroupCard group={g} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function GroupCard({ group }: { group: JobGroup }) {
  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-surface">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Cover src={group.imageUrl} className="aspect-[2/3] w-9 shrink-0 rounded-md" label="" />
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold">{group.showName}</h3>
          <p className="text-[13px] text-muted">
            {TYPE_LABEL[group.mediaType]} · {group.jobs.length === 1 ? "1 pedido" : `${group.jobs.length} pedidos`}
          </p>
        </div>
      </header>
      <ul className="divide-y divide-line">
        {group.jobs.map((j) => (
          <li key={j.id}>
            <JobRow job={j} />
          </li>
        ))}
      </ul>
    </article>
  );
}

function JobRow({ job }: { job: Job }) {
  const action = useJobAction();
  const [open, setOpen] = useState(false);
  const pending = isPending(job);
  const pct = jobProgress(job);
  const current = job.items.find((i) => i.status === "running");
  const done = job.items.filter((i) => i.status === "done").length;
  const problems = job.items.filter((i) => i.status === "failed");
  const retryable = job.items.some((i) => i.status === "failed" || i.status === "canceled");
  const st = STATUS[job.status];
  const what =
    job.mediaType === "movie"
      ? `Filme${job.year ? ` (${job.year})` : ""}`
      : `Temporada ${pad(job.season)}${job.sourceSeason && job.sourceSeason !== job.season ? ` (T${job.sourceSeason} na fonte)` : ""}`;
  const act = (a: JobAction) => {
    if (a === "remove" && pending && !confirm("Remover este download? O que falta baixar será cancelado.")) return;
    if (a === "cancel" && !confirm("Cancelar os episódios que ainda não foram baixados?")) return;
    action.mutate({ id: job.id, action: a });
  };
  return (
    <div className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm">
          <span className="font-semibold">{what}</span>
          <span className="text-muted">
            {job.audio && ` · ${job.audio}`} · {job.title.source}
          </span>
        </p>
        <Status tone={st.tone} pulse={job.status === "running"}>
          {st.label}
        </Status>
      </div>

      <div className="space-y-1.5">
        <ProgressBar pct={pct} tone={st.tone} label={`Progresso de ${job.showName}, ${what}`} />
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 text-[13px] text-muted tabular-nums">
          <span>
            {done} de {job.items.length} {job.mediaType === "movie" ? "arquivo" : "episódio(s)"} · {pct}%
          </span>
          {current && <CurrentLine item={current} />}
        </div>
      </div>

      {job.warning && (
        <p className="text-[13px] text-warn">Os arquivos estão salvos, mas o Jellyfin não foi avisado: {job.warning}</p>
      )}
      {problems.length > 0 && !open && (
        <p className="text-[13px] text-danger">
          {problems.length === 1 ? "1 episódio falhou." : `${problems.length} episódios falharam.`}{" "}
          {describeError(problems[0]!.error ?? "").hint}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {job.status === "paused" ? (
          <Button size="sm" variant="primary" onClick={() => act("resume")} disabled={action.isPending}>
            <Icon.Play size={15} /> Retomar
          </Button>
        ) : (
          pending && (
            <Button size="sm" onClick={() => act("pause")} disabled={action.isPending}>
              <Icon.Pause size={15} /> Pausar
            </Button>
          )
        )}
        {pending && (
          <Button size="sm" variant="ghost" onClick={() => act("cancel")} disabled={action.isPending}>
            <Icon.Stop size={15} /> Cancelar
          </Button>
        )}
        {!pending && retryable && (
          <Button size="sm" onClick={() => act("retry")} disabled={action.isPending}>
            <Icon.Retry size={15} /> Tentar de novo {problems.length > 0 && `(${problems.length})`}
          </Button>
        )}
        {job.items.length > 1 || problems.length > 0 ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Esconder episódios" : "Ver episódios"}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => act("remove")} disabled={action.isPending}>
          <Icon.Trash size={15} /> <span className="sr-only sm:not-sr-only">Remover da lista</span>
        </Button>
      </div>
      {action.error && <ErrorBox error={action.error} />}

      {open && (
        <ul className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
          {job.items.map((i) => {
            const s = ITEM_STATUS[i.status];
            return (
              <li key={i.episode} className="flex min-w-0 items-baseline gap-2 py-0.5">
                <span className="w-14 shrink-0 font-semibold tabular-nums">
                  {job.mediaType === "movie" ? "Filme" : `Ep. ${i.episode}`}
                </span>
                <span className="shrink-0">
                  <Status tone={s.tone}>
                    {i.status === "running" && i.pct !== undefined ? `${Math.round(i.pct)}%` : s.label}
                    {i.existed && " (já existia)"}
                  </Status>
                </span>
                {i.error && (
                  <span className={cx("min-w-0 truncate", i.status === "failed" ? "text-danger" : "text-muted")} title={i.error}>
                    {describeError(i.error).title}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Episódio em download: %, tamanho, velocidade e tempo restante. */
function CurrentLine({ item }: { item: JobItem }) {
  if (item.pct === undefined) {
    return <span>Episódio {item.episode}: preparando{item.error ? ` · ${describeError(item.error).title}` : "…"}</span>;
  }
  const parts = [
    `Ep. ${item.episode}: ${Math.round(item.pct)}%`,
    item.bytes ? (item.totalBytes ? `${formatBytes(item.bytes)} de ${formatBytes(item.totalBytes)}` : formatBytes(item.bytes)) : "",
    formatSpeed(item.speedBps),
  ].filter(Boolean);
  const eta = formatEta(etaSeconds(item));
  return (
    <span>
      {parts.join(" · ")}
      {eta && (
        <>
          {" · "}
          <span className="whitespace-nowrap font-medium text-ink">faltam {eta}</span>
        </>
      )}
    </span>
  );
}
