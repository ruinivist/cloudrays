# Study library

Core logic for flashcards and scheduling. There is no UI or HTTP code here; callers pass in file contents or a D1 binding.

## How the four files fit together

```mermaid
flowchart TB
    Notes["sr/*.md files"] --> Markdown["markdown.ts (parseDeck)"]
    Markdown -->|"AuthoredCard[]"| Publish["publish.ts (planPublication -> applyPublication)"]
    Publish -->|"writes cards + publications"| D1[("D1 (STUDY_DB)")]

    Queue["queue.ts (readQueue, readBrowseCards, countDue)"] --> D1
    Review["review.ts (recordReview)"] --> D1
    Queue -.->|"computeReviewStats"| Review
```

## Files

- **[markdown.ts](markdown.ts):** zero-dependency parser for `sr/*.md`. Exports `parseDeck`, which skips code blocks and spans when finding card syntax, extracts shared `Hint` and `Explanation` `<details>` blocks, parses Q&A and cloze cards, and returns no cards if any error is found.
- **[publish.ts](publish.ts):** syncs a repository's parsed cards into D1. `planPublication` diffs `AuthoredCard[]` against D1 (`add`, `edit`, `restore`, `suspend`, ignoring scheduling columns). `applyPublication` writes the plan in one batch, keeps schedules and review history intact, and guards against concurrent syncs with `publications.generation`.
- **[queue.ts](queue.ts):** read-only queries for the review UI and email reminders. `countDue` returns the active due count for cron emails. `readQueue` returns the scope tree (All cards, repo, folder, note) and up to ten due cards in due time and ID order in one D1 batch at a single cutoff. `readBrowseCards` returns the same tree with every active card in scope, due or not, and no scheduling data.
- **[review.ts](review.ts):** FSRS scheduling via `ts-fsrs`. `computeReviewStats` returns display stats and recall probability for a card without changing state. `recordReview` inserts a `reviews` row and updates `fsrs`, `due`, and `version` in one batch, rejecting stale or concurrent clicks.

## Callers

- **CLI and portable skill (`scripts/validate.mjs`, `scripts/preview.mjs`, `scripts/sync.mjs`)** use `markdown.ts` and `publish.ts`.
- **Hosted Worker (`src/http.ts`, `src/worker.ts`)** uses `queue.ts` and `review.ts`.
