import { useEffect, useState } from "react";
import { collectionGroup, deleteField, limit, onSnapshot, orderBy, query, setDoc, updateDoc, where } from "firebase/firestore";
import type { Deliverable, Partner, Partnership } from "@sbm/schema";
import { db } from "../lib/firebase";
import { col, compact, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import type { Async } from "../lib/useAsync";
import { useLiveQuery } from "./useLive";

export const usePartners = (b: string) => useLiveQuery<Partner>(() => query(col(b, "partners"), limit(500)), [b]);
export const usePartnerships = (b: string) => useLiveQuery<Partnership>(() => query(col(b, "partnerships"), limit(500)), [b]);

export type DeliverableRow = WithId<Deliverable> & { partnershipId: string };
/**
 * Every deliverable in the business, soonest first. The security rules require
 * the businessId filter on this collection group. Each row carries the id of
 * the agreement it sits under, read from where it is stored.
 */
export function useDeliverables(b: string): Async<DeliverableRow[]> {
  const [state, setState] = useState<Async<DeliverableRow[]>>({ status: "loading" });
  useEffect(() => {
    setState({ status: "loading" });
    return onSnapshot(
      query(collectionGroup(db, "deliverables"), where("businessId", "==", b), orderBy("dueOn", "asc"), limit(500)),
      (snap) => setState({ status: "ready", data: snap.docs.map((d) => ({ id: d.id, partnershipId: d.ref.parent.parent?.id ?? "", ...(d.data() as Deliverable) })) }),
      (error) => setState({ status: "error", error }),
    );
  }, [b]);
  return state;
}

export type PartnerInput = { name: string; type: Partner["type"]; contactName?: string; contactEmail?: string; notes?: string };
export async function createPartner(b: string, uid: string, input: PartnerInput): Promise<string> {
  const id = newId(b, "partners");
  await setDoc(ref(b, "partners", id), { ...compact(input), ...onCreate(uid) });
  return id;
}
export async function updatePartner(b: string, uid: string, id: string, input: PartnerInput) {
  await updateDoc(ref(b, "partners", id), {
    name: input.name, type: input.type, contactName: input.contactName ?? "", contactEmail: input.contactEmail ?? "", notes: input.notes ?? "", ...onUpdate(uid),
  });
}

export type AgreementInput = {
  title: string; status: Partnership["status"]; terms?: string; value?: number; startsOn?: string; endsOn?: string;
};
export async function saveAgreement(b: string, uid: string, currency: string, partnerId: string, id: string | null, input: AgreementInput) {
  if (!id) {
    await setDoc(ref(b, "partnerships", newId(b, "partnerships")), {
      partnerId, ...compact(input), ...(input.value !== undefined ? { currency } : {}), ...onCreate(uid),
    });
    return;
  }
  // Optional dates and the value are removed, not blanked, when cleared: the rules only accept real dates and whole amounts.
  await updateDoc(ref(b, "partnerships", id), {
    title: input.title, status: input.status, terms: input.terms ?? "",
    value: input.value ?? deleteField(), currency: input.value !== undefined ? currency : deleteField(),
    startsOn: input.startsOn || deleteField(), endsOn: input.endsOn || deleteField(), ...onUpdate(uid),
  });
}

export async function addDeliverable(b: string, uid: string, partnershipId: string, input: { title: string; owedBy: Deliverable["owedBy"]; dueOn: string }) {
  await setDoc(ref(b, "partnerships", partnershipId, "deliverables", newId(b, "x")), { businessId: b, ...input, done: false, ...onCreate(uid) });
}
export async function setDeliverableDone(b: string, uid: string, partnershipId: string, id: string, done: boolean) {
  await updateDoc(ref(b, "partnerships", partnershipId, "deliverables", id), { done, ...onUpdate(uid) });
}

