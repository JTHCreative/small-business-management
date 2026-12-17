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

const connectCall = httpsCallable<{ businessId: string }, { url: string }>(functions, "squareConnect");
const syncCall = httpsCallable<{ businessId: string }, void>(functions, "squareSyncNow");
const disconnectCall = httpsCallable<{ businessId: string }, void>(functions, "squareDisconnect");

/** Sends the browser to Square to approve the connection; Square sends it back to /connections. */
export async function connectSquare(businessId: string): Promise<void> {
  const { data } = await connectCall({ businessId });
  window.location.assign(data.url);
}
export const syncSquare = async (businessId: string) => { await syncCall({ businessId }); };
export const disconnectSquare = async (businessId: string) => { await disconnectCall({ businessId }); };

/** The server's own messages are written for people; the SDK's are not. */
export function connectionFailure(error: unknown): string {
  const e = error as { code?: string; message?: string };
  const ours = ["functions/failed-precondition", "functions/permission-denied", "functions/invalid-argument", "functions/unauthenticated"];
  if (e.code && ours.includes(e.code) && e.message) return e.message.replace(/\s*\[\d{3}\]$/, "");
  if (e.code === "functions/unavailable" || e.code === "functions/deadline-exceeded") return "Can't reach the server. Check your connection and try again.";
  return "That didn't go through. Try again.";
}

/** What Square's return trip to /connections?square=… means, in words. Null when there is nothing to say. */
export function returnMessage(result: string | null): { ok: boolean; text: string } | null {
  switch (result) {
    case null: return null;
    case "connected": return { ok: true, text: "Square is connected. The first sync has started; it can take a minute." };
    case "declined": return { ok: false, text: "Square wasn't connected: the request was declined on Square's page." };
    case "expired": return { ok: false, text: "That connection link had expired. Press Connect Square again." };
    case "in-use": return { ok: false, text: "That Square account is already connected to another business in this app." };
    default: return { ok: false, text: "Square couldn't be connected. Try again in a moment." };
  }
}
