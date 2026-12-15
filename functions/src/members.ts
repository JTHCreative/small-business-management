/**
 * Keeps each person's list of businesses (users/{uid}/memberships) in step
 * with the membership records the security rules actually check
 * (businesses/{b}/members/{uid}). The app reads the list to know which
 * businesses to offer; it grants no access by itself.
 */
import { FieldValue, type DocumentData, type Firestore } from "firebase-admin/firestore";

export async function syncMembership(db: Firestore, businessId: string, uid: string, member: DocumentData | undefined): Promise<void> {
  const mirror = db.doc(`users/${uid}/memberships/${businessId}`);
  if (!member || typeof member.role !== "string") {
    await mirror.delete();
    return;
  }
  const business = await db.doc(`businesses/${businessId}`).get();
  await mirror.set({ role: member.role, businessName: (business.get("name") as string) || businessId, updatedAt: FieldValue.serverTimestamp() });
}

/** A business was renamed: carry the new name to every member's list. */
export async function syncBusinessName(db: Firestore, businessId: string, before: DocumentData | undefined, after: DocumentData | undefined): Promise<void> {
  // Only a rename of an existing business. Creation is handled when its first member is written.
  if (!before || !after || before.name === after.name) return;
  const members = await db.collection(`businesses/${businessId}/members`).get();
  const batch = db.batch();
  for (const m of members.docs) {
    // Always write the whole entry, role included, so the app never sees a half-written one.
    if (typeof m.get("role") !== "string") continue;
    batch.set(db.doc(`users/${m.id}/memberships/${businessId}`), { role: m.get("role"), businessName: after.name, updatedAt: FieldValue.serverTimestamp() });
  }
  if (!members.empty) await batch.commit();
}
