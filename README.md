# Cloudrays

Review Markdown flashcards in the browser. Git holds the authored cards. Cloudflare D1 holds the published deck, FSRS schedules and review history.

## Deploy your own

1. Enable Zero Trust Free and find your Workers subdomain.
2. [Protect the full Worker hostname with Access](docs/study-setup.md#deploy-from-the-browser)
   using only your email and a one-time PIN.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ruinivist/cloudrays)

Keep the protected Worker name and choose a new D1 database. Enter four secrets.
Use `ACCESS_TEAM`, `ACCESS_AUD` and `OWNER_EMAIL` for Access. Set `STUDY_ORIGIN` to
`https://` followed by the exact hostname from Access, without a trailing
slash. Verify the match before clicking **Deploy**. The first sign-in shows an
empty deck. [Publish your first cards](docs/study-setup.md#install-the-portable-skill)
from your notes checkout. [Email reminders](docs/study-setup.md#daily-reminder-email)
are optional.

## Study

Open your [Access-protected website](docs/study-setup.md#hosted-review) and sign in
with the owner's email PIN. Press Space to reveal an answer and 1–4 to rate it.
Only the hosted website records ratings. To inspect drafts on your machine,
run `flashcards preview` in your notes checkout. Preview works offline and
never changes the schedule.

## Author and publish

[Install the flashcards skill](docs/study-setup.md) to validate and preview [card mirrors](docs/card-format.md) offline. Commit to save, review and approve the `flashcards sync` diff to publish, and push to back up. The [architecture guide](docs/study-architecture.md) explains publication and review.

## Development

Use Node.js 24.2 or newer. The tracked `wrangler.jsonc` is the hosted template.
For manual deployments, keep your settings in a gitignored `wrangler.personal.jsonc`.
See [setup](docs/study-setup.md#deploy-or-update) before deploying or syncing.

```sh
npm ci
npm run check
make test
make build
```

Vite builds the Svelte pages in `browser/` into `dist/study/` for the hosted Worker and `dist/preview/` for offline drafts. Run `npm run build:browser` to rebuild just the pages. Tests and dry runs build both pages. Skill builds and installs build only the preview.

Tests use isolated databases. The build dry-runs the hosted template. Run `npm run build:skill` to produce the portable skill. Draft preview listens only on loopback.

Review scripts and direct dependencies in `package.json`. npm generates `package-lock.json` to pin the dependency tree and integrity hashes for `npm ci`.
