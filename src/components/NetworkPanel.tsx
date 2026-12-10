import { useState } from "react";
import type { ProbeResult } from "../api.ts";
import { Button } from "./ui.tsx";

type Tab = "headers" | "response" | "timing";

function curlFor(r: ProbeResult): string {
  const parts = [`curl -i -X ${r.method} '${r.url}'`];
  for (const [k, v] of Object.entries(r.requestHeaders)) {
    if (k === "content-length") continue;
    const value = k.toLowerCase() === "authorization" ? "Bearer $TOKEN" : k.toLowerCase() === "x-gmail-cron-secret" ? "$GMAIL_CRON_SECRET" : v;
    parts.push(`  -H '${k}: ${value}'`);
  }
  return parts.join(" \\\n");
}

function HeaderTable({ headers }: { headers: Record<string, string> }) {
  const entries = Object.entries(headers);
  if (!entries.length) return <p className="text-xs text-slate-500">none</p>;
  return (
    <table className="w-full text-xs">
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="mono w-56 py-0.5 pr-3 text-slate-400">{k}</td>
            <td className="mono break-all py-0.5 text-slate-200">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-slate-800 py-2 last:border-0">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h4>
      {children}
    </div>
  );
}

function Waterfall({ r }: { r: ProbeResult }) {
  const t = r.timings;
  const phases: { name: string; ms?: number; color: string; explain: string }[] = [
    { name: "DNS lookup", ms: t.dns, color: "#14b8a6", explain: "Resolving the API hostname" },
    { name: "Initial connection", ms: t.connect, color: "#f97316", explain: "TCP handshake with the server" },
    { name: "SSL / TLS", ms: t.tls, color: "#a855f7", explain: "TLS handshake" },
    { name: "Waiting (TTFB)", ms: t.ttfb, color: "#22c55e", explain: "Server processing time until the first byte" },
    { name: "Content download", ms: t.download, color: "#3b82f6", explain: "Receiving the response body" },
  ];
  const total = Math.max(t.total, 1);
  let offset = 0;
  return (
    <div className="space-y-1.5">
      {r.reusedConnection && (
        <p className="text-xs text-slate-500">Connection reused from the keep-alive pool, so DNS / connect / TLS did not happen for this request.</p>
      )}
      {phases.map((p) => {
        const left = (offset / total) * 100;
        const width = p.ms !== undefined ? Math.max((p.ms / total) * 100, 0.5) : 0;
        if (p.ms !== undefined) offset += p.ms;
        return (
          <div key={p.name} className="grid grid-cols-[150px_1fr_80px] items-center gap-3 text-xs" title={p.explain}>
            <span className="text-slate-400">{p.name}</span>
            <div className="relative h-2.5 rounded bg-slate-800">
              {p.ms !== undefined && <div className="absolute h-2.5 rounded" style={{ left: `${left}%`, width: `${width}%`, background: p.color }} />}
            </div>
            <span className="mono text-right text-slate-300">{p.ms !== undefined ? `${p.ms} ms` : "-"}</span>
          </div>
        );
      })}
      <div className="grid grid-cols-[150px_1fr_80px] gap-3 border-t border-slate-800 pt-1.5 text-xs">
        <span className="font-semibold text-slate-300">Total</span>
        <span />
        <span className="mono text-right font-semibold text-slate-100">{t.total} ms</span>
      </div>
    </div>
  );
}

interface BrowserCheck {
  state: "running" | "done";
  text: string;
  ok?: boolean;
}

