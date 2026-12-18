/*
 * Authenticated snapshot contract
 *
 *   queued fetch responses -> readSnapshot -> pinned notes / null / rejection
 *
 * Capture requests without network access. Malformed or oversized archives
 * must fail the entire import, even after a valid note.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { packTar } from "modern-tar";
import { GitHubError, readSnapshot } from "../src/github.ts";

const revision = "a".repeat(40);
const repo = "ruinivist/notes";
const token = "secret-token";
const download = `https://codeload.github.com/ruinivist/Notes/legacy.tar.gz/${revision}?token=secret-link`;
const root = `ruinivist-Notes-${revision.slice(0, 7)}/`;
const directory = { header: { name: root, type: "directory", size: 0 } };
const MiB = 1024 * 1024;
const metadata = { owner: { login: "Ruinivist" }, private: false, full_name: "Ruinivist/Notes", default_branch: "main" };
const branch = { name: "main", commit: { sha: revision } };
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

/** Size regular entries in bytes, not UTF-16 code units. */
function file(path, body = "ok") {
  return { header: { name: root + path, size: Buffer.byteLength(body) }, body };
}

/** Build a codeload response with the pinned directory first. */
async function archive(entries, options) {
  return new Response(gzipSync(await packTar([directory, ...entries]), options));
}

test("pins private archives without forwarding API credentials and skips non-Markdown, directories and links", async t => {
  const long = `dir/${"雪".repeat(60)}.Markdown`;
  const entries = [
    file("one.MD", "é"), file(long), file("other.txt", Uint8Array.of(255)),
    { header: { name: root + "dir.md/", type: "directory", size: 0 } },
    ...["link", "symlink"].map(type => ({
      header: { name: root + type + ".md", type, linkname: root + "one.MD", size: 0 },
    })),
  ];
  const calls = fixture(t, { ...metadata, private: true }, branch, Response.redirect(download), await archive(entries));
  assert.deepEqual(await readSnapshot(repo, null, signal, token), {
    revision, notes: [{ path: "one.MD", content: "é" }, { path: long, content: "ok" }],
  });
  assert.deepEqual(calls.map(call => call.url), [
    `https://api.github.com/repos/${repo}`,
    `https://api.github.com/repos/${repo}/branches/main`,
    `https://api.github.com/repos/${repo}/tarball/${revision}`,
    download,
  ]);
  for (const { url, options } of calls) {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "manual");
    assert.equal(options.signal, signal);
    const headers = new Headers(options.headers);
    assert.ok(headers.get("user-agent"));
    assert.equal(headers.get("authorization"), url === download ? null : `Bearer ${token}`);
    assert.equal(headers.has("cookie"), false);
  }
});

test("unchanged main rechecks eligibility but skips codeload", async t => {
  const calls = fixture(t, metadata, branch);
  assert.deepEqual(await readSnapshot(repo, revision, signal, token), { revision, notes: null });
  assert.equal(calls.length, 2);
  for (const { options } of calls) assert.equal(new Headers(options.headers).get("authorization"), `Bearer ${token}`);
});

test("an empty revision clears previous notes", async t => {
  fixture(t, metadata, branch, Response.redirect(download), await archive([]));
  assert.deepEqual(await readSnapshot(repo, null, signal, token), { revision, notes: [] });
});

/** Generate distinct paths for the file count boundary. */
function files(count) {
  return Array.from({ length: count }, (_, i) => file(`${i}.md`));
}

test("1000 files totaling 5 MiB fit in four requests", async t => {
  const entries = files(999);
  entries.push(file("large.md", "x".repeat(5 * MiB - 2 * entries.length)));
  const calls = fixture(t, metadata, branch, Response.redirect(download), await archive(entries));
  assert.equal((await readSnapshot(repo, null, signal, token)).notes.length, 1000);
  assert.equal(calls.length, 4);
});

test("missing credentials and other owners fail before any request", async t => {
  const calls = fixture(t);
  for (const missing of [undefined, "", " "]) {
    await assert.rejects(readSnapshot(repo, null, signal, missing), /GITHUB_TOKEN/);
  }
  await assert.rejects(readSnapshot("someone/notes", null, signal, token), /ruinivist/);
  assert.equal(calls.length, 0);
});

