import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Title } from "@goanime-web/shared";
import { useDisk, useJobs } from "./api.ts";
import { formatBytes, isPending } from "./lib/logic.ts";
import { DownloadsTab } from "./tabs/DownloadsTab.tsx";
import { LibraryTab } from "./tabs/LibraryTab.tsx";
import { SearchTab } from "./tabs/SearchTab.tsx";
import { SettingsTab } from "./tabs/SettingsTab.tsx";
import { TitlePanel } from "./tabs/TitlePanel.tsx";
import { cx, Icon, useTheme, type ThemeChoice } from "./ui.tsx";

type Tab = "search" | "downloads" | "library" | "settings";

const TABS: { value: Tab; label: string; icon: (p: { size?: number }) => ReactNode }[] = [
  { value: "search", label: "Buscar", icon: Icon.Search },
  { value: "downloads", label: "Downloads", icon: Icon.Download },
  { value: "library", label: "Biblioteca", icon: Icon.Library },
  { value: "settings", label: "Configurações", icon: Icon.Settings },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("search");
  const [open, setOpen] = useState<Title>();
  const jobs = useJobs();
  const qc = useQueryClient();
  const pendingCount = (jobs.data ?? []).filter(isPending).length;
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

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
  const goSearch = useCallback(() => setTab("search"), []);

  // Setas, Home e End movem entre as abas (padrão WAI-ARIA de tabs).
  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.value === tab);
    const next =
      e.key === "ArrowRight" ? (i + 1) % TABS.length
      : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? TABS.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    const v = TABS[next]!.value;
    setTab(v);
    tabRefs.current[v]?.focus();
  };

  return (
    <div className="min-h-dvh">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2"
      >
        Pular para o conteúdo
      </a>
      {/* Sem backdrop-filter no celular: ele prenderia a barra de abas fixa dentro do cabeçalho. */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg sm:bg-bg/90 sm:backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center gap-x-6 px-4 sm:px-6">
          <h1 className="py-3 text-[17px] font-semibold tracking-tight">
            GoAnime <span className="font-normal text-muted">Web</span>
          </h1>
          <nav
            role="tablist"
            aria-label="Seções"
            onKeyDown={onTabKey}
            className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:static sm:flex sm:gap-1 sm:self-stretch sm:border-0 sm:bg-transparent sm:pb-0 sm:backdrop-blur-none"
          >
            {TABS.map((t) => {
              const selected = tab === t.value;
              const badge = t.value === "downloads" && pendingCount > 0 ? pendingCount : undefined;
              return (
                <button
                  key={t.value}
                  ref={(el) => {
                    tabRefs.current[t.value] = el;
                  }}
                  id={`tab-${t.value}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`painel-${t.value}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(t.value)}
                  className={cx(
                    "relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                    "sm:h-auto",
                    "sm:flex-row sm:gap-2 sm:px-3 sm:text-sm",
                    "after:absolute after:inset-x-3 after:top-0 after:h-0.5 after:rounded-full sm:after:top-auto sm:after:bottom-0",
                    selected ? "text-ink after:bg-accent" : "text-muted hover:text-ink",
                  )}
                >
                  <span className="sm:hidden">{t.icon({ size: 20 })}</span>
                  <span>{t.label}</span>
                  {badge !== undefined && (
                    <span
                      className="absolute right-[calc(50%-22px)] top-1 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-semibold text-on-accent sm:static sm:text-[11px]"
                      aria-label={`${badge} pendente(s)`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <DiskIndicator />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="conteudo" className="mx-auto max-w-7xl px-4 pb-28 pt-5 sm:px-6 sm:pb-12">
        {/* Abas ficam montadas para não perder a busca e os filtros ao trocar. */}
        {TABS.map((t) => (
          <div
            key={t.value}
            id={`painel-${t.value}`}
            role="tabpanel"
            aria-labelledby={`tab-${t.value}`}
            hidden={tab !== t.value}
          >
            {t.value === "search" && <SearchTab onOpen={setOpen} />}
            {t.value === "downloads" && <DownloadsTab onSearch={goSearch} />}
            {t.value === "library" && <LibraryTab onSearch={goSearch} />}
            {t.value === "settings" && <SettingsTab />}
          </div>
        ))}
      </main>

      {open && <TitlePanel title={open} onClose={close} onGoDownloads={goDownloads} />}
    </div>
  );
}

const THEMES: { value: ThemeChoice; label: string; icon: (p: { size?: number }) => ReactNode }[] = [
  { value: "system", label: "Tema do sistema", icon: Icon.Auto },
  { value: "light", label: "Tema claro", icon: Icon.Sun },
  { value: "dark", label: "Tema escuro", icon: Icon.Moon },
];

/** Um botão que alterna sistema → claro → escuro; o rótulo diz o tema atual. */
function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const i = THEMES.findIndex((t) => t.value === theme);
  const cur = THEMES[i]!;
  const next = THEMES[(i + 1) % THEMES.length]!;
  return (
    <button
      type="button"
      onClick={() => setTheme(next.value)}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink"
      aria-label={`${cur.label}. Trocar para ${next.label.toLowerCase()}`}
      title={`${cur.label} (clique para ${next.label.toLowerCase()})`}
    >
      {cur.icon({ size: 18 })}
    </button>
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
      className={cx("flex items-center gap-2 text-[13px]", low ? "text-danger" : "text-muted")}
      title={`Mínimo para baixar: ${formatBytes(minFreeBytes)}`}
    >
      <div className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-raised md:block" aria-hidden="true">
        <div className={cx("h-full", low ? "bg-danger" : "bg-line-strong")} style={{ width: `${usedPct}%` }} />
      </div>
      <span className="tabular-nums">
        {formatBytes(freeBytes)} livres<span className="hidden lg:inline"> de {formatBytes(totalBytes)}</span>
        {low && <span className="font-medium"> · pouco espaço</span>}
      </span>
    </div>
  );
}
