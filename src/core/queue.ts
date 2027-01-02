/*
 * Reads the scope navigation tree and published cards from D1.
 * Called by `src/http.ts` (`/api/queue` for due cards, `/api/browse` for every
 * card) and `src/worker.ts` (cron reminder email). Each read uses one
 * `db.batch()`, so the tree and cards come from the same snapshot.
 */
import { computeReviewStats } from "./review.ts";

type BrowseCardRow = {
  id: string;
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
type DueCardRow = BrowseCardRow & { fsrs: string | null; version: number };

/** Count active cards for email without loading note paths or card content. */
export function countDue(db: D1Database, cutoff: number) {
  return db
    .prepare("SELECT count(*) AS due FROM cards WHERE suspended = 0 AND due <= ?")
    .bind(cutoff)
    .first<number>("due");
}

/** Return an `AND ...` SQL fragment and its bindings matching `""` (everything), `owner/repo`, `owner/repo/dir/` (prefix), or an exact note path. */
function buildScopeFilter(scope: string) {
  if (!scope) return { filter: "", bindings: [] };
  const [owner, repo, ...segments] = scope.split("/");
  const bindings = [repo ? `${owner}/${repo}` : scope];
  let filter = "AND repository = ?";
  if (segments.length) {
    filter += scope.endsWith("/") ? " AND instr(path, ?) = 1" : " AND path = ?";
    bindings.push(segments.join("/"));
  }
  return { filter, bindings };
}

/** Return a prepared statement selecting the ten oldest active due cards (`due, id`) in scope, skipping `exclude` IDs. */
function buildDueCardsQuery(db: D1Database, cutoff: number, scope: string, exclude: string[]) {
  const { filter, bindings } = buildScopeFilter(scope);
  const ids = [...new Set(exclude.map((id) => id.trim()).filter(Boolean))];
  const exclusion = ids.length ? `AND id NOT IN (${ids.map(() => "?").join(", ")})` : "";

  return db
    .prepare(
      `
    SELECT id, version, fsrs, note, prompt, answer, explanation, hints, kind, source, repository, path FROM cards
    WHERE suspended = 0 AND due <= ? ${filter} ${exclusion} ORDER BY due, id LIMIT 10
  `,
    )
    .bind(cutoff, ...bindings, ...ids);
}

/** Return a prepared statement counting due and all active cards per note, the input to `buildScopeTree`. */
function buildNoteCountsQuery(db: D1Database, cutoff: number) {
  return db
    .prepare(
      `
      SELECT repository, path, sum(due <= ?) AS due, count(*) AS total
      FROM cards WHERE suspended = 0 GROUP BY repository, path
    `,
    )
    .bind(cutoff);
}

export type ScopeNode = {
  scope: string;
  label: string;
  due: number;
  total: number;
  children: ScopeNode[];
};
type NoteCounts = { repository: string; path: string; due: number; total: number };

/**
 * Group per-note counts into the sidebar hierarchy shared by both reads.
 * Returns the root, whether `scope` still exists, and `formatCardPath`, which
 * turns a card row into the breadcrumb shown above it (`notes / db / indexes`).
 */
function buildScopeTree(notes: NoteCounts[], scope: string) {
  // Only active repositories participate in name collisions.
  const names = new Map<string, string>();
  for (const { repository } of notes) {
    const name = repository.split("/")[1];
    if (!names.has(name)) names.set(name, repository);
    else if (names.get(name) !== repository) names.set(name, "");
  }

  const tree: ScopeNode = { scope: "", label: "All cards", due: 0, total: 0, children: [] };
  const rows = new Map([["", tree]]);

  /** Lazily insert `key` under `parent` in `rows` and add this note's counts to it. */
  function addToTreeNode(parent: ScopeNode, key: string, label: string, note: NoteCounts) {
    let row = rows.get(key);
    if (!row) {
      row = { scope: key, label, due: 0, total: 0, children: [] };
      rows.set(key, row);
      parent.children.push(row);
    }
    row.due += note.due;
    row.total += note.total;
    return row;
  }

  const paths = new Map<string, string>();
  for (const note of notes) {
    const { repository, path: file } = note;
    tree.due += note.due;
    tree.total += note.total;
    const name = repository.split("/")[1];
    let parent = addToTreeNode(tree, repository, names.get(name) ? name : repository, note);
    const labels = [parent.label];
    let prefix = repository + "/";
    const segments = file.split("/");
    const filename = segments.pop()!;

    for (const segment of segments) {
      prefix += segment + "/";
      parent = addToTreeNode(parent, prefix, segment, note);
      labels.push(parent.label);
    }
    const leaf = addToTreeNode(
      parent,
      repository + "/" + file,
      filename.replace(/\.md$/i, ""),
      note,
    );
    paths.set(leaf.scope, [...labels, leaf.label].join(" / "));
  }

  for (const row of rows.values()) row.children.sort((a, b) => a.label.localeCompare(b.label));
  return {
    tree,
    missing: !rows.has(scope),
    formatCardPath: (card: BrowseCardRow) => paths.get(card.repository + "/" + card.path)!,
  };
}

/** Exclusions skip buffered or pending cards without changing the snapshot's due counts. */
export async function readQueue(db: D1Database, scope: string, exclude: string[] = []) {
  const cutoff = Date.now();
  const [counts, selection] = await db.batch([
    buildNoteCountsQuery(db, cutoff),
    buildDueCardsQuery(db, cutoff, scope, exclude),
  ]);
  const { tree, missing, formatCardPath } = buildScopeTree(counts.results as NoteCounts[], scope);
  const cards = missing
    ? []
    : (selection.results as DueCardRow[]).map(({ fsrs, ...card }) => ({
        ...card,
        path: formatCardPath(card),
        hints: JSON.parse(card.hints),
        stats: computeReviewStats(fsrs, cutoff),
      }));
  return { tree, cards, missing };
}

/**
 * Return every active card in scope, due or not, so the owner can look through
 * published cards without reviewing them. Cards carry no `version` or FSRS
 * state, so nothing read here can be rated. Ordering keeps each note's cards
 * together and stays the same across reads.
 */
export async function readBrowseCards(db: D1Database, scope: string) {
  const { filter, bindings } = buildScopeFilter(scope);
  const [counts, selection] = await db.batch([
    buildNoteCountsQuery(db, Date.now()),
    db
      .prepare(
        `
      SELECT id, note, prompt, answer, explanation, hints, kind, source, repository, path FROM cards
      WHERE suspended = 0 ${filter} ORDER BY repository, path, slug
    `,
      )
      .bind(...bindings),
  ]);
  const { tree, missing, formatCardPath } = buildScopeTree(counts.results as NoteCounts[], scope);
  const cards = missing
    ? []
    : (selection.results as BrowseCardRow[]).map((card) => ({
        ...card,
        path: formatCardPath(card),
        hints: JSON.parse(card.hints),
      }));
  return { tree, cards, missing };
}
