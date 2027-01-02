# Proposal

## Why

The hosted site only shows a card once it is due. With spare time and nothing due, the owner cannot look through published cards or find a particular one. Reviewing ahead of schedule was considered, but it adds scheduling rules for little memory benefit. Browsing without rating covers the need and leaves FSRS alone.

## What Changes

- Add a `Review | Browse` switch above the scope tree. The site still opens in Review.
- In Browse, show every active card in the selected scope as a grid of prompts, with cloze blanks hidden. Tree rows count all active cards instead of due ones.
- Open a tile to read the full card, with Previous, Show answer and Next. Left and Right move between cards, Space toggles the answer and Escape returns to the grid.
- Keep the source link and personal note panel available beside an open card. Offer no ratings or memory statistics.
- Add a read-only `POST /api/browse` endpoint behind the same checks as `/api/queue`.

**Out of scope:** early review, search, sorting, filters, browsing suspended cards and recording what was browsed.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-study`: Add Browse mode and make tree counts depend on the mode.

## Impact

- **Backend:** `src/core/queue.ts` (shared tree and scope filter, new `readBrowseCards`) and `src/http.ts` (`/api/browse`). No migration.
- **Frontend:** `browser/Study.svelte`, new `browser/Browse.svelte`, and a `browser/Pager.svelte` shared with `browser/Preview.svelte`. Offline preview behavior is unchanged.
- **Tests and docs:** queue, HTTP and browser tests, plus the READMEs and architecture guide.
