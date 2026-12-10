import { Fragment, useMemo, useState } from "react";
import type { HealthStatus, HistoryPoint, ProbeResult } from "../api.ts";
import { NetworkPanel } from "./NetworkPanel.tsx";
import { MethodTag, Sparkline, STATUS_ORDER, StatusPill, timeAgo } from "./ui.tsx";

export interface Filters {
  status: HealthStatus | "ALL";
  tag: string;
  kind: "probe" | "preflight" | "all";
  search: string;
}

export function EndpointTable({
  results,
  history,
  filters,
  setFilters,
  onRetry,
  retryingId,
}: {
  results: ProbeResult[];
  history: HistoryPoint[];
  filters: Filters;
  setFilters: (f: Filters) => void;
  onRetry: (id: string) => void;
  retryingId: string | null;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const tags = useMemo(() => [...new Set(results.map((r) => r.tag))].sort(), [results]);

  const rows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return results
      .filter((r) => filters.kind === "all" || r.kind === filters.kind)
      .filter((r) => filters.status === "ALL" || r.status === filters.status)
      .filter((r) => !filters.tag || r.tag === filters.tag)
      .filter((r) => !q || r.id.toLowerCase().includes(q) || r.reason.toLowerCase().includes(q))
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.tag.localeCompare(b.tag) || a.path.localeCompare(b.path));
  }, [results, filters]);

  const select = "rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-200";

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 p-3">
        <input
          value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          placeholder="Search path or reason..."
          className={`${select} min-w-56 flex-1`}
        />
        <select className={select} value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value as Filters["kind"] })}>
          <option value="probe">GET probes</option>
          <option value="preflight">CORS preflights (write routes)</option>
          <option value="all">Everything</option>
        </select>
        <select className={select} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value as Filters["status"] })}>
          <option value="ALL">All statuses</option>
          {(["DOWN", "AUTH", "CLIENT_ERR", "SLOW", "UP"] as HealthStatus[]).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select className={select} value={filters.tag} onChange={(e) => setFilters({ ...filters, tag: e.target.value })}>
          <option value="">All routers</option>
          {tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">{rows.length} shown</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Endpoint</th>
              <th className="px-3 py-2">Router</th>
              <th className="px-3 py-2">HTTP</th>
              <th className="px-3 py-2 text-right">Latency</th>
              <th className="px-3 py-2">24h</th>
              <th className="px-3 py-2">Checked</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr className="cursor-pointer border-t border-slate-800/70 hover:bg-slate-800/40" onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                  <td className="px-3 py-2">
                    <StatusPill status={r.status} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <MethodTag method={r.kind === "preflight" ? r.id.split(" ")[0] : r.method} />
                      <span className="mono break-all text-slate-200">{r.path}</span>
                      {r.stale && <span className="text-[10px] text-amber-300">stale</span>}
                    </div>
                    {r.status !== "UP" && <div className="mt-0.5 max-w-xl truncate text-xs text-slate-500">{r.reason}</div>}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-400">{r.tag}</td>
                  <td className="mono px-3 py-2 text-xs text-slate-300">{r.httpStatus ?? r.errorCode ?? "-"}</td>
                  <td className="mono px-3 py-2 text-right text-xs text-slate-300">{Math.round(r.timings.total)} ms</td>
                  <td className="px-3 py-2">
                    <Sparkline id={r.id} history={history} width={90} height={20} />
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-500">{timeAgo(r.checkedAt)}</td>
                  <td className="px-3 py-2 text-right text-xs text-sky-400">{openId === r.id ? "Hide" : "Details"}</td>
                </tr>
                {openId === r.id && (
                  <tr>
                    <td colSpan={8} className="px-3 pb-3">
                      <NetworkPanel r={r} onRetry={() => onRetry(r.id)} retrying={retryingId === r.id} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="p-6 text-center text-sm text-slate-500">No endpoints match these filters.</p>}
      </div>
    </div>
  );
}
