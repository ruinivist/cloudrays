/*
 * Import one public or private repository owned by ruinivist.
 *
 *   metadata -> main -> unchanged? -> null notes
 *                 |
 *                 +-> API tarball -> checked 302 -> gzip -> strict TAR -> Markdown
 *
 * Only API requests carry the read-only token. The short-lived codeload
 * link can itself grant access: never log it or follow another redirect.
 *
 * Limit both the download and expanded archive, including skipped entries.
 * Never extract to disk or follow links. Only return notes once the whole
 * archive succeeds. The caller owns the deadline and SQLite publication.
 */

import { unpackTar } from "modern-tar";
import { attempt } from "./turn.ts";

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

/** Never include GitHub response text, headers or download links in a failure. */
async function rejectResponse(response: Response): Promise<never> {
  await response.body?.cancel();
  if (response.status === 401) throw new GitHubError("Invalid or expired GITHUB_TOKEN. Replace it in Workers.");
  if (response.status === 429 || response.headers.get("x-ratelimit-remaining") === "0") {
    throw new GitHubError("GitHub access limited. Retry later.");
  }
  if (response.status === 403 || response.status === 404) {
    throw new GitHubError("Check repo name and GITHUB_TOKEN Contents read access.");
  }
  throw new GitHubError("GitHub request failed. Check repository access or retry later.");
}

/** Resolve main once, skipping the archive if the commit is already indexed. */
export async function readSnapshot(repo: string, previous: string | null, signal: AbortSignal, token: string | undefined) {
  if (!repo.startsWith("ruinivist/")) throw new GitHubError("Only repositories owned by ruinivist are supported.");
  if (!token?.trim()) throw new GitHubError("Set GITHUB_TOKEN in Workers before importing.");

  /** Build authenticated requests only on the fixed API origin. */
  function api(path: string) {
    return attempt("github", `https://api.github.com/repos/${repo}${path}`, {
      method: "GET", redirect: "manual", signal,
      headers: { "User-Agent": "cloudrays", Authorization: `Bearer ${token}` },
    });
  }

  /** Bound metadata and branch responses separately from archive traffic. */
  async function json(path: string) {
    const response = await api(path);
    if (response.status !== 200 || !response.body) return rejectResponse(response);
    const bytes = await new Response(response.body.pipeThrough(limitBytes(128 * 1024))).arrayBuffer();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  }

  try {
    const metadata = await json("");
    if (metadata?.owner?.login?.toLowerCase() !== "ruinivist" || metadata.full_name?.toLowerCase() !== repo ||
        typeof metadata.private !== "boolean") {
      throw new GitHubError("Expected a matching repository owned by ruinivist.");
    }
    if (metadata.default_branch !== "main") throw new GitHubError("Default branch must be main.");

    const branch = await json("/branches/main");
    const revision = branch?.commit?.sha;
    if (branch?.name !== "main" || typeof revision !== "string" || !/^[0-9a-f]{40}$/.test(revision)) {
      throw new GitHubError(invalid);
    }
    if (revision === previous) return { revision, notes: null };

    const archive = await api(`/tarball/${revision}`);
    if (archive.status !== 302) return rejectResponse(archive);
    await archive.body?.cancel();
    const url = new URL(archive.headers.get("location") ?? "");
    if (url.origin !== "https://codeload.github.com" || url.username || url.password || url.hash ||
        url.pathname.toLowerCase() !== `/${repo}/legacy.tar.gz/${revision}`) throw new GitHubError(invalid);

    const download = await attempt("github.download", url.href, {
      method: "GET", redirect: "manual", signal, headers: { "User-Agent": "cloudrays" },
    });
    if (download.status !== 200 || !download.body) return rejectResponse(download);
    // GitHub's tarball endpoint names its root with the owner and abbreviated SHA.
    const notes = await markdownFiles(download.body, `${repo.replace("/", "-")}-${revision.slice(0, 7)}/`);
    return { revision, notes };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof GitHubError) throw error;
    throw new GitHubError("Could not read GitHub snapshot. Retry later.");
  }
}
