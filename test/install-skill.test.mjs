/*
 * Temporary PATH -> explicit decision -> optional symlink
 * Exercise approval, refusal and occupied names without touching the user's bin.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { offerShortcut } from "../scripts/install-skill.mjs";

test("shortcut needs approval and preserves an existing installation", async (t) => {
  const bin = mkdtempSync(join(tmpdir(), "shortcut-"));
  t.after(() => rmSync(bin, { recursive: true }));
  const cli = join(bin, "cli.mjs");
  const link = join(bin, "flashcards");
  writeFileSync(cli, "");

  await offerShortcut(cli, bin, bin, () => false);
  assert.equal(existsSync(link), false);
  await offerShortcut(cli, bin, bin, (destination) => {
    assert.equal(destination, link);
    return true;
  });
  assert.equal(readlinkSync(link), cli);
  await offerShortcut(cli, bin, bin, assert.fail);
  assert.equal(readlinkSync(link), cli);
});

test("unavailable PATH and dangling links never prompt or overwrite", async (t) => {
  const bin = mkdtempSync(join(tmpdir(), "occupied-"));
  t.after(() => rmSync(bin, { recursive: true }));
  const cli = join(bin, "cli.mjs");
  const link = join(bin, "flashcards");
  await offerShortcut(cli, bin, join(bin, "other"), assert.fail);
  symlinkSync("missing", link);
  await offerShortcut(cli, bin, bin, assert.fail);
  assert.equal(readlinkSync(link), "missing");
});
