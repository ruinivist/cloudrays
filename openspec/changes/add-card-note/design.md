# Design

## Context

Cloudrays is a single-owner, browser-only flashcard app backed by Cloudflare D1 (`STUDY_DB`). Cards are authored in Git mirrors, synced into `cards` via `applyPublication` (which updates rows in place by `(repository, slug)` and bumps `version` on edits/moves/suspensions/restores), and reviewed in `browser/Study.svelte` against `/api/queue` and `/api/rate` in `src/http.ts`.

`browser/render.js` already bundles `markdown-it`, KaTeX, and `highlight.js` with `html: false`, `http(s)`-only links, and blocked image requests. Both `browser/study.js` and `browser/preview.js` import `browser/study.css`. `src/http.ts` enforces strict CSRF checks (`Origin`, `Host`, `X-Study: 1`, `application/json`).

See `proposal.md` for motivation and scope boundaries.

## Goals / Non-Goals

**Goals:**

- Store one optional Markdown note per card in D1 with minimal schema and API surface.
- Reuse `browser/render.js` (`markdown()`) and `Study.svelte`'s `post()` helper with zero new dependencies.
- Keep note saving completely decoupled from FSRS scheduling and `cards.version`.
- Provide calm, non-flickering editing UX (no typing timer, stable `Save` label) with fire-and-forget transition flushes and `#status` error reporting.

**Non-Goals:**

- Inline single-surface WYSIWYG / Obsidian-style live preview.
- Source-offset cursor mapping from rendered Markdown to raw text.
- Git export/sync, history/versioning, cross-card search, floating toast UI, or offline preview notes.

## Decisions

### 1. Nullable `cards.note` column (no separate table)

- **Choice:** Add `note TEXT` to `cards` via `migrations/0002_card_note.sql` (`ALTER TABLE cards ADD COLUMN note TEXT;`).
- **Why:** Strictly 1:1 with `cards`. `applyPublication` only names authored columns in `INSERT` and `UPDATE`, so `src/core/publish.ts` needs zero changes and preserves `note` across edits, moves, suspensions, and restores.

### 2. Separate `POST /api/note` endpoint, decoupled from `cards.version`

- **Choice:** Add `saveCardNote(db, id, note)` in `src/core/review.ts` running:
  ```sql
  UPDATE cards SET note = ? WHERE suspended = 0 AND id = ?
  ```
  Validate in `src/http.ts` (`handleApiRequest`):
  - `typeof id === "string" && id.trim().length > 0`
  - `"note" in body && (body.note === null || (typeof body.note === "string" && body.note.length <= 10_000))` (raw UTF-16 code units, checked before trimming)
  - Malformed JSON or failing validation returns `400`.
    Normalize `note === null || note.trim() === ""` to `null`; preserve nonblank text verbatim. Return `409` if `meta.changes === 0` (missing or suspended). Return `200` with `{ saved: true, note: normalized }`. Update the `src/http.ts` header comment to mention `/api/note`.
- **Why:** Keeping note saves off `/api/rate` allows saving before reveal or without rating, and leaving `cards.version` unchanged prevents spurious `409` conflicts on concurrent ratings.

### 3. Select `note` in `readQueue`

- **Choice:** Add `note: string | null` to `DueCardRow` and `note` to `buildNextDueCardQuery`'s `SELECT` list in `src/core/queue.ts` so `result.card.note` arrives with zero extra round-trips.

### 4. Reuse `post()` and key `browser/Note.svelte` with `{#key card.id}`

- **Choice:** Extend `post(route, data, keepalive = false)` in `browser/Study.svelte` so both `Study.svelte` and `Note.svelte` share identical `mode: "same-origin"`, `redirect: "manual"`, `X-Study: 1`, `Content-Type`, and `opaqueredirect`/`401`/`403` -> `signInRequired` handling.
- Mount `<Note>` only when `card` is non-null, wrapped in `{#key card.id}` (matching `browser/Preview.svelte` and `browser/Card.svelte`), so switching cards (`A → B → A` included) starts fresh from `card.note ?? ""` with clean `editing`, `error`, and component instance state.

### 5. Per-card save serialization, dirty state, and fire-and-forget flushes

- **Dirty check:** `saved` initializes to `card.note ?? ""`; `draft` initializes to `saved`; `dirty` is `draft !== saved`.
- **Per-card serialization & race protection:** Keep a small per-`cardId` queue/in-flight tracker in `Study.svelte` (or passed callback) so overlapping flushes for the same card coalesce (skip if `submitted === lastSent` while saving) and run strictly in order — preventing out-of-order commits in D1.
  - When a `200` response arrives with `{ saved: true, note }`, confirm against the active component's instance token and `targetId`: update `saved` to `note ?? ""`, and update `draft` to `note ?? ""` **only if** `draft === submitted` (never overwriting newer text typed while the save was in flight).
- **Fire-and-forget transition flushes:** On `rate()` and scope switch (`load()`), call `flush()` without awaiting it so rating and navigation never stall or get trapped by a note error or `409`.
  - If a save fails for a **previous** card (`targetId !== currentCard?.id`), surface `"Couldn't save the previous note."` (or `"Couldn't save the previous note. Sign in again to continue."` on `signInRequired`) in `Study.svelte`'s existing `#status` line — never altering the active card's draft or reloading the page.
  - If a save fails for the **active** card, keep `draft`, keep `*` and enabled `Save`, show the inline error beneath the note header, and **do not** auto-reload the page on `401`/`403`/redirect (so the draft is never wiped).
