/*
 * SQLite study tools for the single owner's StudyAgent.
 *
 *   confirmed candidates -> insert missing IDs together -> due, never rated
 *   due card -> session question -> answer -> pending UUID + card version
 *                                                   |
 *                                 signed owner rating (once)
 *                                                   |
 *                          transaction: FSRS state + review history
 *
 * Dates used for ordering are Unix milliseconds. The separate FSRS JSON
 * preserves the library's complete card, including its ISO date strings.
 * Only a confirmed rating changes scheduling. Reissuing a question retires
 * its previous buttons; edits must advance the version to reject stale clicks.
 * There is no user-answer storage or production seed path.
 */

import { createEmptyCard, fsrs, Rating } from "ts-fsrs";
import type { ReviewRating } from "../discord";

export type Question = { id: string; version: number; prompt: string; answer: string };
const scheduler = fsrs();

/** Initialize the empty study tables without changing existing schedules. */
export function initStudy(sql: SqlStorage) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS cards (
      id TEXT PRIMARY KEY NOT NULL, source TEXT NOT NULL,
      prompt TEXT NOT NULL, answer TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1, due INTEGER NOT NULL, fsrs TEXT,
      pending_id TEXT UNIQUE, pending_version INTEGER
    );
    CREATE INDEX IF NOT EXISTS cards_due ON cards(due, id);
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY NOT NULL, card_id TEXT NOT NULL, version INTEGER NOT NULL,
      rating TEXT NOT NULL, reviewed_at INTEGER NOT NULL, next_due INTEGER NOT NULL
    );
  `);
}

/** Copy a confirmed selection without resetting earlier enrollments or recording a rating. */
export function enrollCards(storage: DurableObjectStorage, items: { id: string; url: string; question: string; answer: string }[]) {
  return storage.transactionSync(() => {
    const due = Date.now();
    let added = 0;
    for (const item of items) {
      added += storage.sql.exec(`
        INSERT INTO cards (id, source, prompt, answer, due) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING RETURNING id`,
        item.id, item.url, item.question, item.answer, due,
      ).toArray().length;
    }
    return added;
  });
}

/** Select the oldest due question, retiring any earlier buttons for this card. */
export function get_due_cards(sql: SqlStorage): Question | undefined {
  return sql.exec<Question>(`
    UPDATE cards SET pending_id = NULL, pending_version = NULL
    WHERE id = (SELECT id FROM cards WHERE due <= ? ORDER BY due, id LIMIT 1)
    RETURNING id, version, prompt, answer
  `, Date.now()).toArray()[0];
}

/** Compare against the source without spending AI quota or grading paraphrases. */
export function answerCard(sql: SqlStorage, card: Question, text: string) {
  const reviewId = crypto.randomUUID();
  const result = sql.exec(`
    UPDATE cards SET pending_id = ?, pending_version = version WHERE id = ? AND version = ?
  `, reviewId, card.id, card.version);
  if (!result.rowsWritten) return { content: "This card changed. Run /study again." };

  const match = text.trim() === card.answer.trim();
  const feedback = match ? "Exact match." : "Compare your answer with the reference:";
  return { content: `${feedback}\n${card.answer.slice(0, 1800)}\n\nRate your recall:`, reviewId };
}

/** Consume the current button and commit the schedule and history together. */
export function record_fsrs_review(storage: DurableObjectStorage, reviewId: string, rating: ReviewRating) {
  const sql = storage.sql;
  return storage.transactionSync(() => {
    const card = sql.exec<{ id: string; version: number; due: number; fsrs: string | null }>(`
      SELECT id, version, due, fsrs FROM cards
      WHERE pending_id = ? AND pending_version = version
    `, reviewId).toArray()[0];
    if (!card) return null;

    const now = Date.now();
    const previous = card.fsrs ? JSON.parse(card.fsrs) : createEmptyCard(new Date(card.due));
    const next = scheduler.next(previous, new Date(now), Rating[rating]).card;
    const due = next.due.getTime();

    sql.exec(`
      UPDATE cards SET fsrs = ?, due = ?, version = version + 1, pending_id = NULL, pending_version = NULL
      WHERE id = ?
    `, JSON.stringify(next), due, card.id);
    sql.exec(`
      INSERT INTO reviews (id, card_id, version, rating, reviewed_at, next_due) VALUES (?, ?, ?, ?, ?, ?)
    `, reviewId, card.id, card.version, rating, now, due);
    return due;
  });
}
