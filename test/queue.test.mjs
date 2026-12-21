/*
 * Published URLs -> isolated D1 -> browser tree and Discord prompt.
 * Earlier out-of-scope cards expose accidental broadening of selection.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { readQueue } from "../src/study/queue.ts";
import { get_due_cards } from "../src/study/review.ts";

const base = "https://github.com/a/notes/blob/main/";

/** Seed published source paths without accessing GitHub. */
async function seed(db, rows) {
  const insert = db.prepare(`INSERT INTO cards(id, slug, repository, source, due, suspended, prompt, answer)
    VALUES (?1, ?1, ?2, ?3, ?4, ?5, 'Q', 'A')`);
  await db.batch(rows.map(([id, path, due, repo = "a/notes", suspended = 0]) =>
    insert.bind(id, repo, `https://github.com/${repo}/blob/main/${path}`, due, suspended)));
}

test("active paths combine headings, retain future notes and follow moves", async t => {
  const db = await studyDatabase(t);
  const note = "My%20folder/sub/%2520%23.md";
  await seed(db, [
    ["a", note + "#one", 1], ["b", note + "#two", 2],
    ["c", "Alpha.md", Date.now() + 86400000], ["d", note, 3, "b/notes"],
    ["e", "gone.md", 0, "c/hidden", 1],
  ]);
  const { tree, card } = await readQueue(db, "");
  assert.equal(tree.due, 3);
  assert.deepEqual(tree.children.map(r => [r.label, r.due]), [["a/notes", 2], ["b/notes", 1]]);
  const [root, folder] = tree.children[0].children;
  assert.deepEqual(root, { label: "Alpha", scope: base + "Alpha.md", due: 0, children: [] });
  assert.equal((await readQueue(db, root.scope)).card, null);
  assert.equal(folder.due, 2);
  assert.deepEqual(folder.children[0].children, [{ label: "%20#", scope: base + note, due: 2, children: [] }]);
  assert.equal(card.path, "a/notes / My folder / sub / %20#");

  await db.prepare("UPDATE cards SET source = ? WHERE id = 'a'").bind(base + "Moved.md").run();
  await db.prepare("UPDATE cards SET suspended = 1 WHERE id IN ('b','d')").run();
  const moved = await readQueue(db, folder.scope);
  assert.equal(moved.missing, true);
  assert.equal(moved.card, null);
  assert.deepEqual(moved.tree.children.map(r => r.label), ["notes"]);
  assert.deepEqual(moved.tree.children[0].children.map(r => r.label), ["Alpha", "Moved"]);
});

test("scopes narrow global due ordering by literal folder and exact note", async t => {
  const db = await studyDatabase(t);
  await seed(db, [
    ["z", "db/a_%25.md", 0, "b/notes"], ["y", "db-tools/x.md", 1],
    ["x", "db/aX%25.md", 2], ["b", "db/a_%25.md#two", 3], ["a", "db/a_%25.md#one", 3],
    ["w", "db/sub_%25/x.md", 5], ["v", "db/subX%25/x.md", 4],
  ]);
  const { path, ...global } = (await readQueue(db, "")).card;
  assert.deepEqual(global, await get_due_cards(db));
  assert.equal(global.id, "z");
  for (const [scope, id] of [
    ["a/notes", "y"], [base + "db/", "x"], [base + "db/sub_%25/", "w"], [base + "db/a_%25.md", "a"],
  ]) {
    const result = await readQueue(db, scope);
    assert.equal(result.missing, false);
    assert.equal(result.card.id, id);
  }
});
