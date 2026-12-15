import { useState } from "react";
import type { Job, JobItem, JobStatus } from "@goanime-web/shared";
import { pad } from "@goanime-web/shared/names";
import { useJobAction, useJobs } from "../api.ts";
import { filterJobs, formatBytes, isActive, jobProgress, type JobFilter } from "../lib/logic.ts";
import { Badge, Button, Chip, Empty, ErrorBox, ProgressBar, Spinner } from "../ui.tsx";

const FILTERS: { value: JobFilter; label: string }[] = [
  { value: "active", label: "Ativos" },
  { value: "done", label: "Concluídos" },
  { value: "failed", label: "Com falha" },
  { value: "all", label: "Todos" },
];

const STATUS: Record<JobStatus, { label: string; tone: "zinc" | "green" | "amber" | "red" | "violet" | "sky" }> = {
  queued: { label: "na fila", tone: "zinc" },
  running: { label: "baixando", tone: "violet" },
  done: { label: "concluído", tone: "green" },
  partial: { label: "parcial", tone: "amber" },
  failed: { label: "falhou", tone: "red" },
  canceled: { label: "cancelado", tone: "zinc" },
};

const ITEM_STATUS: Record<JobItem["status"], string> = {
  queued: "na fila",
  running: "baixando",
  done: "ok",
  failed: "falhou",
  canceled: "cancelado",
};

export function DownloadsTab() {
  const jobs = useJobs();
  const [filter, setFilter] = useState<JobFilter>("all");
  const list = filterJobs(jobs.data ?? [], filter);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {FILTERS.map((f) => (
          <Chip key={f.value} active={filter === f.value} onClick={() => setFilter(f.value)}>
            {f.label} <span className="text-zinc-500">{filterJobs(jobs.data ?? [], f.value).length}</span>
          </Chip>
        ))}
      </div>
      {jobs.isLoading && <Spinner />}
      <ErrorBox error={jobs.error} />
      {jobs.isSuccess && list.length === 0 && (
        <Empty>{filter === "all" ? "Nenhum download ainda. Comece pela aba Buscar." : "Nenhum download aqui."}</Empty>
      )}
      <ul className="space-y-3">
        {list.map((j) => (
          <li key={j.id}>
            <JobCard job={j} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function JobCard({ job }: { job: Job }) {
  const action = useJobAction();
  const [open, setOpen] = useState(false);
  const active = isActive(job);
  const pct = jobProgress(job);
  const current = job.items.find((i) => i.status === "running");
  const done = job.items.filter((i) => i.status === "done").length;
  const retryable = job.items.some((i) => i.status === "failed" || i.status === "canceled");
  const st = STATUS[job.status];
  const where =
    job.mediaType === "movie"
      ? `Filme${job.year ? ` (${job.year})` : ""}`
      : `${job.mediaType === "anime" ? "Anime" : "Série"} · Temporada ${pad(job.season)}${
          job.sourceSeason && job.sourceSeason !== job.season ? ` (fonte: T${job.sourceSeason})` : ""
        }`;
  const act = (a: "cancel" | "retry" | "remove") => {
    if (a === "remove" && active && !confirm("Remover um download em andamento? Ele será cancelado.")) return;
    action.mutate({ id: job.id, action: a });
  };

  return (
    <article className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
      <div className="flex gap-3">
        {job.title.imageUrl ? (
          <img src={job.title.imageUrl} alt="" referrerPolicy="no-referrer" className="h-16 w-11 shrink-0 rounded object-cover" />
        ) : (
          <div className="h-16 w-11 shrink-0 rounded bg-zinc-800" />
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-medium">{job.showName}</h3>
            <Badge tone={st.tone}>{st.label}</Badge>
            {job.audio && <Badge>{job.audio}</Badge>}
          </div>
          <p className="truncate text-xs text-zinc-500">
            {where} · {job.title.source} · {done}/{job.items.length} ep.
          </p>
          <ProgressBar
            pct={pct}
            tone={job.status === "failed" ? "red" : job.status === "done" ? "green" : job.status === "partial" ? "amber" : "violet"}
          />
          <p className="text-xs text-zinc-400">
            {current
              ? `Episódio ${current.episode}: ${current.pct !== undefined ? `${Math.round(current.pct)} %` : "preparando"}${
                  current.bytes ? ` · ${formatBytes(current.bytes)}` : ""
                }${current.error ? ` · ${current.error}` : ""}`
              : `${pct} %`}
          </p>
          {job.warning && <p className="text-xs text-amber-300">Aviso: {job.warning}</p>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {active && (
          <Button onClick={() => act("cancel")} disabled={action.isPending}>
            Cancelar
          </Button>
        )}
        {!active && retryable && (
          <Button onClick={() => act("retry")} disabled={action.isPending}>
            Tentar de novo
          </Button>
        )}
        <Button variant="ghost" onClick={() => act("remove")} disabled={action.isPending}>
          Remover
        </Button>
        <Button variant="ghost" className="ml-auto text-xs" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Ocultar episódios" : "Ver episódios"}
        </Button>
      </div>
      <ErrorBox error={action.error} />
      {open && (
        <ul className="mt-2 divide-y divide-zinc-800 rounded border border-zinc-800 text-xs">
          {job.items.map((i) => (
            <li key={i.episode} className="space-y-0.5 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="w-10 font-mono text-zinc-400">{i.episode}</span>
                <span className={i.status === "failed" ? "text-red-300" : i.status === "done" ? "text-emerald-300" : ""}>
                  {ITEM_STATUS[i.status]}
                  {i.existed && " (já existia)"}
                  {i.status === "running" && i.pct !== undefined && ` ${Math.round(i.pct)} %`}
                </span>
                {i.attempts > 1 && <span className="text-zinc-500">tentativa {i.attempts}</span>}
              </div>
              {i.error && <p className="text-red-300">{i.error}</p>}
              {i.path && <p className="break-all font-mono text-zinc-500">{i.path}</p>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
