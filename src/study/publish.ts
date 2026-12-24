/*
 * Diffs a repository's AuthoredCard[] against D1 and applies the resulting plan
 * in one batch. Called by `scripts/sync.mjs` (and bundled into `dist/flashcards`).
 *
 * Why `publications.generation` exists:
 * `planPublication` and `applyPublication` are two separate `db.batch()` calls
 * with human diff review in between, so a database transaction cannot span both.
 * Another sync can commit between them; checking `generation` on every write
 * rejects the stale plan instead of silently overwriting newer changes.
 */
import type { AuthoredCard } from "./markdown.ts";

type ExistingCardRow = Omit<AuthoredCard, "hints"> & { hints: string; suspended: number };
type PlannedChange = { action: "add" | "edit" | "restore" | "suspend"; card: AuthoredCard };

/** Read D1 in one batch and return slug-sorted add/edit/restore/suspend changes, ignoring scheduling columns. */
export async function planPublication(
  db: D1Database,
  repository: string,
  sha: string,
  cards: AuthoredCard[],
) {
  const [publication, rows] = await db.batch([
    db.prepare("SELECT sha, generation FROM publications WHERE repository = ?").bind(repository),
    db
      .prepare(
        "SELECT slug, path, source, kind, prompt, answer, explanation, hints, suspended FROM cards WHERE repository = ?",
      )
      .bind(repository),
  ]);
  const prior = publication.results[0] as { sha: string; generation: number } | undefined;
  const existing = new Map((rows.results as ExistingCardRow[]).map((row) => [row.slug, row]));
  const changes: PlannedChange[] = [];
  for (const card of cards) {
    const old = existing.get(card.slug);
    existing.delete(card.slug);
    if (!old) changes.push({ action: "add", card });
    else if (old.suspended) changes.push({ action: "restore", card });
    else if (
      old.path !== card.path ||
      old.source !== card.source ||
      old.kind !== card.kind ||
      old.prompt !== card.prompt ||
      old.answer !== card.answer ||
      old.explanation !== card.explanation ||
      old.hints !== JSON.stringify(card.hints)
    )
      changes.push({ action: "edit", card });
  }
  for (const { suspended, hints, ...card } of existing.values()) {
    if (!suspended)
      changes.push({ action: "suspend", card: { ...card, hints: JSON.parse(hints) } });
  }
  changes.sort((a, b) => (a.card.slug < b.card.slug ? -1 : a.card.slug > b.card.slug ? 1 : 0));
  return {
    repository,
    sha,
    previous: prior?.sha ?? null,
    generation: prior?.generation ?? 0,
    changes,
  };
}

/** Apply the plan atomically, updating in place to keep schedules/reviews and bumping `version`; upsert `publications` last so the generation guard holds. */
export async function applyPublication(
  db: D1Database,
  plan: Awaited<ReturnType<typeof planPublication>>,
) {
  const { repository, sha, generation, changes } = plan;
  const guard = "COALESCE((SELECT generation FROM publications WHERE repository = ?1), 0) = ?2";
  const due = Date.now();
  const batch = changes.map(({ action, card }) => {
    const { slug, source, path, kind, prompt, answer, explanation, hints } = card;
    if (action === "suspend") {
      return db
        .prepare(
          `UPDATE cards SET suspended = 1, version = version + 1
        WHERE repository = ?1 AND slug = ?3 AND ${guard}`,
        )
        .bind(repository, generation, slug);
    }
    if (action === "add") {
      return db
        .prepare(
          `INSERT INTO cards(repository, slug, source, kind, prompt, answer, explanation, hints, id, due, path)
        SELECT ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12 WHERE ${guard}`,
        )
        .bind(
          repository,
          generation,
          slug,
          source,
          kind,
          prompt,
          answer,
          explanation,
          JSON.stringify(hints),
          crypto.randomUUID(),
          due,
          path,
        );
    }
    return db
      .prepare(
        `UPDATE cards SET source = ?4, kind = ?5, prompt = ?6, answer = ?7, explanation = ?8, hints = ?9,
      path = ?10, suspended = 0, version = version + 1 WHERE repository = ?1 AND slug = ?3 AND ${guard}`,
      )
      .bind(
        repository,
        generation,
        slug,
        source,
        kind,
        prompt,
        answer,
        explanation,
        JSON.stringify(hints),
        path,
      );
  });
  batch.push(
    db
      .prepare(
        `INSERT INTO publications(repository, sha, generation)
    SELECT ?1, ?3, ?2 + 1 WHERE ${guard}
    ON CONFLICT(repository) DO UPDATE SET sha = excluded.sha, generation = excluded.generation`,
      )
      .bind(repository, generation, sha),
  );
  const results = await db.batch(batch);
  if (!results.at(-1)!.meta.changes) throw new Error("Stale publication; review a new diff");
}
