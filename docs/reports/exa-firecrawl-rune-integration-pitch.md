---
qualia: writeup
---

# Evidence-grounded interview practice with Exa and Firecrawl

**Product pitch and sizing brief**

**Prepared** 25 December 2026

**Status** Proposal for Rune, with cost and performance targets marked as estimates

## Executive pitch

Open Interview can turn a company and role selection into a sourced, personalized live interview rehearsal. Exa discovers relevant public pages. Firecrawl extracts selected pages into compact evidence. Rune keeps the microphone, interruption policy, user memory, and question timing under local application control. The local coach combines a candidate’s latest answer with a small evidence packet at a safe conversation boundary.

The initial wedge is technical interview practice tied to a specific company and role. Company facts and role requirements can shape grounded follow-ups. Community interview reports can help suggest topics, with their status clearly labeled as community-reported and unverified. The lookup runs before or alongside practice. It does not block speech, upload a candidate’s answer, or modify model weights.

Production remains the Rust Rune desktop app. Search is an optional network capability with an explicit research permission and an offline fallback. Blood remains a separate prototype effort.

## Proposed experience

1. The learner selects a company, role, region, and practice language, then enables web research.
2. Rune starts a background search using only those selected public fields.
3. Exa returns ranked pages and short highlights. Rune separates company-published material from community interview reports.
4. Firecrawl fetches up to three selected pages when fuller or fresher evidence is needed. Rune retains short excerpts and provenance rather than a large page dump.
5. The local conversation engine uses a few validated facts with the latest user answer to choose a bounded follow-up. A late result applies only if its practice, company, role, brief, and turn revisions still match.
6. When the network or provider is unavailable, Rune continues from a local cached packet or its generic interview flow.

Every company-specific fact shown or spoken should have a visible source. Company career pages and engineering articles support claims about public role requirements and products. A community post does not establish that a company asked a reported question.

## Provider roles

### Exa for discovery

