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

Try `/status`, then `/chat` with a prompt. `/study` will report no due cards until card storage and imports land.
