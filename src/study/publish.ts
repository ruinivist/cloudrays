/*
 * Immutable Git snapshot + D1 authored fields -> repository-scoped changes.
 * Ratings never enter the comparison. Read generation and cards together so a
 * concurrent publication cannot pair an old deck with a new generation.
 */
import type { AuthoredCard } from "./markdown.ts";

type Row = Omit<AuthoredCard, "hints"> & { hints: string; suspended: number };
type Change = { action: "add" | "edit" | "restore" | "suspend"; card: AuthoredCard };

/** Compare only authored content, in deterministic slug order. */
export async function preview(db: D1Database, repository: string, sha: string, cards: AuthoredCard[]) {
  const [publication, rows] = await db.batch([
    db.prepare("SELECT sha, generation FROM publications WHERE repository = ?").bind(repository),
    db.prepare("SELECT slug, source, kind, prompt, answer, hints, suspended FROM cards WHERE repository = ?").bind(repository),
  ]);
  const prior = publication.results[0] as { sha: string; generation: number } | undefined;
  const existing = new Map((rows.results as Row[]).map(row => [row.slug, row]));
  const changes: Change[] = [];
  for (const card of cards) {
    const old = existing.get(card.slug);
    existing.delete(card.slug);
    if (!old) changes.push({ action: "add", card });
    else if (old.suspended) changes.push({ action: "restore", card });
    else if (old.source !== card.source || old.kind !== card.kind || old.prompt !== card.prompt ||
        old.answer !== card.answer || old.hints !== JSON.stringify(card.hints)) changes.push({ action: "edit", card });
  }
  for (const { suspended, hints, ...card } of existing.values()) {
    if (!suspended) changes.push({ action: "suspend", card: { ...card, hints: JSON.parse(hints) } });
  }
  changes.sort((a, b) => a.card.slug < b.card.slug ? -1 : a.card.slug > b.card.slug ? 1 : 0);
  return { repository, sha, previous: prior?.sha ?? null, generation: prior?.generation ?? 0, changes };
}
