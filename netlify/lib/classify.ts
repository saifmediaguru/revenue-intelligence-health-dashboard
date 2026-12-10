import type { Endpoint, HealthStatus } from "./types.ts";
import type { RawResponse } from "./probe.ts";

export interface Verdict {
  status: HealthStatus;
  reason: string;
  hint: string;
}

const NETWORK_HINTS: Record<string, string> = {
  ECONNREFUSED:
    "Nothing is listening on the API port. The uvicorn service is likely stopped or crashed: check `systemctl status revenue-intelligence` / `journalctl -u revenue-intelligence -n 200` on the EC2 host.",
  ETIMEDOUT:
    "No response before the timeout. The host may be rebooting (deploy workflow reboots EC2), overloaded, or a slow query is blocking a worker. Check CPU/RAM and DB pool usage.",
  BODY_TIMEOUT:
    "Headers arrived but the body did not finish in time. The endpoint is streaming a very large payload or the worker stalled mid-response.",
  ECONNRESET:
    "The server or proxy dropped the connection mid-request. Usually the process was killed (OOM / restart) or nginx upstream reset.",
  ENOTFOUND: "DNS lookup failed for the API host. Check the domain's DNS records / API_BASE_URL.",
  EAI_AGAIN: "Temporary DNS failure. Retry; if persistent check the DNS provider.",
  EHOSTUNREACH: "Host unreachable: EC2 instance stopped, security group or network ACL blocking traffic.",
  ENETUNREACH: "Network unreachable from the monitor. Usually transient on the monitor side.",
  CERT_HAS_EXPIRED: "The TLS certificate on the API host has expired. Renew it (certbot / load balancer).",
  DEPTH_ZERO_SELF_SIGNED_CERT: "The API is serving a self-signed certificate.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "Incomplete TLS certificate chain on the API host.",
  ERR_TLS_CERT_ALTNAME_INVALID: "TLS certificate does not match the API hostname.",
  EPROTO: "TLS handshake failed (protocol mismatch or proxy misconfiguration).",
};

function detailOf(body: string | undefined): string {
  if (!body) return "";
  try {
    const d = JSON.parse(body).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d[0]?.msg) return `${d[0].loc?.join(".") ?? ""}: ${d[0].msg}`;
    return d ? JSON.stringify(d).slice(0, 200) : "";
  } catch {
    return "";
  }
}

function serverErrorHint(code: number, headers: Record<string, string>, detail: string): string {
  if (code === 503 && headers["retry-after"]) {
    return "503 + Retry-After is returned by db_pool_timeout_handler: the SQLAlchemy connection pool is exhausted. Look for long-running queries / leaked sessions or raise the pool size.";
  }
  if (code === 503 && /GMAIL_CRON_SECRET/.test(detail)) {
    return "GMAIL_CRON_SECRET is not configured on the server, so internal cron routes cannot authenticate.";
  }
  if (code === 502) {
    return "Bad gateway: the reverse proxy could not get a valid response from uvicorn. The app process is down or restarting.";
  }
  if (code === 504) {
    return "Gateway timeout: the proxy waited too long for uvicorn. A slow DB query or external call (OpenAI, Gmail, HubSpot) is blocking the request.";
  }
  if (code === 503) {
    return "Service unavailable: the app or proxy is temporarily refusing traffic (deploy/restart in progress, or a dependency is down).";
  }
  return "Unhandled exception in the FastAPI handler. Check the traceback in `journalctl -u revenue-intelligence` around the checkedAt time.";
}

export function classify(ep: Endpoint, res: RawResponse, slowMs: number): Verdict {
  const ms = res.timings.total;

  if (res.errorCode || res.httpStatus === undefined) {
    const code = res.errorCode ?? "NO_RESPONSE";
    return {
      status: "DOWN",
      reason: `${code}${res.errorMessage ? `: ${res.errorMessage}` : ""}`,
      hint: NETWORK_HINTS[code] ?? "Request failed before an HTTP response was received.",
    };
  }

  const code = res.httpStatus;
  const detail = detailOf(res.body);
  const withDetail = (s: string) => (detail ? `${s} - ${detail}` : s);
  const okOrSlow = (reason: string): Verdict =>
    ms > slowMs
      ? { status: "SLOW", reason: `${reason} in ${Math.round(ms)} ms`, hint: `Slower than ${slowMs} ms. Look at TTFB in the timing panel: high TTFB = slow handler/DB, high connect/TLS = network.` }
      : { status: "UP", reason, hint: "" };

  if (ep.kind === "preflight") {
    const allowOrigin = res.responseHeaders["access-control-allow-origin"];
    if (code >= 500) return { status: "DOWN", reason: withDetail(`Preflight HTTP ${code}`), hint: serverErrorHint(code, res.responseHeaders, detail) };
    if (code >= 200 && code < 300 && allowOrigin) return okOrSlow(`CORS preflight OK (${ep.targetMethod})`);
    if (code === 400) {
      return {
        status: "CLIENT_ERR",
        reason: withDetail("CORS preflight rejected (400)"),
        hint: "The CORSMiddleware rejected this origin or method. Browsers on that origin will see 'Failed to fetch'. Check CORS_ALLOWED_ORIGINS / CORS_ALLOWED_ORIGIN_REGEX in the backend .env.",
      };
    }
    return {
      status: "CLIENT_ERR",
      reason: `Unexpected preflight response HTTP ${code}${allowOrigin ? "" : " without Access-Control-Allow-Origin"}`,
      hint: "Browsers need a 2xx preflight with Access-Control-Allow-Origin. A proxy in front of the app may be intercepting OPTIONS.",
    };
  }

  if (ep.expectStatus?.includes(code)) return okOrSlow(`HTTP ${code} (expected)`);
  if (code >= 200 && code < 400) return okOrSlow(`HTTP ${code}`);
  if (code === 401 || code === 403) {
    return {
      status: "AUTH",
      reason: withDetail(`HTTP ${code}`),
      hint:
        code === 401
          ? "The monitor token was rejected even after re-login. Check MONITOR_EMAIL/MONITOR_PASSWORD, JWT_SECRET changes, or session revocation."
          : "Authenticated but not allowed. The monitor user's role/designation lacks the capability for this route (expected for admin-only routes if the monitor is not Admin).",
    };
  }
  if (code === 404) {
    return {
      status: "CLIENT_ERR",
      reason: withDetail("HTTP 404"),
      hint: "Route exists in openapi.json but returned 404: either the handler raises 404 for missing data (e.g. no records for this company) or the deployed build differs from the spec.",
    };
  }
  if (code === 422) {
    return {
      status: "CLIENT_ERR",
      reason: withDetail("HTTP 422 validation error"),
      hint: "FastAPI rejected the request parameters. Add the needed query params for this route in probe-config.json.",
    };
  }
  if (code === 429) {
    return { status: "CLIENT_ERR", reason: "HTTP 429 rate limited", hint: "The API or an upstream proxy is rate limiting the monitor." };
  }
  if (code >= 500) {
    return { status: "DOWN", reason: withDetail(`HTTP ${code} ${res.statusText ?? ""}`.trim()), hint: serverErrorHint(code, res.responseHeaders, detail) };
  }
  return { status: "CLIENT_ERR", reason: withDetail(`HTTP ${code}`), hint: "Unexpected client error status for a parameter-free GET." };
}
