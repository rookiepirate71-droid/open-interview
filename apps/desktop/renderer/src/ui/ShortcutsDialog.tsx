import { useEffect, useRef } from "react";
import { interviewShortcuts } from "./shortcuts";

/**
 * A small, keyboard-only help panel. It uses the same backdrop styles as the
 * legal dialog so there is one modal pattern in the app.
 */
export function ShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      returnFocusRef.current?.focus();
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className="legal-backdrop" onClick={onClose} role="presentation">
      <section
        className="legal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="legal-head">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button
            ref={closeRef}
            className="button button-secondary"
            type="button"
            onClick={onClose}
          >
            Close
          </button>
        </header>
        <p className="muted">
          Shortcuts are ignored while you are typing in a field. A screen reader
          can use the same controls through the normal tab order.
        </p>
        <dl className="definitions">
          {interviewShortcuts.map((shortcut) => (
            <div key={shortcut.key} className="definition-row">
              <dt>
                <kbd>{shortcut.key}</kbd>
              </dt>
              <dd>{shortcut.description}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
