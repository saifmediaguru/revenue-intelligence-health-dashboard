import type { Config } from "@netlify/functions";
import { blobStore } from "../lib/blobStore.ts";
import { json, requirePassword } from "../lib/http.ts";
import { KEYS, settingsFromEnv } from "../lib/runner.ts";
import type { HistoryPoint, RunSnapshot } from "../lib/types.ts";

export default async (req: Request) => {
  const denied = requirePassword(req);
  if (denied) return denied;

  const store = blobStore();
  const [latest, history] = await Promise.all([
    store.get<RunSnapshot>(KEYS.latest),
    store.get<HistoryPoint[]>(KEYS.history),
  ]);
  const { baseUrl, origin, slowMs } = settingsFromEnv(process.env);
  return json({
    latest,
    history: history ?? [],
    config: { baseUrl, origin, slowMs, scheduleMinutes: 5 },
  });
};

export const config: Config = {
  path: "/api/results",
};
