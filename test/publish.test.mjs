/*
 * Local Git origin + local D1 -> exact publication preview and apply.
 * Simulate GitHub transport with a fixture-only URL rewrite, never network access.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { receipt, snapshot } from "../scripts/study/sync.mjs";
import { preview, publish } from "../src/study/publish.ts";
import { studyDatabase } from "../fixtures/study-db.mjs";
import { get_due_cards, record_fsrs_review } from "../src/study/review.ts";

test("preview fetches pushed main only and fails closed on invalid or missing snapshots", t => {
  const cwd = mkdtempSync(join(tmpdir(), "preview-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.org");
  git("init", "--bare", ".git/remote");
  const url = "https://github.com/Owner/Notes.git";
  git("remote", "add", "origin", url);
  git("config", `url.${cwd}/.git/remote.insteadOf`, url);
  mkdirSync(join(cwd, "sr"));
  writeFileSync(join(cwd, "a.md"), "note");
  writeFileSync(join(cwd, "sr/a.md"), "<!-- sr:a -->\n==first==");
  git("add", ".");
  git("commit", "-m", "initial");
  git("push", "origin", "main");
  writeFileSync(join(cwd, "sr/a.md"), "==invalid==");
  const warn = t.mock.method(console, "warn", () => {});
  const deck = snapshot(cwd);
  assert.equal(deck.repository, "owner/notes");
  assert.equal(deck.cards[0].answer, "first");
  assert.match(warn.mock.calls[0].arguments[0], /excluded/);
  git("commit", "-am", "invalid");
  git("push", "origin", "main");
  assert.throws(() => snapshot(cwd), /missing or invalid slug/);
  git("rm", "sr/a.md");
  git("commit", "-m", "empty");
  git("push", "origin", "main");
  assert.deepEqual(snapshot(cwd).cards, []);
  rmSync(join(cwd, ".git/remote"), { recursive: true });
  assert.throws(() => snapshot(cwd), /fetch/);
});

const card = { slug: "a", source: "source", kind: "qa", hints: [], prompt: "Q", answer: "A" };

test("read-only diff distinguishes changes and an explicitly empty deck", async t => {
  const db = await studyDatabase(t);
  for (const slug of ["b", "c", "d", "e"]) {
    await db.prepare(`INSERT INTO cards(id, repository, slug, source, prompt, answer, due, suspended)
      VALUES (?1, 'repo', ?1, 'source', 'Q', 'A', 0, ?2)`).bind(slug, Number(slug === "c")).run();
  }
  const before = await db.prepare("SELECT * FROM cards").all();
  const plan = await preview(db, "repo", "main", [card, { ...card, slug: "b", prompt: "edited" },
    { ...card, slug: "c" }, { ...card, slug: "e" }]);
  assert.deepEqual(plan.changes.map(c => c.action), ["add", "edit", "restore", "suspend"]);
  assert.equal((await preview(db, "repo", "main", [])).changes.length, 3);
  assert.deepEqual((await preview(db, "repo", "main", ["b", "d", "e"].map(slug => ({ ...card, slug })))).changes, []);
  assert.deepEqual((await db.prepare("SELECT * FROM cards").all()).results, before.results);
  assert.equal(await db.prepare("SELECT * FROM publications").first(), null);
});

test("apply requires the stored preview and approval of this exact target and plan", t => {
  const dir = mkdtempSync(join(tmpdir(), "approval-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const target = { database_id: "test" };
  const plan = { repository: "notes", sha: "a", generation: 1, changes: [card] };
  const digest = receipt(target, plan, dir);
  receipt(target, plan, dir, digest);
  for (const change of [{ repository: "other" }, { sha: "b" }, { generation: 2 }, { changes: [] }]) {
    assert.throws(() => receipt(target, { ...plan, ...change }, dir, digest), /stale/);
  }
  assert.throws(() => receipt({ database_id: "other" }, plan, dir, digest), /stale/);
  writeFileSync(join(dir, "test-notes.receipt"), "altered");
  assert.throws(() => receipt(target, plan, dir, digest), /stale/);
  rmSync(join(dir, "test-notes.receipt"));
  assert.throws(() => receipt(target, plan, dir, digest), /ENOENT/);
});

test("one publisher wins; edits preserve concurrent ratings and failures roll back", async t => {
  const db = await studyDatabase(t);
  const first = await preview(db, "repo", "first", [card]);
  const attempts = await Promise.allSettled([publish(db, first), publish(db, first)]);
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  await assert.rejects(publish(db, first), /Stale/);
  const question = await get_due_cards(db);
  const edit = await preview(db, "repo", "second", [{ ...card, answer: "changed" }]);
  const due = await record_fsrs_review(db, question, "Good");
  await publish(db, edit);
  const read = () => db.prepare("SELECT * FROM cards WHERE repository = 'repo'").first();
  const updated = await read();
  assert.equal(updated.version, 3);
  assert.equal(updated.answer, "changed");
  assert.equal(updated.due, due);
  assert.ok(updated.fsrs);
  await publish(db, await preview(db, "other", "first", [card]));
  await db.prepare(`CREATE TRIGGER fail BEFORE UPDATE ON publications
    BEGIN SELECT RAISE(ABORT, 'publication failed'); END`).run();
  const remove = await preview(db, "repo", "third", []);
  await assert.rejects(publish(db, remove), /publication failed/);
  assert.deepEqual(await read(), updated);
  assert.deepEqual(await preview(db, "repo", "third", []), remove);
  await db.prepare("DROP TRIGGER fail").run();
  await assert.rejects(publish(db, { ...remove, changes: Array(50).fill(remove.changes[0]) }), /Too many/);
  await publish(db, remove);
  assert.equal((await read()).suspended, 1);
  assert.equal(await db.prepare("SELECT suspended FROM cards WHERE repository='other'").first("suspended"), 0);
});
