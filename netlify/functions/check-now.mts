import type { Config } from "@netlify/functions";
import { blobStore } from "../lib/blobStore.ts";
import { json, requirePassword } from "../lib/http.ts";
import { runChecks, settingsFromEnv } from "../lib/runner.ts";

export default async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const denied = requirePassword(req);
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { id?: string; tag?: string; continue?: boolean };
  const only = body.id ? { id: body.id } : body.tag ? { tag: body.tag } : body.continue ? { pendingOnly: true } : undefined;

  // Synchronous functions on the free plan stop at ~10 s; leftovers are reported
  // in `pending` and the dashboard calls again with { continue: true }.
  const snapshot = await runChecks({
    ...settingsFromEnv(process.env),
    store: blobStore(),
    trigger: "manual",
    only,
    timeoutMs: 5000,
    concurrency: 12,
    budgetMs: 8_500,
  });
  return json(snapshot);
};

export const config: Config = {
  path: "/api/check-now",
};
