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
import { snapshot } from "../scripts/study/sync.mjs";
import { preview } from "../src/study/publish.ts";
import { studyDatabase } from "../fixtures/study-db.mjs";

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
