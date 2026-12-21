/*
 * D1 study storage and FSRS scheduling.
 *
 *   approved Git snapshot -> published cards -> due, never rated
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

export type Question = CardRef & { prompt: string; answer: string; source: string; kind: "qa" | "cloze"; hints: string[] };
const scheduler = fsrs();

/** Count due cards without loading their contents. */
export async function dueCount(db: D1Database) {
  const row = await db.prepare("SELECT count(*) AS count FROM cards WHERE suspended = 0 AND due <= ?")
    .bind(Date.now()).first<{ count: number }>();
  return row!.count;
}

export const noteSource = "substr(source, 1, instr(source || '#', '#') - 1)";
export type QuestionRow = Omit<Question, "hints"> & { hints: string };

/** Prepare the same ordered selection for standalone reads and queue batches. */
export function dueQuestion(db: D1Database, cutoff: number, scope = "") {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/main\//.exec(scope);
  const bindings: (string | number)[] = [cutoff];
  let filter = "";
  if (scope) {
    filter = "AND repository = ?2";
    bindings.push(match ? match[1] : scope);
    if (match) {
      filter += scope.endsWith("/") ? ` AND instr(${noteSource}, ?3) = 1` : ` AND ${noteSource} = ?3`;
      bindings.push(scope);
    }
  }

  return db.prepare(`
    SELECT id, version, prompt, answer, source, kind, hints FROM cards
    WHERE suspended = 0 AND due <= ?1 ${filter} ORDER BY due, id LIMIT 1
  `).bind(...bindings);
}

/** Restore the ordered hints stored as JSON. */
export function question(row: QuestionRow): Question {
  return { ...row, hints: JSON.parse(row.hints) };
}

/** Read the oldest due card without changing its schedule or version. */
export async function get_due_cards(db: D1Database): Promise<Question | null> {
  const row = await dueQuestion(db, Date.now()).first<QuestionRow>();
  return row && question(row);
}

/** Revalidate a session prompt after another client may have edited or rated it. */
export async function isCurrent(db: D1Database, card: CardRef) {
  return !!await db.prepare("SELECT 1 FROM cards WHERE id = ? AND version = ? AND suspended = 0")
    .bind(card.id, card.version).first();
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
