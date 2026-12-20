/*
 * Local GitHub responses for the real StudyAgent and SQLite FTS5.
 *
 *   test -> agent.repo -> authenticated API -> temporary archive link
 *                |                              |
 *             SQLite <--- complete snapshot or blocked response
 *
 * Use a separate Worker entry so no live GitHub request is possible.
 * Holding an archive lets removal and re-registration finish before it.
 */

import assert from "node:assert/strict";
import { packTar } from "modern-tar";
import { StudyAgent as ProductionAgent } from "../src/index.ts";
import { noteTools } from "../src/tools/notes.ts";
import { enrollCards } from "../src/tools/study.ts";
export { default } from "../src/index.ts";

const repo = "ruinivist/notes";
const main = "a".repeat(40);
const next = "b".repeat(40);
let revision = main;
let files = { "one.md": "ordinary prose", "old.md": "obsolete" };
let blocked;
let heldSignal;
let failure;
let requests = 0;

globalThis.fetch = async (url, { signal, headers, redirect, method = "GET" }) => {
  requests++;
  const { hostname, pathname } = new URL(url);
  const auth = new Headers(headers).get("Authorization");
  assert.equal(method, "GET");
  assert.equal(redirect, "manual");
  if (hostname === "api.github.com") {
    assert.equal(auth, "Bearer fake");
    const name = pathname.split("/").slice(2, 4).join("/");
    if (pathname.endsWith("/branches/main")) return Response.json({ name: "main", commit: { sha: revision } });
    if (pathname === `/repos/${name}/tarball/${revision}`) {
      return Response.redirect(`https://codeload.github.com/${name}/legacy.tar.gz/${revision}?token=fake`, 302);
    }
    assert.equal(pathname, `/repos/${name}`);
    return Response.json({
      owner: { login: "ruinivist" }, full_name: name, private: name === "ruinivist/private",
      default_branch: name === "ruinivist/other" ? "dev" : "main",
    });
  }

  assert.equal(auth, null);
  const name = pathname.split("/")[2];
  assert.equal(String(url), `https://codeload.github.com/ruinivist/${name}/legacy.tar.gz/${revision}?token=fake`);
  const root = `ruinivist-${name}-${revision.slice(0, 7)}/`;
  const tar = await packTar([
    { header: { name: root, type: "directory", size: 0 } },
    ...Object.entries(files).map(([path, text]) => {
      const body = new TextEncoder().encode(text);
      return { header: { name: root + path, size: body.length }, body };
    }),
  ]);
  if (blocked) {
    const gate = blocked;
    blocked = undefined;
    heldSignal = signal;
    gate.started.resolve();
    await gate.release.promise;
  }
  const body = new Response(failure ? tar.slice(0, -1024) : tar).body;
  return new Response(body.pipeThrough(new CompressionStream("gzip")));
};

/** Exercise the production repo command and inspect its actual SQLite results. */
export class StudyAgent extends ProductionAgent {
  /** Use the same ID when simulating a second delivery of a signed command. */
  repo(action, name, runId, interactionId = runId, expiresAt = Date.now() + 300_000) {
    return super.repo(action, name, runId, interactionId, expiresAt);
  }

  /** Read keyword matches across the persisted index. */
  matches(word) {
    return this.ctx.storage.sql.exec(
      "SELECT repo, path, revision FROM notes WHERE notes MATCH ? ORDER BY repo, path", word,
    ).toArray();
  }

  /** Exercise the full Markdown budget through Workers gzip and SQLite FTS5. */
  async checkLargeArchive() {
    // Fill both budgets, including a single SQLite row just under 5 MiB.
    const text = "searchable";
    files = Object.fromEntries(Array.from({ length: 999 }, (_, i) => [`chapter/${i}.md`, text]));
    const remaining = 5 * 1024 * 1024 - 999 * text.length;
    files["large.md"] = text.padEnd(remaining, " notes");
    assert.match(await this.repo("add", repo, "large"), /Indexed 1000/);
    assert.equal(requests, 4);
    assert.equal(this.matches("searchable").length, 1000);
    const row = this.ctx.storage.sql.exec("SELECT length(content) AS size FROM notes WHERE path = 'large.md'").one();
    assert.equal(row.size, remaining);
  }

