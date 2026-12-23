# Publish and review Markdown cards

Git owns the words. D1 owns the schedule. Discord reviews published cards;
its note index is independent. The [architecture guide](study-architecture.md)
shows where changes belong.

## Review in a local browser

**Ratings change the live Discord schedule.** With the installed skill, run
`flashcards study` from any directory. For offline drafts use `flashcards preview`.

To run from source, check that `wrangler.study.jsonc`
targets the same `cloudrays-study` database as `wrangler.jsonc`. From Cloudrays
with Node 24.2 or newer and a Cloudflare account with D1 access, run:

```sh
npm ci
npx wrangler login
npm run study
```

Open **http://127.0.0.1:8787/**, not `localhost`. Wrangler authenticates the
Worker's remote binding. No notes checkout, browser token or deployment is
needed. Markdown, math and fonts are served locally. Use a trusted machine:
local processes can access the service. Stop it with Ctrl+C when done.

Start on All cards or select a repository, folder or note. Arrows only expand
and collapse branches. Recall privately, then click **Show answer** or press
Space on the prompt. Click **Again**, **Hard**, **Good** or **Easy**, or press
1, 2, 3 or 4 respectively. Only rating writes to D1.

The queue refreshes on selection and after a rating. If another client or
publication changed the card, the app explains the conflict and refreshes.
If the save could not be confirmed, use **Reload** to check the queue rather
than submitting again. Reload only reads, including when the rating succeeded
but the next prompt failed to load.

## Install the portable skill

Use Git and Node 24.2 or newer with native TypeScript support. From Cloudrays,
check the `STUDY_DB` target in `wrangler.jsonc`, then run:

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

The build copies the instructions, [format](card-format.md), CLI, shared study
modules and offline browser assets. The generated private npm manifest pins
Wrangler for sync and study, plus ts-fsrs for scheduling. `scripts/wrangler.json` contains only the remote D1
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

1. Ask the flashcards skill to create or revise cards for one note. It checks
   conventions, edits `sr/<note-path>.md`, runs the command below and commits
   only its own validated mirrors. It stops on overlapping edits or validation
   errors. To check the working tree yourself, run:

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
   and review the new diff. No Discord registration is required.

   Apply supports up to 49 material changes plus the revision in one batch.
   It rejects larger publications without writing. Never split a reviewed
   snapshot into partial imports. If a network failure leaves the outcome
   unclear, check the published revision with `flashcards sync` before doing anything else.

## Existing installation: destructive cutover

**Migration 0002 deletes all legacy Discord cards and their linked reviews.**
Do not run it until a verified backup exists. It is a one-time migration, not
part of sync. Keep the same `cloudrays-study` database ID.

1. Pause enrollment, reviews and all publishers. Record the previous Worker
   version and `STUDY` configuration. Export to a new private location outside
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
2. Run `npx wrangler d1 migrations apply STUDY_DB --remote` from Cloudrays.
   Deploy the matching Worker with `make deploy`. Run `/repo sync` on each
   registered repo even if `main` has not changed. Check that ordinary notes
   remain searchable and root `sr/` files cannot be read or searched.
3. Preview, approve and publish as above. Check `/status`, `/study`, and one
   confirmed rating before resuming normal use. A second rating of the same
   version must fail. Missing cards must not count towards reminders.
4. For rollback, pause writes again and export the current database separately
   to preserve post-cutover reviews for reconciliation. Restore `before.sql`
   into an **empty** replacement D1 database with `wrangler d1 execute
   <replacement-name> --remote --file <backup-path>`. Verify counts and schema,
   point the prior Worker's `STUDY` binding at that restored database and
   deploy the prior Worker. Do not overlay the export on a live database or
   resume the new publisher. Retain both backups until reconciliation is done.

For a safe rehearsal, `node --test test/migration.test.mjs test/repositories.test.mjs`
checks populated SQLite backup, cleanup, restoration and unchanged-revision
index refresh. `node --test test/publish.test.mjs` exercises local D1 publication
and review continuity. To probe real Wrangler batch semantics, create a fresh
`cloudrays-study-test-<digits>` database, run `node /absolute/path/to/scripts/probe-study.mjs <name> <uuid>`
from outside Cloudrays and delete only that disposable database afterward.
