import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { collection, doc, getDocs } from "firebase/firestore";
import { useLiveDoc } from "../data/useLive";
import type { Business, Role } from "@sbm/schema";
import { auth, db } from "../lib/firebase";
import { useUser } from "../auth/AuthProvider";
import { useAsync } from "../lib/useAsync";

export type MembershipEntry = { businessId: string; businessName: string; role: Role };

type BusinessState = {
  businessId: string;
  business: Pick<Business, "name" | "currency" | "timezone" | "assistant">;
  role: Role;
  memberships: MembershipEntry[];
  switchBusiness(id: string): void;
};

const Ctx = createContext<BusinessState | null>(null);
const RANK: Record<Role, number> = { viewer: 0, staff: 1, owner: 2 };
export const hasRole = (role: Role, needed: Role) => RANK[role] >= RANK[needed];

const lastKey = (uid: string) => `sbm-business-${uid}`;

export function BusinessProvider({ children }: { children: ReactNode }) {
  const user = useUser();
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(lastKey(user.uid)));

  const memberships = useAsync(async () => {
    const snap = await getDocs(collection(db, "users", user.uid, "memberships"));
    return snap.docs
      .map((d) => ({ businessId: d.id, businessName: String(d.get("businessName") ?? d.id), role: d.get("role") as Role }))
      .sort((a, b) => a.businessName.localeCompare(b.businessName));
  }, [user.uid]);

  const list = memberships.status === "ready" ? memberships.data : [];
  const current = list.find((m) => m.businessId === chosen) ?? list[0];

  // Live, so a change to the business's settings (its name, the assistant's limit) shows everywhere at once.
  const business = useLiveDoc<Business>(() => doc(db, "businesses", current?.businessId ?? "-"), [current?.businessId]);

  const switchBusiness = useCallback((id: string) => {
    localStorage.setItem(lastKey(user.uid), id);
    setChosen(id);
  }, [user.uid]);

  useEffect(() => {
    if (current) document.title = current.businessName;
  }, [current]);

  const value = useMemo<BusinessState | null>(() => {
    if (!current || business.status !== "ready") return null;
    const b = business.data;
    return {
      businessId: current.businessId,
      business: {
        name: b?.name ?? current.businessName,
        currency: b?.currency ?? "USD",
        timezone: b?.timezone ?? "UTC",
        assistant: b?.assistant ?? {},
      },
      role: current.role,
      memberships: list,
      switchBusiness,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, business, switchBusiness]);

  if (memberships.status === "error" || business.status === "error") {
    return <FullPage title="Couldn't load your business" body="Check your connection and reload the page." />;
  }
  if (memberships.status === "loading") return <FullPage title="Loading…" />;
  if (!current) {
    return <FullPage title="No business yet" body="This account isn't a member of any business. Ask an owner to add you." signOut />;
  }
  if (!value) return <FullPage title="Loading…" />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function FullPage({ title, body, signOut }: { title: string; body?: string; signOut?: boolean }) {
  return (
    <main className="fullpage">
      <h1>{title}</h1>
      {body && <p className="muted">{body}</p>}
      {signOut && <SignOutLink />}
    </main>
  );
}

function SignOutLink() {
  return <button className="btn" onClick={() => auth.signOut()}>Sign out</button>;
}

export function useBusiness(): BusinessState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useBusiness must be used inside BusinessProvider");
  return v;
}