- **Lifecycle flush (`visibilitychange` hidden / `pagehide`):** Serialize the JSON body, measure UTF-8 bytes with `new TextEncoder().encode(body).byteLength`, and send one coalesced `post("note", { id, note }, keepalive)` (skipping duplicate writes if already sent for the current draft). Use `keepalive: true` when `bytes < 65_536`; lifecycle saves are explicitly best-effort (expired Access sessions cannot recover after tab close).
- **Why `fetch(..., { keepalive: true })` instead of `navigator.sendBeacon`:** `src/http.ts` requires `X-Study: 1`, which `sendBeacon` cannot attach.
- **No typing debounce timer:** Avoids flickering the `Save` button and racing the user's cursor.

### 6. Click-to-edit guards, `exit()`, and keyboard handling

- Rendered body container (`tabindex="0"`) listens on `click` (not `mousedown`) and ignores `event.target.closest("a[href]")` and `!window.getSelection()?.isCollapsed`. Renders `markdown(draft || "")` (showing the current `draft` even if a save failed, so exiting and reopening preserves edits); when `draft` is empty, displays muted `Click to add a note…`.
- `Enter` on the focused rendered body enters edit mode only when `event.target` is the body itself (never intercepting links).
- Entering edit mode focuses the labeled `<textarea>` (e.g. `aria-label="Card note"`, `resize: vertical` or constrained height/overflow) and places the caret at the end (`selectionStart = selectionEnd = value.length`).
- **Single `exit()` helper:** Exits edit mode, restores focus to the rendered body, and calls `flush()` once. Used by `Escape` (because returning focus inside the panel keeps `panel.contains(event.relatedTarget) === true`, so `focusout` would not fire).
- **`focusout` vs `Save` button click:** Handle `focusout` on the panel with a check for `!panel.contains(event.relatedTarget)`; if `event.relatedTarget === null` while clicking `Save` (browser quirk), use `onpointerdown` / `mousedown` guard or wait a tick so `Save` runs cleanly without prematurely exiting edit mode. Keep focus usable when `Save` disables itself after confirming.
- **`Ctrl/Cmd+S`:** On `keydown` inside `<textarea>`, ignore `event.repeat` and `event.isComposing`; match `(event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s"`, call `event.preventDefault()`, and call `save()` without leaving edit mode.
- **Tooltip:** `title="Save (⌘S)"` on macOS, `title="Save (Ctrl+S)"` otherwise.
- **Header accessibility:** `Note` with `<span aria-hidden="true">*</span><span class="sr-only"> (unsaved changes)</span>` when dirty; keep button text stable as `Save` (disabled + `cursor: default` when clean; disabled + `cursor: wait` when saving; enabled when dirty or after error).
- **Global `grade()` guard:** Return early in `Study.svelte` when `event.target instanceof HTMLElement && event.target.closest("textarea, input, [contenteditable]")` so typing `1`–`4` never submits a rating. (`Card.svelte` already restricts `Space` reveal to `#prompt` and `document.body`.)

### 7. Scoped responsive grid in `browser/study.css`

- Keep `browser/preview.html` and `browser/preview.js` strictly 2-column by scoping the 3-column rules to `body:has(> aside)` (leaving base `body` as the existing 2-column `nav | main` grid).
- Assign explicit `grid-area`s (`nav`, `main`, `aside`) and reset `grid-template-areas`, `grid-template-columns`, and `grid-template-rows` at each breakpoint:
  - `>= 64rem`: 3 columns (`clamp(14rem, 23vw, 21rem) 1fr clamp(18rem, 24vw, 24rem)`), `grid-template-areas: "nav main aside"`, `height: 100dvh`, `aside` bordered on left with independent `overflow: auto`.
  - `> 42rem && < 64rem`: 2 columns (`clamp(14rem, 23vw, 21rem) 1fr`), `grid-template-areas: "nav main" "nav aside"`, `grid-template-rows: minmax(0, 1fr) minmax(12rem, 35dvh)` (preventing long answers from squeezing the note pane to zero height), `aside` bordered on top.
  - `<= 42rem`: 1 column stacked (`"nav" "main" "aside"`), preserving `30dvh` nav height and giving `aside` a sensible minimum height (`minmax(12rem, auto)` or scrollable flow).
- Override `button:disabled { cursor: wait; }` specifically for clean disabled `Save` (`cursor: default`), keeping `cursor: wait` only while a save is in flight.
- Add `.sr-only` utility class.

## Risks / Trade-offs

- **Fire-and-forget transition flush fails or lags** → Mitigation: `#status` reports `"Couldn't save the previous note."` (no silent swallow). On an immediate `Again` re-queue, the card could briefly reload before a very slow write finishes; accepted for v1 simplicity in exchange for zero blocking on rating or scope switches.
- **Tab-close `keepalive` over 64 KiB or expired session** → Mitigation: `10_000`-char cap keeps normal notes far under 64 KiB; extreme multi-byte/escaped notes or expired sessions are explicitly best-effort on tab close (normal interactive `Save` still works).
- **Two tabs editing the same card's note** → Mitigation: Single-owner app; last write wins.
- **JSDOM test limitation** → Mitigation: Keep unit/DOM tests in `test/browser-study.test.mjs`, and verify real CSS grid geometry, `Save` focus quirks, and `keepalive` delivery in a real browser.
- **Remote D1 migration safety** → Mitigation: Never run remote migrations in local checks or tests; apply `0002_card_note.sql` manually after verifying target, pausing writes, and exporting/verifying a backup per `AGENTS.md`.

## Migration Plan

1. Add `migrations/0002_card_note.sql` (`ALTER TABLE cards ADD COLUMN note TEXT;`). Local tests automatically apply all files in `migrations/` via `fixtures/study-db.mjs`.
2. Apply `0002_card_note.sql` to remote D1 manually following `AGENTS.md` before deploying the updated Worker.
3. Rollback: redeploying the previous Worker ignores the nullable `note` column harmlessly without dropping data.
