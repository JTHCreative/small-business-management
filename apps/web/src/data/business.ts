import { setDoc, writeBatch } from "firebase/firestore";
import { db } from "../lib/firebase";
import { onCreate, ref } from "./common";

export const CURRENCIES = ["USD", "CAD", "GBP", "EUR", "AUD", "NZD"] as const;

/** A readable id from the business name plus a random tail, so two shops with the same name never collide. */
export function businessIdFrom(name: string, random = Math.random): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "business";
  const tail = Array.from({ length: 6 }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(random() * 32)]).join("");
  return `${slug}-${tail}`;
}

export type NewBusiness = { name: string; currency: string; timezone: string; assistantName?: string };

/**
 * Create a business with the signed-in person as its owner, then the starting
 * records it needs. The first step is one batch, so a business never exists
 * without an owner.
 */
export async function createBusiness(uid: string, person: { name?: string | null; email?: string | null }, input: NewBusiness): Promise<string> {
  const id = businessIdFrom(input.name);
  const first = writeBatch(db);
  first.set(ref(id), {
    name: input.name, currency: input.currency, timezone: input.timezone, ownerUid: uid,
    assistant: input.assistantName ? { name: input.assistantName } : {}, ...onCreate(uid),
  });
  first.set(ref(id, "members", uid), {
    role: "owner", ...(person.name ? { displayName: person.name } : {}), ...(person.email ? { email: person.email } : {}), ...onCreate(uid),
  });
  await first.commit();

  // These need the owner record above to exist. "sales" and "platform-fees" are the
  // categories the server files order income and platform fees under.
  await Promise.all([
    setDoc(ref(id, "categories", "sales"), { name: "Sales", kind: "income", ...onCreate(uid) }),
    setDoc(ref(id, "categories", "platform-fees"), { name: "Platform fees", kind: "expense", ...onCreate(uid) }),
    setDoc(ref(id, "categories", "materials"), { name: "Materials", kind: "expense", ...onCreate(uid) }),
    setDoc(ref(id, "categories", "shipping"), { name: "Shipping", kind: "expense", ...onCreate(uid) }),
    setDoc(ref(id, "locations", "main"), { name: "Main", ...onCreate(uid) }),
  ]);
  return id;
}
