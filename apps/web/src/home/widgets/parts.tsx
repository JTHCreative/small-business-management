import type { ReactNode } from "react";
import type { Async } from "../../lib/useAsync";

/** Loading, error and empty states shared by every widget, so they all behave alike. */
export function WidgetData<T>({ state, empty, isEmpty, children }: {
  state: Async<T>;
  empty: string;
  isEmpty?: (data: T) => boolean;
  children: (data: T) => ReactNode;
}) {
  if (state.status === "loading") {
    return <div className="skeleton" aria-busy="true" aria-label="Loading"><span /><span /><span /></div>;
  }
  if (state.status === "error") return <p className="widget-note" role="alert">Couldn't load this. Try reloading the page.</p>;
  const nothing = isEmpty ? isEmpty(state.data) : Array.isArray(state.data) && state.data.length === 0;
  if (nothing) return <p className="widget-note">{empty}</p>;
  return <>{children(state.data)}</>;
}

export function Rows({ children }: { children: ReactNode }) {
  return <ul className="rows">{children}</ul>;
}

export function Row({ title, sub, value, valueSub }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; valueSub?: ReactNode }) {
  return (
    <li className="row">
      <div className="row-main">
        <span className="row-title">{title}</span>
        {sub && <span className="row-sub">{sub}</span>}
      </div>
      {(value || valueSub) && (
        <div className="row-end">
          {value && <span className="num">{value}</span>}
          {valueSub && <span className="row-sub">{valueSub}</span>}
        </div>
      )}
    </li>
  );
}

export const Tag = ({ children }: { children: ReactNode }) => <span className="tag">{children}</span>;
