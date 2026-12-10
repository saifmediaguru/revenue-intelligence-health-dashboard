import { useCallback, useEffect, useMemo, useState } from "react";
import { checkNow, fetchResults, passwordStore, UnauthorizedError, type HealthStatus, type ResultsPayload, type RunSnapshot } from "./api.ts";
import { EndpointTable, type Filters } from "./components/EndpointTable.tsx";
import { FailureCard } from "./components/FailureCard.tsx";
import { Login } from "./components/Login.tsx";
import { Button, STATUS_ORDER, STATUS_STYLE, timeAgo } from "./components/ui.tsx";

const REFRESH_MS = 30_000;
const MAX_CONTINUATIONS = 12;

function nextScheduledRun(minutes: number, now: number): number {
  const step = minutes * 60_000;
  return Math.ceil((now + 1) / step) * step;
}

function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function App() {
  const [data, setData] = useState<ResultsPayload | null>(null);
  const [authed, setAuthed] = useState(Boolean(passwordStore.get()));
  const [loginError, setLoginError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [runProgress, setRunProgress] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [filters, setFilters] = useState<Filters>({ status: "ALL", tag: "", kind: "probe", search: "" });

  const load = useCallback(async () => {
    try {
      setData(await fetchResults());
      setError(undefined);
      return true;
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        passwordStore.clear();
        setAuthed(false);
        setLoginError("Wrong password");
      } else {
        setError((e as Error).message);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    if (authed) void load();
  }, [authed, load]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!authed || !autoRefresh) return;
    const id = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [authed, autoRefresh, load]);

  const mergeSnapshot = (snap: RunSnapshot) => setData((d) => (d ? { ...d, latest: snap } : d));

  const runAll = async () => {
    setError(undefined);
    try {
      setRunProgress("Running checks...");
      let snap = await checkNow();
      mergeSnapshot(snap);
      for (let i = 0; snap.pending.length && i < MAX_CONTINUATIONS; i++) {
        setRunProgress(`Running checks... ${snap.pending.length} remaining`);
        snap = await checkNow({ continue: true });
        mergeSnapshot(snap);
      }
      await load();
    } catch (e) {
      setError(`Run failed: ${(e as Error).message}`);
    } finally {
      setRunProgress(null);
    }
  };

  const retry = async (id: string) => {
    setRetryingId(id);
    try {
      mergeSnapshot(await checkNow({ id }));
      await load();
    } catch (e) {
      setError(`Retry failed: ${(e as Error).message}`);
    } finally {
      setRetryingId(null);
    }
  };

  const latest = data?.latest ?? null;
  const results = useMemo(() => latest?.results ?? [], [latest]);
  const probes = results.filter((r) => r.kind === "probe");
  const authOk = latest?.auth.ok ?? false;

  const failures = useMemo(
    () =>
      results
        .filter((r) => r.status !== "UP")
        // Without a working monitor login every protected route is AUTH; those are summarised in the banner instead.
        .filter((r) => authOk || r.status !== "AUTH")
        .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.path.localeCompare(b.path)),
    [results, authOk],
  );
  const hiddenAuth = authOk ? 0 : results.filter((r) => r.status === "AUTH").length;

  if (!authed) {
    return (
      <Login
        busy={busy}
        error={loginError}
        onSubmit={async (pw) => {
          setBusy(true);
          passwordStore.set(pw);
          setLoginError(undefined);
          const ok = await load();
          setAuthed(ok);
          setBusy(false);
        }}
      />
    );
  }

  const schedule = data?.config.scheduleMinutes ?? 5;
  const countFor = (s: HealthStatus) => latest?.counts[s] ?? 0;
  const down = countFor("DOWN");

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className={`h-3 w-3 rounded-full ${!latest ? "bg-slate-600" : down ? "animate-pulse bg-rose-500" : "bg-emerald-500"}`} />
            <h1 className="text-xl font-semibold text-slate-100">Revenue Intelligence API Health</h1>
          </div>
          <p className="mono mt-1 text-xs text-slate-500">
            {data?.config.baseUrl} - last run {timeAgo(latest?.finishedAt)} ({latest?.trigger ?? "none"}, {latest?.durationMs ?? 0} ms) - next scheduled run in{" "}
            {fmtCountdown(nextScheduledRun(schedule, now) - now)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-400">
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            Auto-refresh 30s
          </label>
          <Button onClick={() => void load()} variant="ghost">
            Refresh
          </Button>
          <Button variant="primary" onClick={() => void runAll()} disabled={Boolean(runProgress)}>
            <span data-testid="run-all-now">{runProgress ?? "Run all now"}</span>
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              passwordStore.clear();
              setAuthed(false);
            }}
          >
            Lock
          </Button>
        </div>
      </header>

      {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-200">{error}</div>}
      {latest?.discovery.error && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-200">Endpoint discovery: {latest.discovery.error}</div>
      )}
      {latest && !latest.auth.ok && (
        <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 px-4 py-2 text-sm text-violet-200">
          Monitor login is not working: {latest.auth.error}.
          {hiddenAuth > 0 && ` ${hiddenAuth} authenticated routes are reported as AUTH and hidden from the failure cards.`}
        </div>
      )}
      {!latest && data && (
        <div className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-6 text-center text-sm text-slate-400">
          No checks have run yet. Click <b>Run all now</b> or wait for the scheduled run.
        </div>
      )}

      {latest && (
        <section className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
            <p className="text-xs text-slate-500">Checked</p>
            <p className="text-2xl font-semibold text-slate-100">{latest.counts.total}</p>
            <p className="text-[11px] text-slate-500">
              {probes.length} GET - {latest.discovery.preflight} preflight - {latest.discovery.skipped} skipped
            </p>
          </div>
          {(["UP", "SLOW", "AUTH", "CLIENT_ERR", "DOWN"] as HealthStatus[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilters({ ...filters, status: filters.status === s ? "ALL" : s, kind: "all" })}
              className={`rounded-xl border bg-slate-900 p-3 text-left transition hover:bg-slate-800 ${filters.status === s ? "border-sky-500" : "border-slate-800"}`}
            >
              <p className="text-xs text-slate-500">{STATUS_STYLE[s].label}</p>
              <p className="text-2xl font-semibold" style={{ color: STATUS_STYLE[s].dot }}>
                {countFor(s)}
              </p>
            </button>
          ))}
        </section>
      )}

      {latest && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
            Needs attention {failures.length ? `(${failures.length})` : ""}
          </h2>
          {failures.length ? (
            <div className="grid gap-3 lg:grid-cols-2" data-testid="failure-cards">
              {failures.map((r) => (
                <FailureCard key={r.id} r={r} history={data?.history ?? []} onRetry={() => void retry(r.id)} retrying={retryingId === r.id} />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-4 py-5 text-sm text-emerald-200">
              All checked endpoints are healthy.
            </div>
          )}
        </section>
      )}

      {latest && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">All endpoints</h2>
          <EndpointTable results={results} history={data?.history ?? []} filters={filters} setFilters={setFilters} onRetry={(id) => void retry(id)} retryingId={retryingId} />
        </section>
      )}

      {latest && latest.skipped.length > 0 && (
        <details className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
          <summary className="cursor-pointer text-sm text-slate-400">Not probed ({latest.skipped.length}): GET routes that need path or query params</summary>
          <ul className="mt-2 grid gap-1 md:grid-cols-2">
            {latest.skipped.map((e) => (
              <li key={e.id} className="text-xs">
                <span className="mono text-slate-300">{e.id}</span> <span className="text-slate-500">- {e.skipReason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
