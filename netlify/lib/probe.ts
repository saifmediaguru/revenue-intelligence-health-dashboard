import http from "node:http";
import https from "node:https";
import type { Timings } from "./types.ts";

export interface RawRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxBodyBytes?: number;
  /** Shared keep-alive agents; omit to open a fresh socket for this request. */
  agents?: Agents;
}

export interface Agents {
  http: http.Agent;
  https: https.Agent;
}

export function createAgents(maxSockets: number): Agents {
  return {
    http: new http.Agent({ keepAlive: true, maxSockets }),
    https: new https.Agent({ keepAlive: true, maxSockets }),
  };
}

export function destroyAgents(agents: Agents) {
  agents.http.destroy();
  agents.https.destroy();
}

export interface RawResponse {
  url: string;
  method: string;
  requestHeaders: Record<string, string>;
  httpStatus?: number;
  statusText?: string;
  responseHeaders: Record<string, string>;
  body?: string;
  bodyTruncated?: boolean;
  remoteAddress?: string;
  errorCode?: string;
  errorMessage?: string;
  /** True when a pooled keep-alive socket was reused (no DNS/connect/TLS phases). */
  reusedConnection?: boolean;
  timings: Timings;
}

const SAFE_PROBE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const AUTH_WRITE_PATHS = new Set(["/auth/login", "/auth/refresh"]);

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

function flattenHeaders(h: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (v === undefined) continue;
    out[k] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}

/**
 * Low-level HTTP request with per-phase timings (like the Chrome network tab).
 * A fresh socket is used per request so DNS / connect / TLS are always measured.
 */
export function rawRequest(req: RawRequest): Promise<RawResponse> {
  const method = req.method.toUpperCase();
  const target = new URL(req.url);
  if (!SAFE_PROBE_METHODS.has(method) && !AUTH_WRITE_PATHS.has(target.pathname)) {
    throw new Error(`Refusing to send ${method} ${target.pathname}: monitor only sends GET/HEAD/OPTIONS`);
  }

  const lib = target.protocol === "http:" ? http : https;
  const maxBody = req.maxBodyBytes ?? 64 * 1024;
  const requestHeaders: Record<string, string> = {
    "user-agent": "revenue-intelligence-health/1.0",
    accept: "application/json, */*",
    ...(req.headers ?? {}),
  };
  if (req.body !== undefined) {
    requestHeaders["content-length"] = String(Buffer.byteLength(req.body));
  }

  return new Promise((resolve) => {
    const t0 = performance.now();
    const marks: { dns?: number; connect?: number; tls?: number; ttfb?: number; end?: number } = {};
    const chunks: Buffer[] = [];
    let received = 0;
    let truncated = false;
    let remoteAddress: string | undefined;
    let settled = false;
    let httpStatus: number | undefined;
    let statusText: string | undefined;
    let responseHeaders: Record<string, string> = {};

    const timings = (): Timings => {
      const end = marks.end ?? performance.now();
      const dnsEnd = marks.dns ?? t0;
      const connectEnd = marks.connect ?? dnsEnd;
      const tlsEnd = marks.tls ?? connectEnd;
      return {
        dns: marks.dns !== undefined ? round(marks.dns - t0) : undefined,
        connect: marks.connect !== undefined ? round(marks.connect - dnsEnd) : undefined,
        tls: marks.tls !== undefined ? round(marks.tls - connectEnd) : undefined,
        ttfb: marks.ttfb !== undefined ? round(marks.ttfb - tlsEnd) : undefined,
        download: marks.ttfb !== undefined && marks.end !== undefined ? round(marks.end - marks.ttfb) : undefined,
        total: round(end - t0),
      };
    };

    const finish = (err?: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      marks.end ??= performance.now();
      resolve({
        url: req.url,
        method,
        requestHeaders,
        httpStatus,
        statusText,
        responseHeaders,
        body: chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined,
        bodyTruncated: truncated,
        remoteAddress,
        errorCode: err ? err.code ?? "ERROR" : undefined,
        errorMessage: err ? err.message : undefined,
        reusedConnection: request.reusedSocket,
        timings: timings(),
      });
    };

    const request = lib.request(
      target,
      {
        method,
        headers: requestHeaders,
        agent: req.agents ? (target.protocol === "http:" ? req.agents.http : req.agents.https) : false,
      },
      (res) => {
        marks.ttfb = performance.now();
        httpStatus = res.statusCode;
        statusText = res.statusMessage;
        responseHeaders = flattenHeaders(res.headers);
        res.on("data", (chunk: Buffer) => {
          if (received < maxBody) {
            chunks.push(chunk.subarray(0, maxBody - received));
          } else {
            truncated = true;
          }
          received += chunk.length;
        });
        res.on("end", () => finish());
        res.on("error", (e) => finish(e));
      },
    );

    request.on("socket", (socket) => {
      if (request.reusedSocket) {
        remoteAddress = socket.remoteAddress ?? undefined;
        return;
      }
      socket.once("lookup", () => (marks.dns = performance.now()));
      socket.once("connect", () => {
        marks.connect = performance.now();
        remoteAddress = socket.remoteAddress ?? undefined;
      });
      socket.once("secureConnect", () => (marks.tls = performance.now()));
    });
    request.on("error", (e: NodeJS.ErrnoException) => finish(e));

    const timer = setTimeout(() => {
      const e: NodeJS.ErrnoException = new Error(`No complete response within ${req.timeoutMs} ms`);
      e.code = marks.ttfb ? "BODY_TIMEOUT" : "ETIMEDOUT";
      request.destroy(e);
      finish(e);
    }, req.timeoutMs);

    if (req.body !== undefined) request.write(req.body);
    request.end();
  });
}

const SENSITIVE_KEY = /token|password|secret|authorization|api[_-]?key|cookie|^email$|_email$|mobile|phone/i;
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 12) return "[depth]";
  if (Array.isArray(value)) {
    const head = value.slice(0, 5).map((v) => redactValue(v, depth + 1));
    return value.length > 5 ? [...head, `... ${value.length - 5} more items`] : head;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) && v !== null && v !== "" ? "[redacted]" : redactValue(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string") {
    return value.replace(JWT_RE, "[jwt]").replace(EMAIL_RE, "[email]");
  }
  return value;
}

/** Produce a short, redacted preview of a response body for the dashboard. */
export function redactBody(body: string | undefined, contentType: string | undefined, limit = 2000) {
  if (!body) return { snippet: undefined, truncated: false };
  let text: string;
  if ((contentType ?? "").includes("json") || /^[\s]*[[{]/.test(body)) {
    try {
      text = JSON.stringify(redactValue(JSON.parse(body)), null, 2);
    } catch {
      text = body.replace(JWT_RE, "[jwt]").replace(EMAIL_RE, "[email]");
    }
  } else if ((contentType ?? "").startsWith("text/") || !/[\x00-\x08]/.test(body.slice(0, 200))) {
    text = body.replace(JWT_RE, "[jwt]").replace(EMAIL_RE, "[email]");
  } else {
    return { snippet: `[binary body, ${body.length} bytes]`, truncated: false };
  }
  return text.length > limit
    ? { snippet: text.slice(0, limit), truncated: true }
    : { snippet: text, truncated: false };
}

export function maskHeaders(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    const lk = k.toLowerCase();
    if (lk === "authorization") out[k] = v.replace(/^(Bearer\s+).+$/i, "$1••••••");
    else if (lk === "x-gmail-cron-secret" || lk === "cookie" || lk === "set-cookie") out[k] = "••••••";
    else out[k] = v;
  }
  return out;
}
