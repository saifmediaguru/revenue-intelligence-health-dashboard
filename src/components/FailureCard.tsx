import { useState } from "react";
import type { HistoryPoint, ProbeResult } from "../api.ts";
import { NetworkPanel } from "./NetworkPanel.tsx";
import { MethodTag, Sparkline, STATUS_STYLE, StatusPill, timeAgo } from "./ui.tsx";

function failingSince(id: string, history: HistoryPoint[]): string | null {
  let since: string | null = null;
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i].r[id];
    if (!entry) continue;
    if (entry[0] === "UP") break;
    since = history[i].t;
  }
  return since;
}

export function FailureCard({
  r,
  history,
  onRetry,
  retrying,
}: {
  r: ProbeResult;
  history: HistoryPoint[];
  onRetry: () => void;
  retrying: boolean;
}) {
  const [open, setOpen] = useState(r.status === "DOWN");
  const since = failingSince(r.id, history);
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm" style={{ borderLeft: `4px solid ${STATUS_STYLE[r.status].dot}` }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={r.status} />
            <MethodTag method={r.method} />
            <span className="mono break-all text-sm text-slate-100">{r.path}</span>
            {r.kind === "preflight" && <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">CORS preflight for {r.id.split(" ")[0]}</span>}
            {r.stale && <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300">stale</span>}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {r.tag} - checked {timeAgo(r.checkedAt)}
            {since && ` - failing since ${new Date(since).toLocaleString()}`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Sparkline id={r.id} history={history} />
          <span className="mono text-sm text-slate-300">{Math.round(r.timings.total)} ms</span>
        </div>
      </div>

      <p className="mono mt-3 break-words text-sm text-rose-200">{r.reason}</p>
      {r.hint && <p className="mt-1.5 text-sm text-slate-300">{r.hint}</p>}

      <button type="button" onClick={() => setOpen(!open)} className="mt-3 text-xs font-medium text-sky-400 hover:text-sky-300">
        {open ? "Hide network details" : "Show network details"}
      </button>
      {open && (
        <div className="mt-2">
          <NetworkPanel r={r} onRetry={onRetry} retrying={retrying} />
        </div>
      )}
    </div>
  );
}
