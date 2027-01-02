# <img src="docs/assets/logo.svg" alt="" width="36" height="36" align="absmiddle" /> _Cloudrays_

A personal, browser-only flashcard app on Cloudflare Workers. Write cards in Markdown inside your Git notes repo, publish saved commits to Cloudflare D1, and review them behind Cloudflare Access with FSRS scheduling and daily email reminders.

Cloudrays is built for a single owner and runs on Cloudflare services (the free tier is generous enough).

## Features

![Revealed flashcard showing colored highlights, KaTeX math, Hint, Explanation, and rating buttons](docs/assets/screenshot.png)

- **Semantic highlights:** mark focus (`#focus`, blue), key ideas (`#key`, mint green), scope (`#scope`, amber), and warnings (`#warn`, coral) in Markdown, or inside KaTeX formulas.
- **Full KaTeX math:** inline and display equations rendered with local fonts.
- **Q&A and cloze cards:** optional hints before reveal and one explanation after reveal.
- **FSRS-6 scheduling:** powered by `ts-fsrs`, with card stats shown after reveal.
- **Agent-first authoring:** the bundled `flashcards` skill lets your agent write, validate, preview, and publish cards from your Git notes repos.
- **Access from anywhere:** hosted on Cloudflare Workers behind Access email PIN, with optional daily email reminders when cards are due.
- **Offline preview and GitHub links:** preview drafts locally without touching D1, and open the source note on GitHub during review.
- **Keyboard review:** pick a repo, folder, or note; press **Space** to reveal and **1–4** to rate.
- **Browse anytime:** look through every published card in a grid, due or not, without changing its schedule.
- **Minimal UI:** monospace layout with automatic light and dark mode.

## Setup and deploy

Requires Node.js 26 or newer. The Worker and the `flashcards` skill share the D1 target in [wrangler.jsonc](wrangler.jsonc); secrets stay in Cloudflare.

Let your agent handle the first-time Cloudflare setup, or follow the checklist below. Email reminders are optional: `REMINDER_SENDER` is part of the required secrets in [wrangler.jsonc](wrangler.jsonc), and sending email requires a domain registered on your Cloudflare account; if you do not have one, remove the cron and secret.

<details>
<summary>First-time Cloudflare setup</summary>

_One-click deployment to Cloudflare is a planned TODO, not an immediate priority._

1. Create D1: run `npx wrangler d1 create <your-db-name>`, update `database_name` and `database_id` on the `STUDY_DB` entry in [wrangler.jsonc](wrangler.jsonc) (keep `binding` as `STUDY_DB`), then run:

   ```sh
   npx wrangler d1 migrations apply STUDY_DB --remote
   ```

2. Protect with Access: in Cloudflare Zero Trust, create a self-hosted Access application covering the Worker hostname with one-time PIN login, a 30-day session, and one Allow policy for your email. Keep preview URLs disabled.

3. Set up reminder emails: the cron `30 13,19 * * *` sends the due count at 13:30 and 19:30 GMT (set `triggers.crons` to `[]` to pause).

   ```sh
   npx wrangler email sending enable "$SENDING_DOMAIN" --zone-id "$ZONE_ID"
   npx wrangler email routing addresses create "$OWNER_EMAIL"
   ```

   Check status with `npx wrangler email sending list` and `npx wrangler email routing addresses list`.

4. Set secrets and deploy: save these five values in a private JSON file outside the repo, then run `npx wrangler deploy --secrets-file /path/to/private.json`:

   | Secret            | Value                                                      |
   | ----------------- | ---------------------------------------------------------- |
   | `ACCESS_TEAM`     | Team slug before `.cloudflareaccess.com`                   |
   | `ACCESS_AUD`      | Access application's audience tag                          |
   | `OWNER_EMAIL`     | Allowed email and verified reminder recipient              |
   | `STUDY_ORIGIN`    | HTTPS origin protected by Access, without a trailing slash |
   | `REMINDER_SENDER` | Sender address on the enabled email domain                 |

5. Verify: signed-out requests to the page, JS, and `/api/*` routes must be challenged or denied. A different email must be denied. If anything fails, disable the production route before removing Access.

</details>

<br>

<u>_Command quick reference (after first-time setup):_</u>

```sh
npm ci              # clean-install exact dependencies from package-lock.json
npm run check       # generate Worker types and type-check
make test           # run browser builds and test suite
make build          # dry-run the Worker deployment
npx wrangler deploy # deploy changes to the Worker code or config
```

Tests run against isolated local D1 databases.

## Author and publish

Once the hosted app is running, you author and publish outside Cloudrays inside your own Git notes repository (one or more repos, each with a GitHub `origin`). Cards live under `sr/` as Markdown with a bit of custom syntax ([Card format](docs/card-format.md)), managed through the `flashcards` skill and its commands.

### Install the `flashcards` skill

From this repo (after confirming `STUDY_DB` in [wrangler.jsonc](wrangler.jsonc)):

```sh
npm ci
npm run install:skill
"$HOME/.agents/skills/flashcards/node_modules/.bin/wrangler" login
```

This installs the skill into `~/.agents/skills/flashcards` and optionally offers a `flashcards` symlink on `PATH`.

### Everyday commands

Run these from your notes checkout:

```sh
flashcards validate               # check all sr/*.md files offline
flashcards preview [sr/path.md]   # read-only local preview (never touches D1)
flashcards sync                   # diff local HEAD against D1, approve to publish
```

Edit drafts locally (validation and preview stay offline), commit to save a snapshot in Git, sync to diff local `HEAD` against D1 and approve publication, and push to back up commits to GitHub independently of what is live.

## Docs

- [Card format](docs/card-format.md): Markdown syntax, clozes, Q&A, hints, and explanations
- [Architecture](docs/architecture.md): ownership, local `HEAD` sync, the `flashcards` skill, browser UI, and Cloudflare constructs
