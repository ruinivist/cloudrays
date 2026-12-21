/*
 * Browser request -> local Worker -> isolated D1 <- Discord selection
 * Reject untrusted requests before storage. Race two valid requests, then
 * verify a stale Discord click cannot advance the same card again.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { studyDatabase } from "../fixtures/study-db.mjs";
import worker from "../src/local-study.ts";
import { get_due_cards, record_fsrs_review } from "../src/study/review.ts";

const origin = "http://127.0.0.1:8787";
const headers = { Host: "127.0.0.1:8787", Origin: origin, "X-Study": "1", "Content-Type": "application/json" };
const grade = { id: "a", version: 1, rating: "Good" };

/** Exercise the same JSON boundary as the local tab. */
function post(db, route, data, overrides = {}) {
  const request = new Request(`${origin}/api/${route}`, {
    method: "POST", headers, body: JSON.stringify(data), ...overrides,
  });
  return worker.fetch(request, { STUDY_DB: db });
}

test("only the local application can access the queue and ratings", async () => {
  for (const [name, value] of [["Host", "other.test"], ["Origin", "https://other.test"], ["Origin"], ["X-Study"]]) {
    const changed = { ...headers };
    if (value) changed[name] = value;
    else delete changed[name];
    for (const route of ["rate", "queue"]) {
      const response = await post(null, route, route === "rate" ? grade : { scope: "" }, { headers: changed });
      assert.equal(response.status, 403);
      assert.equal(response.headers.has("Access-Control-Allow-Origin"), false);
      assert.equal(await response.text(), "");
    }
  }
  assert.equal((await post(null, "rate", grade, { method: "GET", body: undefined })).status, 403);
  assert.equal((await post(null, "rate", grade, { headers: { ...headers, "Content-Type": "text/plain" } })).status, 415);
  assert.equal((await post(null, "rate", grade, { body: "{" })).status, 400);
  for (const invalid of [{ version: 0 }, { version: 1.5 }, { id: "" }, { rating: "OK" }, { rating: 3 }]) {
    assert.equal((await post(null, "rate", { ...grade, ...invalid })).status, 400);
  }
  assert.equal((await post(null, "queue", { scope: null })).status, 400);
  assert.equal((await post(null, "queue", { scope: "" })).status, 503);
});

test("one browser save advances the shared Discord queue exactly once", async t => {
  const db = await studyDatabase(t);
  await db.prepare(`INSERT INTO cards(id, repository, slug, source, prompt, answer, due)
    VALUES ('a', 'me/deck', 'slug', 'https://github.com/me/deck/blob/main/n.md', 'Q', 'A', 0)`).run();
  const discord = await get_due_cards(db);
  const queue = await post(db, "queue", { scope: "me/deck" });
  assert.equal(queue.status, 200);
  assert.deepEqual((await queue.json()).card, { ...discord, path: "deck / n" });
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 0);

  const results = await Promise.all([post(db, "rate", grade), post(db, "rate", grade)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual(await results.find(r => r.ok).json(), { saved: true });
  assert.equal(await get_due_cards(db), null);
  assert.equal(await record_fsrs_review(db, discord, "Again"), null);
  const { results: rows } = await db.prepare(`SELECT cards.version, due = next_due AS matches_due,
    fsrs IS NOT NULL AS scheduled FROM cards JOIN reviews ON card_id = cards.id`).all();
  assert.deepEqual(rows, [{ version: 2, matches_due: 1, scheduled: 1 }]);
});
