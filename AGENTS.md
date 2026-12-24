# Cloudrays

Read the relevant [OpenSpec requirements](openspec/specs/) before changing behavior.
Check `openspec list` for active work. Archived changes explain past decisions;
use the current specs for expected behavior.

## Where changes belong

- Keep the canonical browser review UI in `browser/` and HTTP handling in
  `src/http.ts`. Keep draft preview loopback-only and offline. Deploy only
  `src/worker.ts` behind owner-only Cloudflare Access with previews off.
- Keep card parsing, publication, selection, FSRS scheduling and study SQL in
  `src/core/`. Only a current rating may advance the schedule and record a
  review. Commit both together. See [architecture](docs/architecture.md)
  and [review requirements](openspec/specs/study-review/spec.md).

## Flashcards

Edit the [canonical skill instructions](skills/flashcards/SKILL.md).
After changing bundled files, run `npm run build:skill` to refresh
`dist/flashcards`. The global installation is separate.

### Install or update the global skill

From the Cloudrays root, verify the `STUDY_DB` target in `wrangler.jsonc`,
then run `npm ci` and `npm run install:skill`. This builds the skill into
`~/.agents/skills/flashcards`. Recommend the optional `flashcards` shortcut
and ask before creating it. Share the executable path printed by the installer.

For sync, sign in if needed with the skill's bundled Wrangler.

```sh
"$HOME/.agents/skills/flashcards/node_modules/.bin/wrangler" login
```

Run flashcard commands from the notes repository root. See the
[README](README.md#author-and-publish) for details.

### Author and publish

- In a notes checkout, edit only the corresponding `sr/` mirrors. Preserve
  slugs across edits and moves. Validate the whole deck offline before
  committing. See the [card format](docs/card-format.md).
- Preserve the [publication decision](docs/architecture.md#why-sync-uses-local-head).
  Edit to draft, commit to save, sync to publish, push to back up. This lets
  one owner publish or restore any saved revision independently of GitHub.
  Refer to the rationale before proposing a remote or automatic workflow.
- Local `HEAD` supplies card content for sync. D1 owns schedules and review history.
  A push does not publish. Preview the complete snapshot with `flashcards sync`
  and get explicit owner approval for that exact preview before answering yes.
  Missing slugs suspend cards. If the preview expires or changes, repeat
  both steps. See [publication requirements](openspec/specs/markdown-cards/spec.md).

## Verification

- Use Node.js 26 or newer and `npm ci`. For code changes, run `npm run check`,
  `make test` and `make build`. The build is a dry run.
- Validate active changes with `openspec validate <change-name> --strict`
  and synced specs with `openspec validate --specs --strict`.
- Keep remote D1 migrations out of local checks. Before a remote migration,
  verify the target, pause writes, export and verify a backup (`PRAGMA integrity_check`
  and row counts), and only ever restore a backup into an empty replacement database.

## Code preferences

### Naming

- Avoid vague or misleading names (`scan`, `question`, `validateDeck`). Name functions for what they actually do and return, especially when they transform or return data rather than just checking it.
- Prefer explicit over terse (`maskCodeLines`, `extractHintsAndExplanation`, `parseQa`, `parseCloze`, `parseDeck`). Longer names are free; cryptic ones cost reading time.
- Keep sibling functions symmetrical (`parseQa` / `parseCloze`).

### Comments and documentation

- Keep both the _why_ and the _what_: state the author's intent and rationale alongside what the function actually takes, returns, who calls it, and its key edge cases. Don't squeeze both into a vague one-liner when a few plain lines make it obvious.
- Lead with the "why" and the big picture: what the file or function is for in the whole app, who calls it, and why a non-obvious approach exists (for example, custom parsing instead of `markdown-it`).
- Give private helpers real context—contracts, edge cases, and why they're needed—rather than forcing readers to infer them from the body.

### Design and repo hygiene

- One consistent mechanism over special cases: prefer a single shared pattern (for example, `<details><summary>` for both `Hint` and `Explanation`, across both Q&A and cloze) over ad-hoc special cases (like `<!-- explanation -->`).
- Right-sized tests: cover the main valid flows without bloated or overly enthusiastic negative test suites.
