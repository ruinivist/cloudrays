# Publish and review Markdown cards

Git owns the words. D1 owns the schedule. The [architecture guide](study-architecture.md)
shows where changes belong.

## Hosted review

Open the production URL configured in `STUDY_ORIGIN` from a phone or desktop.
Sign in with the owner's email PIN. If a session expires, choose **Reload**
to sign in again and read the queue. The browser never repeats a rating
automatically. Only the hosted website records ratings.

### Deploy or update

The tracked [wrangler.jsonc](../wrangler.jsonc) describes the live Worker.
It contains the database ID, schedule and secret names. The secret values
stay in Cloudflare. See [why we retired one-click deployment](archive/one-click-deployment.md).

For an existing installation, use Node.js 24.2 or newer and run
`npm ci` and `npx wrangler login` if needed. Verify the account, Worker name
and D1 ID before deploying. When moving to a new machine, cloning this
repository restores the configuration. Existing Worker secrets stay in place.

```sh
npm run check
make test
make build
npx wrangler deploy
```

The build compiles the browser pages and dry-runs deployment. Only the last
command deploys. Handle [database migrations](#existing-databases) separately.

#### First deployment in another account

1. In your checkout, set the Worker name and replace the production D1
   target in `wrangler.jsonc` before installing the skill or deploying.
   Create a database with `npx wrangler d1 create cloudrays-review` and set
   `database_name` and `database_id` on `STUDY_DB` to match. Verify the new
   target, then initialize only that empty database with
   `npx wrangler d1 migrations apply STUDY_DB --remote`.
2. Enable Zero Trust. Protect the entire Worker hostname with a self-hosted
   [Access application](https://developers.cloudflare.com/workers/configuration/cloudflare-access/).
   Select only one-time PIN login, a 30-day session and one Allow policy
   for the exact owner email. Keep preview URLs disabled and leave branch
   previews and custom domains off.
3. Configure [email delivery](#daily-reminder-email). Prepare a private JSON
   file outside the repository with these five string values.

   | Worker secret     | Value                                                      |
   | ----------------- | ---------------------------------------------------------- |
   | `ACCESS_TEAM`     | Team slug before `.cloudflareaccess.com`                   |
   | `ACCESS_AUD`      | Access application's audience tag                          |
   | `OWNER_EMAIL`     | Exact allowed email and verified reminder recipient        |
   | `STUDY_ORIGIN`    | HTTPS origin protected by Access, without a trailing slash |
   | `REMINDER_SENDER` | Sender address on the enabled email domain                 |

4. Run the checks and build above. For the first upload, replace the final
   command with `npx wrangler deploy --secrets-file /path/to/private.json`.

#### Verify after deployment

Check signed-out requests to the page, JavaScript and both API routes.
Expect an Access challenge or denial. Check that a different address is
denied. Verify sign-in, scope and reveal without rating a live card.
If protection fails, disable the production route immediately. Always
disable the route before removing Access.

### Daily reminder email

The `EMAIL` binding sends reminders from `REMINDER_SENDER` to `OWNER_EMAIL`.
The cron schedule `30 13,19 * * *` runs at 13:30 and 19:30 GMT daily.
To pause reminders, set `triggers.crons` to `[]` and redeploy.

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
check the `STUDY_DB` target in `wrangler.jsonc` before building.
The skill copies the D1 binding without Worker secrets or email settings.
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
   npx wrangler d1 execute STUDY_DB --remote --command "$counts"
   npx wrangler d1 export STUDY_DB --remote --output "$backup/before.sql"
   sqlite3 -bail "$backup/verify.db" < "$backup/before.sql"
   sqlite3 "$backup/verify.db" "PRAGMA integrity_check; $counts"
   ```

   Stop unless integrity is `ok` and counts match. Keep the verified export
   in secure durable storage, not only in the temporary directory.

2. Check pending migrations with `npx wrangler d1 migrations list STUDY_DB --remote`.
   Apply the reviewed changes with `npx wrangler d1 migrations apply STUDY_DB --remote`.
   Deploy the updated review app and rebuild installed skills with
   `npm run install:skill`. Check the queue before resuming normal use.
3. For rollback, pause writes again and export the current database separately
   to preserve post-migration reviews for reconciliation. Restore `before.sql`
   into an **empty** replacement D1 database with `wrangler d1 execute
<replacement-name> --remote --file <backup-path>`. Verify counts and schema,
   then use the matching pre-migration software with the replacement database.
   Never overlay the export on a live database. Retain both backups until reconciliation.

`node --test test/publish.test.mjs` exercises local D1 publication
and review continuity.
