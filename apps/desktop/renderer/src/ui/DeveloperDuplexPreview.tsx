import { useEffect, useMemo, useRef, useState } from "react";
import type { DesktopApi } from "../../../../../packages/shared/src/desktopApi";
import { startDuplexAudio } from "../../duplexAudio";
import { createDuplexPreview } from "../../duplexPreview";

export function DeveloperDuplexPreview({ api, rubricVersionId }: { api: DesktopApi; rubricVersionId?: string }) {
  const [available, setAvailable] = useState(false);
  const [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<"idle" | "starting" | "active" | "paused">("idle");
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const preview = useMemo(() => {
    if (!api.startExperimentalDuplex || !api.duplexFrame || !api.duplexInterrupt || !api.duplexResume || !api.duplexClose || !api.onDuplexEvent) return undefined;
    return createDuplexPreview({
      api: { startExperimentalDuplex: api.startExperimentalDuplex, duplexFrame: api.duplexFrame, duplexSubscribeOutput: api.duplexSubscribeOutput, duplexAckOutput: api.duplexAckOutput, duplexInterrupt: api.duplexInterrupt, duplexResume: api.duplexResume, duplexClose: api.duplexClose, onDuplexEvent: api.onDuplexEvent },
      startAudio: startDuplexAudio,
      onFailure: (message) => { if (mounted.current) { setError(message); setStatus("idle"); } },
    });
  }, [api]);
  useEffect(() => {
    mounted.current = true;
    void api.duplexAvailable?.().then((value) => { if (mounted.current) setAvailable(value); }).catch(() => {});
    const onBlur = () => {
      if (preview) void preview.stop();
      if (mounted.current) setStatus("idle");
    };
    window.addEventListener("blur", onBlur);
    return () => {
      mounted.current = false;
      window.removeEventListener("blur", onBlur);
      if (preview) void preview.stop();
    };
  }, [api, preview]);
  if (!available || !preview) return null;

  async function start() {
    if (!rubricVersionId || !consent) return;
    setStatus("starting"); setError("");
    try {
      await preview!.start(rubricVersionId, true);
      if (mounted.current) setStatus("active");
    } catch (cause) {
      if (mounted.current) { setStatus("idle"); setError(cause instanceof Error ? cause.message : "Preview could not start"); }
    }
  }
  async function pauseOrResume() {
    try {
      if (status === "active") { await preview!.interrupt(); setStatus("paused"); }
      else { await preview!.resume(); setStatus("active"); }
    } catch { setError("Preview interruption failed"); setStatus("idle"); void preview!.stop(); }
  }
  return (
    <section aria-label="Developer duplex preview" className="card">
      <h2>Developer duplex preview</h2>
      <p>Experimental only. The local speech server is unauthenticated and other local processes can access it. The trusted ASR plugin can access microphone audio and may use the network. Do not use private interview data.</p>
      <p>No interview transcript or score is produced. Model text is not proof of what was spoken. Audio already played cannot be recalled.</p>
      <label><input type="checkbox" checked={consent} disabled={status !== "idle"} onChange={(event) => setConsent(event.target.checked)} /> I consent to microphone capture and understand these local trust risks.</label>
      {!rubricVersionId && <p>Approve a rubric before starting.</p>}
      {error && <p role="alert">{error}</p>}
      <div>
        <button type="button" disabled={status !== "idle" || !consent || !rubricVersionId} onClick={() => void start()}>Start preview</button>
        <button type="button" disabled={status !== "active" && status !== "paused"} onClick={() => void pauseOrResume()}>{status === "paused" ? "Resume" : "Interrupt"}</button>
        <button type="button" disabled={status === "idle"} onClick={() => { void preview.stop(); setStatus("idle"); }}>Stop preview</button>
      </div>
      <p aria-live="polite">Status: {status}</p>
    </section>
  );
}
