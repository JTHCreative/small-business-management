import { collection, doc, serverTimestamp } from "firebase/firestore";
import { db } from "../lib/firebase";

/** Audit fields the security rules require on every create. */
export const onCreate = (uid: string) => ({
  createdBy: uid, updatedBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
});
/** Audit fields the security rules require on every update. */
export const onUpdate = (uid: string) => ({ updatedBy: uid, updatedAt: serverTimestamp() });

export const col = (b: string, ...path: string[]) => collection(db, "businesses", b, ...path);
export const ref = (b: string, ...path: string[]) => doc(db, "businesses", b, ...path);
export const newId = (b: string, name: string) => doc(col(b, name)).id;

export type WithId<T> = T & { id: string };

/** Drop keys whose value is undefined or an empty string; Firestore rejects undefined. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;
}
