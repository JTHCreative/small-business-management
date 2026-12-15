import { useCallback, useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { normalize, toSaved, type Layouts, type SizeLookup } from "./layout";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; layouts: Layouts; isDefault: boolean };

/** One person's Home layout for one business, kept live so other devices stay in step. */
export function useDashboard(businessId: string, uid: string, sizeOf: SizeLookup, defaultIds: string[]) {
  // Which widgets a person may see depends on their role; if that changes, lay the dashboard out again.
  const allowedKey = defaultIds.join(",");
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    setState({ status: "loading" });
    return onSnapshot(
      doc(db, "businesses", businessId, "dashboards", uid),
      (snap) => setState({
        status: "ready",
        layouts: normalize(snap.get("layouts"), sizeOf, defaultIds),
        isDefault: !snap.exists(),
      }),
      () => setState({ status: "error" }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, uid, allowedKey]);

  const save = useCallback(
    (layouts: Layouts) =>
      setDoc(doc(db, "businesses", businessId, "dashboards", uid), { layouts: toSaved(layouts), updatedAt: serverTimestamp() }, { merge: true }),
    [businessId, uid],
  );

  return { state, save };
}
