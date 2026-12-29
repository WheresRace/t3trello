import { useEffect, useId, useRef, type ReactNode } from "react";
import { AlertCircle, ChevronLeft, LoaderCircle, X } from "lucide-react";

export function Modal({
  title,
  children,
  close,
  busy,
  back,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy: boolean;
  back?: (() => void) | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const root = ref.current!;
    const previous = root.ownerDocument.activeElement as HTMLElement | null;
    (root.querySelector<HTMLElement>("[data-initial]") ?? root).focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, [title]);
  return (
    <div
      className="tt-shade"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close();
      }}
    >
      <div
        className="tt-modal"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (!busy) (back ?? close)();
          }
          if (event.key !== "Tab") return;
          const list = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:enabled, input:enabled, textarea:enabled, select:enabled, [href]",
            ),
          );
          const first = list.at(0);
          const last = list.at(-1);
          if (!first || !last) {
            event.preventDefault();
            return;
          }
          if (event.shiftKey && (event.target === first || event.target === ref.current)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && event.target === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="tt-modal-header">
          {back && (
            <button className="tt-icon" aria-label="Back to card" disabled={busy} onClick={back}>
              <ChevronLeft />
            </button>
          )}
          <strong id={id}>{title}</strong>
          <span className="tt-grow" />
          {busy && <LoaderCircle aria-label="Saving" className="tt-spin" size={15} />}
          <button
            type="button"
            className="tt-icon"
            aria-label="Close dialog"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <div className="tt-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Warning({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="tt-warning">
      <AlertCircle size={15} />
      <div>{children}</div>
    </div>
  );
}
