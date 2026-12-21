# Tasks

Each checkbox represents one planned commit. Include relevant tests and documentation in that commit. Check it off once the stated verification passes. The [architecture guide](../../../../docs/study-architecture.md) describes ownership across clients.

## 1. Foundation

- [x] 1.1 `docs: specify shared study architecture` — Commit the guide and OpenSpec artifacts. Verify the guide links resolve and `openspec validate add-markdown-study-cards --strict` passes.
- [x] 1.2 `test: verify wrangler study database access` — Exercise authenticated access from outside the checkout against disposable D1. Prove parameterized reads, conditional writes, rollback on failure and a single winner for competing publications before relying on this adapter.
- [x] 1.3 `refactor: extract shared study library` — Move selection, counts, FSRS and versioned writes from `src/tools/study.ts` into `src/study/`. Verify two independent callers agree on due ordering, including ties, and simultaneous ratings record one review.
- [x] 1.4 `refactor: rename study database binding` — Update Wrangler, callers, generated types, fixtures, tests and setup docs to use `STUDY_DB`. Verify the database ID is unchanged and type checks and local D1 tests pass.
- [x] 1.5 `feat: extend study database schema` — Add repository and slug identity, kind, hints, suspension, published SHA and generation. Test fresh and populated local databases, one-time legacy cleanup, uniqueness and exclusion of suspended cards from selection, counts and ratings. Reserve production cleanup for a backed-up cutover.

## 2. Markdown

- [x] 2.1 `feat: parse markdown study cards` — Document the format and test nested hints, multiline cloze masking and reveal, KaTeX, fenced examples, nested paths and optional or repeated headings with GitHub anchors.
- [x] 2.2 `feat: validate markdown study decks` — Validate complete decks offline. Verify valid decks pass and orphan mirrors, missing or duplicate slugs, malformed details and empty or unmatched blanks produce actionable path and line diagnostics.

## 3. Publishing

- [x] 3.1 `feat: preview study deck changes` — Implement read-only `sync.mjs diff` against fetched main. Verify all change types, unpublished local work, stale refs, unchanged and empty decks. Reject partial or invalid snapshots and assert D1 stays unchanged.
- [x] 3.2 `feat: apply approved study deck changes` — Bind `apply` to the reviewed target, revision, generation and changes. Reject missing, altered, stale or replayed previews. Test atomic deck and revision updates, rollback, repository isolation and preservation of concurrent ratings.

## 4. Authoring skill

- [x] 4.1 `build: bundle study skill scripts` — Package format guidance, `validate.mjs`, `sync.mjs`, shared logic and nonsecret Wrangler configuration. Verify offline validation and authenticated publishing from an unrelated fixture repository without a Cloudrays checkout or Discord registration.
- [x] 4.2 `feat: add flashcard authoring skill` — Exercise creation and revision against repository conventions. Verify stable markers, untouched notes, validation before commit, repository-specific and fallback commit messages, preserved staged work and safe stops on overlap or failure. Confirm no implicit push and no apply after declined approval.

## 5. Discord

- [x] 5.1 `fix: exclude study mirrors from notes` — Filter mirrors from new and existing indexes, including unchanged revisions. Verify search, direct reads and practice exclude mirrors and repository commands leave D1 untouched.
- [x] 5.2 `refactor: remove discord card enrollment` — Retire save tools, prompts and controls. Verify temporary practice and feedback still work and old buttons cannot enroll cards or refer users to the skill.
- [x] 5.3 `feat: review shared cards in discord` — Connect prompts and reminders to shared review operations. Test sequential hints, exhaustion, cloze feedback, session closure, stale versions, status counts and reminder eligibility.

## 6. Completion

- [x] 6.1 `test: verify complete study lifecycle` — Publish, review, edit, move, suspend and restore a fixture card. Verify stable identity, schedule and review history across clients. Run `npm run check`, `npm test` and `npm run build`.
- [x] 6.2 `docs: document study system setup` — Walk through installation, validation, push, diff, approval and apply using the documented steps. Rehearse backup, legacy migration, note index refresh and rollback locally and verify restored data.

## Workflow follow-up

- `docs: archive markdown study proposal` — After all checks pass, archive the change, inspect the merged capability specs and run `openspec validate --specs --strict` before committing the archive.
