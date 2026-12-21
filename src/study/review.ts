/*
 * D1 study storage and FSRS scheduling.
 *
 *   confirmed candidates -> insert missing IDs together -> due, never rated
 *   due card -> session question -> answer -> card ID + version
 *                                                   |
 *                                 signed owner rating (once)
 *                                                   |
 *                          transaction: FSRS state + review history
 *
 * Dates used for ordering are Unix milliseconds. The separate FSRS JSON
 * preserves the library's complete card, including its ISO date strings.
 * Only a confirmed rating changes scheduling. Ratings and edits must
 * advance the version to reject stale clicks. Reading a card changes nothing.
 * There is no user-answer storage or production seed path.
 */

import { createEmptyCard, fsrs, Rating } from "ts-fsrs";

export const ratings = ["Again", "Hard", "Good", "Easy"] as const;
export type ReviewRating = typeof ratings[number];
export type CardRef = { id: string; version: number };

export type Question = CardRef & { prompt: string; answer: string; source: string };
const scheduler = fsrs();

/** Count due cards without loading their contents. */
export async function dueCount(db: D1Database) {
  const row = await db.prepare("SELECT count(*) AS count FROM cards WHERE suspended = 0 AND due <= ?")
    .bind(Date.now()).first<{ count: number }>();
  return row!.count;
}

/** Enroll a selection atomically without resetting existing schedules. */
export async function enrollCards(db: D1Database, items: { id: string; url: string; question: string; answer: string }[]) {
  if (!items.length) return 0;
  const due = Date.now();
  const insert = db.prepare(`
    INSERT INTO cards (id, source, prompt, answer, due, repository, slug) VALUES (?1, ?2, ?3, ?4, ?5, 'discord', ?1)
    ON CONFLICT(id) DO NOTHING
  `);
  const results = await db.batch(items.map(item => insert.bind(item.id, item.url, item.question, item.answer, due)));
  return results.reduce((total, result) => total + result.meta.changes, 0);
}

/** Read the oldest due card without changing its schedule or version. */
export function get_due_cards(db: D1Database) {
  return db.prepare(`
    SELECT id, version, prompt, answer, source FROM cards WHERE suspended = 0 AND due <= ? ORDER BY due, id LIMIT 1
  `).bind(Date.now()).first<Question>();
}

/** Check the version again in the atomic batch so only one concurrent rating wins. */
export async function record_fsrs_review(db: D1Database, card: CardRef, rating: ReviewRating) {
  const state = await db.prepare("SELECT due, fsrs FROM cards WHERE suspended = 0 AND id = ? AND version = ?")
    .bind(card.id, card.version).first<{ due: number; fsrs: string | null }>();
  if (!state) return null;

  const now = Date.now();
  const previous = state.fsrs ? JSON.parse(state.fsrs) : createEmptyCard(new Date(state.due));
  const next = scheduler.next(previous, new Date(now), Rating[rating]).card;
  const due = next.due.getTime();

  const [, update] = await db.batch([
    db.prepare(`
      INSERT INTO reviews (id, card_id, version, rating, reviewed_at, next_due)
      SELECT ?, id, version, ?, ?, ? FROM cards WHERE suspended = 0 AND id = ? AND version = ?
    `).bind(crypto.randomUUID(), rating, now, due, card.id, card.version),
    db.prepare(`
      UPDATE cards SET fsrs = ?, due = ?, version = version + 1 WHERE suspended = 0 AND id = ? AND version = ?
    `).bind(JSON.stringify(next), due, card.id, card.version),
  ]);
  return update.meta.changes ? due : null;
}
