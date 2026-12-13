# Tasks

## 1. Worker, StudyAgent, Discord slash commands, and Workers AI

- [x] 1.1 Scaffold the TypeScript Worker and fixed-name SQLite `StudyAgent`. Check the proposed `wrangler.jsonc` bindings against `SPEC.md` if available and verify the Worker builds and reaches the same agent on repeated requests.
- [x] 1.2 Register `/study`, `/chat`, and `/status` and implement Ed25519 verification, owner authorization, PING, and deferred responses. Verify valid requests are acknowledged in time and invalid signatures and other users cannot start a turn.
- [x] 1.3 Use `createAI` for a single model call on an eligible prompt and return the result to Discord. Verify an owner can send a slash command with a prompt, receive a reply, and see a useful error when the model quota is exhausted.
- [x] 1.4 Add correlated command and model logs and a basic owner-only status reply. Deploy on Workers Free and verify one slash command can be followed from ingress through the model to the Discord reply, with sensitive request content absent from logs.

## 2. Wake-on-slash Gateway and expiry alarm

- [ ] 2.1 Open or reuse a Gateway socket when `/study` or `/chat` selects a server channel. Verify the deployed bot exchanges heartbeats and replies only to owner text in the selected channel. Move the session and check that the same connection accepts text in the new channel and drops old traffic and pending replies.
- [ ] 2.2 Schedule soft ten-minute idle expiry through the Agents SDK and implement `/sleep`. Verify owner text after the deadline but before the job runs extends the open session and the old job cannot close it. Verify expiry and `/sleep` close the socket, stop heartbeats, and leave plain text unable to reopen it.
- [ ] 2.3 Add Gateway state, active channel, and expiry to `/status` and connection events to the logs. Check status during a live session, run an active session beyond 15 minutes, and verify disconnect recovery and a new wake after closure.

## 3. FSRS cards, four-button reviews, and daily nudges

- [x] 3.1 Add SQLite cards and review state, test-only seeded cards, and `get_due_cards`. Verify `/study` selects a due card or reports none, repeats the unanswered card in the same session, and selects anew after closure without changing the unanswered card's due date. Verify an answer produces feedback with all four rating buttons.
- [x] 3.2 Implement `record_fsrs_review` with `ts-fsrs` and bind it to authorized button clicks. Verify the saved rating and next due date match FSRS and that repeated, stale, and unauthorized clicks cannot apply a second update.
- [x] 3.4 Implement `/schedule show`, `/schedule set`, `/schedule off`, the recurring due-card check, and Discord REST nudges. Verify reminders start off and disabling them stops future checks and DMs without changing the channel session or cards. Verify nudges count only enrolled cards, never temporary practice or proposed sets. Verify a nudge arrives with the Gateway closed, zero due cards produce no message, retries do not duplicate the nudge, and changing or closing a session leaves the nudge scheduled. Check due-card count and the next scheduled jobs in `/status`.

## 4. Public GitHub notes, FTS5, and web tools

- [x] 4.1 Add `/repo add`, `/repo list`, and `/repo remove` for the repo allowlist. Verify a public repo with default branch `main` can be registered without GitHub credentials, private or inaccessible repos and other default branches are rejected, and removed repos lose access.
- [x] 4.2 Import Markdown by repo and path into SQLite and FTS5 on registration and `/repo sync` using read-only HTTPS snapshots. Verify additions, updates, and deletions appear only after a successful import; an unchanged revision skips file reads; failure leaves the last complete snapshot intact; and an old import cannot publish after removal and re-registration. Show the latest sync outcome per repo in `/status`.
- [x] 4.3 Wire `search_notes` and `read_note` into the bounded multi-step model turn. Verify a Discord turn can search, read, and answer with source links across two repos, and inspect the model steps and limit handling in the logs.
- [ ] 4.4 Add `web_search` on Tavily Free and `fetch_url` with plain fetch and HTML-to-text. Verify clean text, the 8 KB cap, rejection of disallowed redirect destinations, and visible failure on free quota exhaustion.
- [x] 4.5 Implement on-demand AI practice from relevant notes with revision-pinned sources, requested difficulty and style, answer feedback, and **Next question**. Verify `/repo add` and manual `/repo sync` index ordinary Markdown without special formatting, AI generation, or card creation. Test that missing sources, quota failures, and session closure leave the review queue unchanged.
- [x] 4.6 Implement **Remember this** for a single practice question and **Preview**, **Practice only**, and **Add all** for a proposed set. Verify that only a signed owner confirmation enrolls the displayed selection, once, without a rating. Test stale and unauthorized clicks, retries, partial overlap, and rollback. Verify `/study` uses only enrolled cards, only owner ratings advance FSRS, and note edits or deletions on sync preserve enrolled cards and review history. Verify the corresponding nudge behavior in 3.4.
