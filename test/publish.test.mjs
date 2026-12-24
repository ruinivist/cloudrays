/*
 * Local Git origin + local D1 -> exact publication preview and apply.
 * Disable Git transport to verify local publication never needs a remote.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { reviewChanges, snapshot } from "../scripts/sync.mjs";
import { checked } from "../scripts/validate.mjs";
import { applyPublication, planPublication } from "../src/study/publish.ts";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { readQueue } from "../src/study/queue.ts";
import { recordReview } from "../src/study/review.ts";

/** Start with a clean single-card checkout without a reachable remote. */
function notesRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "preview-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.org");
  git("config", "protocol.allow", "never");
  const url = "https://github.com/Owner/Notes.git";
  git("remote", "add", "origin", url);
  mkdirSync(join(cwd, "sr"));
  writeFileSync(join(cwd, "a.md"), "note");
  writeFileSync(join(cwd, "sr/a.md"), "<!-- sr:a -->\n⟦first⟧");
  git("add", ".");
  git("commit", "-m", "initial");
  return { cwd, git };
}

test("sync counts excluded changes once per status entry and stays quiet on clean HEAD", (t) => {
  const { cwd, git } = notesRepo(t);
  const warn = t.mock.method(console, "warn", () => {});
  const deck = snapshot(cwd);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(deck.repository, "owner/notes");

  writeFileSync(join(cwd, "sr/a.md"), "⟦invalid⟧");
  git("add", "sr/a.md");
  writeFileSync(join(cwd, "sr/a.md"), "more edits");
  assert.deepEqual(snapshot(cwd), deck);
  assert.match(warn.mock.calls[0].arguments[0], /^1 uncommitted change is excluded/);

  git("mv", "a.md", "new name.md");
  writeFileSync(join(cwd, "extra\nnote.md"), "untracked");
  assert.deepEqual(snapshot(join(cwd, "sr")), deck);
  assert.match(warn.mock.calls[1].arguments[0], /^3 uncommitted changes are excluded/);
  assert.equal(warn.mock.callCount(), 2);
});

test("invalid committed mirrors block sync and committed removals yield an empty deck", (t) => {
  const { cwd, git } = notesRepo(t);
  writeFileSync(join(cwd, "sr/a.md"), "⟦invalid⟧");
  git("commit", "-am", "invalid");
  assert.throws(() => snapshot(cwd), /missing or invalid slug/);
  git("rm", "sr/a.md");
  git("commit", "-m", "empty");
  assert.deepEqual(snapshot(cwd).cards, []);
});

test("committed note presence changes the link without changing the card or scope", async (t) => {
  const db = await studyDatabase(t);
  const { cwd, git } = notesRepo(t);
  const scope = "owner/notes/a.md";
  const sync = async () => {
    const { repository, sha, cards } = snapshot(cwd);
    await applyPublication(db, await planPublication(db, repository, sha, cards));
    return (await readQueue(db, scope)).card;
  };

  git("mv", "a.md", "b.md");
  git("commit", "-m", "standalone");
  const standalone = await sync();
  assert.equal(standalone.source, null);
  assert.equal(standalone.path, "notes / a");

  git("mv", "b.md", "a.md");
  git("commit", "-m", "link");
  const linked = await sync();
  assert.equal(linked.id, standalone.id);
  assert.equal(linked.source, "https://github.com/owner/notes/blob/main/a.md");

  git("rm", "a.md");
  git("commit", "-m", "unlink");
  const unlinked = await sync();
  assert.equal(unlinked.id, standalone.id);
  assert.equal(unlinked.source, null);
});

const card = {
  slug: "a",
  path: "File.md",
  source: null,
  kind: "qa",
  hints: [],
  prompt: "Q",
  answer: "A",
  explanation: null,
};

test("read-only diff distinguishes changes and an explicitly empty deck", async (t) => {
  const db = await studyDatabase(t);
  for (const slug of ["b", "c", "d", "e"]) {
    await db
      .prepare(
        `INSERT INTO cards(id, repository, slug, path, prompt, answer, due, suspended)
      VALUES (?1, 'repo', ?1, 'File.md', 'Q', 'A', 0, ?2)`,
      )
      .bind(slug, Number(slug === "c"))
      .run();
  }
  const before = await db.prepare("SELECT * FROM cards").all();
  const plan = await planPublication(db, "repo", "main", [
    card,
    { ...card, slug: "b", prompt: "edited" },
    { ...card, slug: "c" },
    { ...card, slug: "e" },
  ]);
  assert.deepEqual(
    plan.changes.map((c) => c.action),
    ["add", "edit", "restore", "suspend"],
  );
  assert.equal((await planPublication(db, "repo", "main", [])).changes.length, 3);
  assert.deepEqual(
    (
      await planPublication(
        db,
        "repo",
        "main",
        ["b", "d", "e"].map((slug) => ({ ...card, slug })),
      )
    ).changes,
    [],
  );
  assert.deepEqual((await db.prepare("SELECT * FROM cards").all()).results, before.results);
  assert.equal(await db.prepare("SELECT * FROM publications").first(), null);
});

