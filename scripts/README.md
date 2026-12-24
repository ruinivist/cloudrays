# Scripts

Two groups of scripts: **build/install** scripts run in this repo, and **CLI** scripts ship inside the portable `flashcards` skill and run in a notes checkout.

```mermaid
flowchart TB
    subgraph Build["Build & install (Cloudrays repo)"]
        BuildBrowser["build-browser.mjs"] -->|"dist/study, dist/preview"| BuildSkill["build-skill.mjs"]
        Install["install-skill.mjs"] --> BuildSkill
        BuildSkill -->|"dist/flashcards or ~/.agents/skills/flashcards"| Skill["flashcards CLI"]
    end

    subgraph CLI["CLI (notes repo)"]
        Entry["flashcards.mjs"] --> Validate["validate.mjs (offline)"]
        Entry --> Preview["preview.mjs (loopback HTTP)"]
        Entry --> Sync["sync.mjs (local HEAD -> D1)"]
        Preview --> Validate
        Sync --> Validate
    end

    Skill -.-> Entry
```

## Build & install

`package.json` runs `build-browser.mjs` via `pre*` hooks before `build`, `test`, `build:skill` (`--preview-only`), and `install:skill` (`--preview-only`) so `dist/preview/` is built once rather than inside `build-skill.mjs` (which tests call multiple times).

- **[build-browser.mjs](build-browser.mjs)** — Runs Vite + Svelte to build `browser/index.html` into `dist/study/` (for the hosted Worker) and `browser/preview.html` into `dist/preview/` (for offline draft preview). Pass `--preview-only` to skip `dist/study/`.
- **[build-skill.mjs](build-skill.mjs)** — Assembles the standalone `flashcards` skill directory (default `dist/flashcards/`), copying the CLI scripts, `src/core/markdown.ts`, `src/core/publish.ts`, `docs/card-format.md`, `dist/preview/`, and a D1-only `scripts/wrangler.json`. Also deletes legacy local-review files when upgrading older installs.
- **[install-skill.mjs](install-skill.mjs)** — Runs `build-skill.mjs` into `~/.agents/skills/flashcards`, installs its `wrangler` dependency there, and optionally offers to create a `flashcards` symlink on `PATH` (only with interactive approval, never overwriting existing commands).

## CLI (bundled into the skill)

- **[flashcards.mjs](flashcards.mjs)** — Command entrypoint dispatching `validate`, `preview [sr/path.md]`, and `sync`. Only `sync` loads `sync.mjs` / Wrangler.
- **[validate.mjs](validate.mjs)** — Discovers the Git worktree root, reads `sr/*.md` files strictly as UTF-8 without following symlinks, and passes them to `parseDeck` in `src/core/markdown.ts`. Exits nonzero on any error. Also exports shared helpers (`enterNotesRoot`, `decode`, `checked`, `localCards`) used by `preview.mjs` and `sync.mjs`.
- **[preview.mjs](preview.mjs)** — Serves `dist/preview/` on `127.0.0.1` (random port) and exposes `/cards` (requiring `X-Preview: 1`) so edits revalidate on every reload. Offline, read-only, no D1 or ratings.
- **[sync.mjs](sync.mjs)** — Reads the committed Git `HEAD` tree (never the working tree), parses `sr/*.md`, calls `planPublication` against remote D1 via Wrangler, prints the diff and any uncommitted-change warning, asks for interactive approval, rechecks `HEAD` and `origin`, and calls `applyPublication`.
