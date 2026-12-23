import { doc, limit, orderBy, query, updateDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import type { AssistantMessage, AssistantThread, AssistantUsage } from "@sbm/schema";
import { db, functions } from "../lib/firebase";
import { col, newId, onUpdate, ref } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";

/** This person's conversations, most recent first. The security rules require the ownerUid filter. */
export function useThreads(businessId: string, uid: string) {
  return useLiveQuery<AssistantThread>(
    () => query(col(businessId, "assistantThreads"), where("ownerUid", "==", uid), orderBy("lastActivityAt", "desc"), limit(15)),
    [businessId, uid],
  );
}

export function useMessages(businessId: string, uid: string, threadId: string) {
  return useLiveQuery<AssistantMessage>(
    () => query(col(businessId, "assistantThreads", threadId, "messages"), where("ownerUid", "==", uid), orderBy("createdAt", "asc"), limit(200)),
    [businessId, uid, threadId],
  );
}

/** The app picks the id for a new conversation, so it can start listening before the server replies. */
export const newThreadId = (businessId: string) => newId(businessId, "assistantThreads");

const call = httpsCallable<{ businessId: string; threadId: string; text: string }, { threadId: string }>(functions, "askAssistant", { timeout: 190_000 });

/** Ask a question. The reply arrives through useMessages; this resolves when it is complete and rejects if the question was not accepted. */
export async function ask(businessId: string, threadId: string, text: string): Promise<void> {
  await call({ businessId, threadId, text });
}

/** Why a question was not accepted, in words for the person. The server writes these messages itself. */
export function askFailure(error: unknown): string {
  const e = error as { code?: string; message?: string };
  const ours = ["functions/resource-exhausted", "functions/failed-precondition", "functions/permission-denied", "functions/invalid-argument", "functions/unauthenticated", "functions/aborted"];
  // The Firebase SDK appends the HTTP status in brackets; that is not for people.
  if (e.code && ours.includes(e.code) && e.message) return e.message.replace(/\s*\[\d{3}\]$/, "");
  if (e.code === "functions/unavailable" || e.code === "functions/deadline-exceeded") return "Can't reach the assistant right now. Check your connection and try again.";
  return "That didn't go through. Try again.";
}

export function useUsage(businessId: string, month: string) {
  return useLiveDoc<AssistantUsage>(() => doc(db, "businesses", businessId, "assistantUsage", month), [businessId, month]);
}

export async function setMonthlyLimit(businessId: string, uid: string, limitTo: number) {
  await updateDoc(ref(businessId), { "assistant.monthlyQuestionLimit": limitTo, ...onUpdate(uid) });
}
