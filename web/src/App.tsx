import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Title } from "@goanime-web/shared";
import { useDisk, useJobs } from "./api.ts";
import { formatBytes, isActive } from "./lib/logic.ts";
import { DownloadsTab } from "./tabs/DownloadsTab.tsx";
import { LibraryTab } from "./tabs/LibraryTab.tsx";
import { SearchTab } from "./tabs/SearchTab.tsx";
import { SettingsTab } from "./tabs/SettingsTab.tsx";
import { TitlePanel } from "./tabs/TitlePanel.tsx";
import { cx } from "./ui.tsx";

type Tab = "search" | "downloads" | "library" | "settings";

export default function App() {
  const [tab, setTab] = useState<Tab>("search");
  const [open, setOpen] = useState<Title>();
  const jobs = useJobs();
  const qc = useQueryClient();
  const activeCount = (jobs.data ?? []).filter(isActive).length;

  // Episódio concluído → biblioteca e espaço livre mudaram.
  const finished = (jobs.data ?? []).reduce((n, j) => n + j.items.filter((i) => i.status === "done").length, 0);
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ["library"] });
    void qc.invalidateQueries({ queryKey: ["disk"] });
  }, [finished, qc]);

  const close = useCallback(() => setOpen(undefined), []);
  const goDownloads = useCallback(() => {
    setOpen(undefined);
    setTab("downloads");
  }, []);

  const tabs: { value: Tab; label: string; badge?: number }[] = [
    { value: "search", label: "Buscar" },
    { value: "downloads", label: "Downloads", badge: activeCount || undefined },
    { value: "library", label: "Biblioteca" },
    { value: "settings", label: "Configurações" },
  ];

  return (
    <div className="mx-auto min-h-screen max-w-6xl px-3 pb-10 sm:px-6">
      <header className="sticky top-0 z-30 -mx-3 border-b border-zinc-800 bg-zinc-950/95 px-3 backdrop-blur sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-3">
          <h1 className="text-lg font-semibold">
            GoAnime <span className="text-violet-400">Web</span>
          </h1>
          <DiskIndicator />
        </div>
        <nav className="mt-2 flex gap-1" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tab === t.value}
              onClick={() => setTab(t.value)}
              className={cx(
                "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                tab === t.value ? "border-violet-500 text-zinc-100" : "border-transparent text-zinc-400 hover:text-zinc-200",
              )}
            >
              {t.label}
              {t.badge !== undefined && (
                <span className="rounded-full bg-violet-600 px-1.5 text-[11px] leading-4 text-white">{t.badge}</span>
              )}
            </button>
          ))}
        </nav>
      </header>

      <main className="pt-4">
        {/* Abas ficam montadas para não perder a busca e os filtros ao trocar. */}
        <div hidden={tab !== "search"}>
          <SearchTab onOpen={setOpen} />
        </div>
        <div hidden={tab !== "downloads"}>
          <DownloadsTab />
        </div>
        <div hidden={tab !== "library"}>
          <LibraryTab />
        </div>
        <div hidden={tab !== "settings"}>
          <SettingsTab />
        </div>
      </main>

      {open && <TitlePanel title={open} onClose={close} onGoDownloads={goDownloads} />}
    </div>
  );
}

function DiskIndicator() {
  const disk = useDisk();
  if (!disk.data) return null;
  const { freeBytes, totalBytes, minFreeBytes } = disk.data;
  const low = freeBytes < minFreeBytes;
  const usedPct = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
  return (
    <div
      className={cx("ml-auto flex items-center gap-2 text-xs", low ? "text-red-300" : "text-zinc-400")}
      title={`Mínimo para baixar: ${formatBytes(minFreeBytes)}`}
    >
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-800">
        <div className={cx("h-full", low ? "bg-red-500" : "bg-zinc-500")} style={{ width: `${usedPct}%` }} />
      </div>
      <span>
        {formatBytes(freeBytes)} livres de {formatBytes(totalBytes)}
        {low && " · pouco espaço, downloads vão falhar"}
      </span>
    </div>
  );
}
