# Why we retired one-click deployment

We removed the Deploy to Cloudflare button in December 2026. The experiment
made the first deployment easier, but left the owner with more work on every
upgrade. We now use one tracked [Wrangler configuration](../../wrangler.jsonc)
for the Worker and the flashcards skill. Secret values stay in Cloudflare.

## What got in the way

- **Two repositories.** The [button](https://developers.cloudflare.com/workers/platform/deploy-buttons/)
  creates a repository for the person installing the app and customizes
  resource IDs there. Fixes in the original project still need to reach
  that separate copy. The maintainer also needed a way to keep a generic
  template separate from the live D1 binding and reminder settings.
- **Git history.** [Another project using the button](https://hemang-doshi.github.io/ig-comment-dm/docs/updating/)
  reports that the generated repository starts with fresh history. Cloudflare
  describes a clone but does not guarantee shared commit ancestry. We did
  not verify this on a fresh Cloudrays installation. Without a common
  ancestor, adding an upstream remote alone cannot give Git a baseline
  for a [normal merge](https://git-scm.com/docs/git-merge).
- **Updates.** Workers Builds can deploy pushes to an installation's own
  repository. It does not bring in new upstream releases. An upgrade must
  preserve the installation's D1 binding, Access settings and reminders,
  and allow a verified backup before any remote migration.
- **Setup still required.** Owners had to enable Zero Trust, protect the
  entire hostname with an owner-only Access application and supply the
  correct secrets. The button did not configure email delivery.

## Before bringing it back

Test installation and update together. Start from a known release in a
disposable account or isolated Worker and D1 database. Add the original
repository as an upstream remote and use `git merge-base` to check for
shared history. If histories are unrelated, record the exact installed
release and design an upgrade path that can use it as a baseline.

Rehearse a second release that changes both code and configuration. Verify
that the same deck, reviews, owner-only access and reminder schedule survive
the update and that rollback works. Keep card publication separate from
Worker releases.
