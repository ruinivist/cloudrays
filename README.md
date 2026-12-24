# Cloudrays

Review Markdown flashcards in the browser. Git holds the authored cards. Cloudflare D1 holds the published deck, FSRS schedules and review history.

## Study

Open your [Access-protected website](docs/study-setup.md#hosted-review) and sign in
with the owner's email PIN. Press Space to reveal an answer and 1–4 to rate it.
Only the hosted website records ratings. To inspect drafts on your machine,
run `flashcards preview` in your notes checkout. Preview works offline and
never changes the schedule.

## Author and publish

[Install the flashcards skill](docs/study-setup.md) to validate and preview [card mirrors](docs/card-format.md) offline. Commit to save, review and approve the `flashcards sync` diff to publish, and push to back up. The [architecture guide](docs/study-architecture.md) explains publication and review.

## Development

Use Node.js 24.2 or newer. The Worker and flashcards skill share the
production D1 target in [wrangler.jsonc](wrangler.jsonc). For a separate
installation, [configure your own database](docs/study-setup.md#deploy-or-update)
before deploying or installing the skill. Secret values stay in Cloudflare.

```sh
npm ci
npm run check
make test
make build
```

`npm ci` installs a pre-commit hook. Husky runs lint-staged to format staged
files with Prettier and keep unstaged edits out of the commit. Run `make fmt`
to format the whole project. Prettier skips Git-ignored files, the npm
lockfile and archived OpenSpec changes.

Vite builds the Svelte pages in `browser/` into `dist/study/` for the hosted Worker and `dist/preview/` for offline drafts. Run `npm run build:browser` to rebuild just the pages. Tests and dry runs build both pages. Skill builds and installs build only the preview.

Tests use isolated databases. The build dry-runs the Worker deployment. Run `npm run build:skill` to produce the portable skill. Draft preview listens only on loopback.

Review scripts and direct dependencies in `package.json`. npm generates `package-lock.json` to pin the dependency tree and integrity hashes for `npm ci`.
