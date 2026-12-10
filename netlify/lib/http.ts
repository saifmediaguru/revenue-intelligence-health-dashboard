import { timingSafeEqual } from "node:crypto";

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Returns an error Response when the dashboard password is missing or wrong. */
export function requirePassword(req: Request): Response | null {
  const expected = process.env.DASHBOARD_PASSWORD;
  if (!expected) return json({ error: "DASHBOARD_PASSWORD is not configured on Netlify" }, 500);
  const given = req.headers.get("x-dashboard-password") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: "Invalid dashboard password" }, 401);
  return null;
}
