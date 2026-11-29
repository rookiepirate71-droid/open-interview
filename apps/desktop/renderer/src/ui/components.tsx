import type { ReactNode } from "react";

export function Panel({
  title,
  children,
  actions,
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="panel">
      {(title || actions) && (
        <div className="panel-head">
          {title && <h2 className="panel-title">{title}</h2>}
          {actions && <div className="panel-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Chip({
  label,
  tone = "neutral",
  title,
}: {
  label: string;
  tone?: "neutral" | "live" | "warn" | "pending";
  title?: string;
}) {
  return (
    <span className={`chip chip-${tone}`} title={title}>
      <span className="chip-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "warn" | "error";
  children: ReactNode;
}) {
  return (
    <p className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = "secondary",
  disabled,
  type = "button",
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "quiet";
  disabled?: boolean;
  type?: "button" | "submit";
  ariaLabel?: string;
}) {
  return (
    <button
      className={`button button-${variant}`}
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
    >
      {children}
    </button>
  );
}

/**
 * Every screen lists states it must be reviewed in (section 32.1). Where a state
 * depends on something the blueprint schedules for a later phase, it is shown
 * explicitly rather than faked, so the gap is visible in the product.
 */
export function Placeholder({
  title,
  why,
  blueprint,
}: {
  title: string;
  why: string;
  blueprint: string;
}) {
  return (
    <div className="placeholder">
      <p className="placeholder-title">{title}</p>
      <p className="placeholder-why">{why}</p>
      <p className="placeholder-source">Planned in blueprint {blueprint}</p>
    </div>
  );
}

export function DefinitionRow({
  term,
  detail,
}: {
  term: string;
  detail: ReactNode;
}) {
  return (
    <div className="definition-row">
      <dt>{term}</dt>
      <dd>{detail}</dd>
    </div>
  );
}