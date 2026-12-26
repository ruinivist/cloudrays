# Proposal

## Why

While reviewing a card, the owner often wants to jot down a short personal mnemonic, counterexample, or mistake to remember next time without editing the Git-authored card mirror and running a full sync. Today there is nowhere in the hosted review UI to keep personal per-card study notes.

## What Changes

- Add a single, owner-written Markdown note per published card stored in a nullable `cards.note` column in D1 (separate from Git-authored card content and untouched by `flashcards sync`).
- Add a hosted-only `POST /api/note` endpoint protected by the same Access, `Origin`, `Host`, `X-Study: 1`, and JSON checks as `/api/queue` and `/api/rate`, requiring a nonblank string `id` and explicitly present `note` (`string | null`, max `10_000` UTF-16 code units before trimming), normalizing empty/whitespace-only text to `null`, returning `400` on invalid/oversized payloads and `409` on missing/suspended cards.
- Return the card's saved `note` (`string | null`) from `/api/queue` alongside the rest of the card fields.
- Keep note updates independent of FSRS scheduling: saving a note MUST NOT bump `cards.version`, advance `due`/`fsrs`, or insert a `reviews` row, and suspended cards reject note updates.
- Add a right-side `Note` panel in the hosted study UI whenever an active card is displayed (unmounted when `card === null`, no collapse rail) that renders the note via the existing `markdown()` helper in `browser/render.js` with zero new dependencies:
  - Header shows `Note` (with an `aria-hidden="true"` `*` indicator and accessible `"unsaved changes"` label when dirty) and a right-aligned `Save` button whose label stays `Save` while in flight.
  - `Save` is disabled when clean (`cursor: default`) or in flight (`cursor: wait`), enabled when dirty or after an error, and carries a shortcut tooltip (`Save (Ctrl+S)` / `Save (⌘S)`).
  - Clicking the rendered note body (excluding links and non-collapsed text selections) or pressing `Enter` on the focused body opens a `<textarea>` focused at the end; `Escape` or moving focus outside the note panel exits back to rendered view (displaying the current `draft` even if a save failed); clicking `Save` or pressing `Ctrl/Cmd+S` (ignoring `isComposing`/`repeat`) saves without leaving edit mode.
  - No typing debounce timer (avoids button flicker). Dirty edits flush on `focusout` leaving the note panel, `Escape`, `rate()`, scope switch (`load()`), and `pagehide` / `visibilitychange` (best-effort `fetch` with `keepalive: true` when serialized UTF-8 payload fits under 64 KiB, preserving `X-Study: 1`).
  - Flushes triggered by `rate()` or scope switch (`load()`) are fire-and-forget so note writes never block rating or navigation; if a previous card's note save fails, surface the notice in the existing `#status` line without clobbering the active card's draft or auto-reloading the page.
  - Guard global `1`–`4` rating shortcuts in `Study.svelte` so typing digits inside form inputs/`<textarea>` never rates the card.
  - Serialize/coalesce writes per card and guard updates by component generation + `submitted` draft so slow responses never overwrite newer edits on the same card or another card.
- Scope the 3-column grid to hosted study (`body:has(> aside)`) so offline draft preview stays 2-column and untouched: three columns (`nav | main | aside`) at `>= 64rem`, `nav` left with `aside` tucked below `main` at `> 42rem && < 64rem`, and stacked layout at `<= 42rem` preserving `30dvh` nav height.
- Keep offline draft preview (`preview.html`) unchanged (no note panel, no `/api/note`).

**Out of scope for v1:** inline Obsidian-style live preview, exact source-offset cursor mapping, note history/versioning, Markdown toolbar, cross-card note search, Git export/sync, and collapsible rail.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-study`: Add the per-card Markdown note panel (mounted only when an active card is displayed) with click-to-edit behavior, header `Note*` + stable `Save` button, shortcut handling, fire-and-forget transition flushes with `#status` error reporting, and scoped responsive 3-column layout.
- `study-review`: Add hosted `/api/note` persistence in nullable `cards.note`, decoupled from `cards.version` and FSRS scheduling, with strict payload validation (`10_000` UTF-16 code units pre-trim) and whitespace-to-`NULL` deletion semantics.

## Impact

- **Database:** new migration `migrations/0002_card_note.sql` (`ALTER TABLE cards ADD COLUMN note TEXT;`) and schema doc update in `migrations/README.md`. Remote D1 migration is a manual operational step (not run automatically by local checks).
- **Backend:** `src/core/queue.ts` (`DueCardRow` + `SELECT note`), `src/core/review.ts` (`saveCardNote`), `src/http.ts` (`POST /api/note` route, validation, header comment).
- **Frontend:** `browser/Study.svelte` (extend `post()` with optional `keepalive`, mount `{#key card.id}<Note>`, guard `grade()`, `#status` previous-note failure notice, lifecycle flush), new `browser/Note.svelte`, `browser/study.css` (`body:has(> aside)` grid-area breakpoints, `.sr-only`, `Save` disabled cursor, note styling). Reuses `browser/render.js` (`markdown`). No new npm dependencies.
- **Tests:** `test/study-http.test.mjs`, `test/queue.test.mjs`, `test/publish.test.mjs`, `test/browser-study.test.mjs`, plus real-browser layout/focus verification.
- **Docs:** update `docs/architecture.md` ownership table, Mermaid diagram, and Worker description.