  /** Check allowlisting, manual refresh, failure recovery, and card isolation. */
  async checkMirror() {
    const sql = this.ctx.storage.sql;
    for (const bad of ["ruinivist/..", "https://github.com/ruinivist/notes", "ruinivist/notes?ref=x", "ruinivist/a/b"]) {
      assert.match(await this.repo("add", bad, "invalid"), /owner\/repo/);
    }
    assert.match(await this.repo("sync", repo, "unknown"), /not registered/);
    assert.match(await this.repo("add", "foreign/notes", "foreign"), /owned by ruinivist/);
    assert.equal(requests, 0);
    assert.match(await this.repo("add", "ruinivist/other", "branch"), /main/);
    assert.match(await this.repo("list", "", "empty"), /No repositories/);

    assert.match(await this.repo("add", "Ruinivist/Notes", "add"), /Indexed 2/);
    assert.match(await this.repo("list", "", "list"), /ruinivist\/notes/);
    assert.deepEqual(this.matches("ordinary"), [{ repo, path: "one.md", revision: main }]);
    assert.deepEqual(sql.exec("SELECT * FROM cards").toArray(), []);
    // A joint query may describe separate notes. Prefer a complete hit when one exists.
    const search = noteTools(sql).tools.search_notes;
    const split = await search.execute({ query: "ordinary and obsolete", repo });
    assert.equal(split.partial, true);
    assert.deepEqual(split.matches.map(hit => hit.path).sort(), ["old.md", "one.md"]);
    assert.deepEqual((await search.execute({ query: "ordinary prose" })).map(hit => hit.path), ["one.md"]);
    assert.deepEqual((await search.execute({ query: "ordinary obsolete", repo: "other/notes" })).matches, []);
    assert.deepEqual(await search.execute({ query: "missing" }), []);

    const before = requests;
    assert.match(await this.repo("sync", repo, "same"), /Up to date/);
    assert.equal(requests - before, 2);

    // Neither a push nor a partial fetch publishes edits or deletes a note.
    const selected = ["one.md", "old.md"].map(path => ({
      id: path, url: `https://github.com/${repo}/blob/${main}/${path}`, question: `Recall ${path}?`, answer: "Original",
    }));
    assert.equal(enrollCards(this.ctx.storage, selected), 2);
    sql.exec("UPDATE cards SET pending_id = 'review', pending_version = 1 WHERE id = 'old.md'");
    assert.match(this.rateReview("review", "Good", "rate"), /Rated/);
    const enrolled = sql.exec("SELECT * FROM cards ORDER BY id").toArray();
    const review = sql.exec("SELECT * FROM reviews").one();
    revision = next;
    files = { "one.md": "revised prose", "new.md": "added" };
    assert.equal(this.matches("ordinary").length, 1);
    failure = true;
    assert.match(await this.repo("sync", repo, "fail"), /Kept the previous snapshot/);
    assert.match(this.gatewayStatus(), /asleep.*\nDue cards: 1.*\n.*aaaaaaa: Failed:/);
    assert.equal(this.matches("obsolete").length, 1);
    assert.deepEqual(this.matches("revised"), []);

    failure = false;
    // Fail the final revision write after FTS has replaced the old content.
    sql.exec(`CREATE TRIGGER fail_publish BEFORE UPDATE OF revision ON repos
      BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
    assert.match(await this.repo("sync", repo, "rollback"), /Kept the previous snapshot/);
    sql.exec("DROP TRIGGER fail_publish");
    assert.deepEqual(this.matches("ordinary"), [{ repo, path: "one.md", revision: main }]);
    assert.deepEqual(this.matches("added"), []);

    assert.match(await this.repo("sync", repo, "retry"), /Indexed 2/);
    assert.match(this.gatewayStatus(), /bbbbbbb: Indexed 2/);
    assert.deepEqual(this.matches("obsolete OR ordinary"), []);
    assert.deepEqual(this.matches("added"), [{ repo, path: "new.md", revision: next }]);
    assert.equal(sql.exec("SELECT content FROM notes WHERE repo = ? AND path = 'one.md'", repo).one().content,
      "revised prose");
    assert.deepEqual(sql.exec("SELECT * FROM cards ORDER BY id").toArray(), enrolled);
    assert.deepEqual(sql.exec("SELECT * FROM reviews").one(), review);

    // Removing one mirror must not clear a second repository's index.
    assert.match(await this.repo("add", "ruinivist/second", "second"), /Indexed 2/);
    assert.match(await this.repo("remove", repo, "remove"), /Removed/);
    assert.deepEqual(this.matches("revised"), [{ repo: "ruinivist/second", path: "one.md", revision: next }]);
    assert.deepEqual(sql.exec("SELECT * FROM notes WHERE repo = ?", repo).toArray(), []);
    assert.doesNotMatch(this.gatewayStatus(), /ruinivist\/notes/);

    // A valid empty snapshot is different from an unchanged revision.
    revision = "e".repeat(40);
    files = {};
    assert.match(await this.repo("sync", "ruinivist/second", "empty"), /Indexed 0/);
    assert.deepEqual(sql.exec("SELECT * FROM notes").toArray(), []);
  }

  /** Losing the secret blocks imports but leaves local snapshots usable. */
  async checkMissingToken() {
    const privateRepo = "ruinivist/private";
    assert.match(await this.repo("add", privateRepo, "private"), /Indexed 2/);
    assert.equal(requests, 4);

    this.env.GITHUB_TOKEN = undefined;
    assert.match(await this.repo("add", repo, "missing-add"), /GITHUB_TOKEN/);
    assert.match(await this.repo("sync", privateRepo, "missing-sync"), /GITHUB_TOKEN/);
    const list = await this.repo("list", "", "list");
    assert.match(list, /ruinivist\/private/);
    assert.doesNotMatch(list, /ruinivist\/notes/);
    assert.deepEqual(this.matches("ordinary"), [{ repo: privateRepo, path: "one.md", revision: main }]);
    assert.match(await this.repo("remove", privateRepo, "remove"), /Removed/);
    assert.deepEqual(this.matches("ordinary"), []);
    assert.equal(requests, 4);
  }

  /** Release an older import only after the new registration has published. */
  async checkRace() {
    assert.match(await this.repo("add", repo, "add"), /Indexed 2/);
    revision = next;
    files = { "old.md": "stale" };
    const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() };
    blocked = gate;
    const pending = this.repo("sync", repo, "delayed");
    await gate.started.promise;
    assert.match(await this.repo("sync", repo, "busy"), /already running/);
    assert.match(await this.repo("remove", repo, "remove"), /Removed/);
    assert.deepEqual(this.matches("obsolete"), []);

    revision = "d".repeat(40);
    files = { "new.md": "current" };
    assert.match(await this.repo("add", repo, "again"), /Indexed 1/);
    gate.release.resolve();
    assert.match(await pending, /Discarded/);
    assert.match(await this.repo("remove", repo, "replay", "remove"), /already handled/);
    // A slow duplicate reaches the agent after its original receipt aged out.
    this.ctx.storage.sql.exec("DELETE FROM repo_commands WHERE id = 'remove'");
    assert.match(await this.repo("remove", repo, "late", "remove", Date.now() - 1), /expired/);
    assert.equal(heldSignal.aborted, true);
    assert.deepEqual(this.matches("stale"), []);
    assert.deepEqual(this.matches("current"), [{ repo, path: "new.md", revision }]);
    assert.match(this.gatewayStatus(), /ddddddd: Indexed 1/);
  }
}
