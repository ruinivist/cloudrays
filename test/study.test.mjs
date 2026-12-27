/*
 * Independent callers -> one local D1 queue -> one accepted rating.
 * Use the production migrations, never the remote database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { readQueue } from "../src/core/queue.ts";
import { recordReview } from "../src/core/review.ts";

test("two tabs agree on due ordering and cannot both rate a version", async (t) => {
  const db = await studyDatabase(t);
  for (const [id, due] of [
    ["b", 1],
    ["a", 1],
    ["0", 2],
  ]) {
    await db
      .prepare(
        "INSERT INTO cards(id, due, prompt, answer, path, repository, slug) VALUES (?1, ?2, 'Q', 'A', 'n.md', 'a/test', ?1)",
      )
      .bind(id, due)
      .run();
  }
  const [
    {
      tree,
      cards: [first],
    },
    {
      cards: [second],
    },
  ] = await Promise.all([readQueue(db, ""), readQueue(db, "")]);
  assert.equal(tree.due, 3);
  assert.equal(first.id, "a");
  assert.deepEqual(first, second);
  const ratings = await Promise.all([
    recordReview(db, first, "Good"),
    recordReview(db, second, "Easy"),
  ]);
  assert.equal(ratings.filter((value) => value !== null).length, 1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM reviews").first("n"), 1);
  assert.equal((await readQueue(db, "")).cards[0].id, "b");
});

test("suspended cards are neither due nor rateable, even with a matching version", async (t) => {
  const db = await studyDatabase(t);
  const insert =
    db.prepare(`INSERT INTO cards(id, repository, slug, path, prompt, answer, due, suspended)
    VALUES (?, ?, 'slug', 'note.md', 'Q', 'A', 0, 1)`);
  await insert.bind("a", "first").run();
  await insert.bind("b", "other").run();
  await assert.rejects(insert.bind("c", "first").run(), /UNIQUE/);
  const { cards, tree } = await readQueue(db, "");
  assert.deepEqual(cards, []);
  assert.equal(tree.due, 0);
  assert.equal(await recordReview(db, { id: "a", version: 1 }, "Good"), null);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM reviews").first("n"), 0);
});
