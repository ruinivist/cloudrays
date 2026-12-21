# Publish and review Markdown cards

Git owns the words. D1 owns the schedule. Discord reviews published cards;
its note index is independent. The [architecture guide](study-architecture.md)
shows where changes belong.

## Review in a local browser

**Ratings change the live Discord schedule.** Check that `wrangler.study.jsonc`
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
skill="$HOME/.agents/skills/flashcards"
npm run build:skill -- "$skill"
npm install --prefix "$skill"
"$skill/node_modules/.bin/wrangler" login
```

The build copies the authoring instructions, [format](card-format.md), two
commands and shared study modules. It writes a private npm manifest pinning
Wrangler and a `scripts/wrangler.json` with just the remote D1 binding, name
and compatibility date. No login data is bundled. Keep this directory outside
any notes checkout. Rebuild after changes to the implementation or target.
Validation needs neither npm install nor login once the files are copied.

## Author, preview and approve

From the root of a notes checkout with a GitHub `origin` and `main`:

1. Ask the flashcards skill to create or revise cards for one note. It checks
   conventions, edits `sr/<note-path>.md`, runs the command below and commits
   only its own validated mirrors. It stops on overlapping edits or validation
   errors. To check the working tree yourself, run:

   ```sh
   node "$skill/scripts/validate.mjs"
   ```

2. Inspect the commit. When ready to push your local `main`, run these as
   separate steps. A push alone never updates D1.

   ```sh
   git push origin main
   node "$skill/scripts/sync.mjs" diff
   ```

3. Review the database ID, repository, pushed SHA, prior publication,
   generation and every changed slug. Local-only edits are excluded. A missing
   slug suspends the card; an empty deck suspends all active cards in that repo.
   Stop if this is unexpected. No Discord registration is required. The preview
   saves only a digest in `~/.cloudrays/previews/`. The agent must ask the owner
   for approval, not infer it from the presence of a receipt.
4. Only after explicit approval, use the exact receipt from that preview:

   ```sh
   node "$skill/scripts/sync.mjs" apply "$receipt"
   node "$skill/scripts/sync.mjs" diff
   ```

   Expect the reviewed revision and no card changes unless main moved again.
   Stale, missing or changed receipts require a new preview and approval.
   Apply supports up to 49 material changes plus the revision in one batch.
   It rejects larger publications without writing. Never split a reviewed
   snapshot into partial imports. If a network failure leaves the outcome
   unclear, check the published revision with `diff` before doing anything else.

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
