# Architecture

Cloudrays is a single-owner, browser-only flashcard app. Git holds the authored cards, and Cloudflare D1 holds the published deck, FSRS schedules, and review history.

```mermaid
flowchart LR
    Notes["Notes checkout (sr/*.md)"] -->|"flashcards sync (approved)"| D1[("D1 (STUDY_DB)")]
    Browser["Browser"] -->|"HTTPS + Access"| Worker["Cloudflare Worker"]
    Worker -->|"queue + ratings"| D1
    Notes -.->|"flashcards preview (offline)"| Preview["Loopback preview"]
```

Draft validation and preview never reach D1. There is no sync endpoint on the website, and reviews never flow back into Git.

## Who owns what

| Data                              | Source of truth              | Identity                            |
| --------------------------------- | ---------------------------- | ----------------------------------- |
| Authored cards and source links   | Local Git `HEAD` at sync     | Repository and immutable slug       |
| Published deck                    | Last approved snapshot in D1 | Repository and published commit SHA |
| Due dates, FSRS state and reviews | Shared remote D1             | Stable card ID and version          |
| Selected scope and reveal state   | Browser tab                  | Card ID and version                 |

A commit SHA identifies a snapshot, a slug survives edits and file moves, and a `version` protects a specific card revision against stale ratings.

## Why sync uses local HEAD

For a single owner, publishing from local `HEAD` keeps drafts, saved snapshots, releases, and backups independent:

| Action | Result                                                                   |
| ------ | ------------------------------------------------------------------------ |
| Edit   | Draft. Validate and preview the working tree (including untracked work). |
| Commit | Save. Git records a snapshot you can inspect or return to later.         |
| Sync   | Publish. Diff local `HEAD` against D1 and approve to write.              |
| Push   | Back up. Send commits to GitHub independently of publication.            |

- **Recovery:** To undo a card edit, revert it or check out an older commit, then run and approve a fresh sync. Missing slugs are suspended (not deleted), so restoring a slug keeps its schedule and review history. Git cannot rewind ratings.
- **Trade-off:** An older checkout can overwrite newer published cards. The sync preview lists the target and previous revisions alongside every change; review it carefully when switching machines or branches.

Multi-author and unattended publishing are out of scope — Cloudrays is built strictly as a single-owner app, and that assumption is baked into the design.

## The flashcards skill

The `flashcards` skill is a portable bundle that lets you author, check, preview, and publish cards from any notes repository without cloning Cloudrays there.

- **How it's built:** `npm run build:skill` assembles `dist/flashcards/` with the CLI, the card parser and publisher, the card format guide, the offline preview app, and a D1-only Wrangler config (no Worker secrets).
- **How it's installed:** `npm run install:skill` copies that bundle into `~/.agents/skills/flashcards/`, installs Wrangler inside it, and optionally offers a `flashcards` symlink on your `PATH`. Because it is installed globally, updating Cloudrays requires rerunning `npm run install:skill`.
- **How you use it:** From a notes checkout, ask your agent (or run `flashcards` directly) to:
  - `validate` — check all `sr/*.md` files offline.
  - `preview [sr/path.md]` — open the cards in a local, read-only browser preview that never touches D1.
  - `sync` — diff your committed `HEAD` against D1, review the changes, and approve to publish (requires signing in with the skill's bundled Wrangler once).

## Browser UI

Both the hosted review site and the offline preview live in `browser/` as **Svelte 5** apps sharing `Card.svelte`, `Tree.svelte`, and `render.js` (Markdown + KaTeX):

- **Why Svelte (not vanilla JS or SvelteKit):** Svelte keeps the scope tree and card controls in sync with selection and reveal state without manual DOM updates. The Worker and loopback preview server already handle routing, so SvelteKit isn't needed.
- **Two separate bundles:** [scripts/build-browser.mjs](../scripts/build-browser.mjs) runs Vite separately for each entry point so draft preview navigation never ships in the hosted app:
  - `browser/index.html` → `dist/study/` (served by the Worker via `ASSETS`)
  - `browser/preview.html` → `dist/preview/` (copied into the `flashcards` skill)
- **Bundled code, separate font assets:** JS and CSS are bundled and minified into one file each per page, while Vite's `assetsInlineLimit: 0` keeps external assets (KaTeX fonts) as separate local files instead of base64-inlining them as `data:` URLs. That keeps them allowed under the CSP's `default-src 'self'` policy and avoids pulling unused font formats into the CSS.

`build:skill` and `install:skill` pass `--preview-only` to skip building the hosted bundle.

## Cloudflare constructs

All live infrastructure is declared in [wrangler.jsonc](../wrangler.jsonc). Uppercase names (`ASSETS`, `STUDY_DB`, `EMAIL`) are Worker bindings exposed on `env`.

- **Worker (`src/worker.ts`)** — handles all requests and serves `/api/queue` and `/api/rate`. Preview URLs are disabled so only the production URL is reachable.
- **Static Assets (`ASSETS`)** — serves the built review UI (`dist/study/`) with `run_worker_first: true` so every asset request is authenticated first.
- **Access** — restricts the entire site to the owner via email PIN before requests reach the Worker (the Worker also defensively verifies the signed Access JWT).
- **D1 (`STUDY_DB`)** — SQLite database storing published cards, FSRS schedules, review history, and publication state. Shared by the Worker and the `flashcards` skill (via Wrangler).
- **Cron trigger + SendEmail (`EMAIL`)** — runs at `13:30` and `19:30` GMT daily to email the owner the due-card count and review link when at least one card is due.
