// Peças de interface reutilizadas (Tailwind puro).
import type { ButtonHTMLAttributes, ReactNode } from "react";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "danger" | "ghost";
const variants: Record<Variant, string> = {
  primary: "bg-violet-600 text-white hover:bg-violet-500 disabled:bg-violet-900 disabled:text-violet-300",
  secondary: "bg-zinc-800 text-zinc-100 hover:bg-zinc-700 disabled:text-zinc-500",
  danger: "bg-red-900/60 text-red-100 hover:bg-red-800 disabled:text-red-300",
  ghost: "text-zinc-300 hover:bg-zinc-800 disabled:text-zinc-600",
};

export function Button({
  variant = "secondary",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed",
        variants[variant],
        className,
      )}
    />
  );
}

/** Botão de alternância (chips de filtro, áudio, tipo). */
export function Chip({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-violet-500 bg-violet-500/20 text-violet-100"
          : "border-zinc-700 text-zinc-300 hover:border-zinc-500",
      )}
    >
      {children}
    </button>
  );
}

export function Badge({ children, tone = "zinc" }: { children: ReactNode; tone?: "zinc" | "green" | "amber" | "red" | "violet" | "sky" }) {
  const tones = {
    zinc: "bg-zinc-800 text-zinc-300",
    green: "bg-emerald-900/60 text-emerald-200",
    amber: "bg-amber-900/60 text-amber-200",
    red: "bg-red-900/60 text-red-200",
    violet: "bg-violet-900/60 text-violet-200",
    sky: "bg-sky-900/60 text-sky-200",
  };
  return <span className={cx("inline-block rounded px-1.5 py-0.5 text-[11px] font-medium", tones[tone])}>{children}</span>;
}

export function ProgressBar({ pct, tone = "violet" }: { pct: number; tone?: "violet" | "green" | "red" | "amber" }) {
  const color = { violet: "bg-violet-500", green: "bg-emerald-500", red: "bg-red-500", amber: "bg-amber-500" }[tone];
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuenow={pct}>
      <div className={cx("h-full transition-all", color)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-red-900 bg-red-950/50 px-3 py-2 text-sm text-red-200">
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

export function Spinner({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-4 text-sm text-zinc-400">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-600 border-t-violet-400" />
      {label}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-10 text-center text-sm text-zinc-500">{children}</p>;
}

export const inputClass =
  "rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none";

export { cx };
