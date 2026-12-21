import { arrayRemove, arrayUnion, limit, orderBy, query, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { db } from "../lib/firebase";
import type { Customer, Order } from "@sbm/schema";
import { col, compact, newId, onCreate, onUpdate, ref } from "./common";
import { useLiveDoc, useLiveQuery } from "./useLive";

export function useCustomers(businessId: string) {
  return useLiveQuery<Customer>(() => query(col(businessId, "customers"), limit(1000)), [businessId]);
}
export function useCustomer(businessId: string, id: string) {
  return useLiveDoc<Customer>(() => ref(businessId, "customers", id), [businessId, id]);
}
export function useCustomerOrders(businessId: string, customerId: string) {
  return useLiveQuery<Order>(
    () => query(col(businessId, "orders"), where("customerId", "==", customerId), orderBy("placedAt", "desc"), limit(50)),
    [businessId, customerId],
  );
}

export type CustomerInput = { name: string; email?: string; phone?: string; notes?: string; tags: string[] };

/** Tags as typed ("wholesale, local") into a clean list. */
export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}

export async function createCustomer(businessId: string, uid: string, input: CustomerInput): Promise<string> {
  const id = newId(businessId, "customers");
  await setDoc(ref(businessId, "customers", id), { ...compact(input), tags: input.tags, ...onCreate(uid) });
  return id;
}
export async function updateCustomer(businessId: string, uid: string, id: string, input: CustomerInput) {
  await updateDoc(ref(businessId, "customers", id), {
    name: input.name, email: input.email ?? "", phone: input.phone ?? "", notes: input.notes ?? "", tags: input.tags, ...onUpdate(uid),
  });
}

/** What one bulk change does to every ticked client. Syncs never write tags or notes, so these stick on synced clients too. */
export type ClientBulkChange = { field: "addTag" | "removeTag"; tag: string } | { field: "addNote"; note: string };

/** Apply one change to many clients, in batches. A note goes on a new line under any notes already there. */
export async function bulkEditClients(businessId: string, uid: string, clients: { id: string; notes?: string }[], change: ClientBulkChange): Promise<number> {
  const tag = "tag" in change ? parseTags(change.tag)[0] : undefined;
  if ("tag" in change && !tag) throw new Error("Type a tag first");
  const note = "note" in change ? change.note.trim() : "";
  if (change.field === "addNote" && !note) throw new Error("Type a note first");
  for (let i = 0; i < clients.length; i += 400) {
    const batch = writeBatch(db);
    for (const c of clients.slice(i, i + 400)) {
      const data = change.field === "addTag" ? { tags: arrayUnion(tag) }
        : change.field === "removeTag" ? { tags: arrayRemove(tag) }
        : { notes: (c.notes?.trim() ? `${c.notes.trim()}\n${note}` : note).slice(0, 5000) };
      batch.update(ref(businessId, "customers", c.id), { ...data, ...onUpdate(uid) });
    }
    await batch.commit();
  }
  return clients.length;
}
