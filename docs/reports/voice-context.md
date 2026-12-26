# One source for a voice room

Imagine preparing for an interview. A person picks a public role description, checks the passage and hands it to Iris. Iris asks which requirement they can demonstrate. Sol challenges one assumption and hears the reply. The room does no web work while anyone is speaking.

## What to build first

| Goal | One explicit lookup | How to use it aloud |
| --- | --- | --- |
| Rehearse a role | Read the public job description | Ask for an example tied to one published responsibility. |
| Study a concept | Read a selected documentation page | Invite recall, then check one fact against the page. |
| Practice a pitch | Find one official product page | Ask which claim needs evidence. Never assert a competitor's performance from a snippet. |
| Debate a claim | Find one named primary source | Say who published it, name the uncertainty and invite disagreement. |
| Rehearse a talk | Read a public event brief | Try the opening with the audience and time limit in mind. |

A voice preference needs no web lookup. Never derive a search from microphone audio, a caption, a rating, a contact or a saved profile. Use the same room and model with or without a source. The passage adds context tokens. A lookup may also consume separate credits.

## A small example

**Question** — Which existing practice modes can a new voice room preserve?

**Result** — A single [Context.dev Reader request](https://r.context.dev/https://voice-voice.online/docs/modes/) returned the [Open Interview practice guide](https://voice-voice.online/docs/modes/). Its six options are Interview, Language, Social Skills, Study Mode, Speech Practice and Free Talk. The proposed room keeps those six identifiers and adds Pitch and Debate. The guide describes the earlier desktop release. It supplies no evidence about cloud voice quality or language support.

This exercised the public page reader. The project also verified [MCP resource metadata](https://mcp.context.dev/.well-known/oauth-protected-resource/mcp) and [authorization endpoints](https://mcp.context.dev/.well-known/oauth-authorization-server). A restricted development shell could not complete interactive authorization. A signed-in tool call needs separate validation.

## Flow and boundaries

1. **Choose the goal**. Select a mode and the desired result. Type a public source URL or short search topic before joining. Leave this blank to keep the room independent of search.
2. **Connect privately**. Start the local app with the connector explicitly enabled. Use one account per operator. The browser path uses authorization code with PKCE and read access. A headless process can use its own environment key. Keep keys out of configuration, URLs, logs and Git.
3. **Inspect available tools**. Initialize the [streamable MCP transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Check the advertised schema. Allow a single `search` result or one `scrape` of a known public page. If the server says `MCP_UPGRADE_REQUIRED`, refresh the tool list before another call. Let the operator retry explicitly.
4. **Review**. Show the source, link and bounded passage. Mark the passage as untrusted data. Discard any result that cannot identify a source. A search excerpt is a lead. A second page read always needs a fresh choice.
5. **Attach once**. Require the user to approve sharing the visible passage with the selected voice provider. Keep all web tools outside the model session. Discard the brief on stop or a new lookup.
6. **Disconnect**. Clear cached authorization and the preview, and explain how to [revoke the account key](https://www.context.dev/dashboard/api-keys). On timeout, exhausted credits, cancellation or unavailable tools, keep ordinary rooms available. There is no automatic retry, crawl, batch or schedule.

## Why these services

[Context.dev](https://docs.context.dev/install-mcp) owns the requested `mcp.context.dev/mcp` endpoint. Its [native sign-in guidance](https://docs.context.dev/oauth-apps/native-apps) and [MCP authorization standard](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) describe separate client credentials and redirect checks. The Codex installation authenticates Codex alone. The app never copies Codex tokens.

[Exa](https://exa.ai/docs/search/quickstart) offers a search API with selectable excerpts. It is a candidate for comparing relevance and citation quality against this workflow, as proposed in the [earlier Exa study](exa-firecrawl-rune-integration-pitch.md). There is no Exa dependency or automatic provider switch. A comparison would need an approved set of public queries, a budget, correct-source rate, retrieval latency and human judgments of whether the voice follow-up helped.

For a future hosted connector, isolate login, revocation, quotas and storage per account. The static site must never expose a shared credential. The current scope is an opt-in local operator.
