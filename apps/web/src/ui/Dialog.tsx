import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** A modal built on the browser's own dialog element, which handles focus and Escape. */
export function Dialog({ title, onClose, wide = false, children }: {
  title: string; onClose(): void;
  /** Room for a list or a table: as wide as the screen allows, up to about 760px. */
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog ref={ref} className={`dialog${wide ? " dialog-wide" : ""}`} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label="Close"><X size={18} aria-hidden /></button>
      </div>
      {children}
    </dialog>
  );
}
