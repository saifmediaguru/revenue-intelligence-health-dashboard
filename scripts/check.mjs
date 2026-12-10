// Run the same health checks as the Netlify functions, from your terminal / Cursor.
//   npm run check                    all endpoints, failures table, exit 1 if anything is DOWN
//   npm run check -- --tag Deals     only one router tag
//   npm run check -- --id "GET /kpis"
//   npm run check -- --json          print the full snapshot as JSON
//   npm run check -- --no-preflight  skip CORS preflights of write endpoints
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks, settingsFromEnv } from "../netlify/lib/runner.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const cacheDir = ".cache";
mkdirSync(cacheDir, { recursive: true });
const fileStore = {
  async get(key) {
    const p = join(cacheDir, `${key}.json`);
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
  },
  async set(key, val) {
    writeFileSync(join(cacheDir, `${key}.json`), JSON.stringify(val, null, 2));
  },
};

const sent = {};
const settings = settingsFromEnv(process.env);
const snapshot = await runChecks({
  ...settings,
  store: fileStore,
  trigger: "cli",
  only: value("--id") ? { id: value("--id") } : value("--tag") ? { tag: value("--tag") } : undefined,
  concurrency: 10,
  budgetMs: 120_000,
  onResult: (r) => {
    sent[r.method] = (sent[r.method] ?? 0) + 1;
  },
});

const results = flag("--no-preflight") ? snapshot.results.filter((r) => r.kind !== "preflight") : snapshot.results;

if (flag("--json")) {
  console.log(JSON.stringify({ ...snapshot, results }, null, 2));
} else {
  const c = snapshot.counts;
  console.log(`\nAPI: ${snapshot.baseUrl}   run took ${snapshot.durationMs} ms`);
  console.log(
    `Discovery: ${snapshot.discovery.total} operations -> ${snapshot.discovery.probed} GET probes, ` +
      `${snapshot.discovery.preflight} CORS preflights, ${snapshot.discovery.skipped} skipped` +
      (snapshot.discovery.error ? `  [${snapshot.discovery.error}]` : ""),
  );
  console.log(`Monitor auth: ${snapshot.auth.ok ? `OK (${snapshot.auth.user}, ${snapshot.auth.role}, company ${snapshot.auth.companyId})` : `NOT OK - ${snapshot.auth.error}`}`);
  console.log(`Requests sent this run by method: ${JSON.stringify(sent)}`);
  console.log(`UP ${c.UP} | SLOW ${c.SLOW} | AUTH ${c.AUTH} | CLIENT_ERR ${c.CLIENT_ERR} | DOWN ${c.DOWN}\n`);

  const order = { DOWN: 0, AUTH: 1, CLIENT_ERR: 2, SLOW: 3, UP: 4 };
  const problems = results.filter((r) => r.status !== "UP").sort((a, b) => order[a.status] - order[b.status]);
  if (!problems.length) console.log("All checked endpoints are healthy.");
  for (const r of problems) {
    console.log(`[${r.status}] ${r.id}${r.kind === "preflight" ? " (CORS preflight)" : ""}`);
    console.log(`   reason : ${r.reason}`);
    if (r.hint) console.log(`   hint   : ${r.hint}`);
    const t = r.timings;
    console.log(`   timing : total ${t.total} ms (dns ${t.dns ?? "-"}, connect ${t.connect ?? "-"}, tls ${t.tls ?? "-"}, ttfb ${t.ttfb ?? "-"})`);
    if (r.bodySnippet) console.log(`   body   : ${r.bodySnippet.replace(/\s+/g, " ").slice(0, 200)}`);
  }
  if (flag("--verbose")) {
    console.log("\nAll results:");
    for (const r of results) console.log(`  ${r.status.padEnd(10)} ${String(Math.round(r.timings.total)).padStart(6)} ms  ${r.id}`);
  }
}

process.exit(snapshot.counts.DOWN > 0 ? 1 : 0);
