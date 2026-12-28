import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AgentOrbController, normalizeRuntimeStateEvent } from "../src/orb.js";

const siteRoot = path.resolve(import.meta.dirname, "..");

describe("AgentOrbController runtime event binding vs honest static preview", () => {
  it("identifies the illustration as a preview and has no manual state controls", () => {
    const html = readFileSync(path.join(siteRoot, "desktop.html"), "utf8");
    expect(html).toContain("Illustrated preview of interview states");
    expect(html).not.toContain("orb-state-pills");
    expect(html).not.toContain("Live cycle");
    expect(html).toContain('id="agent-orb"');
    expect(html).not.toContain("orb-trio");
  });

  it("drives the single orb strictly from real session transitions without relying on any timer", () => {
    const appliedStates: string[] = [];
    const fakeOrb = {
      stateKey: "idle",
      setState(k: string) {
        this.stateKey = k;
        appliedStates.push(k);
      },
    };
    const snapshots: Array<{ state: string; badge: string; mode: string }> = [];
    const ctrl = new AgentOrbController(fakeOrb, {
      onChange: (snap: { state: string; badge: string; mode: string }) => snapshots.push(snap),
    });

    // Starts honestly in static_preview mode
    expect(ctrl.mode).toBe("static_preview");
    expect(ctrl.getBadgeLabel()).toBe("Static preview");

    // Real session transitions drive the orb immediately and flip mode -> live_session
    const sequence = [
      { state: "listening", reason: "session_started", frame_index: 0, version: 1, source: "session" },
      { state: "thinking", reason: "context_span_injected", frame_index: 20, version: 2, source: "session" },
      { state: "speaking", reason: "agent_audio_output", frame_index: 21, version: 2, source: "session" },
      { state: "barge_in", reason: "explicit_interruption", frame_index: 24, version: 3, source: "session" },
      { state: "citing", reason: "grounded_evidence_update", frame_index: 28, version: 4, source: "session" },
      { state: "idle", reason: "session_closed", frame_index: 30, version: 5, source: "session" },
    ];

    for (const ev of sequence) {
      expect(ctrl.applyRuntimeEvent(ev)).toBe(true);
    }

    expect(appliedStates).toEqual(["listening", "thinking", "speaking", "barge_in", "citing", "idle"]);
    expect(ctrl.mode).toBe("live_session");
    expect(ctrl.getBadgeLabel()).toBe("Live session");
    expect(snapshots.at(-1)?.badge).toBe("Live session");

    // Timer-driven preview updates MUST be ignored once a live session has driven the orb
    expect(ctrl.selectPreviewState("speaking", { manual: false })).toBe(false);
    expect(ctrl.stateKey).toBe("idle");

    // Invalid/malformed runtime events are rejected safely
    expect(normalizeRuntimeStateEvent({ state: "nonexistent" })).toBeNull();
    expect(ctrl.applyRuntimeEvent({ state: "nonexistent" })).toBe(false);
  });

  it("polls an authenticated loopback session endpoint with required headers only", async () => {
    const fakeOrb = { stateKey: "idle", setState(k: string) { this.stateKey = k; } };
    const ctrl = new AgentOrbController(fakeOrb);

    const mockFetch = vi.fn(async (url: string, opts: { headers: Record<string, string> }) => {
      expect(url).toBe("http://127.0.0.1:8765/api/sessions/vs-demo123/state");
      expect(opts.headers["X-Session-Read-Token"]).toBe("tok-secret-read");
      expect(opts.headers["X-User-Id"]).toBe("user-42");
      return {
        ok: true,
        json: async () => ({
          session_id: "vs-demo123",
          model_state: "barge_in",
          reason: "explicit_interruption",
          latest_event: {
            state: "barge_in",
            reason: "explicit_interruption",
            frame_index: 12,
            version: 3,
            source: "session",
          },
        }),
      };
    });

    // Rejects missing credentials (never calls unauthenticated endpoint)
    expect(ctrl.connectAuthenticatedSession({ baseUrl: "http://127.0.0.1:8765", sessionId: "vs-demo123", readToken: "", userId: "user-42", fetchImpl: mockFetch })).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();

    // Connects with authenticated credentials and transitions orb to barge_in
    expect(ctrl.connectAuthenticatedSession({
      baseUrl: "http://127.0.0.1:8765",
      sessionId: "vs-demo123",
      readToken: "tok-secret-read",
      userId: "user-42",
      pollMs: 5000,
      fetchImpl: mockFetch,
    })).toBe(true);

    await new Promise((r) => setTimeout(r, 20));
    ctrl.disconnectSession();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(ctrl.mode).toBe("live_session");
    expect(ctrl.stateKey).toBe("barge_in");
    expect(fakeOrb.stateKey).toBe("barge_in");
  });
});
