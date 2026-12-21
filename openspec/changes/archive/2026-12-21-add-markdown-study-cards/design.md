# Design

## Context

Commit `6baead3` already moved cards and reviews into D1. The versioned review batch and unique review key protect a single rating. The GitHub reader pins a tree and blobs to one revision. The Durable Object currently publishes every Markdown file to local SQLite and skips unchanged revisions.

## Goals / Non-Goals

Keep Git authoritative for authored content and D1 authoritative for scheduling. The validator reads notes only to resolve sources and headings. It needs no credentials or remote access. Defer browser rendering, bulk conversion of legacy cards and automatic generation on push.

## Decisions

### Shared library and client boundaries

Follow the [study architecture](../../../../docs/study-architecture.md). Move the reusable parts of `src/tools/study.ts` into `src/study/` in this repository. Keep the existing D1 argument convention. Centralize study SQL, FSRS configuration, active due ordering by due time then ID, cloze rendering data, hint ordering and review results. The library returns Markdown and typed outcomes. It imports no Discord, UI, AI, Git or Wrangler code.

The deployed Worker supplies the Discord binding. The future loopback Worker supplies the same remote D1 binding through Wrangler and keeps credentials out of browser code. Each client owns its session, delivery, controls and presentation. A second test caller can verify parity before the browser ships.

### Portable skill

Bundle the shared parser and publication logic into the installed skill alongside format guidance, `scripts/validate.mjs`, `scripts/sync.mjs` and nonsecret Wrangler configuration. Resolve bundled resources relative to the skill and Git operations relative to the notes checkout. Require Node and Git locally, plus authenticated Wrangler for D1. Keep credentials out of the bundle.

Validate the working tree offline after authoring. Commit only the agent's validated mirror changes, preserving the user's index and working files. Stop if edits cannot be isolated. Push separately when authorized. Never push or publish as a side effect of committing.

### Mirror comments and commit messages

Use one HTML identity comment per card, immediately above its body. Keep the slug stable. Leave agent notes, change explanations, validation logs and review state out of the mirror. Never add markers to the source note.

Follow the notes repository's commit conventions. If none are specified, use a lowercase Conventional Commits subject of at most eight words, a blank line and a short body explaining what changed and why. Call out intentional removals or slug replacements because they affect review continuity. Only describe publication as complete after a successful apply.

```text
fix: clarify bond duration cards

The prompts left the compounding frequency ambiguous.
Specify annual compounding and retain the existing slugs.
```

### Parsing mirrors

Scan lines with fence state, retain source positions and track the latest heading. Resolve GitHub fragments against original headings, including duplicate suffixes. Warn on unmatched headings so a stale link is visible. Use a stack for nested details. Preserve math verbatim and treat inline code as literal. Validate structure and delimiters. Full KaTeX rendering remains a browser concern.

Example from `sr/Bond durations.md` under `## Macaulay duration`:

```markdown
<!-- sr:bond-zcb-duration -->
A zero-coupon bond maturing in $T$ years has a Macaulay duration of ==$T$ years==.

Its modified duration at annual effective yield $y$ is ==$T/(1+y)$ years==.
```

Both lines produce one prompt. Store masked and revealed Markdown using the existing prompt and answer fields. For Q&A, store hints as an ordered JSON array. Keep the hint cursor in the open session. Interpret a dedicated `hint` reply only during a scheduled question with hints, handle exhaustion without grading, and recheck active ID and version before reusing a prompt.

### Stable identity and shared reviews

Add repository, slug, kind, hints and `suspended` to cards, with unique (repository, slug). Keep UUIDs as internal IDs because reviews and Discord controls already reference them. Content hashes would lose progress on edits. Reuse the source URL for the original path and fragment. Keep the existing version, Unix millisecond due time, FSRS JSON and review uniqueness. Require active state and matching version in both statements of the existing rating batch. Never add client-specific pending columns.

### Publish through local Wrangler

Use the full pushed `main` commit SHA. Fetch the remote ref explicitly and read the immutable Git tree, including original notes needed for source checks. A local HEAD could point to an experimental branch. A mirror-only tree hash misses source changes.

1. `node sync.mjs diff` warns about local divergence, validates the complete snapshot, then compares against published authored fields and suspension state. Display the target database, repository, commit, prior publication and changes by slug. A valid empty deck requires explicit review of all suspensions. Never infer an empty deck from a failed read.
2. Bind the preview to its target, commit, previous publication generation and exact proposed changes. Keep this receipt locally outside the notes tree. The skill presents the diff and requests explicit approval. Declining leaves D1 untouched.
3. `node sync.mjs apply` requires the approved preview. Recheck pushed main and recompute the diff. Reject any mismatch. Within one atomic D1 operation guard against a competing publication using a per-repository generation, apply the changes and advance the generation with the published SHA. Guard every write against a lost race. Only update authored fields, suspension and the current version counter on existing rows so concurrent reviews survive. Reject unsupported batch sizes before writing.

The local adapter must demonstrate atomic guarded writes with authenticated Wrangler before implementation relies on it. Keep SQL inside the library. Do not use a sequence of independent remote updates.

### Independent note retrieval

Filter root mirrors from the Durable Object index and invalidate old indexed mirrors on upgrade, including unchanged repositories. Discord indexing has no publication step. The D1 publication revision and the SQLite search revision can legitimately differ.

## Risks / Trade-offs

- A newer main commit can land after the final remote check. Publish only the reviewed immutable revision and report later changes on the next diff.
- A slug rename looks like deletion plus creation. The skill must review removals and reuse existing slugs for edits and moves.
- Deleting legacy data is irreversible without a backup. Limit cleanup to the pre-mirror generation and verify the backup before cutover.

## Migration Plan

1. Pause enrollment and reviews, export D1 and verify counts. Apply a forward migration to the existing database, deleting linked legacy reviews before their Discord-only cards. Leave the original migration intact.
2. Deploy the Worker with the renamed binding and refreshed types. Force a first full refresh for previously indexed repositories even when the Git SHA is unchanged. Verify mirror exclusion. Run the local diff, obtain approval, apply and verify deck counts and one versioned review before resuming normal use.
3. On failure, pause writes, preserve any post-cutover reviews for reconciliation and restore the verified backup with the prior Worker and binding. Never run legacy cleanup on subsequent syncs.
