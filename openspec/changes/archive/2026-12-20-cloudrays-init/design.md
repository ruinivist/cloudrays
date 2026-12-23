# Design

## Context

See [proposal.md](proposal.md) for the project scope. The checkout has no application code, `SPEC.md`, or `wrangler.jsonc`. The schema and binding names below are proposed starting points. Check them against `SPEC.md` if it becomes available before implementation.

## Goals / Non-Goals

Use the Workers Free runtime to learn Discord ingress, Durable Object lifecycles, scheduling, and model tool calling in one deployable service. The design is for one owner and one `StudyAgent` instance. Paid plans, metered add-ons, Containers, Artifacts, R2, and AI Search are out of scope.

## Decisions

### Worker and Durable Object responsibilities

Keep the HTTP Worker thin to fit the 10 ms Free CPU limit. Verify the raw `/interactions` body before parsing, using Ed25519 and the Discord timestamp. Authorize the Discord owner before routing work to a fixed-name `StudyAgent`. Answer Discord PING and acknowledge long-running commands within the interaction deadline.

Use `wrangler.jsonc` as requested, with one SQLite migration for `StudyAgent`, the `STUDY_AGENT` Durable Object binding, the `LLM` Workers AI binding, and built-in observability. Keep Discord and Tavily credentials in Worker secrets. Check the bindings and compatibility settings against the installed Agents SDK and Wrangler versions when scaffolding. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Discord interactions](https://docs.discord.com/developers/interactions/receiving-and-responding)

### Gateway connection and scheduling

Register global commands with User Install and BOT_DM only. Require a signed bot DM context and owner before dispatching commands or buttons. No server installation, channel switching or privileged Message Content Intent is needed. Route **Start studying** to `/study` using the current due state, not the reminder count.

Open or reuse one outbound Gateway WebSocket from `StudyAgent` for every accepted owner slash command except `/sleep`, and for **Start studying**. Restart the ten-minute deadline without replacing the session or its pending questions. Wake before reading `/status` or running repository and schedule operations; these commands remain usable if the Gateway fails. Subscribe only to DIRECT_MESSAGES. Match the configured owner and signed DM channel ID before accepting text. Handle heartbeats and reconnect/resume. On `/sleep` or expiry, stop heartbeats, close the socket and suppress pending replies.

Use the Agents SDK scheduler for the expiry and daily nudge jobs. It stores both deadlines and schedules the underlying DO alarm for the next job. The idle deadline makes a session eligible for closure; it does not block accepted channel messages while the session is open. The expiry callback rechecks the current session and deadline before closing the socket so an outdated callback cannot close a refreshed or replaced session. Compute the next nudge from the configured local time and time zone. Send nudges via Discord REST using a per-date delivery record and a stable Discord nonce for bounded retries. [Agents scheduling](https://developers.cloudflare.com/agents/agent-class/schedule-tasks/) · [Discord Gateway](https://docs.discord.com/developers/events/gateway) · [Discord Create Message](https://docs.discord.com/developers/resources/message#create-message)

### Model harness and study state

Keep ordered user and assistant text on the in-memory DM lease. Snapshot earlier messages at chat acceptance and append each visible reply after successful delivery to the same lease. Reconnects reuse the lease; closure drops it. Replay all prior turns as role-tagged messages, never as tool evidence. Report context overflow rather than pruning. With history present, require a verbatim search phrase from the current owner prompt; keep the fetch allowlist local to the current turn.

Use a TypeScript turn handler inside `StudyAgent` with AI SDK `generateText` and Cloudflare `createAI`. Start with one call. When retrieval tools land, use the AI SDK's multi-step loop with an initial cap of three model calls per turn, bounded inputs and outputs, and a time limit. Provide tools appropriate to the current action. A nudge uses the database and Discord REST directly. [Cloudflare AI SDK provider](https://developers.cloudflare.com/agents/models/ai-sdk/) · [AI SDK tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)

Keep the unanswered card in the open session and reuse it on repeat `/study` calls. Clear it when the session closes without modifying the stored card. After an answer, store the pending review ID and card version used to render the buttons. Use `ts-fsrs` to calculate the next card state on the first valid owner rating, and update the card and review together in a SQLite transaction.

### Practice and enrollment

```text
/repo add or /repo sync -> searchable Markdown
                                 |
owner practice request -> retrieve relevant passages -> AI questions and feedback
                                                             |
                            Preview / Practice only / Next question: temporary
                            Remember this / Add all: owner confirms
                                                             |
                                               SQLite cards -> /study
                                                             |
                                            owner rating -> FSRS update
```

Index ordinary Markdown as written. Never run question generation during import. Use the bounded Workers AI turn to generate questions and reference answers on request. Attach links to the imported GitHub revision using the retrieved passages. If sources are missing or generation exceeds the free quota, explain why and leave the queue unchanged.

Keep the proposed set and current practice question in the DM session. Preview and practice use the same candidates. Route an answer to only one question at a time. Keep `/study` for due reviews and distinguish practice feedback from the four review ratings. Sleeping or expiring the session discards unconfirmed candidates.

Use opaque button IDs to identify the proposed set or question. After signature and owner checks, resolve the ID against the current session and check that the sources are still allowed. Only the confirmation handler can enroll candidates. Insert the confirmed selection in one SQLite transaction, deduplicating by candidate ID. Never take card content from a button or give the model an enrollment or rating tool.

An enrolled card stores its own question, reference answer, and revision-pinned sources. Start it due for review with no rating. A sync updates searchable notes without rewriting enrolled cards or resetting their schedules and history. Seed cards only in tests.

The draft SQLite layout is:

| Data | Identity and state |
| --- | --- |
| Cards and reviews | Candidate ID as card ID, prompt, answer, source references, due time, FSRS state. Review ID, card ID and version, rating, review time. Index due cards and use the review ID for deduplication. |
| Nudges | Daily local time, time zone, and per-date delivery status. |
| Repos | `full_name` as the key, registration ID, last synchronized commit, and last sync outcome. |
| Notes | Repo and normalized Markdown path as the key, content and source revision, with an FTS5 index updated alongside the mirror. |

### Authenticated GitHub notes and web lookup

Import only on registration and `/repo sync`. Restrict `owner/repo` to `ruinivist` independently of token permissions. Use a read-only GitHub credential stored as a Worker secret for HTTPS GETs to `api.github.com`. Verify the returned name and owner, require `main` as default and resolve it once. Skip unchanged revisions. Missing or rejected credentials stop the import, not the agent.

Request the commit's tarball from the authenticated API. Handle its 302 manually: validate the exact HTTPS `codeload.github.com` origin and repository/commit path, then fetch once without the authorization header. Private download URLs are temporary secrets. Never log or persist them. The full import takes four requests; an unchanged sync takes two. Private notes share the same SQLite index and may supply excerpts to Workers AI and the owner DM.

Allow one import at a time per registration. Stream gzip decompression into a strict TAR reader. Bound compressed and expanded bytes, Markdown count and size, and elapsed time. Accept regular Markdown files under the archive root without following links. Reject incomplete archives and failed imports without replacing the existing snapshot. Check the registration ID before publishing so a removed and re-added repo cannot receive results from its old import. Publish notes, the FTS5 index, and the completed revision in one SQLite transaction. Remove mirrored notes and search entries when a repo is removed. Filter retrieval by the allowlist and link to files at the imported revision. [Durable Object SQLite and FTS5](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

Place `search_notes`, `read_note`, `web_search`, `fetch_url`, `get_due_cards`, and `record_fsrs_review` in `src/tools/`. Use Tavily Free and plain `fetch` with public-destination validation, redirect checks, time and input-size limits, HTML-to-text conversion, and the 8 KB output cap. Treat retrieved notes and web text as data. Keep `record_fsrs_review` behind its authorized Discord handler. [Tavily free credits](https://docs.tavily.com/documentation/api-credits)

### Observability from the first deploy

Use structured Cloudflare logs with a run ID across Worker and DO operations and related IDs for follow-up actions such as button clicks. Log verification outcomes, scheduling and socket transitions, model step outcomes, tool names, note references, timings, and token counts when present. Omit raw payloads and secrets. Use the current Workers dashboard for CPU and errors, the Workers AI dashboard for Neurons, and Data Studio for direct SQLite inspection. `/status` gives the owner a current readout while the socket is open. [Cloudflare Observability pricing](https://developers.cloudflare.com/observability/pricing/) · [Data Studio](https://developers.cloudflare.com/durable-objects/observability/data-studio/)

## Risks / Trade-offs

- An outbound socket prevents hibernation. A rolling session can exceed the connection's 15-minute eviction protection, so test an active session past that point with real Discord traffic. Verify recovery after a disconnect and explicit re-wake after a deployment. [Durable Object lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)
- Retries and concurrent events can race a session refresh, a rating, or a sync. Recheck session identity and expiry, write reviews transactionally, and reconcile each repo against its current source revision.
- GitHub requests and model calls can exhaust free quotas. Bound work and report unavailable results in Discord and `/status`. Notes reflect the last successful import until the owner refreshes or removes them.

## Migration Plan

Deploy the initial Worker and SQLite class in milestone 1, then add data tables through forward schema migrations as each milestone lands. Gate milestones on their Discord checks in [tasks.md](tasks.md). If a deployment fails validation, redeploy the previous Worker build and retain the SQLite data for inspection.
