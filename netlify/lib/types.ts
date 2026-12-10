export type HealthStatus = "UP" | "SLOW" | "AUTH" | "CLIENT_ERR" | "DOWN";

export type EndpointKind = "probe" | "preflight" | "skipped";

export interface Endpoint {
  id: string;
  method: string;
  path: string;
  tag: string;
  summary?: string;
  kind: EndpointKind;
  /** Whether the monitor bearer token is attached. */
  auth: boolean;
  query?: Record<string, string>;
  expectStatus?: number[];
  internalSecret?: boolean;
  /** For preflights: the real method the preflight asks permission for. */
  targetMethod?: string;
  skipReason?: string;
  note?: string;
}

export interface Timings {
  dns?: number;
  connect?: number;
  tls?: number;
  ttfb?: number;
  download?: number;
  total: number;
}

export interface ProbeResult {
  id: string;
  method: string;
  path: string;
  tag: string;
  kind: EndpointKind;
  url: string;
  status: HealthStatus;
  reason: string;
  hint: string;
  httpStatus?: number;
  statusText?: string;
  errorCode?: string;
  errorMessage?: string;
  remoteAddress?: string;
  reusedConnection?: boolean;
  attempts?: number;
  requestHeaders: Record<string, string>;
  responseHeaders: Record<string, string>;
  bodySnippet?: string;
  bodyTruncated?: boolean;
  timings: Timings;
  checkedAt: string;
  /** Carried over from a previous run because this run hit its time budget. */
  stale?: boolean;
}

export interface AuthInfo {
  ok: boolean;
  error?: string;
  user?: string;
  role?: string;
  companyId?: number;
}

export interface RunCounts {
  total: number;
  UP: number;
  SLOW: number;
  AUTH: number;
  CLIENT_ERR: number;
  DOWN: number;
}

export interface RunSnapshot {
  runId: string;
  trigger: "schedule" | "manual" | "cli";
  baseUrl: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  counts: RunCounts;
  results: ProbeResult[];
  skipped: Endpoint[];
  auth: AuthInfo;
  discovery: { total: number; probed: number; preflight: number; skipped: number; error?: string };
  pending: string[];
}

/** One compact history point per run: endpoint id -> [status, total ms]. */
export interface HistoryPoint {
  t: string;
  r: Record<string, [HealthStatus, number]>;
}

export interface KVStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
}
