# Tasks

Tasks 2.1–2.3 and 3.6 were closed by owner decision on 2026-12-20. Live verification was deferred. Track any issues found during use as follow-up work.

## 1. Worker, StudyAgent, Discord slash commands, and Workers AI

- [x] 1.1 Scaffold the TypeScript Worker and fixed-name SQLite `StudyAgent`. Check the proposed `wrangler.jsonc` bindings against `SPEC.md` if available and verify the Worker builds and reaches the same agent on repeated requests.
- [x] 1.2 Register `/study`, `/chat`, and `/status` and implement Ed25519 verification, owner authorization, PING, and deferred responses. Verify valid requests are acknowledged in time and invalid signatures and other users cannot start a turn.
- [x] 1.3 Use `createAI` for a single model call on an eligible prompt and return the result to Discord. Verify an owner can send a slash command with a prompt, receive a reply, and see a useful error when the model quota is exhausted.
- [x] 1.4 Add correlated command and model logs and a basic owner-only status reply. Deploy on Workers Free and verify one slash command can be followed from ingress through the model to the Discord reply, with sensitive request content absent from logs.

## 2. Private DM Gateway and expiry alarm

- [x] 2.0 Restrict commands and buttons to the owner's bot DM with User Install only. Delete server routing, permissions, channel moves and obsolete tests. Check rejection of other contexts and use only DIRECT_MESSAGES.
- [x] 2.1 Verify the deployed bot without a shared server: every slash command except `/sleep` opens or refreshes one socket. Verify heartbeats, owner-only DM text and suppression of pending replies on closure.
- [x] 2.2 Schedule soft ten-minute idle expiry through the Agents SDK and implement `/sleep`. Verify owner text after the deadline but before the job runs extends the open session and the old job cannot close it. Verify expiry and `/sleep` close the socket, stop heartbeats, and leave plain text unable to reopen it.
- [x] 2.3 Check DM Gateway state and expiry in `/status` and connection events in logs during a live session. Run an active session beyond 15 minutes and verify disconnect recovery and a new wake after closure.
- [x] 2.4 Wake or refresh chat on every accepted owner slash command except `/sleep`. Test routing, timer extension, socket reuse, and continued management operations after wake failure.
- [x] 2.5 Keep the full live DM conversation across turns, refreshes and reconnects. Verify delivery ordering, closure, context overflow guidance and web privacy without compaction.

## 3. FSRS cards, four-button reviews, and daily nudges

- [x] 3.1 Add SQLite cards and review state, test-only seeded cards, and `get_due_cards`. Verify `/study` selects a due card or reports none, repeats the unanswered card in the same session, and selects anew after closure without changing the unanswered card's due date. Verify an answer produces feedback with all four rating buttons.
- [x] 3.2 Implement `record_fsrs_review` with `ts-fsrs` and bind it to authorized button clicks. Verify the saved rating and next due date match FSRS and that repeated, stale, and unauthorized clicks cannot apply a second update.
- [x] 3.4 Implement `/schedule show`, `/schedule set`, `/schedule off`, the recurring due-card check, and Discord REST nudges. Verify reminders start off and disabling them stops future checks and DMs without closing chat or changing cards. Verify nudges count only enrolled cards, never temporary practice or proposed sets. Verify a nudge arrives with the Gateway closed, zero due cards produce no message, retries do not duplicate the nudge, and closing a session leaves the nudge scheduled. Check due-card count and the next scheduled jobs in `/status`.
- [x] 3.5 Add **Start studying** to reminder DMs and test signed owner clicks through the `/study` flow.
- [x] 3.6 Verify a delayed live reminder without mutual servers and start a review from its button while chat is asleep.

## 4. Authenticated GitHub notes, FTS5, and web tools

- [x] 4.1 Require a read-only GitHub credential for `/repo add` and `/repo sync` of `ruinivist` public and private repositories on `main`. Test owner and archive link validation, credential isolation, failure without anonymous fallback, and local listing, retrieval and removal without the token.
- [x] 4.2 Import Markdown by repo and path into SQLite and FTS5 on registration and `/repo sync` using read-only HTTPS snapshots. Verify additions, updates, and deletions appear only after a successful import; an unchanged revision skips file reads; failure leaves the last complete snapshot intact; and an old import cannot publish after removal and re-registration. Show the latest sync outcome per repo in `/status`.
- [x] 4.3 Wire `search_notes` and `read_note` into the bounded multi-step model turn. Verify a Discord turn can search, read, and answer with source links across two repos, and inspect the model steps and limit handling in the logs.
- [x] 4.4 Add `web_search` on Tavily Free and `fetch_url` with plain fetch and HTML-to-text. Verify clean text, the 8 KB cap, rejection of disallowed redirect destinations, and visible failure on free quota exhaustion.
- [x] 4.5 Implement on-demand AI practice from relevant notes with revision-pinned sources, requested difficulty and style, answer feedback, and **Next question**. Verify `/repo add` and manual `/repo sync` index ordinary Markdown without special formatting, AI generation, or card creation. Test that missing sources, quota failures, and session closure leave the review queue unchanged.
- [x] 4.6 Implement **Remember this** for a single practice question and **Preview**, **Practice only**, and **Add all** for a proposed set. Verify that only a signed owner confirmation enrolls the displayed selection, once, without a rating. Test stale and unauthorized clicks, retries, partial overlap, and rollback. Verify `/study` uses only enrolled cards, only owner ratings advance FSRS, and note edits or deletions on sync preserve enrolled cards and review history. Verify the corresponding nudge behavior in 3.4.
