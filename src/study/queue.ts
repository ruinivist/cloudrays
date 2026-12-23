/*
 * Active note totals + oldest scoped question -> navigation and prompt.
 * One D1 batch fixes the snapshot. Encoded URLs identify rows; decoded
 * labels are for display only. Missing scopes never yield a fallback card.
 */
const noteSource = "substr(source, 1, instr(source || '#', '#') - 1)";
type QuestionRow = { id: string; version: number; prompt: string; answer: string; source: string };

/** Count active cards for email without loading note paths or card content. */
export function countDue(db: D1Database, cutoff: number) {
  return db.prepare("SELECT count(*) AS due FROM cards WHERE suspended = 0 AND due <= ?")
    .bind(cutoff).first<number>("due");
}

/** Prepare the ordered selection for the browser queue. */
function dueQuestion(db: D1Database, cutoff: number, scope: string) {
  const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/main\//.exec(scope);
  const bindings: (string | number)[] = [cutoff];
  let filter = "";
  if (scope) {
    filter = "AND repository = ?2";
    bindings.push(match ? match[1] : scope);
    if (match) {
      filter += scope.endsWith("/") ? ` AND instr(${noteSource}, ?3) = 1` : ` AND ${noteSource} = ?3`;
      bindings.push(scope);
    }
  }

  return db.prepare(`
    SELECT id, version, prompt, answer, source FROM cards
    WHERE suspended = 0 AND due <= ?1 ${filter} ORDER BY due, id LIMIT 1
  `).bind(...bindings);
}

export type Row = { scope: string; label: string; due: number; children: Row[] };
type Note = { repository: string; note: string; due: number };

/** Read active paths and the scoped prompt at the same due cutoff. */
export async function readQueue(db: D1Database, scope: string) {
  const cutoff = Date.now();
  const [counts, selection] = await db.batch([
    db.prepare(`
      SELECT repository, ${noteSource} AS note, sum(due <= ?) AS due
      FROM cards WHERE suspended = 0 GROUP BY repository, note
    `).bind(cutoff),
    dueQuestion(db, cutoff, scope),
  ]);
  const notes = counts.results as Note[];
  const selected = selection.results[0] as QuestionRow | undefined;
  const source = selected?.source.split("#")[0];

  // Only active repositories participate in name collisions.
  const names = new Map<string, string>();
  for (const { repository } of notes) {
    const name = repository.split("/")[1];
    if (!names.has(name)) names.set(name, repository);
    else if (names.get(name) !== repository) names.set(name, "");
  }

  const tree: Row = { scope: "", label: "All cards", due: 0, children: [] };
  const rows = new Map([["", tree]]);

  /** Count a note once at each level, sharing common ancestors. */
  function child(parent: Row, key: string, label: string, due: number) {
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
  for (const { repository, note, due } of notes) {
    tree.due += due;
    const name = repository.split("/")[1];
    let parent = child(tree, repository, names.get(name) ? name : repository, due);
    const labels = [parent.label];
    let prefix = `https://github.com/${repository}/blob/main/`;
    const segments = note.slice(prefix.length).split("/");
    const filename = segments.pop()!;

    for (const segment of segments) {
      prefix += segment + "/";
      parent = child(parent, prefix, decodeURIComponent(segment), due);
      labels.push(parent.label);
    }
    const leaf = child(parent, note, decodeURIComponent(filename).replace(/\.md$/i, ""), due);
    if (source === note) path = [...labels, leaf.label].join(" / ");
  }

  for (const row of rows.values()) row.children.sort((a, b) => a.label.localeCompare(b.label));
  const missing = !rows.has(scope);
  const card = selected && !missing ? { ...selected, path } : null;
  return { tree, card, missing };
}
