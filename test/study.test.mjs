/*
 * Independent callers -> one local D1 queue -> one accepted rating.
 * Use the production migrations, never the remote database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { dueCount, get_due_cards, record_fsrs_review } from "../src/study/review.ts";

/** Open an isolated local database with the Worker's schema. */
export async function studyDatabase(t) {
  const { ai, otlp, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  const server = createTestHarness({ workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("STUDY_DB");
  return (await worker.getEnv()).STUDY_DB;
}

test("two clients agree on due ordering and cannot both rate a version", async t => {
  const db = await studyDatabase(t);
  for (const [id, due] of [["b", 1], ["a", 1], ["0", 2]]) {
    await db.prepare("INSERT INTO cards(id, due, prompt, answer, source, repository, slug) VALUES (?1, ?2, 'Q', 'A', 'note.md', 'test', ?1)")
      .bind(id, due).run();
  }
  assert.equal(await dueCount(db), 3);
  const [first, second] = await Promise.all([get_due_cards(db), get_due_cards(db)]);
  assert.equal(first.id, "a");
  assert.deepEqual(first, second);
  const ratings = await Promise.all([
    record_fsrs_review(db, first, "Good"), record_fsrs_review(db, second, "Easy"),
  ]);
  assert.equal(ratings.filter(value => value !== null).length, 1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM reviews").first("n"), 1);
  assert.equal((await get_due_cards(db)).id, "b");
});

test("suspended cards are neither due nor rateable, even with a matching version", async t => {
  const db = await studyDatabase(t);
  const insert = db.prepare(`INSERT INTO cards(id, repository, slug, source, prompt, answer, due, suspended)
    VALUES (?, ?, 'slug', 'note.md', 'Q', 'A', 0, 1)`);
  await insert.bind("a", "first").run();
  await insert.bind("b", "other").run();
  await assert.rejects(insert.bind("c", "first").run(), /UNIQUE/);
  assert.equal(await get_due_cards(db), null);
  assert.equal(await dueCount(db), 0);
  assert.equal(await record_fsrs_review(db, { id: "a", version: 1 }, "Good"), null);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM reviews").first("n"), 0);
});
