/*
 * Authenticated snapshot contract
 *
 *   queued fetch responses -> readSnapshot -> pinned notes / null / rejection
 *
 * Capture requests without network access. Malformed or oversized responses
 * must fail the entire import, even after a valid note.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { GitHubError, readSnapshot } from "../src/github.ts";

const revision = "a".repeat(40);
const repo = "ruinivist/notes";
const token = "secret-token";
const root = "b".repeat(40);
const sha = "c".repeat(40);
const metadata = {
  nameWithOwner: "Ruinivist/Notes", isPrivate: true,
  defaultBranchRef: { name: "main", target: { oid: revision, tree: { oid: root } } },
};
const file = { path: "sub/Note.MD", mode: "100644", type: "blob", size: 2, sha };
const blob = { oid: sha, text: "é", isBinary: false, isTruncated: false };

/** Wrap a repository selection in the GraphQL response envelope. */
function graph(repository) {
  return { data: { repository } };
}

/** Build a complete pinned recursive tree. */
function tree(...entries) {
  return { sha: root, truncated: false, tree: entries };
}

const signal = new AbortController().signal;

/** Serve JSON objects or explicit raw responses and record every request. */
function fixture(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}

/** Only static, short errors may reach the owner. */
function safe(error) {
  assert.ok(error instanceof GitHubError);
  assert.ok(error.message.length <= 65);
  assert.doesNotMatch(error.message, /secret/);
  return true;
}

test("pins private Markdown by SHA and skips links, directories and oversized PDFs", async t => {
  const other = { ...file, path: 'a"b.markdown', mode: "100755", sha: "d".repeat(40) };
  const calls = fixture(t, graph(metadata), tree(file, other,
    { ...file, path: "link.md", mode: "120000" }, { path: "dir.md", type: "tree" },
    { ...file, path: "big.pdf", size: 100_000_000 }),
    graph({ f0: blob, f1: { ...blob, oid: other.sha, text: "ok" } }));
  assert.deepEqual(await readSnapshot(repo, null, signal, token), { revision, notes: [
    { path: file.path, sha, content: "é" }, { path: other.path, sha: other.sha, content: "ok" },
  ] });
  assert.deepEqual(calls.map(({ url, options }) => [url, options.method]), [
    ["https://api.github.com/graphql", "POST"],
    [`https://api.github.com/repos/${repo}/git/trees/${root}?recursive=1`, "GET"],
    ["https://api.github.com/graphql", "POST"],
  ]);
  for (const { options } of calls) {
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.Authorization, "Bearer " + token);
    assert.equal(options.signal, signal);
  }
  assert.equal(JSON.parse(calls[0].options.body).variables.name, "notes");
  assert.ok(calls[2].options.body.includes(other.sha));
});

test("only root sr/ is excluded before budgeting and requesting blobs", async t => {
  const paths = ["sub/sr/a.md", "SR/a.md", "sr-notes/a.md"];
  const calls = fixture(t, graph(metadata), tree(
    { ...file, path: "sr/sub/a.markdown", size: 10_000_000, sha: root },
    ...paths.map(path => ({ ...file, path })),
  ), graph({ f0: blob }));
  const { notes } = await readSnapshot(repo, null, signal, token);
  assert.deepEqual(notes.map(note => note.path), paths);
  assert.ok(!calls[2].options.body.includes(root));
});

test("GitHub counts all metadata chunks up to exactly 128 KiB", async t => {
  const bytes = new TextEncoder().encode(JSON.stringify(graph(metadata)).padEnd(128 * 1024 + 1));
  const chunks = length => new Response(ReadableStream.from([bytes.slice(0, 100), bytes.slice(100, length)]));
  fixture(t, chunks(bytes.length - 1), chunks(bytes.length));
  assert.equal((await readSnapshot(repo, revision, signal, token)).notes, null);
  await assert.rejects(readSnapshot(repo, revision, signal, token), error =>
    safe(error) && error.message === "GitHub snapshot exceeds import limits.");
});

test("unchanged main skips tree, cache and downloads", async t => {
  const calls = fixture(t, graph(metadata));
  assert.deepEqual(await readSnapshot(repo, revision, signal, token, assert.fail), { revision, notes: null });
  assert.equal(calls.length, 1);
});

test("51 distinct blobs require a second batch and its failure rejects everything", async t => {
  const files = Array.from({ length: 51 }, (_, i) =>
    ({ ...file, path: i + ".md", sha: i.toString(16).padStart(40, "0") }));
  const first = Object.fromEntries(files.slice(0, 50).map(({ sha }, i) => ["f" + i, { ...blob, oid: sha }]));
  const calls = fixture(t, graph(metadata), tree(...files), graph(first), { errors: [{}] });
  await assert.rejects(readSnapshot(repo, null, signal, token), /query failed/);
  assert.equal(calls.length, 4);
  assert.ok(calls[3].options.body.includes(files[50].sha));
});

test("missing credentials and other owners fail before any request", async t => {
  const calls = fixture(t);
  for (const missing of [undefined, "", " "]) {
    await assert.rejects(readSnapshot(repo, null, signal, missing), /GITHUB_TOKEN/);
  }
  await assert.rejects(readSnapshot("someone/notes", null, signal, token), /ruinivist/);
  assert.equal(calls.length, 0);
});

test("a rejected token stops sync with renewal guidance", async t => {
  const calls = fixture(t, new Response("secret", { status: 401 }));
  await assert.rejects(readSnapshot(repo, revision, signal, token), error => {
    assert.match(error.message, /GITHUB_TOKEN/);
    return safe(error);
  });
  assert.equal(calls.length, 1);
});

for (const [name, responses] of [
  ["renamed", [graph({ ...metadata, nameWithOwner: "secret/notes" })]],
  ["other default branch", [graph({ ...metadata, defaultBranchRef: { name: "dev" } })]],
  ["redirect", [Response.redirect("https://example.invalid/", 301)]],
  ["missing", [new Response("secret", { status: 404 })]],
  ["malformed JSON", [new Response("secret")]],
  ["oversized metadata", [new Response(JSON.stringify(graph(metadata)).padEnd(131073))]],
  ["invalid commit", [graph({ ...metadata, defaultBranchRef: { name: "main", target: { oid: "secret", tree: { oid: root } } } })]],
  ["truncated tree", [graph(metadata), { ...tree(), truncated: true }]],
  ["wrong tree", [graph(metadata), { ...tree(), sha }]],
  ["1001 files", [graph(metadata), tree(...Array.from({ length: 1001 }, (_, i) => ({ ...file, path: i + ".md" })))]],
  ["over 5 MiB", [graph(metadata), tree(file, { ...file, path: "b.md", size: 5 * 1024 * 1024 })]],
  ["duplicate", [graph(metadata), tree(file, file)]],
  ["partial query", [graph(metadata), tree(file), { ...graph({ f0: blob }), errors: [{ message: "secret" }] }]],
  ["missing blob", [graph(metadata), tree(file), graph({ f0: null })]],
  ...[{ oid: root }, { text: null }, { text: "x" }, { isBinary: true }, { isTruncated: true }].map(change =>
    [JSON.stringify(change), [graph(metadata), tree(file), graph({ f0: { ...blob, ...change } })]]),
  ...["../x.md", "/x.md", "a//x.md", "./x.md", "a\\x.md"].map(path =>
    [path, [graph(metadata), tree({ ...file, path })]]),
]) {
  test("rejects " + name, async t => {
    const calls = fixture(t, ...responses);
    await assert.rejects(readSnapshot(repo, null, signal, token), safe);
    assert.equal(calls.length, responses.length);
  });
}
