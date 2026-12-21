/*
 * Legacy SQLite -> verified backup -> forward cutover -> restore.
 * Keep unrelated reviews intact and exercise the original schema unchanged.
 */
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import test from "node:test";

test("a populated legacy database can be restored after one-time cleanup", async t => {
  const dir = mkdtempSync(join(tmpdir(), "study-backup-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0001_study.sql", "utf8"));
  db.exec(`INSERT INTO cards VALUES ('old', 'note', 'Q', 'A', 2, 42, '{}');
    INSERT INTO reviews VALUES ('r', 'old', 1, 'Good', 10, 42), ('u', 'unlinked', 1, 'Easy', 11, 43);`);
  const before = [db.prepare("SELECT * FROM cards").all(), db.prepare("SELECT * FROM reviews").all()];
  const path = join(dir, "backup.db");
  await backup(db, path);
  const restored = new DatabaseSync(path);
  assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  db.exec(readFileSync("migrations/0002_mirrors.sql", "utf8"));
  assert.deepEqual(db.prepare("SELECT * FROM cards").all(), []);
  assert.deepEqual(db.prepare("SELECT id FROM reviews").all().map(row => row.id), ["u"]);
  assert.deepEqual([restored.prepare("SELECT * FROM cards").all(), restored.prepare("SELECT * FROM reviews").all()], before);
  restored.close();
  db.close();
});
