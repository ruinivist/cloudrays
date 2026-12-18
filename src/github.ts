/*
 * Read a complete public GitHub snapshot without credentials.
 *
 *   metadata -> main -> unchanged? -> null notes
 *                 |
 *                 +-> commit.tar.gz -> gzip -> strict TAR -> Markdown
 *
 * Limit both the download and expanded archive, including skipped entries.
 * Never extract to disk or follow links. Only return notes once the whole
 * archive succeeds. The caller owns the deadline and SQLite publication.
 */

import { unpackTar } from "modern-tar";

export class GitHubError extends Error {}

const invalid = "Invalid GitHub snapshot.";
const tooLarge = "GitHub snapshot exceeds import limits.";
const MiB = 1024 * 1024;

/** Count actual stream bytes, regardless of the advertised response length. */
function limitBytes(remaining: number) {
  return new TransformStream<Uint8Array, Uint8Array>({
    /** Stop the pipeline before forwarding an oversized chunk. */
    transform(chunk, controller) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw new GitHubError(tooLarge);
      controller.enqueue(chunk);
    },
  });
}

/** Keep only regular Markdown files under GitHub's commit-specific directory. */
async function markdownFiles(body: ReadableStream<Uint8Array>, root: string) {
  const tar = body.pipeThrough(limitBytes(8 * MiB))
    .pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(limitBytes(16 * MiB));
  const paths = new Set<string>();
  let bytes = 0;
  let prefix = "";
  const entries = await unpackTar(tar, {
    strict: true,
    /** Filter before buffering file contents, preserving case and subdirectories. */
    filter({ name, type, size }) {
      if (!prefix) {
        if (type !== "directory" || name.toLowerCase() !== root) throw new GitHubError(invalid);
        prefix = name;
        return false;
      }
      if (!name.startsWith(prefix)) throw new GitHubError(invalid);
      if (type !== "file" || !/\.(md|markdown)$/i.test(name)) return false;

      const path = name.slice(prefix.length);
      if (/[\\\x00-\x1f\x7f\ufffd]/.test(path) || paths.has(path) ||
          path.split("/").some(part => !part || part === "." || part === "..")) {
        throw new GitHubError(invalid);
      }
      paths.add(path);
      bytes += size;
      if (paths.size > 1000 || bytes > 5 * MiB) throw new GitHubError(tooLarge);
      return true;
    },
  });
  if (!prefix) throw new GitHubError(invalid);

  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  return entries.map(({ header, data }) => {
    if (!data || data.length !== header.size) throw new GitHubError(invalid);
    return { path: header.name.slice(prefix.length), content: decoder.decode(data) };
  });
}

/** Resolve main once, skipping the archive if the commit is already indexed. */
export async function readSnapshot(repo: string, previous: string | null, signal: AbortSignal) {
  /** Send only public GETs to the fixed API and archive hosts. */
  async function get(url: string) {
    const response = await fetch(url, {
      method: "GET", redirect: "manual", signal, headers: { "User-Agent": "cloudrays" },
    });
    if (response.status === 200 && response.body) return response.body;

    await response.body?.cancel();
    if (response.status === 429 || response.status === 403) {
      throw new GitHubError("GitHub access limited. Retry later.");
    }
    throw new GitHubError("GitHub request failed. Check public access or retry later.");
  }

  /** Bound metadata and branch responses separately from archive traffic. */
  async function json(path: string) {
    const body = await get(`https://api.github.com/repos/${repo}${path}`);
    const bytes = await new Response(body.pipeThrough(limitBytes(128 * 1024))).arrayBuffer();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  }

  try {
    const metadata = await json("");
    if (metadata?.private !== false || metadata.full_name?.toLowerCase() !== repo) {
      throw new GitHubError("Expected a matching public GitHub repository.");
    }
    if (metadata.default_branch !== "main") throw new GitHubError("Default branch must be main.");

    const branch = await json("/branches/main");
    const revision = branch?.commit?.sha;
    if (branch?.name !== "main" || typeof revision !== "string" || !/^[0-9a-f]{40}$/.test(revision)) {
      throw new GitHubError(invalid);
    }
    if (revision === previous) return { revision, notes: null };

    const body = await get(`https://codeload.github.com/${repo}/tar.gz/${revision}`);
    const notes = await markdownFiles(body, `${repo.split("/")[1]}-${revision}/`);
    return { revision, notes };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof GitHubError) throw error;
    throw new GitHubError("Could not read GitHub snapshot. Retry later.");
  }
}
