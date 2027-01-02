/*
 * Browser request -> study HTTP handler -> isolated D1
 * Reject untrusted requests before storage. Race two valid requests, then
 * verify only one review commits.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { handleHttpRequest } from "../src/http.ts";

const origin = "https://study.example.com";
const headers = {
  Host: new URL(origin).host,
  Origin: origin,
  "X-Study": "1",
  "Content-Type": "application/json",
};
const grade = { id: "a", version: 1, rating: "Good" };

/** Exercise the same JSON boundary as the hosted tab. */
function post(db, route, data, overrides = {}) {
  const request = new Request(`${origin}/api/${route}`, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
    ...overrides,
  });
  return handleHttpRequest(request, { STUDY_DB: db }, origin);
}

test("only the configured origin can access the study APIs", async () => {
  for (const [name, value] of [
    ["Host", "other.test"],
    ["Origin", "https://other.test"],
    ["Origin"],
    ["X-Study"],
  ]) {
    const changed = { ...headers };
    if (value) changed[name] = value;
    else delete changed[name];
    for (const route of ["rate", "queue", "browse", "note"]) {
      const response = await post(null, route, route === "rate" ? grade : { scope: "" }, {
        headers: changed,
      });
      assert.equal(response.status, 403);
      assert.equal(response.headers.has("Access-Control-Allow-Origin"), false);
      assert.equal(await response.text(), "");
    }
  }
  assert.equal((await post(null, "rate", grade, { method: "GET", body: undefined })).status, 403);
  assert.equal(
    (await post(null, "rate", grade, { headers: { ...headers, "Content-Type": "text/plain" } }))
      .status,
    415,
  );
  assert.equal((await post(null, "rate", grade, { body: "{" })).status, 400);
  for (const invalid of [
    { version: 0 },
    { version: 1.5 },
    { id: "" },
    { rating: "OK" },
    { rating: 3 },
  ]) {
    assert.equal((await post(null, "rate", { ...grade, ...invalid })).status, 400);
  }
  assert.equal((await post(null, "queue", { scope: null })).status, 400);
  for (const exclude of [null, "a", [1], [""], ["  "], Array(81).fill("a")])
    assert.equal((await post(null, "queue", { scope: "", exclude })).status, 400);
  assert.equal((await post(null, "queue", { scope: "" })).status, 503);
  assert.equal((await post(null, "browse", { scope: null })).status, 400);
  assert.equal((await post(null, "browse", { scope: "" })).status, 503);
});

test("concurrent browser ratings advance the queue exactly once", async (t) => {
  const db = await studyDatabase(t);
  await db
    .prepare(
      `INSERT INTO cards(id, repository, slug, path, prompt, answer, due)
    VALUES ('a', 'me/deck', 'slug', 'n.md', 'Q', 'A', 0)`,
    )
    .run();
  const queue = await post(db, "queue", { scope: "me/deck" });
  assert.equal(queue.status, 200);
  const {
    cards: [card],
  } = await queue.json();
  assert.equal(card.id, grade.id);
  const excluded = await post(db, "queue", { scope: "me/deck", exclude: [grade.id] });
  assert.equal(excluded.status, 200);
  assert.deepEqual((await excluded.json()).cards, []);
  assert.equal(card.path, "deck / n");
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 0);

  const results = await Promise.all([post(db, "rate", grade), post(db, "rate", grade)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(await results.find((r) => r.ok).json(), { saved: true });
  const updated = await post(db, "queue", { scope: "me/deck" });
  assert.deepEqual((await updated.json()).cards, []);
  const browsed = await post(db, "browse", { scope: "me/deck" });
  assert.equal(browsed.status, 200);
  assert.deepEqual(
    (await browsed.json()).cards.map(({ id }) => id),
    [grade.id],
  );
  const { results: rows } = await db
    .prepare(
      `SELECT cards.version, due = next_due AS matches_due,
    fsrs IS NOT NULL AS scheduled FROM cards JOIN reviews ON card_id = cards.id`,
    )
    .all();
  assert.deepEqual(rows, [{ version: 2, matches_due: 1, scheduled: 1 }]);
});

test("personal notes change only the active card's note", async (t) => {
  const db = await studyDatabase(t);
  await db
    .prepare(
      "INSERT INTO cards(id, repository, slug, path, prompt, answer, due) VALUES ('a','me/deck','a','n.md','Q','A',0)",
    )
    .run();
  const save = (note) => post(db, "note", { id: "a", note });
  const read = async () => (await (await post(db, "queue", { scope: "" })).json()).cards[0];
  const original = await read();
  assert.equal(original.note, null);
  const text = " **remember** ".padEnd(10_000);
  const response = await save(text);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { saved: true, note: text });
  assert.equal((await post(db, "note", null, { body: "{" })).status, 400);
  for (const data of [
    { note: "x" },
    { id: " ", note: null },
    { id: "a" },
    { id: "a", note: 1 },
    { id: "a", note: text + " " },
  ]) {
    assert.equal((await post(db, "note", data)).status, 400);
  }
  assert.deepEqual(await read(), { ...original, note: text });
  for (const blank of ["  \n", "", null]) {
    assert.deepEqual(await (await save(blank)).json(), { saved: true, note: null });
  }
  assert.deepEqual(await db.prepare("SELECT version, due, fsrs, note FROM cards").first(), {
    version: 1,
    due: 0,
    fsrs: null,
    note: null,
  });
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 0);
  await db.prepare("UPDATE cards SET suspended = 1").run();
  for (const id of ["a", "missing"])
    assert.equal((await post(db, "note", { id, note: "x" })).status, 409);
  assert.equal(await db.prepare("SELECT note FROM cards").first("note"), null);
});
