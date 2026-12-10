import type { HealthStatus, HistoryPoint } from "../api.ts";

export const STATUS_STYLE: Record<HealthStatus, { pill: string; dot: string; label: string }> = {
  UP: { pill: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30", dot: "#22c55e", label: "Up" },
  SLOW: { pill: "bg-amber-500/15 text-amber-300 ring-amber-500/30", dot: "#f59e0b", label: "Slow" },
  AUTH: { pill: "bg-violet-500/15 text-violet-300 ring-violet-500/30", dot: "#a78bfa", label: "Auth" },
  CLIENT_ERR: { pill: "bg-orange-500/15 text-orange-300 ring-orange-500/30", dot: "#fb923c", label: "Client error" },
  DOWN: { pill: "bg-rose-500/15 text-rose-300 ring-rose-500/30", dot: "#f43f5e", label: "Down" },
};

export const STATUS_ORDER: Record<HealthStatus, number> = { DOWN: 0, AUTH: 1, CLIENT_ERR: 2, SLOW: 3, UP: 4 };

export function StatusPill({ status }: { status: HealthStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${s.pill}`}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.dot }} />
      {status}
    </span>
  );
}

const METHOD_COLOR: Record<string, string> = {
  GET: "text-sky-300",
  OPTIONS: "text-slate-400",
  POST: "text-emerald-300",
  PUT: "text-amber-300",
  PATCH: "text-amber-300",
  DELETE: "text-rose-300",
};

export function MethodTag({ method }: { method: string }) {
  return <span className={`mono text-xs font-semibold ${METHOD_COLOR[method] ?? "text-slate-300"}`}>{method}</span>;
}

export function Sparkline({ id, history, width = 120, height = 24 }: { id: string; history: HistoryPoint[]; width?: number; height?: number }) {
  const points = history.filter((h) => h.r[id]).slice(-48).map((h) => ({ t: h.t, s: h.r[id][0], ms: h.r[id][1] }));
  if (points.length < 2) return <span className="text-xs text-slate-600">no history yet</span>;
  const max = Math.max(...points.map((p) => p.ms), 1);
  const step = width / (points.length - 1);
  const y = (ms: number) => height - 3 - (ms / max) * (height - 6);
  const d = points.map((p, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${y(p.ms).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} className="overflow-visible">
      <path d={d} fill="none" stroke="#475569" strokeWidth={1.2} />
      {points.map((p, i) =>
        p.s === "UP" ? null : (
          <circle key={i} cx={i * step} cy={y(p.ms)} r={2.2} fill={STATUS_STYLE[p.s].dot}>
            <title>{`${new Date(p.t).toLocaleString()} - ${p.s} ${p.ms} ms`}</title>
          </circle>
        ),
      )}
    </svg>
  );
}

export function timeAgo(iso?: string): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function Button({
  children,
  onClick,
  disabled,
  variant = "secondary",
  title,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary" | "ghost";
  title?: string;
}) {
  const styles = {
    primary: "bg-sky-600 hover:bg-sky-500 text-white",
    secondary: "bg-slate-800 hover:bg-slate-700 text-slate-200 ring-1 ring-slate-700",
    ghost: "hover:bg-slate-800 text-slate-300",
  }[variant];
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles}`}
    >
      {children}
    </button>
  );
}
