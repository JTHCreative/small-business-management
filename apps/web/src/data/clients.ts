import { limit, orderBy, query, setDoc, updateDoc, where } from "firebase/firestore";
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
