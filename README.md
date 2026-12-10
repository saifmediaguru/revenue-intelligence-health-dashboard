# Revenue Intelligence API Health Dashboard

Monitors every endpoint of the Revenue Intelligence (Morelo) FastAPI backend and shows failures as cards with Chrome-network-tab-style details: status, headers, redacted body, timing waterfall, error code, and a likely-cause hint.

- **Discovery:** endpoints come from `GET {API_BASE_URL}/openapi.json`, so new routes are picked up automatically.
- **What is called:**
  - GET routes without path params (and routes made probe-able via `probe-config.json`) are called with a dedicated monitor login.
  - Write routes (POST/PUT/PATCH/DELETE) only get an `OPTIONS` CORS preflight and are never executed.
- **When:**
  - Every 5 minutes via a Netlify scheduled function.
  - On demand with **Run all now** / **Retry** in the UI.
  - From a terminal or Cursor with `npm run check`.
- **Where data lives:** Netlify Blobs (`latest` snapshot plus 24 h history). Nothing runs on your machine.

```
netlify/lib/        probe (timed HTTP), discover (OpenAPI), auth (monitor JWT), classify (hints), runner
netlify/functions/  scheduled-check (*/5), check-now (/api/check-now), results (/api/results)
src/                React dashboard (Vite + Tailwind)
scripts/check.mjs   CLI using the same probe code
probe-config.json   excludes + per-route params / expected statuses
```

## Environment variables (Netlify site settings)

| Name | Required | Purpose |
|---|---|---|
| `API_BASE_URL` | no (default `https://backend.morelo.ai`) | Backend under test |
| `MONITOR_EMAIL` / `MONITOR_PASSWORD` | yes for authenticated routes | Dedicated read-only monitor user |
| `DASHBOARD_PASSWORD` | yes | Protects the UI and `/api/*` |
| `SLOW_MS` | no (3000) | Threshold for SLOW |
| `REQUEST_TIMEOUT_MS` | no (6000) | Per-request timeout for scheduled runs |
| `CHECK_ORIGIN` | no (`https://app.morelo.ai`) | Origin used for CORS checks |
| `GMAIL_CRON_SECRET` | no | Lets `/internal/*` log routes be checked for real (otherwise a 403 is expected) |

## Local use

```bash
npm install
cp .env.example .env        # fill MONITOR_EMAIL / MONITOR_PASSWORD
npm run check               # terminal report, exit 1 if anything is DOWN
npx netlify dev             # full dashboard + functions on http://localhost:8888
```

## Deploy (Netlify free tier)

Live site: https://morelo-api-health.netlify.app

Every push to `main` deploys automatically via `.github/workflows/deploy.yml`. It needs two repository secrets (Settings -> Secrets and variables -> Actions):

| Secret | Value |
|---|---|
| `NETLIFY_AUTH_TOKEN` | A Netlify personal access token |
| `NETLIFY_SITE_ID` | `11dbed7f-6ee8-4c1e-afc0-db56a5bcac5b` |

Manual deploy from a terminal (first-time setup):

```bash
npx netlify login
npx netlify sites:create --name <site-name>      # or: npx netlify link
npx netlify env:set DASHBOARD_PASSWORD '...' --secret
npx netlify env:set MONITOR_EMAIL '...' --secret
npx netlify env:set MONITOR_PASSWORD '...' --secret
npx netlify deploy --build --prod
```

Scheduled functions only run on the published production deploy.

Optional: to use **Run from browser** on a failure card, add the Netlify site URL to `CORS_ALLOWED_ORIGINS` in the backend `.env`.

## Status meanings

| Status | Meaning |
|---|---|
| UP | 2xx/3xx (or an expected status from `probe-config.json`) under `SLOW_MS` |
| SLOW | Healthy but slower than `SLOW_MS` |
| AUTH | 401/403: monitor login problem or a missing role capability |
| CLIENT_ERR | Other 4xx, or a CORS preflight rejected |
| DOWN | 5xx, timeout, connection refused/reset, DNS or TLS failure (after one retry) |

See [docs/CURSOR_PROMPT.md](docs/CURSOR_PROMPT.md) for the Cursor prompt and automation commands.
