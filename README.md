# Cloudrays

A personal Discord study assistant on Cloudflare Workers Free.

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

Use Node.js 22.18 or later.

```sh
npm ci
npm run check
npm test
npm run build
```

The tests use local SQLite and do not call Workers AI or Discord. The build is a dry run.

## Discord setup

Use a Workers Free account with no payment method. Log in with `npx wrangler login`, then deploy with `npx wrangler deploy`. Set the Discord app's public key and your Discord user ID as Worker secrets:

```sh
npx wrangler secret put DISCORD_PUBLIC_KEY
npx wrangler secret put DISCORD_OWNER_ID
```

Set the app's Interactions Endpoint URL to the deployed Worker's `/interactions` URL. Install the app where you plan to use it. Run `npm run register:discord` with `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` set in your shell. Keep the bot token out of Git and chat.

To enable free-text channel sessions, install the app in the server with the `bot` and `applications.commands` scopes. Set `DISCORD_BOT_TOKEN` on the Worker with `npx wrangler secret put DISCORD_BOT_TOKEN` and enable **Message Content Intent** on the app's **Bot** page. Grant **View Channel** and **Send Messages** where you want it to answer. In threads, sending requires **Send Messages in Threads** instead.

Run `/chat` or `/study` in a server channel. Once `/status` shows the Gateway is connected and the channel is active, send plain text there. The bot answers only the configured owner. Anyone who can read the channel can see those replies. Run either wake command in another channel to move the session, or `/sleep` to close it. After about ten idle minutes or after a deployment closes it, use a slash command to wake it again.

## Study reviews

`/study` shows a due question privately. Your next plain-text message in the active channel is your answer. **Anyone who can read the channel can see your answer, the reference answer and the rating buttons.** Comparison is literal; you judge recall yourself. Only your first valid click on **Again**, **Hard**, **Good** or **Easy** changes the schedule. The bot confirms your rating and next due date privately.

Repeat `/study` to see an unanswered question again. Moving or closing the session discards it without changing the due date. Once answered, you can still rate it after `/sleep`, unless the card has changed or been presented again.

`src/tools/study.ts` stores cards and reviews in SQLite and uses `ts-fsrs` for scheduling. A confirmed card starts due with its question, reference answer and source link. Later note edits or deletions leave the card and its history intact.

## Daily reminders

Reminders are off by default. Allow direct messages from the bot and use `/schedule set time:19:00 timezone:Asia/Kolkata` to enable or change the daily check. Use a 24-hour time and a named time zone. `/schedule show` displays the setting. `/schedule off` stops future checks without changing your cards or closing chat.

If enrolled cards are due, the bot DMs you the count and a reminder to run `/study` in a server channel. Otherwise it stays silent. Changing the time after a check takes effect the next local day, even if nothing was due. A new Discord owner must opt in separately. `/status` shows the current due count, next reminder check and next scheduled job. Neither the check nor the DM uses AI or needs an open chat.

`src/reminder-time.ts` keeps the check at the same local time. When clocks jump forward past that time, the check runs at the first valid minute. When clocks repeat it, only the first occurrence counts. `src/index.ts` schedules the next check before attempting delivery. It reserves the local date in SQLite, and `src/reminder-dm.ts` reuses a Discord nonce for short retries. A blocked DM or a crash during delivery can cost that day's reminder rather than risk a duplicate.

## Temporary practice

Ask `/chat` or write in the active channel: “Quiz me on Raft leader election. Difficult, short answers.” Cloudrays retrieves your notes and asks one question with a link to the imported revision. Answer in the channel to get AI feedback. **Your answer, feedback and buttons are visible to everyone in the channel.** Only you can use **Remember this** to enroll that question or **Next question** to continue privately.

Practice never changes the review schedule. Moving channels, sleeping, or letting the session expire discards the question. If `/study` selects a due card, it replaces practice and your next message answers the scheduled review instead.

## Study sets

Ask “Help me remember Raft leader election long-term.” Cloudrays proposes two or three questions and lists the sources. Nothing is saved until you confirm.

- **Preview** privately shows the exact questions, answers and sources. Use the buttons on the original proposal to choose what happens next.
- **Add all** enrolls the whole proposed set in one transaction. It does not record a rating.
- **Practice only** disables bulk enrollment and asks those questions in order. Use **Remember this** after feedback to keep an individual question.

Only the current selection is active. A new practice question or set replaces the old selection. Repeated clicks do not enroll the same candidate twice.

## GitHub notes

Use a public GitHub repository whose default branch is `main`. Enter `owner/repo` in the `repo` field, not a URL. These owner-only commands reply privately and do not wake the channel.

| Command | Result |
| --- | --- |
| `/repo add` | Register the repository after its first successful import. |
| `/repo list` | List registered repositories, revisions and latest sync results. `/status` also shows these. |
| `/repo sync` | Refresh one repository manually. Pushing to GitHub does not trigger a sync. |
| `/repo remove` | Remove the registration and indexed notes. Leave study cards and review history alone. |

`src/github.ts` checks repository metadata and resolves `main`. If the commit changed, it downloads one GitHub source archive pinned to that commit. Workers decompresses the archive and `modern-tar` reads regular UTF-8 `.md` and `.markdown` files without following links. `src/repositories.ts` publishes the complete SQLite FTS5 index or keeps the previous snapshot. Import uses no GitHub credentials or AI.

In an active channel, ask “What do my notes say about congestion control?” or name a repository and file. `src/tools/notes.ts` searches keywords across snapshots and reads passages by repo and path. The bot appends numbered GitHub links to the imported commits it consulted. These links and answers are visible to the channel.

Chat allows three Workers AI calls in 18 seconds, with up to six lookups across the first two calls. Each search returns up to six excerpts. Only results whose links fit the 1,300-character source budget reach the model. For broad searches, try fewer topics or name the file directly.

The bot accepts up to eight repositories so `/status` fits in one message. An unchanged sync takes two requests; a full import takes three. Each import allows 20 seconds, 1,000 Markdown files and 5 MiB of Markdown. The whole archive must fit within 8 MiB compressed and 16 MiB expanded, including images and other files. Files excluded from the GitHub archive are not indexed.

If GitHub rate-limits the bot, retry later. A failed initial import needs another `/repo add`; an existing repository needs `/repo sync`.