test("sync publishes unpushed commits, rejects moved HEAD and restores detached revisions", async (t) => {
  const db = await studyDatabase(t);
  const { cwd, git } = notesRepo(t);
  const target = { database_name: "local", database_id: "test" };
  t.mock.method(console, "log", () => {});
  const original = snapshot(cwd);
  await reviewChanges(db, target, cwd, original, () => false);
  assert.equal(await db.prepare("SELECT * FROM publications").first(), null);

  await assert.rejects(
    reviewChanges(db, target, cwd, original, () => {
      git("checkout", "-b", "draft");
      writeFileSync(join(cwd, "sr/a.md"), "<!-- sr:a -->\n⟦second⟧");
      git("commit", "-am", "second");
      return true;
    }),
    /Local HEAD or repository changed/,
  );
  assert.equal(await db.prepare("SELECT * FROM publications").first(), null);

  const latest = snapshot(cwd);
  assert.equal(latest.branch, "draft");
  await reviewChanges(db, target, cwd, latest, () => true);
  assert.equal((await db.prepare("SELECT answer FROM cards").first()).answer, "second");
  const state = async () =>
    Promise.all(
      ["cards", "publications"].map(
        async (table) => (await db.prepare(`SELECT * FROM ${table}`).all()).results,
      ),
    );
  const published = await state();
  git("commit", "--allow-empty", "-m", "unchanged deck");
  await reviewChanges(db, target, cwd, snapshot(cwd), assert.fail);
  assert.deepEqual(await state(), published);

  git("checkout", "--detach", original.sha);
  const detached = snapshot(cwd);
  assert.equal(detached.branch, "HEAD");
  const origin = git("remote", "get-url", "origin").toString().trim();
  await assert.rejects(
    reviewChanges(db, target, cwd, detached, () => {
      git("remote", "set-url", "origin", "https://github.com/Owner/Other.git");
      return true;
    }),
    /Local HEAD or repository changed/,
  );
  assert.equal(snapshot(cwd).sha, detached.sha);
  assert.deepEqual(await state(), published);
  git("remote", "set-url", "origin", origin);

  await reviewChanges(db, target, cwd, detached, () => true);
  assert.equal((await db.prepare("SELECT answer FROM cards").first()).answer, "first");
});

test("one publisher wins; edits preserve concurrent ratings and failures roll back", async (t) => {
  const db = await studyDatabase(t);
  const first = await planPublication(db, "repo", "first", [card]);
  const attempts = await Promise.allSettled([
    applyPublication(db, first),
    applyPublication(db, first),
  ]);
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  await assert.rejects(applyPublication(db, first), /Stale/);
  const question = (await readQueue(db, "")).card;
  const edit = await planPublication(db, "repo", "second", [
    { ...card, answer: "changed", explanation: "Reason" },
  ]);
  const due = await recordReview(db, question, "Good");
  await applyPublication(db, edit);
  const read = () => db.prepare("SELECT * FROM cards WHERE repository = 'repo'").first();
  const updated = await read();
  assert.equal(updated.version, 3);
  assert.equal(updated.answer, "changed");
  assert.equal(updated.explanation, "Reason");
  assert.equal(updated.due, due);
  assert.ok(updated.fsrs);
  await applyPublication(db, await planPublication(db, "other", "first", [card]));
  await db
    .prepare(
      `CREATE TRIGGER fail BEFORE UPDATE ON publications
    BEGIN SELECT RAISE(ABORT, 'publication failed'); END`,
    )
    .run();
  const remove = await planPublication(db, "repo", "third", []);
  await assert.rejects(applyPublication(db, remove), /publication failed/);
  assert.deepEqual(await read(), updated);
  assert.deepEqual(await planPublication(db, "repo", "third", []), remove);
  await db.prepare("DROP TRIGGER fail").run();
  await applyPublication(db, remove);
  assert.equal((await read()).suspended, 1);
  assert.equal(
    await db.prepare("SELECT suspended FROM cards WHERE repository='other'").first("suspended"),
    0,
  );
});

test("one authored card retains identity, history and schedule across the full lifecycle", async (t) => {
  const db = await studyDatabase(t);
  const repo = "fixture/notes";
  const read = () => db.prepare("SELECT * FROM cards").first();
  const history = () =>
    db
      .prepare("SELECT * FROM reviews")
      .all()
      .then((result) => result.results);
  /** Parse each revision the way the portable skill does, including a valid empty deck. */
  async function commit(revision, path, text) {
    const files = new Map();
    if (path) {
      files.set(path, "# Topic");
      files.set(`sr/${path}`, `# Topic\n<!-- sr:stable -->\n${text}`);
    }
    const plan = await planPublication(db, repo, revision, checked(repo, files));
    await applyPublication(db, plan);
    return read();
  }
  const original = await commit("first", "One.md", "⟦one⟧ then ⟦two⟧");
  assert.deepEqual(await history(), []);
  const question = (await readQueue(db, "")).card;
  assert.equal(question.prompt, "[...] then [...]");
  assert.equal(question.answer, "one then two");
  const due = await recordReview(db, question, "Good");
  assert.equal((await readQueue(db, "")).card, null);
  const rated = await read();
  const reviews = await history();
  assert.equal(reviews.length, 1);
  const text = "⟦one⟧ before ⟦two⟧";
  const edited = await commit("edit", "One.md", text);
  const moved = await commit("move", "Two.md", text);
  assert.match(moved.source, /Two.md$/);
  const unchanged = await commit("same", "Two.md", text);
  assert.deepEqual(unchanged, moved);
  const suspended = await commit("empty");
  assert.equal(suspended.suspended, 1);
  const restored = await commit("restore", "Two.md", text);
  assert.equal(restored.suspended, 0);
  assert.deepEqual(
    [edited, moved, suspended, restored].map((row) => row.version),
    [3, 4, 5, 6],
  );
  for (const row of [edited, moved, suspended, restored]) {
    assert.equal(row.id, original.id);
    assert.equal(row.due, due);
    assert.equal(row.fsrs, rated.fsrs);
    assert.equal(await recordReview(db, { id: row.id, version: row.version - 1 }, "Again"), null);
  }
  assert.deepEqual(await history(), reviews);
});
