/*
 * One StudyAgent owns the allowlist and all manual imports.
 *
 *   add / sync -> reserve registration -> fetch pinned snapshot
 *                                             |
 *                    same registration? ------+--- no -> discard
 *                            |
 *                   SQLite transaction: repo + searchable notes
 *
 * The FTS5 table stores the Markdown itself. Each verified tree supplies
 * unique relative paths, so replacing one repo needs no second index copy.
 * Add publishes the registration with its first complete snapshot. Remove
 * invalidates even an unfinished add. Neither operation touches study cards.
 * Persist interaction IDs across restarts so a replayed removal cannot
 * delete a later registration. A fresh owner command gets a new ID.
 */

import { GitHubError, readSnapshot } from "./github";

type Repo = { full_name: string; registration: string; revision: string; outcome: string };
export type RepoAction = "add" | "sync" | "list" | "remove";

// Keep every repo and its last result visible in one private Discord reply.
const maxRepos = 8;
const fullName = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i;

/** Manage registration lifetimes and serialize imports of the same repository. */
export class Repositories {
  #storage: DurableObjectStorage;
  #imports = new Map<string, AbortController>();

  /** Open the persistent allowlist and full-text mirror on agent startup. */
  constructor(storage: DurableObjectStorage) {
    this.#storage = storage;
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS repo_commands (
        id TEXT PRIMARY KEY NOT NULL, received_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS repos (
        full_name TEXT PRIMARY KEY NOT NULL, registration TEXT NOT NULL,
        revision TEXT NOT NULL, outcome TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS note_blobs (
        repo TEXT NOT NULL, path TEXT NOT NULL, sha TEXT NOT NULL,
        PRIMARY KEY (repo, path)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS notes USING fts5(
        repo UNINDEXED, path, content, revision UNINDEXED
      );
    `);

    // Upgrade once. Keep ordinary notes readable until each full refresh succeeds.
    const sql = storage.sql;
    if (!sql.exec("SELECT name FROM sqlite_master WHERE name = 'pending_note_refresh'").toArray().length) {
      storage.transactionSync(() => {
        sql.exec(`
          CREATE TABLE pending_note_refresh AS SELECT full_name FROM repos;
          DELETE FROM notes WHERE path GLOB 'sr/*';
          DELETE FROM note_blobs WHERE path GLOB 'sr/*';
        `);
      });
    }
  }

  /** Return the last complete revision even when a later sync failed. */
  status(budget = 2000) {
    const repos = this.#storage.sql.exec<Repo>("SELECT * FROM repos ORDER BY full_name").toArray();
    const full = repos.map(({ full_name, revision, outcome }) =>
      `\`${full_name}\` ${revision.slice(0, 7)}: ${outcome}`
    ).join("\n");
    if (full.length <= budget) return full;
    // Keep every result visible alongside both schedules. /repo list has full details.
    return repos.map(({ full_name, revision, outcome }) =>
      `\`${full_name}\` ${revision.slice(0, 7)}: ${outcome.startsWith("Failed:") ? "Failed" : outcome}`
    ).join("\n");
  }

  /** Run a verified owner command without opening a Gateway or model turn. */
  async run(action: RepoAction, name: string, runId: string, interactionId: string, expiresAt: number, token: string | undefined) {
    if (action === "list") return this.status() || "No repositories yet. Use /repo add.";
    if (!fullName.test(name)) return "Use a GitHub owner/repo name, not a URL or path.";

    const repo = name.toLowerCase();
    const sql = this.#storage.sql;
    // Reading the signed body and delivering the RPC can outlast the signature.
    const now = Date.now();
    if (!Number.isFinite(expiresAt) || now > expiresAt) return "This command expired. Send it again.";
    // Keep receipts beyond both sides of Discord's five-minute freshness window.
    sql.exec("DELETE FROM repo_commands WHERE received_at < ?", now - 11 * 60_000);
    const receipt = sql.exec("INSERT OR IGNORE INTO repo_commands (id, received_at) VALUES (?, ?)", interactionId, now);
    if (!receipt.rowsWritten) return "This command was already handled. Check /repo list.";

    const registered = sql.exec<Repo>("SELECT * FROM repos").toArray();
    const current = registered.find((row) => row.full_name === repo);
    const missing = `${repo} is not registered. Use /repo add.`;
    if (action === "remove") {
      if (!current && !this.#imports.has(repo)) return missing;
      this.#storage.transactionSync(() => {
        sql.exec("DELETE FROM note_blobs WHERE repo = ?", repo);
        sql.exec("DELETE FROM notes WHERE repo = ?", repo);
        sql.exec("DELETE FROM pending_note_refresh WHERE full_name = ?", repo);
        sql.exec("DELETE FROM repos WHERE full_name = ?", repo);
      });
      this.#imports.get(repo)?.abort();
      this.#imports.delete(repo);
      console.log({ event: "repo.removed", registration: current?.registration, runId });
      return `Removed ${repo} and its indexed notes.`;
    }

    if (this.#imports.has(repo)) return `An import for ${repo} is already running.`;
    if (action === "sync" && !current) return missing;
    if (action === "add" && current) return `${repo} is already registered. Use /repo sync.`;

    // Reserve a slot for each unfinished add, but don't expose unverified names.
    const reserved = new Set([...registered.map((row) => row.full_name), ...this.#imports.keys()]);
    if (!current && reserved.size >= maxRepos) return `Remove a repository first. The limit is ${maxRepos}.`;

    const registration = current?.registration ?? crypto.randomUUID();
    const controller = new AbortController();
    this.#imports.set(repo, controller);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    const discarded = `Discarded the import because ${repo} was removed.`;
    console.log({ event: "repo.import", action, registration, runId });
    try {
      const pending = sql.exec("SELECT 1 FROM pending_note_refresh WHERE full_name = ?", repo).toArray().length;
      const previous = pending ? null : current?.revision ?? null;
      const { revision, notes } = await readSnapshot(repo, previous, signal, token, () => {
        const rows = sql.exec<{ sha: string; content: string }>(`
          SELECT sha, content FROM note_blobs JOIN notes USING (repo, path)
          WHERE repo = ? AND notes.revision = ?`, repo, previous);
        return new Map(Array.from(rows, ({ sha, content }) => [sha, content]));
      });
      if (this.#imports.get(repo) !== controller) return discarded;
      signal.throwIfAborted();

      // Nothing can interleave between the registration check and the commit.
      const outcome = notes ? `Indexed ${notes.length} Markdown files.` : "Up to date.";
      this.#storage.transactionSync(() => {
        if (notes) {
          if (pending) sql.exec("DELETE FROM pending_note_refresh WHERE full_name = ?", repo);
          if (current) {
            sql.exec("DELETE FROM note_blobs WHERE repo = ?", repo);
            sql.exec("DELETE FROM notes WHERE repo = ?", repo);
          }
          for (const note of notes) {
            sql.exec("INSERT INTO note_blobs (repo, path, sha) VALUES (?, ?, ?)", repo, note.path, note.sha);
            sql.exec("INSERT INTO notes (repo, path, content, revision) VALUES (?, ?, ?, ?)",
              repo, note.path, note.content, revision);
          }
        }
        if (current) {
          sql.exec("UPDATE repos SET revision = ?, outcome = ? WHERE full_name = ? AND registration = ? RETURNING revision",
            revision, outcome, repo, registration).one();
        } else {
          sql.exec("INSERT INTO repos (full_name, registration, revision, outcome) VALUES (?, ?, ?, ?)",
            repo, registration, revision, outcome);
        }
      });
      console.log({ event: "repo.synced", registration, runId, files: notes?.length });
      return `${repo}: ${outcome}`;
    } catch (error) {
      if (this.#imports.get(repo) !== controller) return discarded;
      const reason = signal.aborted ? "Import timed out. Try again." :
        error instanceof GitHubError ? error.message : "Import failed. Try again later.";
      console.warn({ event: "repo.failed", registration, runId, timedOut: signal.aborted });
      if (current) {
        sql.exec("UPDATE repos SET outcome = ? WHERE full_name = ? AND registration = ?",
          `Failed: ${reason}`, repo, registration);
      }
      return `${repo}: ${reason} ${current ? "Kept the previous snapshot." : "Not registered."}`;
    } finally {
      controller.abort();
      if (this.#imports.get(repo) === controller) this.#imports.delete(repo);
    }
  }
}
