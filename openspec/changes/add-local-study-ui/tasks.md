# Tasks

## 1. Shared study queries

- [x] 1.1 Derive the hierarchy and due counts in `src/study/`. Test root notes, duplicate repository names, heading fragments, encoded paths, moves, zero counts and suspended cards with isolated D1 fixtures.
- [x] 1.2 Add scoped selection and document the scope rules in the study architecture guide. Test exact notes, sibling folder prefixes, literal wildcard characters, repository isolation, due-time ties and unchanged global Discord selection.

## 2. Local Worker

- [x] 2.1 Add a loopback entry point and startup command with remote D1 access. Document authentication and live writes in the setup guide. Verify the listener stays local and the deployed Worker excludes these routes.
- [x] 2.2 Serve scoped reads and validated ratings through the shared library. Test allowed requests, rejected foreign origins and hosts, missing headers, invalid inputs and concurrent ratings against isolated D1. Assert exactly one history row and schedule update for a winning version.

## 3. Browser review

- [x] 3.1 Build the two-pane layout and independent expand and select controls. Verify keyboard navigation, selected path, alphabetical ordering, due counts, monospace font fallback, system themes, empty scopes and late responses using a multi-repository fixture.
- [x] 3.2 Implement local reveal and safe Markdown and KaTeX rendering. Test Q&A, multiple cloze blanks, code, unsafe markup and Space. Verify no AI call or review write before rating.
- [x] 3.3 Wire buttons and keys 1 through 4 to the rating flow. Test premature and repeated input, refreshed counts, next prompt, completion, stale versions, lost responses and read-only retries. Document controls and recovery in the setup guide.

## 4. Integration checks

- [x] 4.1 Exercise a full browser review against isolated D1 and verify the Discord selection sees the new schedule and a stale Discord rating cannot write a second review.
- [x] 4.2 With Node.js 24.2 or newer, run `npm ci`, `npm run check`, `make test` and `make build`. Verify the dry run succeeds without deployment or live review writes.
