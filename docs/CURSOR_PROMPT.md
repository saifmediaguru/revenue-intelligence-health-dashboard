# Cursor prompt: Revenue Intelligence API Health Dashboard

Paste the prompt below into Cursor (Agent mode) to rebuild, extend, or operate this project.

---

> Build and maintain a health dashboard for the Revenue Intelligence FastAPI backend at `API_BASE_URL` (default `https://backend.morelo.ai`).
>
> - Discover endpoints from `/openapi.json`.
> - Every 5 minutes (Netlify scheduled function) and on demand ("Run all now" / "Retry"), log in with the monitor account (`MONITOR_EMAIL` / `MONITOR_PASSWORD` via `POST /auth/login`, refresh via `/auth/refresh`) and call every GET endpoint that has no path params and no unfilled required query params. Fill known params from `probe-config.json` (e.g. `{company_id}` comes from the login session).
> - Send only an `OPTIONS` CORS preflight (with `Origin: CHECK_ORIGIN`) to write endpoints. Never call POST/PUT/PATCH/DELETE on the API, except `/auth/login` and `/auth/refresh`; `netlify/lib/probe.ts` enforces this.
> - For each probe record: status code, response headers, a redacted body snippet (tokens, emails, passwords, phones removed), timing phases (DNS / connect / TLS / TTFB / download / total), remote IP, and network error codes (`ECONNREFUSED`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNRESET`, TLS errors). Retry once on a fresh socket before declaring an outage.
> - Classify each endpoint as `UP`, `SLOW`, `AUTH`, `CLIENT_ERR` or `DOWN` with a human-readable likely-cause hint tied to this backend (e.g. `503 + Retry-After` = SQLAlchemy pool exhausted, `ECONNREFUSED` = uvicorn service down, `502` = proxy cannot reach uvicorn).
> - Show failures as cards at the top, each with a Chrome-network-tab-style details panel (General / Response Headers / Request Headers / Response / Timing waterfall), plus Retry, Copy as cURL, and Run from browser (detects CORS-only failures).
> - Keep 24 h of history in Netlify Blobs and show a latency sparkline per endpoint.
> - Never expose the monitor token or `GMAIL_CRON_SECRET` to the browser. Protect the dashboard and `/api/*` with `DASHBOARD_PASSWORD`.
>
> When asked to "check API health":
> 1. Run `npm run check` in this repo (exit code 1 means at least one endpoint is DOWN). Or open the deployed dashboard with the browser tool, unlock it with the dashboard password, and click **Run all now** (`data-testid="run-all-now"`). Then read the cards under `data-testid="failure-cards"`.
> 2. Summarize every DOWN / SLOW / CLIENT_ERR endpoint with its reason, hint, status code, error code, and the timing phase that dominates.
> 3. If a failure points at backend code (500 with a traceback-like detail, 422, 404), open the matching router in the `revenue-intelligence` repo (`app/routers/<tag>_router.py`) and propose a fix.

---

## Quick commands for Cursor

| Ask Cursor | What it does |
|---|---|
| "check API health" | `npm run check`, then summarizes the failures |
| "check the Deals router" | `npm run check -- --tag Deals` |
| "re-check GET /kpis" | `npm run check -- --id "GET /kpis"` |
| "give me the raw health JSON" | `npm run check -- --json` |
| "open the health dashboard and run all checks" | Browser tool: open the Netlify URL, unlock, click **Run all now** |
