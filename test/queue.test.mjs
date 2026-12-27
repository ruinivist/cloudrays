/*
 * Published paths -> isolated D1 -> browser tree and scoped prompt.
 * Earlier out-of-scope cards expose accidental broadening of selection.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { readQueue } from "../src/core/queue.ts";

const base = "a/notes/";

/** Seed standalone card paths without accessing GitHub. */
async function seed(db, rows) {
  const insert =
    db.prepare(`INSERT INTO cards(id, slug, repository, path, due, suspended, prompt, answer)
    VALUES (?1, ?1, ?2, ?3, ?4, ?5, 'Q', 'A')`);
  await db.batch(
    rows.map(([id, path, due, repo = "a/notes", suspended = 0]) =>
      insert.bind(id, repo, path, due, suspended),
    ),
  );
}

test("active paths group standalone cards, retain future notes and follow moves", async (t) => {
  const db = await studyDatabase(t);
  const note = "My folder/sub/%20#.md";
  await seed(db, [
    ["a", note, 1],
    ["b", note, 2],
    ["c", "Alpha.md", Date.now() + 86400000],
    ["d", note, 3, "b/notes"],
    ["e", "gone.md", 0, "c/hidden", 1],
  ]);
  await db
    .prepare("UPDATE cards SET note = 'Reminder', hints = ?, explanation = ? WHERE id = 'a'")
    .bind('["First","Second"]', "Because")
    .run();
  const {
    tree,
    cards: [card],
  } = await readQueue(db, "");
  assert.equal(tree.due, 3);
  assert.deepEqual(
    tree.children.map((r) => [r.label, r.due]),
    [
      ["a/notes", 2],
      ["b/notes", 1],
    ],
  );
  const [root, folder] = tree.children[0].children;
  assert.deepEqual(root, { label: "Alpha", scope: base + "Alpha.md", due: 0, children: [] });
  assert.deepEqual((await readQueue(db, root.scope)).cards, []);
  assert.equal(folder.due, 2);
  assert.deepEqual(folder.children[0].children, [
    { label: "%20#", scope: base + note, due: 2, children: [] },
  ]);
  assert.equal(card.source, null);
  assert.equal(card.note, "Reminder");
  assert.deepEqual(card.hints, ["First", "Second"]);
  assert.equal(card.explanation, "Because");
  assert.equal(card.kind, "qa");
  assert.equal(card.path, "a/notes / My folder / sub / %20#");

  await db.prepare("UPDATE cards SET path = ? WHERE id = 'a'").bind("Moved.md").run();
  await db.prepare("UPDATE cards SET suspended = 1 WHERE id IN ('b','d')").run();
  const moved = await readQueue(db, folder.scope);
  assert.equal(moved.missing, true);
  assert.deepEqual(moved.cards, []);
  assert.deepEqual(
    moved.tree.children.map((r) => r.label),
    ["notes"],
  );
  assert.deepEqual(
    moved.tree.children[0].children.map((r) => r.label),
    ["Alpha", "Moved"],
  );
});

test("scopes narrow global due ordering by literal folder and exact note", async (t) => {
  const db = await studyDatabase(t);
  await seed(db, [
    ["z", "db/a_%25.md", 0, "b/notes"],
    ["y", "db-tools/x.md", 1],
    ["x", "db/aX%25.md", 2],
    ["b", "db/a_%25.md", 3],
    ["a", "db/a_%25.md", 3],
    ["w", "db/sub_%25/x.md", 5],
    ["v", "db/subX%25/x.md", 4],
  ]);
  assert.equal((await readQueue(db, "")).cards[0].id, "z");
  for (const [scope, id] of [
    ["a/notes", "y"],
    [base + "db/", "x"],
    [base + "db/sub_%25/", "w"],
    [base + "db/a_%25.md", "a"],
  ]) {
    const result = await readQueue(db, scope);
    assert.equal(result.missing, false);
    assert.equal(result.cards[0].id, id);
  }
});

test("queue reports current FSRS estimates without recording a review", async (t) => {
  const db = await studyDatabase(t);
  await seed(db, [["a", "A.md", 1]]);
  assert.equal((await readQueue(db, "")).cards[0].stats, null);

  const fsrs = JSON.stringify({
    state: 2,
    reps: 8,
    lapses: 1,
    stability: 10,
    difficulty: 6.3,
    last_review: new Date(Date.now() - 10 * 86400000),
    due: new Date(),
    scheduled_days: 10,
    learning_steps: 0,
  });
  await db.prepare("UPDATE cards SET fsrs = ? WHERE id = 'a'").bind(fsrs).run();
  const {
    cards: [card],
  } = await readQueue(db, "");
  assert.deepEqual(card.stats, {
    state: "Review",
    reviews: 8,
    lapses: 1,
    stability: 10,
    difficulty: 6.3,
    retrievability: 0.9,
  });
  assert.equal(card.fsrs, undefined);
  assert.equal(await db.prepare("SELECT fsrs FROM cards").first("fsrs"), fsrs);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM reviews").first("n"), 0);
});

test("queue batches ten cards by due then id and excludes only from selection", async (t) => {
  const db = await studyDatabase(t);
  const ids = [..."abcdefghijkl"];
  await seed(db, ids.map((id) => [id, "folder/" + id + ".md", id === "l" ? 0 : 1]).reverse());
  const scope = base + "folder/";
  const { cards } = await readQueue(db, scope);
  assert.deepEqual(
    cards.map(({ id }) => id),
    [..."labcdefghi"],
  );
  assert.equal(cards[1].path, "notes / folder / a");
  const next = await readQueue(db, scope, ["l", "b", "b", ""]);
  assert.deepEqual(
    next.cards.map(({ id }) => id),
    [..."acdefghijk"],
  );
  assert.equal(next.tree.due, 12);
});
