import { limit, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { Connection, SyncRun } from "@sbm/schema";
import { functions } from "../lib/firebase";
import { col, ref } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";

export const useConnection = (businessId: string, provider: string) =>
  useLiveDoc<Connection>(() => ref(businessId, "connections", provider), [businessId, provider]);

export const useSyncRuns = (businessId: string) =>
  useLiveQuery<SyncRun & { reason?: string }>(() => query(col(businessId, "syncRuns"), orderBy("startedAt", "desc"), limit(5)), [businessId]);

export type Provider = "square" | "etsy";
export const PROVIDER_NAME: Record<Provider, string> = { square: "Square", etsy: "Etsy" };

const call = (name: string) => httpsCallable<{ businessId: string }, { url?: string } | void>(functions, name);
const CALLS = {
  square: { connect: call("squareConnect"), sync: call("squareSyncNow"), disconnect: call("squareDisconnect") },
  etsy: { connect: call("etsyConnect"), sync: call("etsySyncNow"), disconnect: call("etsyDisconnect") },
};

/** Sends the browser to the platform to approve the connection; it sends it back to /connections. */
export async function connectProvider(provider: Provider, businessId: string): Promise<void> {
  const { data } = await CALLS[provider].connect({ businessId });
  if (data && data.url) window.location.assign(data.url);
}
export const syncProvider = async (provider: Provider, businessId: string) => { await CALLS[provider].sync({ businessId }); };
export const disconnectProvider = async (provider: Provider, businessId: string) => { await CALLS[provider].disconnect({ businessId }); };
export const syncSquare = (businessId: string) => syncProvider("square", businessId);

/** The server's own messages are written for people; the SDK's are not. */
export function connectionFailure(error: unknown): string {
  const e = error as { code?: string; message?: string };
  const ours = ["functions/failed-precondition", "functions/permission-denied", "functions/invalid-argument", "functions/unauthenticated"];
  if (e.code && ours.includes(e.code) && e.message) return e.message.replace(/\s*\[\d{3}\]$/, "");
  if (e.code === "functions/unavailable" || e.code === "functions/deadline-exceeded") return "Can't reach the server. Check your connection and try again.";
  return "That didn't go through. Try again.";
}

/** What a platform's return trip to /connections?square=… or ?etsy=… means, in words. Null when there is nothing to say. */
export function returnMessage(result: string | null, provider: Provider = "square"): { ok: boolean; text: string } | null {
  const name = PROVIDER_NAME[provider];
  switch (result) {
    case null: return null;
    case "connected": return { ok: true, text: provider === "etsy"
      ? "Etsy is connected. First the app looks at your recent orders, without importing any, to learn which ones were sold in person."
      : `${name} is connected. The first sync has started; it can take a minute.` };
    case "declined": return { ok: false, text: `${name} wasn't connected: the request was declined on ${name}'s page.` };
    case "expired": return { ok: false, text: `That connection link had expired. Press Connect ${name} again.` };
    case "in-use": return { ok: false, text: `That ${name} ${provider === "etsy" ? "shop" : "account"} is already connected to another business in this app.` };
    case "no-shop": return { ok: false, text: "That Etsy account has no shop to connect." };
    default: return { ok: false, text: `${name} couldn't be connected. Try again in a moment.` };
  }
}
