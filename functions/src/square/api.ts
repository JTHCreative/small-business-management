/**
 * A small Square REST client. Only GET/POST calls this connector needs; every
 * one of them reads. The fetch function is passed in so tests can stand in for
 * Square without touching the network.
 */
export type Fetch = typeof fetch;

export type SquareEnv = "sandbox" | "production";

export const squareBase = (env: SquareEnv) =>
  env === "production" ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com";

/** Read-only permissions asked for when connecting. */
export const SQUARE_SCOPES = ["MERCHANT_PROFILE_READ", "ITEMS_READ", "INVENTORY_READ", "ORDERS_READ", "PAYMENTS_READ", "CUSTOMERS_READ"];

export class SquareError extends Error {
  constructor(readonly status: number, message: string, readonly category?: string) {
    super(message);
  }
  /** Square no longer accepts this access pass: the person must connect again. */
  get unauthorized() { return this.status === 401 || this.category === "AUTHENTICATION_ERROR"; }
}

export type SquareClient = {
  get<T>(path: string, query?: Record<string, string | undefined>): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
};

export function squareClient(env: SquareEnv, accessToken: string, fetchImpl: Fetch = fetch, apiVersion?: string): SquareClient {
  const base = squareBase(env);
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json" };
  if (apiVersion) headers["Square-Version"] = apiVersion;

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown, query?: Record<string, string | undefined>): Promise<T> {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      // Square asks callers to slow down with 429; wait and retry a few times.
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      const json = (await res.json().catch(() => ({}))) as { errors?: { category?: string; code?: string; detail?: string }[] } & T;
      if (!res.ok) {
        const first = json.errors?.[0];
        throw new SquareError(res.status, first?.detail ?? first?.code ?? `Square answered ${res.status}`, first?.category);
      }
      return json;
    }
  }
  return {
    get: (path, query) => call("GET", path, undefined, query),
    post: (path, body) => call("POST", path, body),
  };
}

/** Calls `page` with each cursor until Square stops returning one. */
export async function allPages<T>(page: (cursor?: string) => Promise<{ items: T[]; cursor?: string }>, maxPages = 200): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const r = await page(cursor);
    out.push(...r.items);
    if (!r.cursor) return out;
    cursor = r.cursor;
  }
  throw new Error("Square returned more pages than expected");
}

// ------------------------------------------------------------------ OAuth (no access pass needed)

export type TokenResponse = { access_token: string; refresh_token?: string; expires_at?: string; merchant_id?: string };

export async function obtainToken(env: SquareEnv, body: Record<string, string>, fetchImpl: Fetch = fetch): Promise<TokenResponse> {
  const res = await fetchImpl(`${squareBase(env)}/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse & { errors?: { detail?: string; code?: string }[]; message?: string };
  if (!res.ok || !json.access_token) {
    throw new SquareError(res.status, json.errors?.[0]?.detail ?? json.message ?? "Square did not issue an access pass");
  }
  return json;
}

export async function revokeToken(env: SquareEnv, appId: string, appSecret: string, accessToken: string, fetchImpl: Fetch = fetch): Promise<void> {
  const res = await fetchImpl(`${squareBase(env)}/oauth2/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Client ${appSecret}` },
    body: JSON.stringify({ client_id: appId, access_token: accessToken }),
  });
  // Already revoked or expired is fine: the goal is that it no longer works.
  if (!res.ok && res.status !== 401 && res.status !== 404) throw new SquareError(res.status, "Square did not confirm the disconnection");
}
