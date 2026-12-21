// Peças de interface reutilizadas (Tailwind sobre os tokens de index.css).
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SVGProps,
} from "react";
import { describeError, imageAt } from "./lib/logic.ts";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "danger" | "ghost";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover disabled:bg-raised disabled:text-faint",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-raised disabled:opacity-50",
  danger: "border border-danger/40 text-danger hover:bg-danger-soft disabled:opacity-50",
  ghost: "text-muted hover:bg-raised hover:text-ink disabled:opacity-40",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed",
        size === "sm" && "min-h-8 px-2.5 text-[13px]",
        size === "md" && "min-h-10 px-3.5 text-sm",
        size === "lg" && "min-h-12 px-5 text-[15px]",
        variants[variant],
        className,
      )}
    />
  );
}

/** Botão de alternância (filtros, áudio, tipo). */
export function Chip({
  active,
  children,
  onClick,
  className,
}: {
  active: boolean;
  children: ReactNode;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors",
        active ? "border-accent bg-accent-soft text-ink" : "border-line text-muted hover:border-line-strong hover:text-ink",
        className,
      )}
    >
      {children}
    </button>
  );
}

export type Tone = "neutral" | "ok" | "warn" | "danger" | "info" | "accent";
const toneText: Record<Tone, string> = {
  neutral: "text-muted",
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
  info: "text-info",
  accent: "text-accent-text",
};
const toneDot: Record<Tone, string> = {
  neutral: "bg-faint",
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
  info: "bg-info",
  accent: "bg-accent",
};

/** Estado em texto com um ponto de cor (a cor nunca é a única pista). */
export function Status({ tone, children, pulse }: { tone: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 text-[13px] font-medium", toneText[tone])}>
      <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", toneDot[tone], pulse && "motion-safe:animate-pulse")} />
      {children}
    </span>
  );
}

/** Rótulo discreto: fonte, idioma, tipo. */
export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-md border border-line px-1.5 py-px text-xs font-medium",
        toneText[tone],
      )}
    >
      {children}
    </span>
  );
}

export function ProgressBar({ pct, tone = "accent", label }: { pct: number; tone?: Tone; label: string }) {
  const v = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-raised"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={v}
    >
      <div className={cx("h-full rounded-full transition-[width] duration-500", toneDot[tone])} style={{ width: `${v}%` }} />
    </div>
  );
}