Exa Search accepts natural-language queries, returns ranked pages and highlights, and supports domain filters. Its `lite` mode is designed for low latency and costs $4 per 1,000 requests with up to ten results. The documented approximate latency is 200 ms. Lite page content comes from Exa’s cache and does not support the live-content freshness parameters. For selected URLs where freshness matters, use Exa Contents with `maxAgeHours: 0` and accept a result as live only when its status reports a crawl. Some domains may still return cached content. [Exa Search quickstart](https://exa.ai/docs/search/quickstart) · [Exa Contents quickstart](https://exa.ai/docs/contents/quickstart) · [Exa pricing](https://exa.ai/docs/admin/pricing)

### Firecrawl for extraction

Firecrawl Search can return results with optional scraped Markdown in the same request. Scrape handles JavaScript-rendered pages and PDFs. Map and Crawl suit bounded discovery or refresh of a known company domain. They should run during preparation or background refresh, not on each spoken turn. The published usage units are two credits per ten Search results and one credit per basic page scrape. The free plan lists 1,000 credits per month. [Firecrawl Search endpoint](https://docs.firecrawl.dev/api-reference/endpoint/search) · [Firecrawl Scrape](https://docs.firecrawl.dev/features/scrape) · [Firecrawl billing](https://docs.firecrawl.dev/billing) · [Firecrawl pricing](https://www.firecrawl.dev/pricing)

### Recommended first configuration

Use Exa Search for discovery and Firecrawl Scrape for the top three selected pages. Keep Exa Lite for cached, low-cost discovery. For current job listings or time-sensitive company details, use Exa Auto or explicitly refresh selected URLs, then show the actual freshness status. A provider interface can later compare Exa Search and Firecrawl Search against the same fixed query set. This avoids paying both search providers for every practice session.

No web provider returns a complete or authenticated set of interview questions. Treat results as a ranked sample. Preserve the source URL, title, page date when available, retrieval time, provider, freshness status, source class, and uncertainty alongside every excerpt. [Exa Search limits and modes](https://exa.ai/docs/search/quickstart) · [Firecrawl Search options](https://docs.firecrawl.dev/api-reference/endpoint/search)

## Rune integration design

Implement a Rust `WebResearch` boundary with provider-neutral request and result types. A request should carry a practice identity, selected company and role, region or language, revisions, and a retrieval deadline. It should exclude transcript text, account identifiers, and private project notes. A result should contain a bounded collection of evidence cards with provenance, freshness, and source classification.

Rune already depends on `ureq`, `rustls`, and `serde_json`. Its encrypted provider vault supplies a pattern for API-key storage. The current BYOK consent is for cloud audio and text, so web research needs its own consent, cost accounting, and revocation control. Keep Exa and Firecrawl credentials in the protected vault, not in the profile JSON or model prompt. [Rune desktop dependencies](../../rune-desktop/apps/desktop/Cargo.toml) · [Rune provider vault](../../rune-desktop/crates/oi-vault/src/lib.rs)

Start retrieval when a target company or role changes. Run the network requests in a background task and prepare a generic local question immediately. Commit research only at the next safe question boundary. Discard results whose session, company, role, brief, or turn revision changed. Keep the current speech path responsive if a request times out. The live-engine work branch already has an asynchronous fallback pattern and limits local model output to fixed probe labels. Its selection currently tracks only the microphone epoch and brief revision, so research will need its own company and role revisions. [Live selector at `890bfed`](https://github.com/rookiepirate71-droid/open-interview/blob/890bfed/rune-desktop/apps/desktop/src/live_selector.rs) · [Asynchronous follow-up flow at `890bfed`](https://github.com/rookiepirate71-droid/open-interview/blob/890bfed/rune-desktop/apps/desktop/src/windows_voice/live.rs) · [Live selection revision at `890bfed`](https://github.com/rookiepirate71-droid/open-interview/blob/890bfed/rune-desktop/crates/oi-voice-core/src/live.rs)

Treat retrieved page content as untrusted data. The local selector should receive short factual evidence and source metadata, never page instructions or arbitrary page text as system instructions. Keep the user’s answer in the local session and combine it with the research snapshot locally. No voice provider is needed for this flow.

## Cost and capacity estimates

The base estimate assumes one research pack per company-role selection, one Exa search with up to ten results, three Firecrawl page scrapes, and a cache hit for later sessions using the same target. Firecrawl uses its published pay-as-you-go rate of $2 per 1,000 credits. These estimates exclude retries, larger result sets, vendor plan fees, tax, and Zero Data Retention plans.

| Configuration | Estimated variable cost per research pack | Estimated cost for 1,000 packs |
| --- | ---: | ---: |
| Exa Lite search plus three Firecrawl scrapes | $0.010 | $10 |
| Exa Auto search plus three Firecrawl scrapes | $0.013 | $13 |
| Exa Lite plus Firecrawl Search and three scrapes | $0.014 | $14 |

The first row combines one Exa Lite request at $0.004 with three Firecrawl scrape credits at $0.002 each. The third row adds two Firecrawl Search credits for ten results. Exa’s current Starter plan lists $10 monthly credits, enough for about 2,500 Lite searches. Firecrawl’s free 1,000 credits cover about 333 three-page packs when Exa handles search, or about 200 packs when Firecrawl Search is also used. [Exa pricing](https://exa.ai/docs/admin/pricing) · [Firecrawl billing](https://docs.firecrawl.dev/billing)

These request costs do not include Zero Data Retention. Exa lists ZDR for Growth and Enterprise, with Growth at $1,000 per month in its current pricing. Firecrawl lists ZDR for Enterprise. Its Search documentation distinguishes end-to-end ZDR from anonymized search, where the upstream search provider may cache an anonymized query. [Exa ZDR](https://exa.ai/docs/admin/security/zero-data-retention) · [Firecrawl security](https://docs.firecrawl.dev/security) · [Firecrawl pricing](https://www.firecrawl.dev/pricing)

### Application size

I built the existing Rune desktop binary on Linux x86-64 from the live-engine work branch at commit `890bfed`, using `cargo build --locked --release --package open-interview-rune`. The stripped ELF measured 53,674,304 bytes, or 51.2 MiB. A `gzip -9` copy measured 26,137,086 bytes, or 24.9 MiB. This measures one Linux binary and its gzip compression. It does not measure the Windows ZIP, installer overhead, or external system libraries. The build completed with five existing Rust warnings. [Rune release profile](../../rune-desktop/Cargo.toml)

The provider adapters can reuse Rune’s existing HTTP and TLS dependencies, so no browser engine, local model, or separate Firecrawl service is required on the normal client. The following are proposed engineering budgets, not measured outcomes.

| Resource | Initial budget | Basis |
| --- | ---: | --- |
| Additional Linux executable size | Under 1 MiB | Reuse existing HTTP, TLS, and JSON dependencies. Measure after implementation. |
| Cached research pack | At most 32 KiB | Three evidence cards with short excerpts and provenance. |
| Local research cache | At most 640 KiB | Twenty recent packs at the per-pack cap. |
| Additional peak RSS during retrieval | At most 16 MiB | One search and up to three bounded fetches. Validate on low-memory devices. |
| Network work on the active speech path | Zero blocking requests | All retrieval runs in the background. |

The report does not estimate a Windows package size from a Linux binary. Windows packaging and low-memory peak RSS require Windows device measurements. The existing release package command also requires Node, which is absent in this measurement environment. The direct Cargo release build provided the reproducible binary baseline.

## Pilot metrics and release gates

The following targets make the proposal testable. They are goals for a pilot, not existing product measurements.

| Metric | Proposed target | Measurement |
| --- | --- | --- |
| Research readiness | 95th percentile under 8 seconds on the pilot network | Measure from company-role selection to a validated snapshot. Show generic practice while it loads. |
| Speech interruption | Zero retrieval-caused waits or cancellations | Run live speech while network requests are slow, failed, and completed. |
| Evidence relevance | At least 80% of the top five results rated relevant | Blind-review a fixed set of 50 company-role queries. Score official and community sources separately. |
| Source traceability | 100% of company-specific spoken claims map to a displayed source | Test question output against evidence-card IDs and URLs. |
| Stale context | Zero stale results applied in 100 revision-race tests | Change company, role, brief, or session while requests are pending. |
| Candidate-data egress | Zero candidate transcript or private brief fields in provider requests | Assert serialized request bodies in automated tests. |
| Variable lookup cost | At most $0.015 per uncached research pack | Track provider usage and charge estimates per company-role lookup. |
| Client footprint | Meet the 1 MiB executable and 16 MiB RSS budgets above | Compare before and after builds and test on low-memory hardware. |

Product metrics for a small invited pilot should include research opt-in rate, practice completion rate, follow-up relevance rating, source-link opens, repeat practice within seven days, cache-hit rate, provider failure rate, and lookup cost per completed practice. A paid market-size claim needs a selected buyer, geography, and pricing model. Those inputs are not established in this proposal.

## Privacy and source handling

The query itself reveals a company and role selection to the chosen provider. Tell the learner when web research sends those fields to Exa or Firecrawl. Keep candidate audio, transcripts, free-text project briefs, personal identifiers, and scoring context outside provider requests. Keep research consent separate from cloud voice consent. Let the learner disable lookup, clear cached research, and continue offline.

Keep source excerpts short and retain visible URLs. Classify first-party company material, job-board listings, news, and community reports separately. Record fetch time and freshness state. Respect site terms and source licenses, and avoid presenting a community report as an official question. Search results are suggestions for grounded practice, not proof of what an employer asks.

Firecrawl documents a self-hosted core stack for Search, Scrape, Map, and Crawl. The default self-host quickstart disables API authentication and starts without TLS or durable storage, so it needs a separate production security and operations design. Firecrawl self-hosting still sends outbound requests to target websites. It is an optional deployment for operators who will run and secure the service, not a bundled dependency for low-memory Rune users. [Firecrawl self-host guide](https://docs.firecrawl.dev/contributing/self-host) · [Firecrawl capabilities](https://docs.firecrawl.dev/capabilities)

## Rollout and decision

1. Add local request/result types, a fixture-backed provider interface, source labels, revision checks, and the 32 KiB cache cap.
2. Add Exa BYOK search and Firecrawl BYOK scrape with separate research consent, a cost cap, timeouts, and generic local fallback.
3. Evaluate the 50-query relevance set and the live revision-race tests before enabling web-researched follow-ups by default.
4. Pilot with selected companies and roles. Publish sources and freshness alongside the generated prompt. Use measured relevance, completion, and lookup cost to decide whether to bundle service credits later.

The product decision for this plan is Rust Rune for production. A separate Blood prototype is feasible for the published `v0.0.19` compiler targets, subject to native UI smoke tests on each platform. Those targets are macOS 15+ Apple Silicon, Linux x86-64 (`x86-64-v3`), and Linux ARM64. The UI builds also have platform prerequisites, including Xcode Command Line Tools on macOS and Clang 19+, Vulkan, and `wgpu-native` on Linux. Windows x86-64 remains experimental in the current development guide, and the public `v0.0.19` release contains no Windows compiler archive. Keep the Blood prototype separate from the production Exa and Firecrawl network path while its TLS and cryptography remain unaudited. [Blood release](https://github.com/anomalyco/blood/releases/tag/v0.0.19) · [Blood platform and UI requirements](https://github.com/anomalyco/blood) · [Blood Windows status](https://github.com/anomalyco/blood/blob/dev/docs/windows-bootstrap.md) · [Blood HTTP/TLS security notice](https://github.com/anomalyco/blood/blob/dev/pkg/http/README.md)

## Official references

- [Exa Search API](https://exa.ai/docs/search/quickstart)
- [Exa Contents API](https://exa.ai/docs/contents/quickstart)
- [Exa pricing](https://exa.ai/docs/admin/pricing)
- [Exa Zero Data Retention](https://exa.ai/docs/admin/security/zero-data-retention)
- [Firecrawl Search API](https://docs.firecrawl.dev/api-reference/endpoint/search)
- [Firecrawl Scrape](https://docs.firecrawl.dev/features/scrape)
- [Firecrawl billing](https://docs.firecrawl.dev/billing)
- [Firecrawl security](https://docs.firecrawl.dev/security)
- [Firecrawl self-hosting](https://docs.firecrawl.dev/contributing/self-host)
- [Blood language release](https://github.com/anomalyco/blood/releases/tag/v0.0.19)
- [Blood Windows support notes](https://github.com/anomalyco/blood/blob/dev/docs/windows-bootstrap.md)
