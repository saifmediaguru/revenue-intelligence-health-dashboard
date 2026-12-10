import { rawRequest } from "./probe.ts";
import type { AuthInfo, KVStore } from "./types.ts";

interface Session {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  user?: string;
  role?: string;
  companyId?: number;
}

const SESSION_KEY = "auth-session";

function jwtExpiry(token: string): number | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.exp === "number" ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

function sessionFrom(body: string | undefined): Session {
  const data = JSON.parse(body ?? "{}");
  if (!data.access_token) throw new Error("login response has no access_token");
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: jwtExpiry(data.access_token),
    user: data.user?.name,
    role: data.user?.role_label ?? data.user?.role,
    companyId: data.organization?.id,
  };
}

function describeFailure(status: number | undefined, body: string | undefined, code?: string) {
  if (code) return `network error ${code}`;
  let detail = "";
  try {
    detail = JSON.parse(body ?? "{}").detail ?? "";
  } catch {
    detail = (body ?? "").slice(0, 120);
  }
  return `HTTP ${status}${detail ? `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`;
}

/**
 * Manages the monitor account's JWT. Credentials and tokens never leave the
 * server side: the dashboard only ever sees AuthInfo.
 */
export class MonitorAuth {
  private session: Session | null = null;
  private inflight: Promise<Session> | null = null;
  info: AuthInfo = { ok: false, error: "not logged in yet" };

  constructor(
    private baseUrl: string,
    private email: string | undefined,
    private password: string | undefined,
    private store: KVStore,
    private timeoutMs: number,
  ) {}

  get configured(): boolean {
    return Boolean(this.email && this.password);
  }

  async token(): Promise<Session | null> {
    if (!this.configured) {
      this.info = { ok: false, error: "MONITOR_EMAIL / MONITOR_PASSWORD not set" };
      return null;
    }
    if (!this.session) this.session = await this.store.get<Session>(SESSION_KEY);
    if (this.session && (!this.session.expiresAt || this.session.expiresAt - Date.now() > 60_000)) {
      this.setInfo(this.session);
      return this.session;
    }
    return this.renew();
  }

  /** Called when the API rejected the current token; shared across concurrent probes. */
  async renew(): Promise<Session | null> {
    if (!this.configured) return null;
    this.inflight ??= this.doRenew().finally(() => (this.inflight = null));
    try {
      return await this.inflight;
    } catch (e) {
      this.info = { ok: false, error: (e as Error).message };
      return null;
    }
  }

  private async doRenew(): Promise<Session> {
    if (this.session?.refreshToken) {
      const res = await rawRequest({
        method: "POST",
        url: `${this.baseUrl}/auth/refresh`,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: this.session.refreshToken }),
        timeoutMs: this.timeoutMs,
      });
      if (res.httpStatus === 200) return this.save(sessionFrom(res.body));
    }
    const res = await rawRequest({
      method: "POST",
      url: `${this.baseUrl}/auth/login`,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: this.email, password: this.password }),
      timeoutMs: Math.max(this.timeoutMs, 15000),
    });
    if (res.httpStatus !== 200) {
      throw new Error(`Monitor login failed: ${describeFailure(res.httpStatus, res.body, res.errorCode)}`);
    }
    return this.save(sessionFrom(res.body));
  }

  private async save(session: Session): Promise<Session> {
    this.session = session;
    this.setInfo(session);
    await this.store.set(SESSION_KEY, session);
    return session;
  }

  private setInfo(s: Session) {
    this.info = { ok: true, user: s.user, role: s.role, companyId: s.companyId };
  }
}