async function runFromBrowser(r: ProbeResult): Promise<BrowserCheck> {
  const started = performance.now();
  try {
    const res = await fetch(r.url, { method: "GET", mode: "cors", cache: "no-store" });
    const ms = Math.round(performance.now() - started);
    return {
      state: "done",
      ok: true,
      text: `Browser received HTTP ${res.status} in ${ms} ms, so CORS and network are fine from this origin (${location.origin}). A 401 is expected here: the browser check sends no token.`,
    };
  } catch (e) {
    const serverSawResponse = r.httpStatus !== undefined;
    return {
      state: "done",
      ok: false,
      text: serverSawResponse
        ? `Browser fetch failed (${(e as Error).message}) while the server-side probe got HTTP ${r.httpStatus}. That pattern means a CORS block: add ${location.origin} to CORS_ALLOWED_ORIGINS on the backend (or the request is blocked by an extension / proxy).`
        : `Browser fetch also failed (${(e as Error).message}). The API is unreachable from both the monitor and this browser.`,
    };
  }
}

export function NetworkPanel({ r, onRetry, retrying }: { r: ProbeResult; onRetry?: () => void; retrying?: boolean }) {
  const [tab, setTab] = useState<Tab>("headers");
  const [copied, setCopied] = useState(false);
  const [browser, setBrowser] = useState<BrowserCheck | null>(null);

  const copy = async () => {
    await navigator.clipboard.writeText(curlFor(r));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-800 px-2 pt-2">
        {(["headers", "response", "timing"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-t px-3 py-1.5 text-xs font-medium capitalize ${tab === t ? "bg-slate-800 text-sky-300" : "text-slate-400 hover:text-slate-200"}`}
          >
            {t}
          </button>
        ))}
        <div className="ml-auto flex gap-1 pb-1.5">
          {onRetry && (
            <Button onClick={onRetry} disabled={retrying}>
              {retrying ? "Retrying..." : "Retry"}
            </Button>
          )}
          <Button onClick={copy}>{copied ? "Copied" : "Copy as cURL"}</Button>
          {r.kind === "probe" && (
            <Button
              title="Fetch this URL directly from your browser to detect CORS-only failures"
              onClick={async () => {
                setBrowser({ state: "running", text: "Running from browser..." });
                setBrowser(await runFromBrowser(r));
              }}
            >
              Run from browser
            </Button>
          )}
        </div>
      </div>

      <div className="max-h-[28rem] overflow-auto px-3 py-2">
        {browser && (
          <div className={`mb-2 rounded-md px-3 py-2 text-xs ${browser.ok === false ? "bg-rose-500/10 text-rose-200" : browser.ok ? "bg-emerald-500/10 text-emerald-200" : "bg-slate-800 text-slate-300"}`}>
            {browser.text}
          </div>
        )}

        {tab === "headers" && (
          <>
            <Section title="General">
              <HeaderTable
                headers={Object.fromEntries(
                  Object.entries({
                    "Request URL": r.url,
                    "Request Method": r.method,
                    "Status Code": r.httpStatus !== undefined ? `${r.httpStatus} ${r.statusText ?? ""}`.trim() : "(no response)",
                    "Error Code": r.errorCode ?? "",
                    "Error Message": r.errorMessage ?? "",
                    "Remote Address": r.remoteAddress ?? "",
                    Attempts: r.attempts && r.attempts > 1 ? String(r.attempts) : "",
                    "Checked At": new Date(r.checkedAt).toLocaleString(),
                  }).filter(([, v]) => v !== ""),
                )}
              />
            </Section>
            <Section title="Response Headers">
              <HeaderTable headers={r.responseHeaders} />
            </Section>
            <Section title="Request Headers">
              <HeaderTable headers={r.requestHeaders} />
            </Section>
          </>
        )}

        {tab === "response" &&
          (r.bodySnippet ? (
            <>
              <pre className="mono whitespace-pre-wrap break-all text-xs text-slate-200">{r.bodySnippet}</pre>
              {r.bodyTruncated && <p className="mt-1 text-xs text-slate-500">Preview truncated. Sensitive fields (tokens, emails, passwords) are redacted.</p>}
            </>
          ) : (
            <p className="text-xs text-slate-500">{r.errorCode ? `No response body: request failed with ${r.errorCode}.` : "Empty response body."}</p>
          ))}

        {tab === "timing" && <Waterfall r={r} />}
      </div>
    </div>
  );
}
