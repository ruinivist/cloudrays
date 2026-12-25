/*
 * Standalone skill -> isolated notes checkout -> validated mirror-only commits.
 * Exercise the documented authoring commands with a staged note and local remote.
 * No network, Wrangler install, push or publication is needed for authoring.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { experimental_readRawConfig } from "wrangler";

test("rehearse documented Git commands for mirror-only creation and revision", (t) => {
  const root = mkdtempSync(join(tmpdir(), "authorship-"));
  t.after(() => rmSync(root, { recursive: true }));
  const skill = join(root, "flashcards");
  execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
  const instructions = readFileSync(join(skill, "SKILL.md"), "utf8");
  const add = ["--literal-pathspecs", "add", "--"];
  const commit = ["--literal-pathspecs", "commit", "--only"];
  const example = `git ${add.join(" ")} "$mirror" && git ${commit.join(" ")} -m "$subject" -m "$body" -- "$mirror"`;
  assert.ok(instructions.replace(/\s+/g, " ").includes(example));

  const cwd = join(root, "notes");
  mkdirSync(join(cwd, "sr"), { recursive: true });
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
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
  const validate = () =>
    execFileSync(process.execPath, [join(skill, "scripts/flashcards.mjs"), "validate"], {
      cwd,
      stdio: "pipe",
    });
  for (const [text, subject] of [
    ["first", "feat: add topic cards"],
    ["revised", "NOTES: clarify topic"],
  ]) {
    assert.equal(git("--literal-pathspecs", "status", "--porcelain", "--", mirror), "");
    writeFileSync(join(cwd, mirror), `<!-- sr:topic -->\n⟦${text}⟧`);
    validate();
    git(...add, mirror);
    git(...commit, "-m", subject, "-m", "Clarify the recall target.", "--", mirror);
    assert.equal(git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"), mirror);
    assert.match(git("show", `HEAD:${mirror}`), /<!-- sr:topic -->/);
    assert.equal(git("diff", "--cached"), staged);
    assert.equal(git("diff"), unstaged);
  }
  const head = git("rev-parse", "HEAD");
  writeFileSync(join(cwd, mirror), "⟦unmarked⟧");
  assert.ok(git("--literal-pathspecs", "status", "--porcelain", "--", mirror));
  assert.throws(validate);
  assert.equal(git("rev-parse", "HEAD"), head);
});

test("upgrading a skill removes local review and preserves preview and sync", (t) => {
  const root = mkdtempSync(join(tmpdir(), "skill-"));
  t.after(() => rmSync(root, { recursive: true }));
  const skill = join(root, "skill");
  const build = () => execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
  build();

  // Simulate the previous bundle and upgrade it in place.
  writeFileSync(join(skill, "wrangler.study.jsonc"), "{}");
  mkdirSync(join(skill, "dist/study"));
  mkdirSync(join(skill, "dist/preview/assets"), { recursive: true });
  writeFileSync(join(skill, "dist/preview/assets/preview-old.js"), "");
  mkdirSync(join(skill, "browser"));
  mkdirSync(join(skill, "src/study"), { recursive: true });
  writeFileSync(join(skill, "src/local-study.ts"), "");
  build();
  for (const file of [
    "wrangler.study.jsonc",
    "src/local-study.ts",
    "src/study-http.ts",
    "src/study/queue.ts",
    "src/study/review.ts",
    "src/study",
    "browser",
    "dist/study",
    "dist/preview/assets/preview-old.js",
  ]) {
    assert.equal(existsSync(join(skill, file)), false, file);
  }

  const run = (command) =>
    execFileSync(process.execPath, [join(skill, "scripts/flashcards.mjs"), command], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
  assert.equal(run("--help").trim(), "Usage: flashcards validate | preview [sr/path.md] | sync");
  assert.ok(existsSync(join(skill, "dist/preview/preview.html")));
  const config = JSON.parse(readFileSync(join(skill, "scripts/wrangler.json"), "utf8"));
  assert.deepEqual(Object.keys(config).sort(), ["compatibility_date", "d1_databases", "name"]);
  const hosted = experimental_readRawConfig({ config: "wrangler.jsonc" }).rawConfig;
  const target = hosted.d1_databases.find((db) => db.binding === "STUDY_DB");
  assert.deepEqual(config.d1_databases, [{ ...target, remote: true }]);
});
