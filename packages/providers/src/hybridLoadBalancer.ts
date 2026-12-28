/** Detached opt-in scheduler. It performs no network I/O itself. */
export type HybridLocation = "local" | "cloud";
export type HybridCandidate = {
  id: string;
  location: HybridLocation;
  residency: string;
  capabilities: readonly string[];
  concurrency: number;
  /** A conservative hard upper bound for each cloud attempt, in millionths of USD. */
  maxChargeMicros?: number;
  run: (payload: unknown, signal: AbortSignal) => Promise<unknown>;
};
export type HybridSession = {
  id: string;
  approvedResidencies: readonly string[];
  cloudConsent?: boolean;
  maxCloudRequestMicros?: number;
  maxCloudSessionMicros?: number;
};
export type HybridRequest = {
  sessionId: string;
  capability: string;
  localPayload: unknown;
  /** Explicitly prepared public-only payload. Omit to prohibit cloud for this request. */
  publicCloudPayload?: { publicText: string };
  deadlineMs: number;
  signal?: AbortSignal;
  /** Persistent provider affinity and serial execution for a stateful stream. */
  streamId?: string;
};
export class HybridError extends Error {
  constructor(readonly code: string) { super(code); this.name = "HybridError"; }
}
type CandidateState = { candidate: HybridCandidate; active: number; healthy: boolean; failures: number; openUntil: number; halfOpen: boolean };
type SessionState = { config: HybridSession; spent: number; affinity: Map<string, string>; activeStreams: Set<string>; active: number };
type Pending = {
  request: HybridRequest; session: SessionState; resolve: (value: unknown) => void;
  reject: (error: HybridError) => void; controller: AbortController; timer: ReturnType<typeof setTimeout>;
  onAbort: () => void; settled: boolean; running: boolean;
};

function nonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export class HybridLoadBalancer {
  private readonly candidates: CandidateState[];
  private readonly sessions = new Map<string, SessionState>();
  private readonly usedSessionIds = new Set<string>();
  private readonly queue: Pending[] = [];
  private readonly running = new Set<Pending>();
  private closed = false;
  private draining = false;
  private wake?: ReturnType<typeof setTimeout>;

  constructor(candidates: readonly HybridCandidate[], private readonly options: {
    maxQueue: number; failureThreshold: number; cooldownMs: number;
  }) {
    if (!nonnegativeInteger(options.maxQueue) || !Number.isSafeInteger(options.failureThreshold) || options.failureThreshold < 1 || !Number.isSafeInteger(options.cooldownMs) || options.cooldownMs < 1) throw new HybridError("invalid-config");
    if (new Set(candidates.map(c => c.id)).size !== candidates.length || candidates.some(c => !c.id || !c.residency || (c.location !== "local" && c.location !== "cloud") || !Number.isSafeInteger(c.concurrency) || c.concurrency < 1 || !c.capabilities.length)) throw new HybridError("invalid-candidates");
    // Copy security-relevant metadata so later caller mutation cannot change policy.
    this.candidates = candidates.map(c => ({ candidate: { ...c, capabilities: [...c.capabilities] }, active: 0, healthy: true, failures: 0, openUntil: 0, halfOpen: false }));
  }

  openSession(config: HybridSession): void {
    if (this.closed) throw new HybridError("closed");
    if (!config.id || this.usedSessionIds.has(config.id) || !config.approvedResidencies.length || (config.maxCloudRequestMicros !== undefined && !nonnegativeInteger(config.maxCloudRequestMicros)) || (config.maxCloudSessionMicros !== undefined && !nonnegativeInteger(config.maxCloudSessionMicros))) throw new HybridError("invalid-session");
    this.usedSessionIds.add(config.id);
    this.sessions.set(config.id, { config: { ...config, cloudConsent: config.cloudConsent === true, approvedResidencies: [...config.approvedResidencies] }, spent: 0, affinity: new Map(), activeStreams: new Set(), active: 0 });
  }

  closeSession(id: string): void {
    const session = this.sessions.get(id);
    if (!session) throw new HybridError("unknown-session");
    if (session.active || this.queue.some(p => p.session === session)) throw new HybridError("session-busy");
    this.sessions.delete(id);
  }

  setHealthy(id: string, healthy: boolean): void {
    const state = this.candidates.find(c => c.candidate.id === id);
    if (!state) throw new HybridError("unknown-candidate");
    state.healthy = healthy;
    this.drain();
  }

  submit(request: HybridRequest): Promise<unknown> {
    const session = this.sessions.get(request.sessionId);
    if (this.closed) return Promise.reject(new HybridError("closed"));
    if (!session) return Promise.reject(new HybridError("unknown-session"));
    if (!request.capability || !Number.isFinite(request.deadlineMs) || (request.streamId !== undefined && !request.streamId)) return Promise.reject(new HybridError("invalid-request"));
    if (request.signal?.aborted) return Promise.reject(new HybridError("cancelled"));
    if (request.deadlineMs <= Date.now()) return Promise.reject(new HybridError("deadline"));
    if (request.deadlineMs - Date.now() > 2_147_483_647) return Promise.reject(new HybridError("invalid-request"));
    // Snapshot the only cloud field; never pass the local payload or arbitrary extra fields.
    const safeRequest = { ...request, publicCloudPayload: request.publicCloudPayload === undefined ? undefined : { publicText: request.publicCloudPayload.publicText } };
    if (safeRequest.publicCloudPayload && typeof safeRequest.publicCloudPayload.publicText !== "string") return Promise.reject(new HybridError("invalid-request"));
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      const pending: Pending = { request: safeRequest, session, resolve, reject, controller, timer: undefined as unknown as ReturnType<typeof setTimeout>, onAbort: () => this.cancel(pending, "cancelled"), settled: false, running: false };
      pending.timer = setTimeout(() => this.cancel(pending, "deadline"), Math.min(2_147_483_647, request.deadlineMs - Date.now()));
      request.signal?.addEventListener("abort", pending.onAbort, { once: true });
      this.queue.push(pending);
      this.drain();
      if (!pending.running && !pending.settled && this.queue.length > this.options.maxQueue) this.cancel(pending, "backpressure");
    });
  }

  /** Conservative spend is committed at invocation even if the provider fails. */
  sessionSpendMicros(id: string): number {
    const session = this.sessions.get(id);
    if (!session) throw new HybridError("unknown-session");
    return session.spent;
  }

  close(): void {
    this.closed = true;
    if (this.wake) clearTimeout(this.wake);
    for (const pending of [...this.queue, ...this.running]) this.cancel(pending, "closed");
  }

  private eligible(p: Pending, state: CandidateState): boolean {
    const c = state.candidate, config = p.session.config;
    const pinned = p.request.streamId && p.session.affinity.get(p.request.streamId);
    if ((pinned && pinned !== c.id) || !c.capabilities.includes(p.request.capability) || !config.approvedResidencies.includes(c.residency)) return false;
    if (c.location === "local") return true;
    const charge = c.maxChargeMicros;
    return config.cloudConsent === true && p.request.publicCloudPayload !== undefined && nonnegativeInteger(charge) && nonnegativeInteger(config.maxCloudRequestMicros) && nonnegativeInteger(config.maxCloudSessionMicros) && charge <= config.maxCloudRequestMicros && charge <= config.maxCloudSessionMicros - p.session.spent;
  }

  private cancel(p: Pending, code: string): void {
    if (p.settled) return;
    p.settled = true;
    clearTimeout(p.timer);
    p.request.signal?.removeEventListener("abort", p.onAbort);
    p.controller.abort();
    const index = this.queue.indexOf(p);
    if (index !== -1) this.queue.splice(index, 1);
    p.reject(new HybridError(code));
    this.drain();
  }

  private drain(): void {
    if (this.closed || this.draining) return;
    this.draining = true;
    try {
      if (this.wake) { clearTimeout(this.wake); this.wake = undefined; }
      while (this.queue.length && !this.closed) {
        const p = this.queue[0];
        const now = Date.now();
        if (p.request.deadlineMs <= now) { this.cancel(p, "deadline"); continue; }
        const matching = this.candidates.filter(c => this.eligible(p, c));
        if (!matching.length) { this.cancel(p, "unavailable"); continue; }
        if (p.request.streamId && p.session.activeStreams.has(p.request.streamId)) return;
        const ready = matching.filter(c => c.healthy && !c.halfOpen && (c.openUntil ? c.openUntil <= now && c.active === 0 : c.active < c.candidate.concurrency));
        const state = ready.find(c => c.candidate.location === "local") ?? ready[0];
        if (!state) {
          const next = matching.filter(c => c.healthy && c.openUntil > now).map(c => c.openUntil);
          if (next.length) this.wake = setTimeout(() => this.drain(), Math.min(...next) - now);
          return;
        }
        this.queue.shift();
        this.start(p, state);
      }
    } finally {
      this.draining = false;
    }
  }

  private start(p: Pending, state: CandidateState): void {
    const c = state.candidate;
    p.running = true; this.running.add(p); state.active++; p.session.active++;
    if (state.openUntil) state.halfOpen = true;
    if (p.request.streamId) { p.session.affinity.set(p.request.streamId, c.id); p.session.activeStreams.add(p.request.streamId); }
    if (c.location === "cloud") p.session.spent += c.maxChargeMicros!;
    const payload = c.location === "local" ? p.request.localPayload : { publicText: p.request.publicCloudPayload!.publicText };
    Promise.resolve().then(() => {
      if (p.request.deadlineMs <= Date.now()) this.cancel(p, "deadline");
      if (p.controller.signal.aborted) throw new HybridError("cancelled");
      return c.run(payload, p.controller.signal);
    }).then(value => {
      if (p.request.deadlineMs <= Date.now()) this.cancel(p, "deadline");
      if (!p.controller.signal.aborted && (!state.openUntil || state.halfOpen)) { state.failures = 0; state.openUntil = 0; }
      if (!p.settled) { p.settled = true; clearTimeout(p.timer); p.request.signal?.removeEventListener("abort", p.onAbort); p.resolve(value); }
    }, () => {
      if (p.request.deadlineMs <= Date.now()) this.cancel(p, "deadline");
      if (!p.controller.signal.aborted) {
        state.failures++;
        if (state.halfOpen || state.failures >= this.options.failureThreshold) state.openUntil = Date.now() + this.options.cooldownMs;
      }
      if (!p.settled) { p.settled = true; clearTimeout(p.timer); p.request.signal?.removeEventListener("abort", p.onAbort); p.reject(new HybridError("provider-failed")); }
    }).finally(() => {
      state.active--; state.halfOpen = false; p.session.active--; this.running.delete(p);
      if (p.request.streamId) p.session.activeStreams.delete(p.request.streamId);
      this.drain();
    });
  }
}
