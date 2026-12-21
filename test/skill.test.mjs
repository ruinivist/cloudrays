/*
 * Standalone skill -> isolated notes checkout -> validated mirror-only commits.
 * Exercise the documented authoring commands with a staged note and local remote.
 * No network, Wrangler install, push or publication is needed for authoring.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("portable authoring preserves a staged note and isolates creation and revision", t => {
  const root = mkdtempSync(join(tmpdir(), "authorship-"));
  t.after(() => rmSync(root, { recursive: true }));
  const skill = join(root, "flashcards");
  execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
  const instructions = readFileSync(join(skill, "SKILL.md"), "utf8");
  assert.match(instructions, /If declined,\s+missing or ambiguous, stop/);
  const cwd = join(root, "notes");
  mkdirSync(join(cwd, "sr"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const mirror = "sr/Topic [1].md";
  const note = "Topic [1].md";
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.org");
  writeFileSync(join(cwd, note), "original");
  git("add", ".");
  git("commit", "-m", "initial");
  writeFileSync(join(cwd, note), "staged note");
  git("add", ".");
  writeFileSync(join(cwd, note), "additional unstaged work");
  const staged = git("diff", "--cached");
  const unstaged = git("diff");
  const validate = () => execFileSync(process.execPath, [join(skill, "scripts/validate.mjs")], { cwd, stdio: "pipe" });
  for (const [text, subject] of [["first", "feat: add topic cards"], ["revised", "NOTES: clarify topic"]]) {
    assert.equal(git("--literal-pathspecs", "status", "--porcelain", "--", mirror), "");
    writeFileSync(join(cwd, mirror), `<!-- sr:topic -->\n==${text}==`);
    validate();
    git("--literal-pathspecs", "add", "--", mirror);
    git("--literal-pathspecs", "commit", "--only", "-m", subject, "-m", "Clarify the recall target.", "--", mirror);
    assert.equal(git("log", "-1", "--format=%s"), subject);
    assert.equal(git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"), mirror);
    assert.match(git("show", `HEAD:${mirror}`), /<!-- sr:topic -->/);
    assert.equal(git("diff", "--cached"), staged);
    assert.equal(git("diff"), unstaged);
  }
  const head = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, mirror), "==unmarked==");
  assert.ok(git("--literal-pathspecs", "status", "--porcelain", "--", mirror));
  assert.throws(validate);
  assert.equal(git("rev-parse", "HEAD"), head);
});
