import { deleteDoc, deleteField, limit, query, setDoc, updateDoc } from "firebase/firestore";
import type { LegalDoc } from "@sbm/schema";
import { daysUntil } from "../lib/format";
import { col, compact, newId, onCreate, onUpdate, ref } from "./common";
import { safeName, uploadFile } from "./files";
import { useLiveQuery } from "./useLive";

export const useLegalDocs = (b: string) => useLiveQuery<LegalDoc>(() => query(col(b, "legalDocs"), limit(500)), [b]);

export type LegalState = "expired" | "soon" | "ok" | "none";
export const DEFAULT_REMINDER_DAYS = 30;

/** Where a document stands today: expired, inside its reminder window, fine, or has no expiry. */
export function legalState(d: Pick<LegalDoc, "expiresOn" | "reminderDays">, today = new Date()): LegalState {
  if (!d.expiresOn) return "none";
  const n = daysUntil(d.expiresOn, today);
  if (n < 0) return "expired";
  return n <= (d.reminderDays ?? DEFAULT_REMINDER_DAYS) ? "soon" : "ok";
}

const RANK: Record<LegalState, number> = { expired: 0, soon: 1, ok: 2, none: 3 };
/** Most urgent first; within a group, soonest expiry first. */
export function sortLegal<T extends Pick<LegalDoc, "expiresOn" | "reminderDays" | "title">>(docs: T[], today = new Date()): T[] {
  return [...docs].sort((a, b) =>
    RANK[legalState(a, today)] - RANK[legalState(b, today)] || (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") || a.title.localeCompare(b.title));
}

export type LegalInput = {
  title: string; type: LegalDoc["type"]; parties: string[]; effectiveOn?: string; expiresOn?: string; reminderDays?: number;
};

/** Save a document's details, uploading its file first if one was chosen. */
export async function saveLegalDoc(b: string, uid: string, id: string | null, input: LegalInput, file?: File | null) {
  const docId = id ?? newId(b, "legalDocs");
  let storagePath: string | undefined;
  if (file) {
    storagePath = `businesses/${b}/legal/${docId}/${Date.now()}-${safeName(file.name)}`;
    await uploadFile(storagePath, file);
  }
  if (!id) {
    await setDoc(ref(b, "legalDocs", docId), { ...compact(input), parties: input.parties, ...compact({ storagePath, fileName: file?.name }), ...onCreate(uid) });
    return;
  }
  await updateDoc(ref(b, "legalDocs", docId), {
    title: input.title, type: input.type, parties: input.parties,
    effectiveOn: input.effectiveOn || deleteField(), expiresOn: input.expiresOn || deleteField(),
    reminderDays: input.reminderDays ?? deleteField(),
    ...(storagePath ? { storagePath, fileName: file!.name } : {}), ...onUpdate(uid),
  });
}
export const deleteLegalDoc = (b: string, id: string) => deleteDoc(ref(b, "legalDocs", id));
