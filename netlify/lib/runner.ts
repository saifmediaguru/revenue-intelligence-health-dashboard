import { MonitorAuth } from "./auth.ts";
import { classify } from "./classify.ts";
import { buildEndpoints, buildUrl, fetchOpenApi } from "./discover.ts";
import { createAgents, destroyAgents, maskHeaders, rawRequest, redactBody, type Agents } from "./probe.ts";
import type { Endpoint, HistoryPoint, KVStore, ProbeResult, RunCounts, RunSnapshot } from "./types.ts";

export interface RunOptions {
  baseUrl: string;
  store: KVStore;
  trigger: RunSnapshot["trigger"];
  /** Restrict a manual run to one tag, one endpoint id, or the previous run's leftovers. */
  only?: { tag?: string; id?: string; pendingOnly?: boolean };
  monitorEmail?: string;
  monitorPassword?: string;
  cronSecret?: string;
  origin: string;
  slowMs: number;
  timeoutMs: number;
  concurrency: number;
  /** Max simultaneous probes that carry the monitor token (default 1). */
  authConcurrency?: number;
  budgetMs: number;
  onResult?: (r: ProbeResult) => void;
}

export const KEYS = {
  latest: "latest",
  history: "history",
  endpoints: "endpoints",
};

const HISTORY_POINTS = 288; // 24 h at one run per 5 min
const ENDPOINT_CACHE_MS = 30 * 60 * 1000;

interface CachedEndpoints {
  fetchedAt: number;
  baseUrl: string;
  total: number;
  endpoints: Endpoint[];
}

const ROOT_FALLBACK: Endpoint = { id: "GET /", method: "GET", path: "/", tag: "Root", kind: "probe", auth: false };

async function loadEndpoints(opts: RunOptions, force: boolean) {
  const cached = await opts.store.get<CachedEndpoints>(KEYS.endpoints);
  const fresh = cached && cached.baseUrl === opts.baseUrl && Date.now() - cached.fetchedAt < ENDPOINT_CACHE_MS;
  if (fresh && !force) return { endpoints: cached.endpoints, total: cached.total, error: undefined as string | undefined };
  try {
    const spec = await fetchOpenApi(opts.baseUrl, opts.timeoutMs);
    const { endpoints, total } = buildEndpoints(spec);
    await opts.store.set(KEYS.endpoints, { fetchedAt: Date.now(), baseUrl: opts.baseUrl, total, endpoints } satisfies CachedEndpoints);
    return { endpoints, total, error: undefined };
  } catch (e) {
    const error = (e as Error).message;
    if (cached && cached.baseUrl === opts.baseUrl) return { endpoints: cached.endpoints, total: cached.total, error: `${error} (using cached endpoint list)` };
    return { endpoints: [ROOT_FALLBACK], total: 1, error };
  }
}

function countResults(results: ProbeResult[]): RunCounts {
  const counts: RunCounts = { total: results.length, UP: 0, SLOW: 0, AUTH: 0, CLIENT_ERR: 0, DOWN: 0 };
  for (const r of results) counts[r.status] += 1;
  return counts;
}

const TRANSIENT = new Set(["ETIMEDOUT", "BODY_TIMEOUT", "ECONNRESET", "EPIPE", "ECONNREFUSED"]);