/** Erro em linguagem simples: o que aconteceu e o que fazer. */
export function ErrorBox({ error, action }: { error: unknown; action?: ReactNode }) {
  if (!error) return null;
  const { title, hint } = describeError(error);
  return (
    <div role="alert" className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-danger">{title}</p>
        {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

export function Notice({ tone = "ok", children, action }: { tone?: "ok" | "warn" | "info"; children: ReactNode; action?: ReactNode }) {
  const box = {
    ok: "border-ok/35 bg-ok-soft",
    warn: "border-warn/40 bg-warn-soft",
    info: "border-info/35 bg-info-soft",
  }[tone];
  return (
    <div role="status" className={cx("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 text-sm", box)}>
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export function Spinner({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-4 text-sm text-muted" role="status">
      <span className="h-4 w-4 shrink-0 rounded-full border-2 border-line-strong border-t-accent motion-safe:animate-spin" />
      {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-4 py-14 text-center">
      <p className="text-[15px] font-semibold">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

export const inputClass =
  "min-h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-faint focus:border-accent focus-visible:outline-offset-1";

/** Capa com fallback de texto quando falta ou quebra. */
export function Cover({ src, className, label }: { src?: string; className?: string; label?: string }) {
  // Guarda qual endereço falhou: o mesmo Cover pode receber outra capa depois.
  const [brokenSrc, setBrokenSrc] = useState<string>();
  return (
    <div className={cx("overflow-hidden bg-raised", className)}>
      {src && src !== brokenSrc ? (
        <img
          src={imageAt(src, 342)}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBrokenSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full items-center justify-center p-2 text-center text-xs text-faint">{label ?? "sem capa"}</div>
      )}
    </div>
  );
}

// Ícones de traço, uma cor (currentColor).
type IconProps = SVGProps<SVGSVGElement> & { size?: number };
function Svg({ size = 18, children, ...p }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...p}
    >
      {children}
    </svg>
  );
}
export const Icon = {
  Search: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.2-4.2" />
    </Svg>
  ),
  Close: (p: IconProps) => (
    <Svg {...p}>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  ),
  Pause: (p: IconProps) => (
    <Svg {...p}>
      <path d="M9 5v14M15 5v14" />
    </Svg>
  ),
  Play: (p: IconProps) => (
    <Svg {...p}>
      <path d="M7 5.5v13l11-6.5z" />
    </Svg>
  ),
  Stop: (p: IconProps) => (
    <Svg {...p}>
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
    </Svg>
  ),
  Retry: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.7M20 4v4.7h-4.7M20 12a8 8 0 0 1-13.7 5.6L4 15.3M4 20v-4.7h4.7" />
    </Svg>
  ),
  Trash: (p: IconProps) => (
    <Svg {...p}>
      <path d="M5 7h14M10 11v6M14 11v6M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M9.5 7V4.5h5V7" />
    </Svg>
  ),
  Download: (p: IconProps) => (
    <Svg {...p}>
      <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />
    </Svg>
  ),
  Library: (p: IconProps) => (
    <Svg {...p}>
      <rect x="4" y="4" width="6" height="16" rx="1" />
      <rect x="14" y="4" width="6" height="16" rx="1" />
    </Svg>
  ),
  Settings: (p: IconProps) => (
    <Svg {...p}>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </Svg>
  ),
  Sun: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
    </Svg>
  ),
  Moon: (p: IconProps) => (
    <Svg {...p}>
      <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />
    </Svg>
  ),
  Auto: (p: IconProps) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4v16" />
      <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
    </Svg>
  ),
  Check: (p: IconProps) => (
    <Svg {...p}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Svg>
  ),
  Chevron: (p: IconProps) => (
    <Svg {...p}>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  ),
  Back: (p: IconProps) => (
    <Svg {...p}>
      <path d="M15 6l-6 6 6 6" />
    </Svg>
  ),
};

export type ThemeChoice = "system" | "light" | "dark";
const THEME_KEY = "goanime-theme";

/** Tema: segue o sistema ou força claro/escuro (guardado neste navegador). */
export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [theme, setThemeState] = useState<ThemeChoice>(() => {
    try {
      const t = localStorage.getItem(THEME_KEY);
      return t === "light" || t === "dark" ? t : "system";
    } catch {
      return "system";
    }
  });
  const setTheme = useCallback((t: ThemeChoice) => {
    setThemeState(t);
    const root = document.documentElement;
    if (t === "system") delete root.dataset.theme;
    else root.dataset.theme = t;
    try {
      if (t === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, t);
    } catch {
      // armazenamento bloqueado: vale só nesta aba
    }
  }, []);
  return [theme, setTheme];
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Diálogo modal: foco entra no primeiro campo, Tab fica preso dentro, Esc fecha
 * e o foco volta para quem abriu. A página de trás não rola.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const el = ref.current;
    // O próprio diálogo recebe o foco (tabIndex -1): o leitor de tela lê o título e Tab segue dali.
    (el?.hasAttribute("data-autofocus") ? el : el?.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (items.length === 0) {
        // Tudo desabilitado (ex.: apagando): o foco fica no próprio diálogo.
        e.preventDefault();
        el.focus();
        return;
      }
      const a = items[0]!;
      const z = items[items.length - 1]!;
      // O próprio diálogo (focado ao abrir) também é borda: Shift+Tab nele vai para o fim.
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [ref]);
}

/**
 * Confirmação de algo que não dá para desfazer. O foco começa em "Voltar":
 * Enter sem querer não apaga nada. Enquanto `busy`, não fecha.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  busyLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  error?: unknown;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => {
    if (!busy) onClose();
  };
  useDialog(ref, close);
  // Os botões ficam desabilitados enquanto apaga: o foco passa para o diálogo e não cai na página de trás.
  useEffect(() => {
    if (busy) ref.current?.focus();
  }, [busy]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
      <div className="absolute inset-0 bg-scrim" onClick={close} aria-hidden="true" />
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
        aria-busy={busy}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-2xl outline-none"
      >
        <h2 id={`${id}-t`} className="text-[17px] font-semibold leading-snug">
          {title}
        </h2>
        <div id={`${id}-d`} className="mt-2 space-y-2 text-sm text-muted">
          {children}
        </div>
        {error ? (
          <div className="mt-4">
            <ErrorBox error={error} />
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button onClick={close} disabled={busy}>
            Voltar
          </Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy}>
            <Icon.Trash size={16} /> {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export { cx };
