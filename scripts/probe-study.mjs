/*
 * Disposable remote D1 only: run from outside the project with name and UUID.
 *
 *   temporary config -> Wrangler remote binding -> guarded batch -> readback
 *
 * A failed second statement must roll back the first. Never reuse the test DB.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy } from "wrangler";

const [, , database_name, database_id] = process.argv;
assert.match(database_name, /^cloudrays-study-test-\d+$/);
assert.match(database_id, /^[a-f0-9-]{36}$/);
assert.notEqual(database_id, "e768ae1f-87d1-41c5-9e14-7685fae172b0");

const dir = await mkdtemp(join(tmpdir(), "study-probe-"));
const configPath = join(dir, "wrangler.json");
try {
  await writeFile(configPath, JSON.stringify({
    name: "study-probe", compatibility_date: "2026-01-01",
    d1_databases: [{ binding: "STUDY_DB", database_name, database_id, remote: true }],
  }));
  const proxy = await getPlatformProxy({ configPath, persist: false, envFiles: [], remoteBindings: true });
  try {
    const db = proxy.env.STUDY_DB;
    const key = "owner's deck";
    await db.prepare("CREATE TABLE probe (repo TEXT PRIMARY KEY, generation INTEGER, winner TEXT)").run();
    await db.prepare("INSERT INTO probe VALUES (?, 0, NULL)").bind(key).run();
    const read = db.prepare("SELECT generation, winner FROM probe WHERE repo = ?").bind(key);
    const advance = db.prepare("UPDATE probe SET generation = 1 WHERE repo = ? AND generation = 0").bind(key);

    await assert.rejects(db.batch([advance, db.prepare("INSERT INTO probe VALUES (?, 2, NULL)").bind(key)]), /UNIQUE/i);
    assert.deepEqual(await read.first(), { generation: 0, winner: null });

    const results = await Promise.all(["first", "second"].map(winner => db.batch([
      db.prepare("UPDATE probe SET winner = ? WHERE repo = ? AND generation = 0").bind(winner, key),
      advance,
    ])));
    assert.deepEqual(results.map(batch => batch.map(row => row.meta.changes)).sort(), [[0, 0], [1, 1]]);
    const winner = results[0][1].meta.changes ? "first" : "second";
    assert.deepEqual(await read.first(), { generation: 1, winner });
    console.log("Remote D1 batch checks passed:", database_name, winner);
  } finally {
    await proxy.dispose();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