async function probeOne(ep: Endpoint, opts: RunOptions, auth: MonitorAuth, agents: Agents, deadline: number): Promise<ProbeResult> {
  const send = async (fresh = false) => {
    const session = ep.auth ? await auth.token() : null;
    const headers: Record<string, string> = {};
    const effective: Endpoint = { ...ep };
    if (ep.kind === "preflight") {
      headers.origin = opts.origin;
      headers["access-control-request-method"] = ep.targetMethod ?? "POST";
      headers["access-control-request-headers"] = "authorization,content-type";
    } else {
      headers.origin = opts.origin;
      if (session) headers.authorization = `Bearer ${session.accessToken}`;
      if (ep.internalSecret) {
        if (opts.cronSecret) headers["x-gmail-cron-secret"] = opts.cronSecret;
        else effective.expectStatus = [403];
      }
    }
    const url = buildUrl(opts.baseUrl, ep, { company_id: session?.companyId });
    const res = await rawRequest({
      method: ep.method,
      url,
      headers,
      timeoutMs: opts.timeoutMs,
      agents: fresh ? undefined : agents,
    });
    return { res, effective };
  };

  let attempts = 1;
  let { res, effective } = await send();
  if (res.httpStatus === 401 && ep.auth && auth.configured) {
    await auth.renew();
    attempts += 1;
    ({ res, effective } = await send());
  }
  // One retry on a brand-new socket so a single dropped connection is not reported as an outage.
  if (res.errorCode && TRANSIENT.has(res.errorCode) && Date.now() + opts.timeoutMs < deadline) {
    attempts += 1;
    ({ res, effective } = await send(true));
  }

  const verdict = classify(effective, res, opts.slowMs);
  if (verdict.status === "AUTH" && res.httpStatus === 401 && !auth.configured) {
    verdict.hint = "No monitor credentials are configured, so this authenticated route cannot be checked. Set MONITOR_EMAIL and MONITOR_PASSWORD.";
  }
  if (attempts > 1 && verdict.status !== "UP") verdict.reason += ` (after ${attempts} attempts)`;
  const body = redactBody(res.body, res.responseHeaders["content-type"]);
  return {
    id: ep.id,
    method: ep.method,
    path: ep.path,
    tag: ep.tag,
    kind: ep.kind,
    url: res.url,
    ...verdict,
    httpStatus: res.httpStatus,
    statusText: res.statusText,
    errorCode: res.errorCode,
    errorMessage: res.errorMessage,
    remoteAddress: res.remoteAddress,
    reusedConnection: res.reusedConnection,
    attempts,
    requestHeaders: maskHeaders(res.requestHeaders),
    responseHeaders: maskHeaders(res.responseHeaders),
    bodySnippet: body.snippet,
    bodyTruncated: body.truncated || res.bodyTruncated,
    timings: res.timings,
    checkedAt: new Date().toISOString(),
  };
}

