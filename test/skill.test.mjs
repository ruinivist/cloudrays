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

test("rehearse documented Git commands for mirror-only creation and revision", t => {
  const root = mkdtempSync(join(tmpdir(), "authorship-"));
  t.after(() => rmSync(root, { recursive: true }));
  const skill = join(root, "flashcards");
  execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
  const instructions = readFileSync(join(skill, "SKILL.md"), "utf8");
  assert.match(instructions, /explicit owner approval[\s\S]*?answer yes in the same session/i);
  const add = ["--literal-pathspecs", "add", "--"];
  const commit = ["--literal-pathspecs", "commit", "--only"];
  const example = `git ${add.join(" ")} "$mirror" && git ${commit.join(" ")} -m "$subject" -m "$body" -- "$mirror"`;
  assert.ok(instructions.replace(/\s+/g, " ").includes(example));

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
  const validate = () => execFileSync(process.execPath, [join(skill, "scripts/flashcards.mjs"), "validate"], { cwd, stdio: "pipe" });
  for (const [text, subject] of [["first", "feat: add topic cards"], ["revised", "NOTES: clarify topic"]]) {
    assert.equal(git("--literal-pathspecs", "status", "--porcelain", "--", mirror), "");
    writeFileSync(join(cwd, mirror), `<!-- sr:topic -->\n==${text}==`);
    validate();
    git(...add, mirror);
    git(...commit, "-m", subject, "-m", "Clarify the recall target.", "--", mirror);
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

test("study starts bundled Wrangler from outside Git and rejects overrides", t => {
  const root = mkdtempSync(join(tmpdir(), "study-"));
  t.after(() => rmSync(root, { recursive: true }));
  const skill = join(root, "skill");
  execFileSync(process.execPath, ["scripts/build-skill.mjs", skill]);
  const cli = join(skill, "scripts/flashcards.mjs");
  const bin = join(skill, "node_modules/wrangler/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "wrangler.js"), `
    import assert from "node:assert/strict";
    import { accessSync } from "node:fs";
    assert.deepEqual(process.argv.slice(2), ["dev", "--config", "wrangler.study.jsonc", "--ip", "127.0.0.1", "--port", "8787"]);
    assert.equal(process.env.X_LOCAL_EXPLORER, "false");
    assert.equal(process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV, "false");
    for (const file of ["wrangler.study.jsonc", "src/local-study.ts", "src/study-http.ts", "dist/study/index.html", "dist/study/assets"]) accessSync(file);
  `);
  const run = (...args) => execFileSync(process.execPath, [cli, "study", ...args], {
    cwd: root, encoding: "utf8", stdio: "pipe",
  });
  assert.match(run(), /live D1 schedule/);
  assert.throws(() => run("--ip", "0.0.0.0"), /Usage: flashcards/);
});
