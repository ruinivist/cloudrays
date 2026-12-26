/*
 * Reads due counts, the scope navigation tree, and the next due card from D1.
 * Called by `src/http.ts` (`/api/queue`) and `src/worker.ts` (cron
 * reminder email). One `db.batch()` fixes the snapshot at a single cutoff.
 */
import { computeReviewStats } from "./review.ts";

type DueCardRow = {
  fsrs: string | null;
  id: string;
  version: number;
  note: string | null;
  prompt: string;
  answer: string;
  explanation: string | null;
  hints: string;
  kind: string;
  source: string | null;
  path: string;
  repository: string;
};

/** Count active cards for email without loading note paths or card content. */
export function countDue(db: D1Database, cutoff: number) {
  return db
    .prepare("SELECT count(*) AS due FROM cards WHERE suspended = 0 AND due <= ?")
    .bind(cutoff)
    .first<number>("due");
}

/** Return a prepared statement selecting the oldest active due card (`due, id`) matching `""`, `owner/repo`, `owner/repo/dir/` (prefix), or an exact note path. */
function buildNextDueCardQuery(db: D1Database, cutoff: number, scope: string) {
  const bindings: (string | number)[] = [cutoff];
  let filter = "";
  if (scope) {
    const [owner, repo, ...segments] = scope.split("/");
    filter = "AND repository = ?2";
    bindings.push(repo ? `${owner}/${repo}` : scope);
    if (segments.length) {
      filter += scope.endsWith("/") ? " AND instr(path, ?3) = 1" : " AND path = ?3";
      bindings.push(segments.join("/"));
    }
  }

  return db
    .prepare(
      `
    SELECT id, version, fsrs, note, prompt, answer, explanation, hints, kind, source, repository, path FROM cards
    WHERE suspended = 0 AND due <= ?1 ${filter} ORDER BY due, id LIMIT 1
  `,
    )
    .bind(...bindings);
}

export type ScopeNode = { scope: string; label: string; due: number; children: ScopeNode[] };
type NoteDueCount = { repository: string; path: string; due: number };

/** Read active note counts and the next scoped card in one batch at one cutoff, returning `{ tree, card, missing }` (`card: null` when none due or `scope` is missing). */
export async function readQueue(db: D1Database, scope: string) {
  const cutoff = Date.now();
  const [counts, selection] = await db.batch([
    db
      .prepare(
        `
      SELECT repository, path, sum(due <= ?) AS due
      FROM cards WHERE suspended = 0 GROUP BY repository, path
    `,
      )
      .bind(cutoff),
    buildNextDueCardQuery(db, cutoff, scope),
  ]);
  const notes = counts.results as NoteDueCount[];
  const selected = selection.results[0] as DueCardRow | undefined;

  // Only active repositories participate in name collisions.
  const names = new Map<string, string>();
  for (const { repository } of notes) {
    const name = repository.split("/")[1];
    if (!names.has(name)) names.set(name, repository);
    else if (names.get(name) !== repository) names.set(name, "");
  }

  const tree: ScopeNode = { scope: "", label: "All cards", due: 0, children: [] };
  const rows = new Map([["", tree]]);

  /** Lazily insert `key` under `parent` in `rows` and add `due` to its count. */
  function addToTreeNode(parent: ScopeNode, key: string, label: string, due: number) {
    let row = rows.get(key);
    if (!row) {
      row = { scope: key, label, due: 0, children: [] };
      rows.set(key, row);
      parent.children.push(row);
    }
    row.due += due;
    return row;
  }

  let path = "";
  for (const { repository, path: file, due } of notes) {
    tree.due += due;
    const name = repository.split("/")[1];
    let parent = addToTreeNode(tree, repository, names.get(name) ? name : repository, due);
    const labels = [parent.label];
    let prefix = repository + "/";
    const segments = file.split("/");
    const filename = segments.pop()!;

    for (const segment of segments) {
      prefix += segment + "/";
      parent = addToTreeNode(parent, prefix, segment, due);
      labels.push(parent.label);
    }
    const leaf = addToTreeNode(
      parent,
      repository + "/" + file,
      filename.replace(/\.md$/i, ""),
      due,
    );
    if (selected?.repository === repository && selected.path === file)
      path = [...labels, leaf.label].join(" / ");
  }

  for (const row of rows.values()) row.children.sort((a, b) => a.label.localeCompare(b.label));
  const missing = !rows.has(scope);
  if (!selected || missing) return { tree, card: null, missing };

  const { fsrs, hints, ...card } = selected;
  return {
    tree,
    missing,
    card: { ...card, path, hints: JSON.parse(hints), stats: computeReviewStats(fsrs, cutoff) },
  };
}
