/*
 * D1 study storage and FSRS scheduling.
 *
 *   approved Git snapshot -> published cards -> due, never rated
 *   due card -> browser prompt -> answer -> card ID + version
 *                                                   |
 *                                 browser rating (once)
 *                                                   |
 *                          transaction: FSRS state + review history
 *
 * Dates used for ordering are Unix milliseconds. The separate FSRS JSON
 * preserves the library's complete card, including its ISO date strings.
 * Only a confirmed rating changes scheduling. Ratings and edits must
 * advance the version to reject stale clicks. Reading a card changes nothing.
 * There is no user-answer storage or production seed path.
 */

import { type Card, createEmptyCard, fsrs, Rating } from "ts-fsrs";

export const ratings = ["Again", "Hard", "Good", "Easy"] as const;
type ReviewRating = (typeof ratings)[number];
type CardRef = { id: string; version: number };

const scheduler = fsrs();

/** Estimate recall at queue selection without advancing the schedule. */
export function reviewStats(json: string | null, cutoff: number) {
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

/** Check the version again in the atomic batch so only one concurrent rating wins. */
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
