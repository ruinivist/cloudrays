/*
 * FSRS scheduling and review recording in D1 via `ts-fsrs`.
 * Called by `src/http.ts` (`/api/rate`) and `src/core/queue.ts` (read-only stats).
 *
 *   card note    -> saveCardNote(id, note) updates only cards.note, independently of ratings.
 *   queue read   -> computeReviewStats(fsrs, cutoff)
 *   card rating  -> recordReview(id, version, rating)
 *                     -> D1 batch: INSERT reviews + UPDATE cards (fsrs, due, version + 1)
 *
 * `cards.due` stores Unix milliseconds for SQL ordering, while `cards.fsrs` keeps
 * the full `ts-fsrs` card JSON (including ISO dates). Checking `version` on both
 * the `reviews` insert and `cards` update guarantees only one concurrent rating
 * wins and prevents rating stale content after an edit or suspension.
 */

import { type Card, createEmptyCard, fsrs, Rating } from "ts-fsrs";

export const ratings = ["Again", "Hard", "Good", "Easy"] as const;
type ReviewRating = (typeof ratings)[number];
type CardRef = { id: string; version: number };

const scheduler = fsrs();

/** Return display stats and recall probability at `cutoff` from `ts-fsrs` JSON (`null` if never rated), without changing state. */
export function computeReviewStats(json: string | null, cutoff: number) {
  if (!json) return null;
  const card: Card = JSON.parse(json);
  return {
    state: ["New", "Learning", "Review", "Relearning"][card.state],
    reviews: card.reps,
    lapses: card.lapses,
    stability: card.stability,
    difficulty: card.difficulty,
    retrievability: scheduler.retrievability(card, cutoff),
  };
}

/** Atomically insert a `reviews` row and advance `fsrs`, `due`, and `version` if active and uncontested; return next `due` (Unix ms) or `null`. */
export async function recordReview(db: D1Database, card: CardRef, rating: ReviewRating) {
  const state = await db
    .prepare("SELECT due, fsrs FROM cards WHERE suspended = 0 AND id = ? AND version = ?")
    .bind(card.id, card.version)
    .first<{ due: number; fsrs: string | null }>();
  if (!state) return null;

  const now = Date.now();
  const previous = state.fsrs ? JSON.parse(state.fsrs) : createEmptyCard(new Date(state.due));
  const next = scheduler.next(previous, new Date(now), Rating[rating]).card;
  const due = next.due.getTime();

  const [, update] = await db.batch([
    db
      .prepare(
        `
      INSERT INTO reviews (id, card_id, version, rating, reviewed_at, next_due)
      SELECT ?, id, version, ?, ?, ? FROM cards WHERE suspended = 0 AND id = ? AND version = ?
    `,
      )
      .bind(crypto.randomUUID(), rating, now, due, card.id, card.version),
    db
      .prepare(
        `
      UPDATE cards SET fsrs = ?, due = ?, version = version + 1 WHERE suspended = 0 AND id = ? AND version = ?
    `,
      )
      .bind(JSON.stringify(next), due, card.id, card.version),
  ]);
  return update.meta.changes ? due : null;
}

/** Notes follow the card across revisions, so only suspension prevents an existing card's update. */
export async function saveCardNote(db: D1Database, id: string, note: string | null) {
  const normalized = note?.trim() ? note : null;
  const { meta } = await db
    .prepare("UPDATE cards SET note = ? WHERE suspended = 0 AND id = ?")
    .bind(normalized, id)
    .run();
  return meta.changes ? { saved: true, note: normalized } : { saved: false };
}
