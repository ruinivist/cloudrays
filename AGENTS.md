# Cloudrays

Read the relevant [OpenSpec requirements](openspec/specs/) before changing behavior.
Check `openspec list` for active work. Archived changes explain past decisions;
use the current specs for expected behavior.

## Where changes belong

- Keep the canonical browser review UI in `browser/` and HTTP handling in
  `src/study-http.ts`. Keep draft preview loopback-only and offline. Deploy only
  `src/hosted-study.ts` behind owner-only Cloudflare Access with previews off.
- Keep card parsing, publication, selection, FSRS scheduling and study SQL in
  `src/study/`. Only a current rating may advance the schedule and record a
  review. Commit both together. See [study architecture](docs/study-architecture.md)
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
[installation guide](docs/study-setup.md#install-the-portable-skill) for details.

### Author and publish

- In a notes checkout, edit only the corresponding `sr/` mirrors. Preserve
  slugs across edits and moves. Validate the whole deck offline before
  committing. See the [card format](docs/card-format.md).
- Preserve the [publication decision](docs/study-architecture.md#why-sync-uses-local-head).
  Edit to draft, commit to save, sync to publish, push to back up. This lets
  one owner publish or restore any saved revision independently of GitHub.
  Refer to the rationale before proposing a remote or automatic workflow.
- Local `HEAD` supplies card content for sync. D1 owns schedules and review history.
  A push does not publish. Preview the complete snapshot with `flashcards sync`
  and get explicit owner approval for that exact preview before answering yes.
  Missing slugs suspend cards. If the preview expires or changes, repeat
  both steps. See [publication requirements](openspec/specs/markdown-cards/spec.md).

## Verification

- Use Node.js 24.2 or newer and `npm ci`. For code changes, run `npm run check`,
  `make test` and `make build`. The build is a dry run.
- Validate active changes with `openspec validate <change-name> --strict`
  and synced specs with `openspec validate --specs --strict`.
- Keep remote D1 migrations out of local checks. Before a migration, verify the
  target and follow the [backup and cutover instructions](docs/study-setup.md).

## Code layout

- Open implementation, test, and setup files with a review guide: purpose, an ASCII diagram, and the main decisions or failure paths.
- Keep longer explanations in that file header. Explain formats that cannot contain comments in the README.
- Group related lines into logical blocks and leave a blank line between blocks.
- In longer functions, separate setup, checks, main work, and results.
- Label major blocks with short comments so the flow is easy to scan.
- Add a one-line JSDoc comment to every named function and method, including private helpers.
- Keep function and block comments short. Skip comments that repeat the code.