test("a rejected token stops sync with renewal guidance, without anonymous fallback", async t => {
  const calls = fixture(t, metadata, new Response("secret", { status: 401 }));
  await assert.rejects(readSnapshot(repo, revision, signal, token), error => {
    assert.match(error.message, /GITHUB_TOKEN/);
    return safe(error);
  });
  assert.equal(calls.length, 2);
});

for (const [name, responses] of [
  ["different owner", [{ ...metadata, owner: { login: "other" } }]],
  ["renamed", [{ ...metadata, full_name: "secret/notes" }]],
  ["other default branch", [{ ...metadata, default_branch: "secret" }]],
  ["redirect", [Response.redirect("https://example.invalid/", 301)]],
  ["missing", [new Response("secret", { status: 404 })]],
  ["malformed JSON", [new Response("secret")]],
  ["oversized metadata", [new Response(JSON.stringify(metadata).padEnd(131073))]],
  ["invalid commit", [metadata, { ...branch, commit: { ...branch.commit, sha: "secret" } }]],
  ["oversized branch", [metadata, new Response(JSON.stringify(branch).padEnd(131073))]],
  ["untrusted host", [metadata, branch, Response.redirect(download.replace(".com", ".com.example.invalid"))]],
  ["insecure link", [metadata, branch, Response.redirect(download.replace("https:", "http:"))]],
  ["URL credentials", [metadata, branch, Response.redirect(download.replace("//", "//secret@"))]],
  ["different repo link", [metadata, branch, Response.redirect(download.replace("Notes", "Other"))]],
  ["unpinned link", [metadata, branch, Response.redirect(download.replace(revision, "main"))]],
  ["second redirect", [metadata, branch, Response.redirect(download), Response.redirect("https://example.invalid/")]],
  ["invalid gzip", [metadata, branch, Response.redirect(download), new Response("secret")]],
  ["failed archive", [metadata, branch, new Response("secret", { status: 500 })]],
]) {
  test(`rejects ${name}`, async t => {
    const calls = fixture(t, ...responses);
    await assert.rejects(readSnapshot(repo, null, signal, token), safe);
    assert.equal(calls.length, responses.length);
  });
}

for (const [name, response] of [
  ["1001 files", () => archive(files(1001))],
  ["over 5 MiB total", () => archive([file("a.md"), file("b.md", Buffer.alloc(5 * MiB - 1, 97))])],
  ["over 8 MiB compressed", () => archive([file("other.bin", Buffer.alloc(8 * MiB))], { level: 0 })],
  ["over 16 MiB expanded", () => archive([file("other.bin", Buffer.alloc(16 * MiB))])],
  ["duplicate", () => archive([file("a.md"), file("a.md")])],
  ["invalid UTF-8", () => archive([file("a.md"), file("b.md", Uint8Array.of(255))])],
  ["missing root", async () => new Response(gzipSync(await packTar([file("a.md")])))],
  ["wrong repository", async () => new Response(gzipSync(await packTar([
    { header: { ...directory.header, name: `other-${revision}/` } },
  ])))],
  ["wrong revision", async () => new Response(gzipSync(await packTar([
    { header: { ...directory.header, name: "ruinivist-Notes-bbbbbbb/" } },
  ])))],
  ["outside root", () => archive([{ header: { name: `other-${revision}/a.md`, size: 0 } }])],
  ["truncated TAR", async () => {
    const tar = await packTar([directory, file("a.md")]);
    return new Response(gzipSync(tar.subarray(0, 1025)));
  }],
  ["bad header checksum", async () => {
    const tar = await packTar([directory, file("a.md")]);
    tar[512 + root.length] ^= 1;
    return new Response(gzipSync(tar));
  }],
  ...["../x.md", "/x.md", "a//x.md", "./x.md", "a\\x.md"].map(path => [path, () => archive([file(path)])]),
]) {
  test(`rejects ${name}`, async t => {
    const calls = fixture(t, metadata, branch, Response.redirect(download), await response());
    await assert.rejects(readSnapshot(repo, null, signal, token), safe);
    assert.equal(calls.length, 4);
  });
}

test("rate limits give retry guidance without response text", async t => {
  fixture(t, new Response("secret", { status: 429 }));
  await assert.rejects(readSnapshot(repo, null, signal, token), error => {
    assert.match(error.message, /retry later/i);
    return safe(error);
  });
});
