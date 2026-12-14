import { useEffect, useState } from "react";
import { onSnapshot, type DocumentReference, type Query } from "firebase/firestore";
import type { Async } from "../lib/useAsync";
import type { WithId } from "./common";

/** A query kept live: the list updates when anyone changes the data. */
export function useLiveQuery<T>(make: () => Query, deps: unknown[]): Async<WithId<T>[]> {
  const [state, setState] = useState<Async<WithId<T>[]>>({ status: "loading" });
  useEffect(() => {
    setState({ status: "loading" });
    return onSnapshot(
      make(),
      (snap) => setState({ status: "ready", data: snap.docs.map((d) => ({ id: d.id, ...(d.data() as T) })) }),
      (error) => setState({ status: "error", error }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** One document kept live. Data is null when the document does not exist. */
export function useLiveDoc<T>(make: () => DocumentReference, deps: unknown[]): Async<WithId<T> | null> {
  const [state, setState] = useState<Async<WithId<T> | null>>({ status: "loading" });
  useEffect(() => {
    setState({ status: "loading" });
    return onSnapshot(
      make(),
      (snap) => setState({ status: "ready", data: snap.exists() ? { id: snap.id, ...(snap.data() as T) } : null }),
      (error) => setState({ status: "error", error }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
