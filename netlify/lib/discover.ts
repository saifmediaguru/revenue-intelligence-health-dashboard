import probeConfig from "../../probe-config.json" with { type: "json" };
import { rawRequest } from "./probe.ts";
import type { Endpoint } from "./types.ts";

interface Override {
  auth?: boolean;
  query?: Record<string, string>;
  expectStatus?: number[];
  internalSecret?: boolean;
  note?: string;
}

interface ProbeConfig {
  exclude: string[];
  overrides: Record<string, Override>;
}

interface OpenApiParam {
  name: string;
  in: string;
  required?: boolean;
}

interface OpenApiOperation {
  tags?: string[];
  summary?: string;
  parameters?: OpenApiParam[];
  security?: unknown[];
}

const config = probeConfig as ProbeConfig;
const WRITE_METHODS = ["post", "put", "patch", "delete"];

export interface Discovery {
  endpoints: Endpoint[];
  total: number;
}

export async function fetchOpenApi(baseUrl: string, timeoutMs: number) {
  const res = await rawRequest({
    method: "GET",
    url: `${baseUrl}/openapi.json`,
    timeoutMs: Math.max(timeoutMs, 15000),
    maxBodyBytes: 10 * 1024 * 1024,
  });
  if (res.errorCode) throw new Error(`openapi.json unreachable: ${res.errorCode} ${res.errorMessage ?? ""}`.trim());
  if (!res.httpStatus || res.httpStatus >= 400 || !res.body) {
    throw new Error(`openapi.json returned HTTP ${res.httpStatus ?? "?"}`);
  }
  return JSON.parse(res.body) as { paths: Record<string, Record<string, OpenApiOperation | OpenApiParam[]>> };
}

/** Turn the OpenAPI spec into the list of things the monitor checks. */
export function buildEndpoints(spec: Awaited<ReturnType<typeof fetchOpenApi>>): Discovery {
  const endpoints: Endpoint[] = [];
  let total = 0;
  const excluded = new Set(config.exclude);

  for (const [path, item] of Object.entries(spec.paths)) {
    const shared = (item.parameters as OpenApiParam[] | undefined) ?? [];
    for (const [rawMethod, rawOp] of Object.entries(item)) {
      if (rawMethod === "parameters") continue;
      const op = rawOp as OpenApiOperation;
      const method = rawMethod.toUpperCase();
      total += 1;
      const id = `${method} ${path}`;
      const tag = op.tags?.[0] ?? (path === "/" ? "Root" : "Untagged");
      const base = { id, method, path, tag, summary: op.summary };

      if (WRITE_METHODS.includes(rawMethod)) {
        endpoints.push({ ...base, method: "OPTIONS", kind: "preflight", auth: false, targetMethod: method });
        continue;
      }
      if (rawMethod !== "get") continue;

      const override = config.overrides[id];
      if (excluded.has(path)) {
        endpoints.push({ ...base, kind: "skipped", auth: false, skipReason: "Excluded in probe-config.json (OAuth callback / token link)" });
        continue;
      }
      if (path.includes("{")) {
        endpoints.push({ ...base, kind: "skipped", auth: false, skipReason: "Needs path params (e.g. an id)" });
        continue;
      }

      const params = [...shared, ...(op.parameters ?? [])];
      const query = override?.query ?? {};
      const missing = params
        .filter((p) => p.in === "query" && p.required && !(p.name in query))
        .map((p) => p.name);
      if (missing.length) {
        endpoints.push({
          ...base,
          kind: "skipped",
          auth: false,
          skipReason: `Needs required query params: ${missing.join(", ")} (add to probe-config.json)`,
        });
        continue;
      }

      endpoints.push({
        ...base,
        kind: "probe",
        auth: override?.auth ?? true,
        query: Object.keys(query).length ? query : undefined,
        expectStatus: override?.expectStatus,
        internalSecret: override?.internalSecret,
        note: override?.note,
      });
    }
  }

  endpoints.sort((a, b) => a.tag.localeCompare(b.tag) || a.path.localeCompare(b.path) || a.id.localeCompare(b.id));
  return { endpoints, total };
}

export function fillPath(path: string): string {
  return path.replace(/\{[^}]+\}/g, "0");
}

export function buildUrl(baseUrl: string, ep: Endpoint, vars: Record<string, string | number | undefined>): string {
  const url = new URL(baseUrl + fillPath(ep.path));
  for (const [k, raw] of Object.entries(ep.query ?? {})) {
    const value = raw.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));
    url.searchParams.set(k, value);
  }
  return url.toString();
}
