import { useEffect, useRef } from "react";
import { Panel } from "./components";
import { privacyPolicy, termsOfUse } from "./legalContent";

/**
 * A modal that keeps the current screen underneath. It is reachable from the
 * footer, Setup, and Settings, so the privacy notice and terms are never more
 * than one click away.
 */
export function LegalDialog({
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
    <div
      className="legal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <section
        className="legal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="legal-head">
          <h2 id="legal-title">Privacy and terms</h2>
          <button
            ref={closeRef}
            className="button button-secondary"
            type="button"
            onClick={onClose}
          >
            Close
          </button>
        </header>

        {[privacyPolicy, termsOfUse].map((document) => (
          <Panel key={document.title} title={document.title}>
            <p className="muted">Updated {document.updated}</p>
            {document.sections.map((section) => (
              <div key={section.heading} className="legal-section">
                <h3>{section.heading}</h3>
                <p>{section.body}</p>
              </div>
            ))}
          </Panel>
        ))}
      </section>
    </div>
  );
}
