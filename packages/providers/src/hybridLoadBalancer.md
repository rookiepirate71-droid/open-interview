# Hybrid load scheduler

`hybridLoadBalancer.ts` is a standalone, opt-in admission component. It is not wired into the desktop app, does not replace `createRoutedProviders`, and makes no network calls. No production workload or throughput has been measured.

## Integration contract

A trusted application coordinator must register real adapters with accurate capability, deployment location, residency, concurrency and pricing metadata. Add each session with `openSession`, route eligible calls with `submit`, then close it with `closeSession` after all operations settle. `close` rejects queued and active callers and requests cancellation, but cannot force an adapter to stop. Give each stateful speech stream a stable, unique `streamId` for the session. The first admitted request pins that stream to one candidate until the session closes. Calls on that stream are serialized; an unhealthy or failed pinned candidate never silently migrates. Restarting state requires explicit application-level teardown and a new session. Do not reuse a closed session ID in the same scheduler instance.

Admission is a single bounded FIFO queue, including across sessions. It preserves order at the cost of head-of-line blocking. An available local candidate is preferred over cloud; registration order breaks ties within each location. A full queue rejects with `backpressure`; queued or running callers receive `deadline` or `cancelled`. Absolute deadlines use `Date.now()` and must be within approximately 24.8 days. A canceled active adapter keeps its capacity and stream lock until its promise settles, so an adapter that ignores abort can block capacity indefinitely. The application must use abort-aware, bounded adapters and may require process isolation to forcibly terminate an unresponsive backend.

A failed provider call is returned as `provider-failed` and is **never retried** by this component, including on another candidate. Subsequent independent requests may select another eligible candidate unless a stream is pinned. Repeated failures open the circuit; after the cooldown one actual request is admitted as a half-open trial. `setHealthy` lets an external monitor stop or resume admission independently of the circuit. There is no automatic health probe, durable state, global worker coordination or cross-process rate limiting.

## Cloud and cost boundaries

Sessions are local-only unless the session explicitly sets `cloudConsent: true`. A cloud call also needs an explicitly supplied `{ publicText }` payload, a matching capability and approved residency, a known candidate `maxChargeMicros`, and both per-request and session caps in integer millionths of a US dollar. Only a newly constructed `{ publicText }` object is handed to the cloud adapter. The local payload and extra properties on the public object are not handed to that adapter. No resume, audio, transcript, system prompt, or private evaluation note is automatically forwarded. Omit the cloud payload to forbid cloud for a request.

The scheduler cannot establish whether a caller put sensitive content inside `publicText`, whether consent is valid, whether a provider's claimed residency is true, or whether a registered local adapter itself sends data externally. The coordinator must construct and review an allowlisted public payload, obtain and document valid per-session consent, control provider code and egress, and verify residency. Do not treat a field name, regex redaction or this component as anonymization. Avoid sending private data to the scheduler's cloud interface even if users consent to other cloud features. The existing app's router (`createRoutedProviders` and `openaiCompat.ts`) subsequently added pattern redaction for cloud and external system prompts (`8ca968f`), though pattern redaction does not guarantee anonymization; this detached component still does not replace or govern `createRoutedProviders`.

`maxChargeMicros` must be a trustworthy upper bound for every attempt, including cancellation, failure and provider-side billing. The scheduler reserves and permanently charges the bound on admission, before invoking the adapter, including if it never starts or fails. It does not use actual invoices or refund differences. Incorrect bounds cannot enforce a real provider's bill. Budgets and consent exist only in memory and apply per scheduler instance and session; enforce persistent, cross-process or cross-session spending caps separately. Unknown prices fail closed. No automatic failover duplicates non-idempotent operations.

## Focused tests

With project dependencies installed, run from the project root:

```sh
pnpm exec vitest run packages/providers/src/hybridLoadBalancer.test.ts
pnpm typecheck
```

Tests use simulated providers and synthetic inputs. They check software invariants, not real network behavior, provider privacy, cloud billing or production capacity. The desktop integration requires a separate security review and end-to-end tests before any opt-in UI or adapter is enabled.
