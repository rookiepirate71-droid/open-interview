import { afterEach, describe, expect, it, vi } from "vitest";
import { HybridLoadBalancer, type HybridCandidate, type HybridRequest } from "./hybridLoadBalancer";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function candidate(id: string, run: HybridCandidate["run"], options: Partial<HybridCandidate> = {}): HybridCandidate {
  return { id, run, location: "local", residency: "eu", capabilities: ["speech"], concurrency: 1, ...options };
}
function scheduler(candidates: HybridCandidate[], maxQueue = 4, cooldownMs = 100) {
  return new HybridLoadBalancer(candidates, { maxQueue, failureThreshold: 1, cooldownMs });
}
function request(sessionId = "s", extra: Partial<HybridRequest> = {}): HybridRequest {
  return { sessionId, capability: "speech", localPayload: { transcript: "PRIVATE" }, deadlineMs: Date.now() + 10_000, ...extra };
}
function open(s: HybridLoadBalancer, id = "s") { s.openSession({ id, approvedResidencies: ["eu"] }); }
async function flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); }
afterEach(() => vi.useRealTimers());

describe("HybridLoadBalancer", () => {
  it("bounds concurrency and queue, starts accepted requests in FIFO order", async () => {
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
    const started: number[] = [];
    const s = scheduler([candidate("a", async p => { const i = p as number; started.push(i); return gates[i].promise; })], 2);
    open(s);
    const p1 = s.submit(request("s", { localPayload: 0 }));
    const p2 = s.submit(request("s", { localPayload: 1 }));
    const p3 = s.submit(request("s", { localPayload: 2 }));
    await expect(s.submit(request("s", { localPayload: 3 }))).rejects.toMatchObject({ code: "backpressure" });
    await flush(); expect(started).toEqual([0]);
    gates[0].resolve("a"); await p1; await flush(); expect(started).toEqual([0, 1]);
    gates[1].resolve("b"); await p2; await flush(); expect(started).toEqual([0, 1, 2]);
    gates[2].resolve("c"); await p3; await flush(); s.closeSession("s"); s.close();
  });

  it("never forwards private inputs to cloud by default and copies only publicText", async () => {
    const cloud = vi.fn(async p => p);
    const s = scheduler([candidate("c", cloud, { location: "cloud", maxChargeMicros: 3 })]);
    open(s);
    await expect(s.submit(request("s", { publicCloudPayload: { publicText: "public" } }))).rejects.toMatchObject({ code: "unavailable" });
    s.openSession({ id: "consenting", approvedResidencies: ["eu"], cloudConsent: true, maxCloudRequestMicros: 3, maxCloudSessionMicros: 3 });
    await expect(s.submit(request("consenting"))).rejects.toMatchObject({ code: "unavailable" });
    const supplied = { publicText: "public", resume: "PRIVATE", audio: "PRIVATE", systemPrompt: "PRIVATE", transcript: "PRIVATE", privateEvaluationNotes: "PRIVATE" };
    expect(await s.submit(request("consenting", { publicCloudPayload: supplied }))).toEqual({ publicText: "public" });
    expect(cloud).toHaveBeenCalledTimes(1);
    expect(cloud.mock.calls[0][0]).toEqual({ publicText: "public" });
    await flush(); s.close();
  });

  it("requires declared capability, residency, known cost and both budget caps", async () => {
    for (const options of [
      { capabilities: ["llm"], maxChargeMicros: 1 },
      { residency: "us", maxChargeMicros: 1 },
      { maxChargeMicros: undefined },
      { maxChargeMicros: 4 },
    ]) {
      const run = vi.fn(async () => "x");
      const s = scheduler([candidate("c", run, { location: "cloud", ...options })]);
      s.openSession({ id: "s", approvedResidencies: ["eu"], cloudConsent: true, maxCloudRequestMicros: 3, maxCloudSessionMicros: 3 });
      await expect(s.submit(request("s", { publicCloudPayload: { publicText: "public" } }))).rejects.toMatchObject({ code: "unavailable" });
      expect(run).not.toHaveBeenCalled(); s.close();
    }
  });

  it("reserves cumulative cost before concurrent calls and charges failures", async () => {
    const held = deferred<string>();
    const run = vi.fn(() => held.promise);
    const s = scheduler([candidate("c", run, { location: "cloud", concurrency: 2, maxChargeMicros: 4 })]);
    s.openSession({ id: "s", approvedResidencies: ["eu"], cloudConsent: true, maxCloudRequestMicros: 4, maxCloudSessionMicros: 4 });
    const one = s.submit(request("s", { publicCloudPayload: { publicText: "ok" } }));
    await expect(s.submit(request("s", { publicCloudPayload: { publicText: "ok" } }))).rejects.toMatchObject({ code: "unavailable" });
    await flush(); expect(run).toHaveBeenCalledTimes(1); expect(s.sessionSpendMicros("s")).toBe(4);
    held.reject(new Error("remote failure")); await expect(one).rejects.toMatchObject({ code: "provider-failed" });
    await flush(); expect(s.sessionSpendMicros("s")).toBe(4); s.close();
  });

  it("does not retry a failed operation, and recovers an opened circuit with one trial", async () => {
    vi.useFakeTimers();
    const first = vi.fn().mockRejectedValueOnce(new Error("failure")).mockResolvedValue("recovered");
    const alternate = vi.fn(async () => "alternate");
    const s = scheduler([candidate("a", first), candidate("b", alternate)]); open(s);
    await expect(s.submit(request())).rejects.toMatchObject({ code: "provider-failed" });
    await flush(); expect(alternate).not.toHaveBeenCalled();
    expect(await s.submit(request())).toBe("alternate"); await flush();
    vi.advanceTimersByTime(100);
    expect(await s.submit(request())).toBe("recovered");
    expect(first).toHaveBeenCalledTimes(2); await flush(); s.close();
  });

  it("does not let a pre-open success bypass the cooldown and prefers local over cloud", async () => {
    vi.useFakeTimers();
    const slow = deferred<string>(), trial = deferred<string>();
    const local = vi.fn().mockImplementationOnce(() => slow.promise).mockRejectedValueOnce(new Error("fail")).mockImplementationOnce(() => trial.promise);
    const cloud = vi.fn(async () => "cloud");
    const s = scheduler([candidate("c", cloud, { location: "cloud", maxChargeMicros: 1 }), candidate("a", local, { concurrency: 2 })]);
    s.openSession({ id: "s", approvedResidencies: ["eu"], cloudConsent: true, maxCloudRequestMicros: 1, maxCloudSessionMicros: 2 });
    const work = request("s", { publicCloudPayload: { publicText: "public" } });
    const old = s.submit(work);
    await expect(s.submit(work)).rejects.toMatchObject({ code: "provider-failed" });
    slow.resolve("old success"); await old; await flush();
    expect(await s.submit(work)).toBe("cloud"); await flush();
    vi.advanceTimersByTime(100);
    const recovering = s.submit(work);
    expect(await s.submit(work)).toBe("cloud");
    expect(local).toHaveBeenCalledTimes(3);
    trial.resolve("recovered"); expect(await recovering).toBe("recovered"); await flush(); s.close();
  });

  it("pins and serializes a stream, without migrating after failure or unhealthiness", async () => {
    const held = deferred<string>();
    const a = vi.fn().mockImplementationOnce(() => held.promise).mockRejectedValueOnce(new Error("down"));
    const b = vi.fn(async () => "b");
    const s = scheduler([candidate("a", a, { concurrency: 2 }), candidate("b", b)]); open(s);
    const p1 = s.submit(request("s", { streamId: "speech" }));
    const p2 = s.submit(request("s", { streamId: "speech" }));
    await flush(); expect(a).toHaveBeenCalledTimes(1); expect(b).not.toHaveBeenCalled();
    held.resolve("ok"); await p1; await expect(p2).rejects.toMatchObject({ code: "provider-failed" }); await flush();
    s.setHealthy("a", false);
    const p3 = s.submit(request("s", { streamId: "speech" }));
    const aborted = expect(p3).rejects.toMatchObject({ code: "closed" });
    await flush(); expect(b).not.toHaveBeenCalled(); s.close(); await aborted;
  });

  it("cancels queued and active calls, holding active capacity until provider settles", async () => {
    const held = deferred<string>(), calls = vi.fn(() => held.promise);
    const s = scheduler([candidate("a", calls)], 1); open(s);
    const controller = new AbortController();
    const active = s.submit(request("s", { signal: controller.signal }));
    await flush(); controller.abort(); await expect(active).rejects.toMatchObject({ code: "cancelled" });
    const queuedController = new AbortController();
    const queued = s.submit(request("s", { signal: queuedController.signal }));
    queuedController.abort(); await expect(queued).rejects.toMatchObject({ code: "cancelled" });
    const next = s.submit(request()); await flush(); expect(calls).toHaveBeenCalledTimes(1);
    held.resolve("released"); expect(await next).toBe("released"); await flush();
    expect(calls).toHaveBeenCalledTimes(2); s.closeSession("s"); s.close();
  });

  it("expires waiting requests without invoking them and cleans up session state", async () => {
    vi.useFakeTimers();
    const held = deferred<string>(), run = vi.fn(() => held.promise);
    const s = scheduler([candidate("a", run)]); open(s);
    const first = s.submit(request()); const later = s.submit(request("s", { deadlineMs: Date.now() + 10 }));
    const expired = expect(later).rejects.toMatchObject({ code: "deadline" });
    await flush(); vi.advanceTimersByTime(10); await expired; expect(run).toHaveBeenCalledTimes(1);
    expect(() => s.closeSession("s")).toThrow("session-busy");
    held.resolve("ok"); await first; await flush(); s.closeSession("s");
    expect(() => open(s)).toThrow("invalid-session"); s.close();
  });
});
