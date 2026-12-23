# Cloudrays

Review Markdown flashcards in the browser. Git holds the authored cards. Cloudflare D1 holds the published deck, FSRS schedules and review history.

## Study

Open [Cloudrays](https://cloudrays.ruinivist.workers.dev/) after [setting up Access](docs/study-setup.md#hosted-review). Sign in with the owner email and PIN. Hosted and local ratings update the same live schedule.

### Run locally

Use Node.js 24.2 or newer and an account with access to the database in `wrangler.study.jsonc`.

```sh
npm ci
npx wrangler login
npm run study
```

Open **http://127.0.0.1:8787/**. Press Space to reveal the answer and 1–4 to rate it. Ratings update the live schedule. Stop the local Worker with Ctrl+C.

For a new account, run `npx wrangler d1 create cloudrays-study`, set the returned database ID in `wrangler.study.jsonc` and initialize the **empty** database with `npx wrangler d1 migrations apply STUDY_DB --config wrangler.study.jsonc --remote`. For existing databases, read the [backup and cutover instructions](docs/study-setup.md#existing-installation-destructive-cutover) first.

## Author and publish

[Install the flashcards skill](docs/study-setup.md) to validate and preview [card mirrors](docs/card-format.md) offline. Commit to save, review and approve the `flashcards sync` diff to publish, and push to back up. The [architecture guide](docs/study-architecture.md) explains publication and review.

## Development

```sh
npm run check
make test
make build
```

Vite builds the Svelte pages in `browser/` into `dist/study/` for both Workers and `dist/preview/` for offline drafts. Run `npm run build:browser` to rebuild just the pages. The study, test, build and skill commands run this step automatically.

Tests use isolated databases. The build dry-runs both Worker bundles. Run `npm run build:skill` to produce the portable skill. Keep the local service on loopback.

Review scripts and direct dependencies in `package.json`. npm generates `package-lock.json` to pin the dependency tree and integrity hashes for `npm ci`.
