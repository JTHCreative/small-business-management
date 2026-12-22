import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { collection, doc } from "firebase/firestore";
import { useLiveDoc, useLiveQuery } from "../data/useLive";
import { StartGate } from "./StartGate";
import type { Business, Role } from "@sbm/schema";
import { auth, db } from "../lib/firebase";
import { useUser } from "../auth/AuthProvider";

export type MembershipEntry = { businessId: string; businessName: string; role: Role };

type BusinessState = {
  businessId: string;
  business: Pick<Business, "name" | "currency" | "timezone" | "assistant" | "costs">;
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

  // Live: the server adds an entry here moments after someone creates or joins a business.
  const memberships = useLiveQuery<{ businessName?: string; role: Role }>(() => collection(db, "users", user.uid, "memberships"), [user.uid]);

  const list = useMemo(() => (memberships.status === "ready"
    // An entry without a role is not usable; ignore it until the server has written it in full.
    ? memberships.data.filter((m) => m.role in RANK).map((m) => ({ businessId: m.id, businessName: m.businessName || m.id, role: m.role })).sort((a, b) => a.businessName.localeCompare(b.businessName))
    : []), [memberships]);
  const current = list.find((m) => m.businessId === chosen) ?? list[0];

  // Live, so a change to the business's settings (its name, the assistant's limit) shows everywhere at once.
  // With no business yet there is nothing to load; watch the person's own profile instead, which they may always read.
  const business = useLiveDoc<Business>(
    () => (current ? doc(db, "businesses", current.businessId) : doc(db, "users", user.uid)), [current?.businessId, user.uid]);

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
        costs: b?.costs,
      },
      role: current.role,
      memberships: list,
      switchBusiness,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, business, switchBusiness]);

  if (memberships.status === "error") return <FullPage title="Couldn't load your account" body="Check your connection and reload the page." signOut />;
  if (memberships.status === "loading") return <FullPage title="Loading…" />;
  if (!current) return <StartGate />;
  if (business.status === "error") return <FullPage title="Couldn't load your business" body="Check your connection and reload the page." signOut />;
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
