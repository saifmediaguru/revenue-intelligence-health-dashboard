import type { Config } from "@netlify/functions";
import { blobStore } from "../lib/blobStore.ts";
import { runChecks, settingsFromEnv } from "../lib/runner.ts";

export default async () => {
  const snapshot = await runChecks({
    ...settingsFromEnv(process.env),
    store: blobStore(),
    trigger: "schedule",
    concurrency: 10,
    budgetMs: 24_000,
  });
  const c = snapshot.counts;
  console.log(
    `run ${snapshot.runId}: ${c.total} checked, UP=${c.UP} SLOW=${c.SLOW} AUTH=${c.AUTH} CLIENT_ERR=${c.CLIENT_ERR} DOWN=${c.DOWN}, pending=${snapshot.pending.length}`,
  );
};

export const config: Config = {
  schedule: "*/5 * * * *",
};