export async function runChecks(opts: RunOptions): Promise<RunSnapshot> {
  const started = Date.now();
  const deadline = started + opts.budgetMs;
  const stored = await opts.store.get<RunSnapshot>(KEYS.latest);
  // Results and history from a different API_BASE_URL must not leak into this one.
  const sameTarget = stored?.baseUrl === opts.baseUrl;
  const previous = sameTarget ? stored : null;
  const discovery = await loadEndpoints(opts, opts.trigger !== "schedule" && !opts.only);

  const all = discovery.endpoints;
  const checkable = all.filter((e) => e.kind !== "skipped");
  let queue = checkable;
  if (opts.only?.id) queue = checkable.filter((e) => e.id === opts.only!.id);
  else if (opts.only?.tag) queue = checkable.filter((e) => e.tag === opts.only!.tag);
  else if (opts.only?.pendingOnly) {
    const pending = new Set(previous?.pending ?? []);
    queue = checkable.filter((e) => pending.has(e.id));
  } else if (previous?.pending?.length) {
    // Endpoints that did not fit into the last run's time budget go first.
    const pending = new Set(previous.pending);
    queue = [...checkable.filter((e) => pending.has(e.id)), ...checkable.filter((e) => !pending.has(e.id))];
  }
  // Real GET probes before CORS preflights so the important checks always fit the budget.
  queue = [...queue.filter((e) => e.kind === "probe"), ...queue.filter((e) => e.kind === "preflight")];

  const auth = new MonitorAuth(opts.baseUrl, opts.monitorEmail, opts.monitorPassword, opts.store, opts.timeoutMs);
  if (queue.some((e) => e.auth)) await auth.token();

  const fresh = new Map<string, ProbeResult>();
  const notRun: string[] = [];
  const authConcurrency = Math.min(opts.authConcurrency ?? 1, opts.concurrency);
  const agents = createAgents(opts.concurrency + authConcurrency);
  const pool = async (items: Endpoint[], size: number) => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < items.length) {
        const ep = items[cursor++];
        if (Date.now() + opts.timeoutMs > deadline) {
          notRun.push(ep.id);
          continue;
        }
        const result = await probeOne(ep, opts, auth, agents, deadline);
        fresh.set(ep.id, result);
        opts.onResult?.(result);
      }
    };
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  };
  try {
    // The backend serves only ~2 authenticated requests at a time (each takes 1.5-2 s);
    // more than that and all of them time out, so they run one by one. A scheduled run
    // overlapping a manual one still stays within that limit.
    await Promise.all([
      pool(queue.filter((e) => e.auth), authConcurrency),
      pool(queue.filter((e) => !e.auth), opts.concurrency),
    ]);
  } finally {
    destroyAgents(agents);
  }

  const prevById = new Map((previous?.results ?? []).map((r) => [r.id, r]));
  const checkableIds = new Set(checkable.map((e) => e.id));
  const results: ProbeResult[] = [];
  for (const ep of checkable) {
    const r = fresh.get(ep.id);
    if (r) results.push(r);
    else if (prevById.has(ep.id) && checkableIds.has(ep.id)) {
      const prev = prevById.get(ep.id)!;
      results.push(notRun.includes(ep.id) ? { ...prev, stale: true } : prev);
    }
  }
  const scoped = Boolean(opts.only?.id || opts.only?.tag);

  const finished = Date.now();
  const snapshot: RunSnapshot = {
    runId: `${started}`,
    trigger: opts.trigger,
    baseUrl: opts.baseUrl,
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date(finished).toISOString(),
    durationMs: finished - started,
    counts: countResults(results),
    results,
    skipped: all.filter((e) => e.kind === "skipped"),
    auth: auth.configured ? auth.info : { ok: false, error: "MONITOR_EMAIL / MONITOR_PASSWORD not set: authenticated routes will report AUTH" },
    discovery: {
      total: discovery.total,
      probed: all.filter((e) => e.kind === "probe").length,
      preflight: all.filter((e) => e.kind === "preflight").length,
      skipped: all.filter((e) => e.kind === "skipped").length,
      error: discovery.error,
    },
    pending: scoped ? previous?.pending ?? [] : notRun,
  };
  await opts.store.set(KEYS.latest, snapshot);

  if (fresh.size) {
    const history = (sameTarget && (await opts.store.get<HistoryPoint[]>(KEYS.history))) || [];
    const point: HistoryPoint = { t: snapshot.finishedAt, r: {} };
    for (const r of fresh.values()) {
      // Healthy preflights are not worth 24 h of storage; keep GET probes and any preflight problem.
      if (r.kind === "preflight" && r.status === "UP") continue;
      point.r[r.id] = [r.status, Math.round(r.timings.total)];
    }
    history.push(point);
    await opts.store.set(KEYS.history, history.slice(-HISTORY_POINTS));
  }
  return snapshot;
}

export function settingsFromEnv(env: Record<string, string | undefined>) {
  return {
    baseUrl: (env.API_BASE_URL || "https://backend.morelo.ai").replace(/\/+$/, ""),
    monitorEmail: env.MONITOR_EMAIL || undefined,
    monitorPassword: env.MONITOR_PASSWORD || undefined,
    cronSecret: env.GMAIL_CRON_SECRET || undefined,
    origin: env.CHECK_ORIGIN || "https://app.morelo.ai",
    slowMs: Number(env.SLOW_MS) || 3000,
    timeoutMs: Number(env.REQUEST_TIMEOUT_MS) || 6000,
  };
}
