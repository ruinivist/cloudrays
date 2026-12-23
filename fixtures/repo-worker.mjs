/*
 * Local GitHub responses for the real StudyAgent and SQLite FTS5.
 *
 *   test -> agent.repo -> authenticated API -> tree and blob queries
 *                |                              |
 *             SQLite <--- complete snapshot or blocked response
 *
 * Use a separate Worker entry so no live GitHub request is possible.
 * Holding a blob query lets removal and re-registration finish before it.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { StudyAgent as ProductionAgent } from "../src/index.ts";
import { Repositories } from "../src/repositories.ts";
import { noteTools } from "../src/tools/notes.ts";
export { default } from "../src/index.ts";

const repo = "ruinivist/notes";
const main = "a".repeat(40);
const next = "b".repeat(40);
let revision = main;
let files = { "one.md": "ordinary prose", "old.md": "obsolete", "sr/one.md": "flashcard" };
let blocked;
let heldSignal;
let failure;
let requests = 0;

const downloaded = [];

globalThis.fetch = async (url, { signal, headers, redirect, method, body }) => {
  requests++;
  const { hostname, pathname, search } = new URL(url);
  assert.equal(hostname, "api.github.com");
  assert.equal(new Headers(headers).get("Authorization"), "Bearer fake");
  assert.equal(redirect, "manual");
  const blobs = new Map();
  const tree = Object.entries(files).map(([path, text]) => {
    const sha = createHash("sha1").update(text).digest("hex");
    blobs.set(sha, text);
    return { path, type: "blob", mode: "100644", sha, size: new TextEncoder().encode(text).length };
  });
  if (method === "GET") {
    assert.equal(search, "?recursive=1");
    assert.ok(pathname.endsWith("/git/trees/" + revision));
    return Response.json({ sha: revision, truncated: false, tree });
  }

  assert.equal(method, "POST");
  assert.equal(pathname, "/graphql");
  const { query, variables: { name } } = JSON.parse(body);
  if (query.includes("defaultBranchRef")) {
    return Response.json({ data: { repository: {
      nameWithOwner: "ruinivist/" + name, isPrivate: name === "private",
      defaultBranchRef: { name: name === "other" ? "dev" : "main", target: { oid: revision, tree: { oid: revision } } },
    } } });
  }

  const repository = {};
  for (const [, alias, oid] of query.matchAll(/(f\d+): object\(oid:"([a-f0-9]+)"\)/g)) {
    const text = blobs.get(oid);
    downloaded.push(text);
    repository[alias] = { oid, text, isBinary: false, isTruncated: false };
  }
  if (blocked) {
    const gate = blocked;
    blocked = undefined;
    heldSignal = signal;
    gate.started.resolve();
    await gate.release.promise;
  }
  return Response.json(failure ? { errors: [{}] } : { data: { repository } });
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

  /** Exercise the full Markdown budget through GraphQL batches and SQLite FTS5. */
  async checkLargeImport() {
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

  /** Neither lookup route may supply a mirror passage for practice. */
  async checkSources() {
    const { tools, sources } = noteTools(this.ctx.storage.sql);
    assert.deepEqual(await tools.search_notes.execute({ query: "flashcard" }), []);
    assert.deepEqual(await tools.read_note.execute({ repo, path: "sr/one.md" }), []);
    assert.equal(sources.size, 0);
    assert.equal((await tools.read_note.execute({ repo, path: "one.md" }))[0].text, "ordinary prose");
    assert.equal(sources.size, 1);
  }

  /** Reopen pre-upgrade SQLite storage and retry an interrupted full refresh. */
  async checkUpgrade() {
    const sql = this.ctx.storage.sql;
    assert.match(await this.repo("add", repo, "add"), /Indexed 2/);
    sql.exec("DROP TABLE pending_note_refresh");
    sql.exec("INSERT INTO notes VALUES (?, 'sr/one.md', 'flashcard', ?)", repo, main);
    sql.exec("INSERT INTO note_blobs VALUES (?, 'sr/one.md', 'legacy')", repo);
    new Repositories(this.ctx.storage);
    await this.checkSources();
    assert.equal(sql.exec("SELECT revision FROM repos").one().revision, main);
    assert.deepEqual(sql.exec("SELECT path FROM note_blobs WHERE path = 'sr/one.md'").toArray(), []);

    failure = true;
    assert.match(await this.repo("sync", repo, "fail"), /Kept the previous snapshot/);
    await this.checkSources();
    failure = false;
    downloaded.length = 0;
    assert.match(await this.repo("sync", repo, "retry"), /Indexed 2/);
    assert.deepEqual(downloaded, ["ordinary prose", "obsolete"]);
    await this.checkSources();

    new Repositories(this.ctx.storage);
    const before = requests;
    assert.match(await this.repo("sync", repo, "same"), /Up to date/);
    assert.equal(requests - before, 1);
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
    await this.checkSources();
    assert.match(await this.repo("list", "", "list"), /ruinivist\/notes/);
    assert.deepEqual(this.matches("ordinary"), [{ repo, path: "one.md", revision: main }]);
    assert.deepEqual((await this.env.STUDY_DB.prepare("SELECT * FROM cards").all()).results, []);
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
    assert.equal(requests - before, 1);

    // Neither a push nor a partial fetch publishes edits or deletes a note.
    for (const path of ["one.md", "old.md"]) {
      await this.env.STUDY_DB.prepare(`INSERT INTO cards(id, repository, slug, source, prompt, answer, due)
        VALUES (?1, ?2, ?1, ?3, 'Recall?', 'Original', 0)`)
        .bind(path, repo, `https://github.com/${repo}/blob/${main}/${path}`).run();
    }
    assert.match(await this.rateReview({ id: "old.md", version: 1 }, "Good", "rate"), /Rated/);
    const publishedCards = (await this.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results;
    const review = await this.env.STUDY_DB.prepare("SELECT * FROM reviews").first();
    revision = next;
    files = { "one.md": "revised prose", "new.md": "added" };
    assert.equal(this.matches("ordinary").length, 1);
    failure = true;
    assert.match(await this.repo("sync", repo, "fail"), /Kept the previous snapshot/);
    assert.match(await this.gatewayStatus(), /asleep.*\nDue cards: 1.*\n.*aaaaaaa: Failed:/);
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
    assert.match(await this.gatewayStatus(), /bbbbbbb: Indexed 2/);
    assert.deepEqual(this.matches("obsolete OR ordinary"), []);
    assert.deepEqual(this.matches("added"), [{ repo, path: "new.md", revision: next }]);
    assert.equal(sql.exec("SELECT content FROM notes WHERE repo = ? AND path = 'one.md'", repo).one().content,
      "revised prose");
    assert.deepEqual((await this.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results, publishedCards);
    assert.deepEqual(await this.env.STUDY_DB.prepare("SELECT * FROM reviews").first(), review);

    // A rename reuses its blob while a changed file needs a download.
    revision = "c".repeat(40);
    files = { "renamed.md": "added", "one.md": "revised again" };
    downloaded.length = 0;
    assert.match(await this.repo("sync", repo, "rename"), /Indexed 2/);
    assert.deepEqual(downloaded, ["revised again"]);
    assert.deepEqual(this.matches("added"), [{ repo, path: "renamed.md", revision }]);

    // Removing one mirror must not clear a second repository's index.
    assert.match(await this.repo("add", "ruinivist/second", "second"), /Indexed 2/);
    assert.match(await this.repo("remove", repo, "remove"), /Removed/);
    assert.deepEqual((await this.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results, publishedCards);
    assert.deepEqual(await this.env.STUDY_DB.prepare("SELECT * FROM reviews").first(), review);
    assert.deepEqual(this.matches("revised"), [{ repo: "ruinivist/second", path: "one.md", revision }]);
    assert.deepEqual(sql.exec("SELECT * FROM notes WHERE repo = ?", repo).toArray(), []);
    assert.deepEqual(sql.exec("SELECT * FROM note_blobs WHERE repo = ?", repo).toArray(), []);
    assert.doesNotMatch(await this.gatewayStatus(), /ruinivist\/notes/);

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
    assert.equal(requests, 3);

    this.env.GITHUB_TOKEN = undefined;
    assert.match(await this.repo("add", repo, "missing-add"), /GITHUB_TOKEN/);
    assert.match(await this.repo("sync", privateRepo, "missing-sync"), /GITHUB_TOKEN/);
    const list = await this.repo("list", "", "list");
    assert.match(list, /ruinivist\/private/);
    assert.doesNotMatch(list, /ruinivist\/notes/);
    assert.deepEqual(this.matches("ordinary"), [{ repo: privateRepo, path: "one.md", revision: main }]);
    assert.match(await this.repo("remove", privateRepo, "remove"), /Removed/);
    assert.deepEqual(this.matches("ordinary"), []);
    assert.equal(requests, 3);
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
    assert.equal(heldSignal.aborted, true);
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
    assert.deepEqual(this.matches("stale"), []);
    assert.deepEqual(this.matches("current"), [{ repo, path: "new.md", revision }]);
    assert.match(await this.gatewayStatus(), /ddddddd: Indexed 1/);
  }
}
