/**
 * A small Etsy Open API v3 client: reads only. Every request carries the app's
 * key ("keystring:shared secret", as Etsy requires) and the shop's pass.
 */
import { createHash, randomBytes } from "node:crypto";

export type Fetch = typeof fetch;

export const ETSY_API = "https://api.etsy.com";
export const ETSY_CONNECT = "https://www.etsy.com/oauth/connect";
/** Read-only access to orders (receipts) and their payments. */
export const ETSY_SCOPES = ["transactions_r"];

export class EtsyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
  get unauthorized() { return this.status === 401; }
}

export type EtsyApp = { keystring: string; sharedSecret: string };

export const apiKey = (app: EtsyApp) => `${app.keystring}:${app.sharedSecret}`;

export type EtsyClient = { get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> };

export function etsyClient(app: EtsyApp, accessToken: string, fetchImpl: Fetch = fetch): EtsyClient {
  const headers = { "x-api-key": apiKey(app), Authorization: `Bearer ${accessToken}`, Accept: "application/json" };
  return {
    async get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
      const url = new URL(ETSY_API + path);
      for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
      for (let attempt = 0; ; attempt++) {
        const res = await fetchImpl(url, { headers });
        // Etsy allows 10 requests a second; on 429 or a server hiccup, wait and retry.
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        const json = (await res.json().catch(() => ({}))) as T & { error?: string; error_description?: string };
        if (!res.ok) throw new EtsyError(res.status, json.error_description ?? json.error ?? `Etsy answered ${res.status}`);
        return json;
      }
    },
  };
}

// ------------------------------------------------------------------ OAuth 2.0 with PKCE

/** PKCE: a one-time secret ("verifier") and its fingerprint ("challenge") sent ahead. */
export function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export type EtsyToken = { access_token: string; refresh_token?: string; expires_in?: number; token_type?: string };

export async function etsyToken(form: Record<string, string>, fetchImpl: Fetch = fetch): Promise<EtsyToken> {
  const res = await fetchImpl(`${ETSY_API}/v3/public/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as EtsyToken & { error?: string; error_description?: string };
  if (!res.ok || !json.access_token) throw new EtsyError(res.status, json.error_description ?? json.error ?? "Etsy did not issue an access pass");
  return json;
}

/** Etsy access passes start with the user's id: "<user id>.<token>". */
export const userIdOf = (accessToken: string) => accessToken.split(".")[0] ?? "";
