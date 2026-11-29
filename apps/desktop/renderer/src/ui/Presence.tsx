import { useEffect, useState } from "react";
import { effectiveMotionTier } from "./store";
import { useStore } from "./storeContext";
import { statusLabel } from "./announcements";

/**
 * Section 33.4: one moving element that shows what the interviewer is doing,
 * with a text label beside it because state is never carried by motion alone.
 * The blueprint renders this as a WebGL fragment shader; the ring geometry here
 * is the CSS stand-in so the states are reviewable before the shader lands.
 */
export function Presence() {
  const { state } = useStore();
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const tier = effectiveMotionTier(state.motion, reduced);
  const label = statusLabel(state.interviewMode, state.phase);

  return (
    <div
      className={`presence presence-${state.phase} tier-${tier}`}
      role="img"
      aria-label={`Interviewer state: ${label}`}
      data-tier={tier}
    >
      <span className="presence-ring presence-ring-outer" aria-hidden="true" />
      <span className="presence-ring presence-ring-middle" aria-hidden="true" />
      <span className="presence-ring presence-ring-inner" aria-hidden="true" />
      <span className="presence-core" aria-hidden="true" />
    </div>
  );
}

export function StatusLine() {
  const { state } = useStore();
  return (
    <div className="status-line">
      <span className="status-indicator" aria-hidden="true" />
      <span aria-live="polite">{statusLabel(state.interviewMode, state.phase)}</span>
      {state.degraded && <span className="status-degraded">{state.degraded}</span>}
    </div>
  );
}