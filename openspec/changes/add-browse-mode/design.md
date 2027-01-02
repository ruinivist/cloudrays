# Design

## Context

`/api/queue` returns the scope tree and up to ten due cards. `browser/Study.svelte` owns the scope, queue, ratings and note writes. Offline preview already steps through cards without rating them.

## Goals / Non-Goals

**Goals:**

- Let the owner look at any active published card, due or not.
- Guarantee that browsing changes no schedule or review history.

**Non-Goals:**

- Early review, search, sorting, filters or pagination.
- Compensating FSRS for answers seen while browsing. Peeking just before a review may make that rating generous, as rereading the note would. This is accepted.

## Decisions

### 1. A separate read-only endpoint

`POST /api/browse` takes `{ scope }` and returns `{ tree, cards, missing }`. Cards omit `version` and FSRS state, so a browsed card cannot be rated. A flag on `/api/queue` was rejected because batching, exclusions and due ordering have no meaning here.

### 2. Return the whole scope at once

The published decks total tens of kilobytes. One read keeps the position, count and navigation exact. Add paging only if a deck grows enough to feel slow.

Cards are ordered by repository, path and slug. This keeps each note's cards together and is stable across reads. D1 does not store the order of cards inside a file.

### 3. Both counts on every tree row

Each row carries `due` and `total` from one grouped query. `Tree.svelte` chooses which to display, so both modes share one tree and one scope selection.

### 4. One page, two mutually exclusive card lists

`Study.svelte` keeps the tree, scope, note panel and request ordering for both modes. Review fills the queue and Browse fills the deck. Switching clears both and reads again, so a superseded response is dropped by the existing request counter. Ratings still saving continue in the background.

### 5. Share the card pager with offline preview

Move the card, its Previous, Show answer and Next controls and arrow keys from `Preview.svelte` into `Pager.svelte`. Both views then behave the same. Keyboard handlers share one check that ignores modified, repeated and text-field key presses, because the hosted page also has a note editor.

### 6. Tiles are excerpts with one button each

Prompts can contain links and code blocks, which are invalid inside a button. Each tile therefore holds an inert rendered excerpt and a button covering it. Browsers leave inert text out of accessible names, so the button is labelled with the masked prompt source and note name. The grid stays mounted but hidden while a card is open, so Escape returns to the last opened tile without rendering it again.

### 7. Remember confirmed notes until the next read

Unlike Review, Browse can return to a card already in memory. `Study.svelte` keeps notes confirmed since the last read and passes the latest to the panel. The panel adopts it only when there is no unsaved draft.

## Risks / Trade-offs

- **Large decks render many tiles at once** → Accepted at the current size. Paging is the next step if it becomes slow.
- **`add-card-note` is complete but not archived** → This change relies on its note panel. Archive that change first.

## Migration Plan

Deploy the Worker and assets together as usual. There is no database change, and redeploying the previous version removes the feature.
