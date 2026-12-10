import type { HistoryPoint, RunSnapshot } from "../netlify/lib/types.ts";

export type { HealthStatus, HistoryPoint, ProbeResult, RunSnapshot, Endpoint } from "../netlify/lib/types.ts";

export interface ResultsPayload {
  latest: RunSnapshot | null;
  history: HistoryPoint[];
  config: { baseUrl: string; origin: string; slowMs: number; scheduleMinutes: number };
}

export class UnauthorizedError extends Error {}

const PASSWORD_KEY = "rih-dashboard-password";

export const passwordStore = {
  get: () => sessionStorage.getItem(PASSWORD_KEY) ?? "",
  set: (v: string) => sessionStorage.setItem(PASSWORD_KEY, v),
  clear: () => sessionStorage.removeItem(PASSWORD_KEY),
};

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-dashboard-password": passwordStore.get(), ...(init.headers ?? {}) },
  });
  if (res.status === 401) throw new UnauthorizedError("Invalid dashboard password");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const fetchResults = () => call<ResultsPayload>("/api/results");

export const checkNow = (body: { id?: string; tag?: string; continue?: boolean } = {}) =>
  call<RunSnapshot>("/api/check-now", { method: "POST", body: JSON.stringify(body) });
