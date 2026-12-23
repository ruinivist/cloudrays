# Cloudrays

A personal study assistant for Discord DMs and [local browser review](docs/study-setup.md#review-in-a-local-browser). Both clients share one Cloudflare D1 schedule.

## Review map

```text
Discord POST --> discord.ts --> fixed-name lookup --> StudyAgent --> model.ts --> Workers AI
                     ^                                    |
                     +------------ chat result -----------+
                     |
                     +--> edit the original Discord reply
```

Start with `src/discord.ts` for the signature and owner checks. `src/index.ts` and `src/study-agent-binding.ts` connect authorized chat requests to the same SQLite-backed Durable Object. `src/model.ts` bounds model turns and translates provider failures into messages. `scripts/register-discord.mjs` is a separate setup step; the Worker does not register commands.

`package.json` and `package-lock.json` use strict JSON, so their review notes live here. `package.json` declares the Node.js minimum, the local check and registration commands, and the direct dependencies. npm generates `package-lock.json` to pin the full dependency tree and verify package integrity. Review direct dependency changes in `package.json` first; use `npm ci` to install the exact versions in the lockfile. The OpenSpec `tasks.md` checklist separates local implementation from live verification.

## Local checks

Use Node.js 24 or later.

```sh
npm ci
npm run check
make test
make build
```

The tests use local D1 and Durable Object SQLite and do not call Workers AI or Discord. The build is a dry run.

## Study database

**Flashcards** — Edit to draft, commit to save, sync to publish, push to back up.
[Why sync uses local HEAD](docs/study-architecture.md#why-sync-uses-local-head) explains the decision and how rollback works.

See [study setup](docs/study-setup.md) for the portable flashcards skill, [Markdown format](docs/card-format.md), publishing and rollback. **Existing installations: stop before applying migrations. Migration 0002 deletes legacy cards and their linked reviews. Follow the backup and cutover procedure first.**

The Worker uses a single D1 database named `cloudrays-study` through the `STUDY_DB` binding. For a new account, create the database with `npx wrangler d1 create cloudrays-study` and replace the `database_id` in `wrangler.jsonc`. For a fresh database, apply the schema before deploying.

```sh
npx wrangler d1 migrations apply STUDY_DB --remote
```

For local development, use `npx wrangler d1 migrations apply STUDY_DB --local`. Tests apply the migration automatically in isolated databases.

## Discord setup

Use a Workers Free account with no payment method. Log in with `npx wrangler login`, then run `make deploy` to publish from your machine using the project’s local Wrangler. Set the Discord app's public key, your Discord user ID and the bot token as Worker secrets:

```sh
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put DISCORD_OWNER_ID
npx wrangler secret put DISCORD_BOT_TOKEN
```

Set the app's Interactions Endpoint URL to the deployed Worker's `/interactions` URL. In the Discord Developer Portal, enable **User Install** only, with the `applications.commands` scope. Open the install link and choose **Add to My Apps**. No shared server or privileged Message Content Intent is needed.

Run `npm run register:discord` with `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` set in your shell. This updates all six commands for the bot DM only. Keep the bot token out of Git and chat.

## Inspect a Discord turn

Turn on **Agent tracing** in the account's [Observability settings](https://dash.cloudflare.com/?to=/:account/observability/settings). Agent traces store the model's instructions, conversation history, prompts, replies, tool definitions, arguments and results, including private note excerpts. Cloudflare may truncate large spans. Closing a DM session doesn't delete retained traces.

Workers Logs contain operational metadata only. The trace exporter filters configured bot and API credentials, webhook URLs and links with query strings. Don't paste unrelated secrets into chat or notes. Leave automatic Workers tracing off: [fetch spans can include full URLs](https://developers.cloudflare.com/workers/observability/traces/spans-and-attributes/), including Discord webhook tokens.

1. Send a synthetic `/chat` that uses a tool, then send a second message in the open DM. Find each `runId` in Workers Logs under `discord.owner_command` or `gateway.owner_message`.
2. Open [Agents](https://dash.cloudflare.com/?to=/:account/agents) → `StudyAgent`. Look for each run's conversation ID (`runId`) or trace ID (the same UUID without hyphens). Check model and tool durations and the parent of the deferred RPC. Each Gateway message starts a new trace.
3. Inspect `cloudrays.outcome` on the command or Gateway span. `delivered` means Discord accepted the message, even if it reported a model failure. `suppressed` means the reply was withheld. `cloudrays.attempts` lists operation, start offset, duration through response headers and status for each HTTP attempt, relative to its enclosing span. `cloudrays.rpcs` lists each agent call separately, including failed wakes and delivery checks.

The [Agents binding](https://developers.cloudflare.com/agents/runtime/observability/tracing/) accepts agent spans only. HTTP attempts aren't separate waterfall bars. If the viewer omits custom attributes or doesn't join spans across the RPC, filter Workers Logs by `runId` for `discord.rpc`, `http.attempt` and `turn.end`. `trace.failed` means collection failed, not that the command needs a retry. Miniflare checks the exported data, not dashboard rendering or retention.

[Workers Free](https://developers.cloudflare.com/observability/pricing/) includes 0.5 GB of shared ingestion per day and seven days of retention. Ingestion stops at the limit until 00:00 UTC. To stop tracing for this Worker, roll back to the previous deployment with `npx wrangler rollback <version-id>` after checking `npx wrangler deployments list`. The account setting affects other agents too.

## DM sessions

In the bot's DM, **any slash command except `/sleep` wakes chat**. For example, after `/repo add` you can type “Quiz me on my notes” without running `/chat` first. Only the configured owner can use the bot.

Each command, **Start studying** click or accepted text message restarts the ten-minute idle timer. `/status` refreshes the timer and shows the connection state and new cutoff. If it's still connecting, wait until connected before sending ordinary text. `/sleep` closes chat immediately. Ordinary messages alone cannot wake it.

Ordinary DMs and `/chat` share the full conversation from the start of the open session, including delivered study questions and feedback. Commands and Gateway reconnects preserve it. Closing the session discards this in-memory history, not your notes or scheduled reviews. Longer conversations use more Workers AI tokens. If the conversation no longer fits, use `/sleep` then `/chat` to start fresh. Cloudrays doesn't summarize or drop older turns.

## Study reviews

`/study` shows a due question. For a question with clues, reply `hint` to see the next one without grading. Otherwise your next plain-text DM is your answer. Exact matches show the reference directly; other answers get AI feedback when available. You judge recall yourself. Only your first valid click on **Again**, **Hard**, **Good** or **Easy** changes the schedule. The bot confirms your rating and next due date.

Repeat `/study` to see an unanswered question again. Closing the session discards it without changing the due date. Once answered, you can still rate it after `/sleep`, even if the same card appears again. Buttons carry the card ID and version. The first rating advances that version, invalidating every other button for it.

`src/study/review.ts` stores cards and reviews in D1 and uses `ts-fsrs` for scheduling. A published card starts due. Only approved publication updates content or suspends missing cards. Edits, moves and restoration keep the schedule and invalidate older buttons.

## Daily reminders

Reminders are off by default. Allow direct messages from the bot and use `/schedule set time:19:00 timezone:Asia/Kolkata` to enable or change the daily check. Use a 24-hour time and a named time zone. `/schedule show` displays the setting. `/schedule off` stops future checks without changing your cards or closing chat.

If active cards are due, the bot DMs you the count and a **Start studying** button. Otherwise it stays silent. The button works like `/study`: it wakes chat and checks what's due when you click. Sending the reminder itself doesn't wake chat or use AI.

Changing the time after a check takes effect the next local day, even if nothing was due. A new Discord owner must opt in separately. `/status` shows the current due count, next reminder check and next scheduled job.

`src/reminder-time.ts` keeps the check at the same local time. When clocks jump forward past that time, the check runs at the first valid minute. When clocks repeat it, only the first occurrence counts. `src/index.ts` schedules the next check before attempting delivery. It reserves the local date in SQLite, and `src/reminder-dm.ts` reuses a Discord nonce for short retries. A blocked DM or a crash during delivery can cost that day's reminder rather than risk a duplicate.

## Temporary practice

Ask `/chat` or write in an open DM session: “Quiz me on Raft leader election. Difficult, short answers.” Cloudrays retrieves your notes and asks one question with a link to the imported revision. Reply to get AI feedback. Use **Next question** to continue. Discord cannot save practice questions.

Quiz questions use passages from the current turn. Quote checks ignore formatting, case and whitespace. For quotes with at least five distinct words, a single note line containing 80% of those words also qualifies. The bot uses the original note text for grading. It sends validation errors back to the model within the same turn. If it cannot verify a question, it shows a cited excerpt when available.

Practice never changes the review schedule. Sleeping or letting the session expire discards the question. If `/study` selects a due card, it replaces practice and your next message answers the scheduled review instead.

## GitHub notes

Cloudrays accepts public and private repositories owned by `ruinivist` with `main` as the default branch. Enter `ruinivist/repo` in the `repo` field, not a URL. Repository and schedule commands still work if chat cannot connect.

Create a fine-grained GitHub personal access token for `ruinivist` with **Contents: Read-only** and **Metadata: Read-only**. Select only the repositories you need. Set the Worker secret once, and repeat when rotating the token:

```sh
npx wrangler secret put GITHUB_TOKEN
```

Paste the token at the prompt, never into Discord. A local `.env` does not configure production. Without a valid token, imports and syncs fail rather than retry anonymously. Already indexed notes remain available until you remove the repository. Private Markdown is stored in Cloudflare SQLite; relevant excerpts can reach Workers AI, Agent traces and the owner's DM. Removing an index does not delete published cards or retained traces.

| Command | Result |
| --- | --- |
| `/repo add` | Register the repository after its first successful import. |
| `/repo list` | List registered repositories, revisions and latest sync results. `/status` also shows these. |
| `/repo sync` | Refresh one repository manually. Pushing to GitHub does not trigger a sync. |
| `/repo remove` | Remove the registration and indexed notes. Leave study cards and review history alone. |

`src/github.ts` uses GitHub GraphQL to verify the repository and resolve `main` in one request. If the commit changed, it fetches the recursive REST tree by SHA and selects regular `.md` and `.markdown` files, including tracked files marked `export-ignore`. It skips links and never downloads PDFs or images. GraphQL fetches only Markdown blobs missing from the previous snapshot, so renames and identical copies reuse local text. Existing indexes populate the SHA cache on their first changed sync. SQLite publishes the complete FTS5 index and SHA cache together. Import uses no AI.

In an open DM session, ask “Which repos have you indexed?” for note counts or “Give me a list of topics” for a numbered menu of up to eight notes. Each entry links to its imported revision. Ask for more or specify a folder to narrow the list.

Cloudrays infers your goal from the conversation. “Let’s learn congestion control” starts a guided discussion with one question at a time. Ask for a hint, a full explanation, a recap or a quiz as you go. Guided questions stay in chat and do not start a graded practice session.

For a recap, ask “What do my notes say about congestion control?” or name a repository and file. `src/tools/notes.ts` searches keywords across snapshots and reads passages by repo and path. The bot appends numbered GitHub links to the imported commits it consulted.

Chat allows up to 32 Workers AI calls with up to 8,192 output tokens each. Regular DMs have 36 seconds for generation. Slash commands and buttons keep an 18-second generation deadline to leave time for Discord delivery. The first 31 calls share 64 note lookups. The last call is reserved for the answer or study questions. Each note search returns up to six excerpts. Only results whose links fit the 1,300-character source budget reach the model. For broad searches, try fewer topics or name the file directly.

The bot accepts up to eight repositories so `/status` fits in one message. Root `sr/` mirrors are never indexed. The first sync after upgrading refreshes the index even at the same revision. Later unchanged syncs take one request. A changed sync takes two requests plus one per batch of up to 50 distinct blobs or 512 KiB of Markdown. Larger individual files get their own request. Each import allows 20 seconds, 1,000 Markdown files and 5 MiB of Markdown. An incomplete tree, a tree response over 8 MiB, or a binary, truncated or missing Markdown blob fails the import and preserves the previous snapshot.

## Web search and reading links

Ask “Search the web for recent changes to QUIC” or “Compare https://www.rfc-editor.org/rfc/rfc9000.html with my networking notes.” No extra Discord command is needed. Numbered links identify the sources consulted. Only GitHub notes can ground practice questions.

For search, use a [Tavily Free](https://docs.tavily.com/documentation/api-credits) account with **no payment method or pay-as-you-go**. Set `TAVILY_API_KEY` with `npx wrangler secret put TAVILY_API_KEY`. Reading a link does not require Tavily.

`src/tools/web.ts` allows one Basic search per turn and returns up to three snippets. Cloudrays reserves at most 1,000 attempts per UTC month in SQLite, including failures. Tavily can enforce a lower remaining allowance if the account is used elsewhere. There are no retries or paid fallbacks. Search terms come from the first model step, before retrieved notes or pages are available. Don't put secrets in a search request or URL.

In an ongoing conversation, include the search phrase or link in the current message. Cloudrays checks that search terms come directly from that message so prior replies about private notes cannot become Tavily queries.

`src/tools/page.ts` reads one link from your message or the current search results. It accepts public HTTP(S) DNS names on standard ports, checks up to three redirects and relies on [Workers' outbound IP protections](https://developers.cloudflare.com/workers/runtime-apis/fetch/) at connection time. It rejects credentials, IP literals and local names. It reads at most 1 MiB of HTML or plain text and returns up to 8,000 UTF-8 bytes of cleaned text. It doesn't run page JavaScript. Search and page reads each have a five-second timeout within the chat deadline.

If GitHub rate-limits the bot, retry later. A failed initial import needs another `/repo add`; an existing repository needs `/repo sync`.
