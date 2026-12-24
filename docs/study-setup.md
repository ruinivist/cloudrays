# Publish and review Markdown cards

Git owns the words. D1 owns the schedule. The [architecture guide](study-architecture.md)
shows where changes belong.

## Hosted review

Open the production URL configured in `STUDY_ORIGIN` from a phone or desktop.
Sign in with the owner's email PIN. If a session expires, choose **Reload**
to sign in again and read the queue. The browser never repeats a rating
automatically. Only the hosted website records ratings.

### Deploy from the browser

1. **Enable Zero Trust Free.** Save the team slug from
   `<team>.cloudflareaccess.com`. In Workers & Pages, find or register your
   account's `workers.dev` subdomain. It can differ from the team slug.
   Choose an unused Worker name, for example `cloudrays`.
2. **Protect the hostname first.** In Zero Trust → Access → Applications,
   add a self-hosted application for `cloudrays.<subdomain>.workers.dev`
   using your chosen name and subdomain. Cover all paths. Allow only the
   exact owner email, select only One-time PIN and set a 30-day session.
   Save the application and copy its Application Audience (AUD) tag.
3. **Click [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/ruinivist/cloudrays).**
   Connect GitHub so Cloudflare can copy the app into your own repository
   and build it. Keep the Worker name identical to step 2. Choose a new D1
   database for `STUDY_DB`. Keep the build and deploy commands
   `npm run build` and `npm run deploy`. Keep non-production branch builds
   and previews disabled. Verify these settings under Settings → Build
   before pushing any branches.

   | Setting | Value |
   | --- | --- |
   | `ACCESS_TEAM` | Team slug only |
   | `ACCESS_AUD` | Audience tag from step 2 |
   | `OWNER_EMAIL` | Exact email allowed in step 2 |
   | `STUDY_ORIGIN` | `https://` plus the hostname from step 2, e.g. `https://cloudrays.my-account.workers.dev` |

   The first three fields are secrets listed in [.dev.vars.example](../.dev.vars.example).
   Enter their values only in Cloudflare. The public `STUDY_ORIGIN` comes
   from `wrangler.jsonc`. Replace the placeholder and verify the hostname
   matches step 2 exactly before clicking **Deploy**. Omit any path or
   trailing slash. A mismatch will block access to the app.
