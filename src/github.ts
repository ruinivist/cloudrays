/*
 * Read one complete Markdown snapshot without downloading unrelated blobs.
 *
 *   GraphQL main -> unchanged? stop
 *        |
 *   REST tree -> regular Markdown -> cached or batched GraphQL blobs
 *
 * Pin the tree and blobs by object ID. Reject partial responses before
 * the caller replaces the searchable snapshot and its local SHA cache.
 */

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

const oid = /^[0-9a-f]{40}$/;
type File = { path: string; sha: string; size: number };

/** Validate the complete selection before requesting any file bodies. */
function markdownFiles(tree: unknown[]): File[] {
  const paths = new Set<string>();
  const files: File[] = [];
  let bytes = 0;

  for (const entry of tree) {
    const { path, type, mode, sha, size } = entry as File & { type: string; mode: string };
    if (typeof path !== "string") throw new GitHubError(invalid);
    if (path.startsWith("sr/") || !/\.(md|markdown)$/i.test(path)) continue;
    if (type === "tree" || type === "commit" || mode === "120000") continue;
    if (type !== "blob" || !["100644", "100755"].includes(mode) ||
        typeof sha !== "string" || !oid.test(sha) || !Number.isSafeInteger(size) || size < 0 ||
        /[\\\x00-\x1f\x7f\ufffd]/.test(path) || paths.has(path) ||
        path.split("/").some(part => !part || part === "." || part === "..")) {
      throw new GitHubError(invalid);
    }
    paths.add(path);
    bytes += size;
    if (paths.size > 1000 || bytes > 5 * MiB) throw new GitHubError(tooLarge);
    files.push({ path, sha, size });
  }
  return files;
}

/** Resolve main once and reuse previously published blobs by content SHA. */
export async function readSnapshot(repo: string, previous: string | null, signal: AbortSignal,
  token: string | undefined, cached: () => Map<string, string> = () => new Map()) {
  if (!repo.startsWith("ruinivist/")) throw new GitHubError("Only repositories owned by ruinivist are supported.");
  if (!token?.trim()) throw new GitHubError("Set GITHUB_TOKEN in Workers before importing.");

  /** Bound decoded response bytes and never follow authenticated redirects. */
  async function json(path: string, limit: number, body?: string) {
    const response = await attempt("github", `https://api.github.com${path}`, {
      method: body ? "POST" : "GET", body, redirect: "manual", signal,
      headers: { "User-Agent": "cloudrays", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (response.status !== 200 || !response.body) return rejectResponse(response);
    const bytes = await new Response(response.body.pipeThrough(limitBytes(limit))).arrayBuffer();
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }

  /** GitHub can return HTTP 200 with errors and partial data. */
  async function graphql(fields: string, limit: number) {
    const query = `query($name:String!) { repository(owner:"ruinivist", name:$name) { ${fields} } }`;
    const result = await json("/graphql", limit, JSON.stringify({ query, variables: { name: repo.split("/")[1] } }));
    if (result.errors || !result.data?.repository) {
      throw new GitHubError("GitHub query failed. Check repo name and GITHUB_TOKEN access.");
    }
    return result.data.repository;
  }

  try {
    const metadata = await graphql(`nameWithOwner isPrivate
      defaultBranchRef { name target { oid ... on Commit { tree { oid } } } }`, 128 * 1024);
    if (metadata.nameWithOwner?.toLowerCase() !== repo || typeof metadata.isPrivate !== "boolean") {
      throw new GitHubError("Expected a matching repository owned by ruinivist.");
    }
    const branch = metadata.defaultBranchRef;
    if (branch?.name !== "main") throw new GitHubError("Default branch must be main.");
    const revision: string = branch.target.oid;
    const root: string = branch.target.tree.oid;
    if (typeof revision !== "string" || !oid.test(revision) || typeof root !== "string" || !oid.test(root)) {
      throw new GitHubError(invalid);
    }
    if (revision === previous) return { revision, notes: null };

    const tree = await json(`/repos/${repo}/git/trees/${root}?recursive=1`, 8 * MiB);
    if (tree.sha !== root || tree.truncated !== false || !Array.isArray(tree.tree)) throw new GitHubError(invalid);
    const files = markdownFiles(tree.tree);
    const contents = cached();
    const missing = new Map<string, number>();
    for (const { sha, size } of files) {
      if (!contents.has(sha)) missing.set(sha, size);
    }

    // Cap each query at 50 blobs or 512 KiB, allowing a larger file alone.
    const pending = [...missing];
    const encoder = new TextEncoder();
    for (let start = 0; start < pending.length;) {
      let bytes = 0;
      let end = start;
      while (end < pending.length && end - start < 50 &&
          (end === start || bytes + pending[end][1] <= 512 * 1024)) {
        bytes += pending[end++][1];
      }
      const batch = pending.slice(start, end);
      const fields = batch.map(([sha], i) =>
        `f${i}: object(oid:"${sha}") { oid ... on Blob { isBinary isTruncated text } }`);
      const blobs = await graphql(fields.join("\n"), 64 * 1024 + 6 * bytes);
      for (const [i, [sha]] of batch.entries()) {
        const blob = blobs[`f${i}`];
        if (blob?.oid !== sha || blob.isBinary !== false || blob.isTruncated !== false ||
            typeof blob.text !== "string") throw new GitHubError(invalid);
        contents.set(sha, blob.text);
      }
      start = end;
    }

    const notes = files.map(({ path, sha, size }) => {
      const content = contents.get(sha);
      if (content === undefined || encoder.encode(content).length !== size) throw new GitHubError(invalid);
      return { path, sha, content };
    });
    return { revision, notes };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof GitHubError) throw error;
    throw new GitHubError("Could not read GitHub snapshot. Retry later.");
  }
}
