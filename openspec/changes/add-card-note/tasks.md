# Tasks

## 1. Database Migration and Core Persistence

- [x] 1.1 Add `migrations/0002_card_note.sql` (`ALTER TABLE cards ADD COLUMN note TEXT;`), update schema docs in `migrations/README.md`, and update the ownership table, Mermaid diagram, and Worker endpoint description in `docs/architecture.md`; verify local tests apply the migration cleanly.
- [x] 1.2 Add `note: string | null` to `DueCardRow` and select `note` in `buildNextDueCardQuery` (`src/core/queue.ts`), and add coverage in `test/queue.test.mjs` verifying `card.note` is returned without changing counts or scheduling.
- [x] 1.3 Add `saveCardNote(db, id, note)` in `src/core/review.ts` (normalizing empty/whitespace-only text to `null`, preserving nonblank text verbatim, rejecting missing/suspended cards, and leaving `version`/`due`/`fsrs`/`reviews` untouched), and verify `applyPublication` edits/moves/suspensions/restores preserve `cards.note` in `test/publish.test.mjs`.

## 2. Hosted HTTP Endpoint

- [x] 2.1 Add `POST /api/note` in `src/http.ts` (and update the file header comment), enforcing `Origin`, `Host`, `X-Study: 1`, JSON content-type, nonblank string `id`, explicitly present `note` (`string | null`, raw length `<= 10_000` UTF-16 code units before trimming), `400` on malformed JSON/invalid/oversized payloads, `409` on missing/suspended card, and `200` `{ saved: true, note }` on success.
- [x] 2.2 Extend the existing CSRF loop in `test/study-http.test.mjs` with `"note"` and add tests covering save/read, whitespace-to-`null` clear, `version`/FSRS invariance, missing/invalid fields, `> 10_000`-char rejection, and suspended/missing card `409`.

## 3. Browser Note Panel and Layout

- [x] 3.1 Add `browser/Note.svelte` rendering `markdown(draft || "")` via `browser/render.js` (with `Click to add a note…` placeholder when empty), header `Note` with `aria-hidden="true"` `*` + `.sr-only` `"unsaved changes"` when dirty, right-aligned stable `Save` button (`Save (Ctrl+S)` / `Save (⌘S)` tooltip, disabled `cursor: default` when clean, disabled `cursor: wait` when saving, enabled when dirty or errored), click-to-edit (ignoring `a[href]` and non-collapsed text selections) focusing a labeled `<textarea>` at the end, `Enter` on body (not links), single `exit()` helper for `Escape` (restores body focus + flushes once), `Ctrl/Cmd+S` (ignoring `repeat`/`isComposing`), `focusout` guard for `Save` button clicks (`relatedTarget === null`), no typing debounce timer, and inline error / Access-expiry message without auto-reload.
- [x] 3.2 Update `browser/Study.svelte` to extend `post(route, data, keepalive = false)`, mount `{#key card.id}<Note>` only when `card` is non-null, serialize/coalesce note writes per card with `submitted`-draft + instance guards, fire-and-forget flush on `rate()` and `load()` (surfacing previous-card failures in `#status`), attach coalesced `visibilitychange`/`pagehide` best-effort flushes (checking UTF-8 byte length `< 65_536` for `keepalive: true`), and guard `grade()` to ignore events from `textarea, input, [contenteditable]`.
- [x] 3.3 Update `browser/study.css` to scope the 3-column grid under `body:has(> aside)` with explicit `grid-area`s and reset templates/rows at each breakpoint (`>= 64rem` 3 columns, `> 42rem && < 64rem` 2 columns with note tucked below card and minimum height, `<= 42rem` stacked preserving `30dvh` nav height), add `.sr-only`, override clean disabled `Save` cursor to `default`, and constrain `<textarea>` resize/overflow.
- [x] 3.4 Update `test/browser-study.test.mjs` to assert `get("aside") === null` in the existing offline preview test, and add hosted study tests covering rendered note & empty placeholder, `!card` omitting `<aside>`, click-to-edit (link and text-selection passthrough), `1`–`4` key guard, `Note*` + stable `Save` states, `Ctrl/Cmd+S` saving without exiting edit mode (ignoring repeat/IME), `Escape`/blur single flush, clearing to `null`, fire-and-forget transition flush + `#status` failure notice, coalesced `visibilitychange`/`pagehide` `keepalive` flush, `401`/`403`/opaque redirect handling without reload, same-card concurrent edits, and `A → B → A` late response isolation.

## 4. Integration and Browser Verification

- [x] 4.1 Run `npm run check`, `make test`, `make build`, and verify zero regressions across type checking, browser builds, and test suites.
- [x] 4.2 Verify real-browser layout across all three breakpoints (`>= 64rem`, `> 42rem && < 64rem`, `<= 42rem`), long-answer overflow, `Save` button focus/blur behavior, and `Escape` focus restoration.
- [x] 4.3 Run `openspec validate add-card-note --strict` and verify it passes cleanly.

## Workflow follow-up

- Apply `migrations/0002_card_note.sql` to remote D1 manually following the backup and verification procedure in `AGENTS.md` before deploying the updated Worker.
- Archive the change (`openspec-archive-change`) once implemented and reviewed, then verify `openspec validate --specs --strict`.