4. **Verify the site.** Open the protected URL in a private window.
   Expect Access to challenge you before any app content appears. Confirm
   another address is denied. Sign in as the owner to see **All caught up**.
   Clone the repository Cloudflare created, check the rewritten D1 ID against
   the dashboard and [install the skill](#install-the-portable-skill).
   [Publish a reviewed snapshot](#author-sync-and-approve) to populate the deck.

The [button](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
provisions D1. On each production deployment, Wrangler applies pending
[migrations](https://developers.cloudflare.com/d1/reference/migrations/)
before uploading the Worker. It skips migrations already recorded by name.
Use a fresh database for installation. Wrangler does not check whether a
legacy schema matches the current baseline. Before pushing new migrations
to the production branch, [verify the target and back it up](#existing-databases).
Local builds and tests never run remote migrations.

### Deploy or update

For manual deployment outside Workers Builds, follow these steps.

1. Use Node.js 24.2 or newer. Run `npm ci` and `npx wrangler login` if needed.
   For a new installation, copy `wrangler.jsonc` to `wrangler.personal.jsonc`
   once. Keep this gitignored file private and backed up. It is a complete
   config. Wrangler does not merge it with the template. Set `vars.STUDY_ORIGIN`
   to the exact HTTPS origin without a trailing slash, for example
   `https://cloudrays.<subdomain>.workers.dev`. Verify the account, Worker
   name and D1 ID. For a fresh database run `npx wrangler d1 create cloudrays-review`,
   set `database_id` in the personal config, and initialize only the empty
   database with `npx wrangler d1 migrations apply STUDY_DB --config wrangler.personal.jsonc --remote`.
   For an [existing database](#existing-databases), follow the backup procedure first.
2. Before enabling the route, set up [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)
   for the entire production hostname as a self-hosted application. Select
   only one-time PIN login. Set a 30-day application session and a single
   Allow policy for the exact owner email. Check that a different address
   is denied. Leave other Workers and account-wide session settings alone.
3. For first deployment, prepare a private JSON file outside the repository with three string
   values. Use `ACCESS_TEAM` for the team slug before `.cloudflareaccess.com`,
   `ACCESS_AUD` for this application's audience tag and `OWNER_EMAIL` for
   the exact allowed address. The Worker checks the signed token against
   these settings before serving assets or calling D1.
4. Run `npm ci`, `npm run check`, `make test` and `make build`. The build
   compiles the Svelte pages and dry-runs the template. Dry-run your instance with
   `npx wrangler deploy --config wrangler.personal.jsonc --dry-run`. After checking
   Access, run `npx wrangler deploy --config wrangler.personal.jsonc --secrets-file /path/to/private.json`.
   On updates with existing secrets, omit `--secrets-file /path/to/private.json`.
   Keep version URLs disabled and do not connect branch previews or custom domains.
5. Check signed-out requests to the page, JavaScript and both API routes.
   Expect an Access challenge or denial. Check sign-in, scope and reveal
   without rating a live card. If protection fails, disable the Worker's
   production route immediately. Always disable the route before removing
   Access. Offline draft preview remains available.

### Daily reminder email

The default deployment has no email binding or schedule. To opt in,
enable Cloudflare Email Sending for a domain you control and verify
`OWNER_EMAIL` as a destination. The Worker uses the same address for sign-in
and delivery.

1. Add an encrypted Worker secret called `REMINDER_SENDER` with the sender
   address on your enabled domain. Use Settings → Variables and Secrets, or
   run `npx wrangler secret put REMINDER_SENDER --config wrangler.personal.jsonc`
   for a manual install. When upgrading, stage this secret with the old
   sender address before removing `vars.REMINDER_FROM` from your config.
2. Edit your deployment config in your own repository (`wrangler.jsonc` for
   Workers Builds, `wrangler.personal.jsonc` for manual deployments).
   Add `REMINDER_SENDER` to `secrets.required`, add the top-level binding
   `"send_email": [{ "name": "EMAIL" }]` and set `triggers.crons` to
   `["30 13,19 * * *"]` for 13:30 and 19:30 GMT daily.
3. Redeploy and check the sender is a secret and the old plaintext variable
   is gone. To stop reminders, set the schedule to `[]` and redeploy.

Each trigger reads the active due count at the scheduled time. If positive,
the owner receives the count and protected review link. Repeated triggers
can send duplicate reminders. No delivery history is stored.

For example, with the sending domain, zone ID and owner address set locally, run

```sh
npx wrangler email sending enable "$SENDING_DOMAIN" --zone-id "$ZONE_ID"
npx wrangler email routing addresses create "$OWNER_EMAIL"
```

To check the sending domain and destination without changing them, run
`npx wrangler email sending list` and `npx wrangler email routing addresses list`.
The domain should be enabled and the owner address should show a verification date.

## Review published cards on the website

Start on All cards or select a repository, folder or note. Arrows only expand
and collapse branches. Recall privately, then click **Show answer** or press
Space on the prompt. Click **Again**, **Hard**, **Good** or **Easy**, or press
1, 2, 3 or 4 respectively. Only rating writes to D1.

The queue refreshes on selection and after a rating. If another tab or
publication changed the card, the app explains the conflict and refreshes.
If the save could not be confirmed, use **Reload** to check the queue rather
than submitting again. Reload only reads, including when the rating succeeded
but the next prompt failed to load.

## Install the portable skill

Use Git and Node 24.2 or newer with native TypeScript support. From Cloudrays,
check the `STUDY_DB` target before building. The skill uses
`wrangler.personal.jsonc` when present and falls back to `wrangler.jsonc`.
The unconfigured template supports offline validation and preview only.
After changing the target, reinstall to refresh the bundled sync configuration.

```sh
npm ci
npm run install:skill
```

The installer builds into `~/.agents/skills/flashcards` and installs the pinned
Wrangler there. It recommends a `flashcards` shortcut in npm’s global bin
directory and asks before creating it. Press Enter to skip. Noninteractive
installs skip the shortcut. Existing commands are preserved.

For sync, sign in directly with the bundled Wrangler if needed.

```sh
"$HOME/.agents/skills/flashcards/node_modules/.bin/wrangler" login
```

Without the shortcut, replace `flashcards` in the examples below with the
executable path. For example, run this from your notes checkout.

```sh
"$HOME/.agents/skills/flashcards/scripts/flashcards.mjs" preview
```

Use `npm run build:skill` for a local build in `dist/flashcards` without installing.

The build copies the instructions, [format](card-format.md), CLI, Markdown parser,
publication code and offline preview assets. Only sync needs Wrangler. `scripts/wrangler.json` contains only the remote D1
binding, name and compatibility date. No credentials are bundled. Keep the
skill outside any notes checkout. Rebuild after implementation or target changes.

## Inspect local cards before committing

Run either command anywhere inside a Git worktree with Node 24.2 or newer.
Both use the worktree root reported by `git rev-parse --show-toplevel`.
Outside a worktree or when Git is unavailable, both use the current directory.
Mirror arguments such as `sr/Topic.md` are relative to that root.
Neither command needs a Git
remote, npm install in the skill, a login or an internet connection.

```sh
flashcards validate
flashcards preview
```

Preview opens a loopback page with uncommitted cards, including untracked
mirrors. Choose a folder or note, use the arrow keys to move between cards
and Space on a prompt to reveal the answer. Reload after edits. Stop with
Ctrl+C. Set `BROWSER=none` to print the URL without opening it. Use a trusted
machine because local processes can access the server.

To limit the display, run `flashcards preview "sr/Options/Bond durations.md"`.
Validation still checks the entire deck. Preview has no ratings or D1 access. To inspect edits before the skill commits, ask it
to pause for preview.

## Author, sync and approve

**Edit to draft. Commit to save. Sync to publish. Push to back up.**
After committing, you can sync and push in either order. Only an approved
sync updates the published deck. See [why sync uses local HEAD](study-architecture.md#why-sync-uses-local-head).

From the root of a notes checkout with a configured GitHub `origin`:

1. Ask the flashcards skill for standalone cards or cards based on a note.
   It checks conventions, prefers `sr/<note-path>.md` for a matching note,
   runs the command below and commits only its own validated card files.
   It stops on overlapping edits or validation errors. To check the working tree yourself, run:

   ```sh
   flashcards validate
   ```

2. Commit the changes you want included, then run

   ```sh
   flashcards sync
   ```

   Sync reads local `HEAD` on any branch or detached commit. It uses the
   configured GitHub origin for identity without fetching or pushing.
   Source links still target GitHub `main`, so unpushed notes may be missing
   or out of date there. Sync requires network access to D1.

3. Review the database, repository, local revision, previous publication
   and each changed slug. The warning counts staged, unstaged and untracked
   changes across the checkout once per Git status entry. A clean checkout
   shows no warning. Syncing an older commit can roll back newer content.
   Missing slugs suspend cards, including every active card in that repository
   if the committed deck is empty.

4. At `Apply these changes? [y/N]`, type `y` or `yes` to publish. Enter cancels.
   No changes means no prompt. Noninteractive runs only show the diff.
   If HEAD, repository identity or publication generation changes, run sync again
   and review the new diff.

   Apply supports up to 49 material changes plus the revision in one batch.
   It rejects larger publications without writing. Never split a reviewed
   snapshot into partial imports. If a network failure leaves the outcome
   unclear, check the published revision with `flashcards sync` before doing anything else.

## Existing databases

The current `0001_study.sql` initializes an empty database. Older installations
can have the same migration name with a different schema. Check
`PRAGMA table_info(cards)` for a required `path` and nullable `source`.
Never apply an older checkout’s `0002_mirrors.sql`. It deletes cards and reviews.

To replace the previous URL-only schema, follow the backup procedure below.
Create a fresh D1 database, apply the current baseline there and import only
the converted cards, reviews and publications. Strip each old URL fragment,
then remove the repository’s GitHub `blob/main/` prefix and percent-decode
once to obtain `path`. Keep the fragment-free URL as `source`. Preserve IDs,
versions, schedules and publication generations. Compare all rows with the
converted backup and recheck the original for new writes before switching
the hosted D1 binding and rebuilding the installed skill. Keep the original database available for rollback.

Before applying migrations, verify the target and back up the database.

1. Pause reviews and all publishers. Record the database ID. Export to a new private location outside
   Git. Record the counts from the live database while writes are paused.

   ```sh
   umask 077
   backup=$(mktemp -d)
   counts='SELECT (SELECT count(*) FROM cards), (SELECT count(*) FROM reviews);'
   npx wrangler d1 execute STUDY_DB --config wrangler.personal.jsonc --remote --command "$counts"
   npx wrangler d1 export STUDY_DB --config wrangler.personal.jsonc --remote --output "$backup/before.sql"
   sqlite3 -bail "$backup/verify.db" < "$backup/before.sql"
   sqlite3 "$backup/verify.db" "PRAGMA integrity_check; $counts"
   ```

   Stop unless integrity is `ok` and counts match. Keep the verified export
   in secure durable storage, not only in the temporary directory.
2. Check pending migrations with `npx wrangler d1 migrations list STUDY_DB --config wrangler.personal.jsonc --remote`.
   Apply the reviewed changes with `npx wrangler d1 migrations apply STUDY_DB --config wrangler.personal.jsonc --remote`.
   Deploy the updated review app and rebuild installed skills with
   `npm run install:skill`. Check the queue before resuming normal use.
3. For rollback, pause writes again and export the current database separately
   to preserve post-migration reviews for reconciliation. Restore `before.sql`
   into an **empty** replacement D1 database with `wrangler d1 execute
   <replacement-name> --remote --file <backup-path>`. Verify counts and schema,
   then use the matching pre-migration software with the replacement database.
   Never overlay the export on a live database. Retain both backups until reconciliation.

`node --test test/publish.test.mjs` exercises local D1 publication
and review continuity. To probe real Wrangler batch semantics, create a fresh
`cloudrays-study-test-<digits>` database, run `node /absolute/path/to/scripts/probe-study.mjs <name> <uuid>`
from outside Cloudrays and delete only that disposable database afterward.
