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

Start with `src/discord.ts` for the signature and owner checks. `src/index.ts` and `src/study-agent-binding.ts` connect authorized chat requests to the same SQLite-backed Durable Object. `src/model.ts` handles a single model call and translates provider failures into messages. `scripts/register-discord.mjs` is a separate setup step; the Worker does not register commands.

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

`src/tools/study.ts` stores cards and reviews in SQLite and uses `ts-fsrs` for scheduling. Only the local tests seed cards. Until GitHub imports land, a new deployment has no cards due.
