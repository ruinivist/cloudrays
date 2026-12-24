/*
 * Unrelated directory -> offline script -> diagnostics only.
 * A broken sibling must block validation without disclosing its contents.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("offline validation reads the whole checkout and leaves it unchanged", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "deck-"));
  t.after(() => rmSync(cwd, { recursive: true }));
  mkdirSync(join(cwd, "sr"));
  const run = (args = [resolve("scripts/flashcards.mjs"), "validate"]) =>
    spawnSync(process.execPath, args, { cwd, env: {}, encoding: "utf8" });
  writeFileSync(join(cwd, "note.md"), "original");
  writeFileSync(join(cwd, "sr/note.md"), "<!-- sr:id -->\n⟦answer⟧");
  assert.match(run().stdout, /1 cards/);
  writeFileSync(join(cwd, "sr/other.md"), "# Independent\n<!-- sr:other -->\n⟦answer⟧");
  const valid = run();
  assert.match(valid.stdout, /2 cards/);
  assert.equal(valid.stderr, "");
  writeFileSync(join(cwd, "sr/other.md"), "<!-- sr:id -->\n⟦secret");
  const invalid = run();
  assert.equal(invalid.status, 1);
  assert.equal(run([resolve("scripts/validate.mjs")]).status, 1);
  assert.match(invalid.stderr, /other.md:1: duplicate slug/);
  assert.match(invalid.stderr, /other.md:2: unmatched/);
  assert.doesNotMatch(invalid.stderr, /secret/);
  assert.equal(readFileSync(join(cwd, "note.md"), "utf8"), "original");
});
