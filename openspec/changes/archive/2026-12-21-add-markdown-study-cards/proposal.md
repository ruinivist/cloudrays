# Proposal

## Why

Technical notes should stay readable on their own. Keeping cards beside them in Git lets agents improve questions and correct formulas while Discord and future clients share one review history in D1.

## What Changes

- Extract the existing study logic into a shared library for Discord and the future local browser. Both use the same selection, card presentation data, FSRS rules and D1 operations. See the [study architecture](../../../../docs/study-architecture.md).
- **BREAKING** Remove Discord enrollment and retire legacy Discord-only cards and linked reviews once at cutover. Practice remains temporary. Discord repository commands only manage notes.
- Bundle offline validation and Wrangler publishing scripts with the local skill. After validation, the agent commits its own mirror edits. Publishing uses pushed `main` and requires owner approval of a read-only diff before apply.
- Add an authoring skill that reads the note and repository conventions, checks existing cards, and writes only to the matching `sr/<path>.md`. No edits to original notes, source frontmatter, custom macros or scheduling data in Git.
- Give each card a readable, immutable marker such as `<!-- sr:bond-zcb-sensitivity -->`. Identify it by repository and slug across wording changes and moves. Link to the original note using the latest optional heading of any level, or the page top before the first heading.
- Support an outer `<details>` with the question in its summary, optional ordered nested Hint blocks and a reference answer. Preserve Markdown and standard inline and display KaTeX.
- Treat all `==...==` blanks after a marker as one cloze card with one schedule. Allow blank lines until the next marker, heading or end of file. Ignore structural syntax in fenced code.
- Share one parser between working-tree validation and committed snapshot validation. Report file, line and cause for invalid cards. Reject incomplete or invalid imports before changing any cards.
- Apply approved changes from complete snapshots to D1. Preserve FSRS state and reviews on edits, moves and restoration. Suspend missing slugs within the importing repository. Exclude suspended cards from prompts, counts and ratings, and reject stale versions across clients.

## Capabilities

### New Capabilities

- `markdown-cards` covers mirror authoring, format, source links, local validation, card identity and approved publishing.

### Modified Capabilities

- `github-notes` separates authored mirrors from searchable notes and keeps note indexing independent of card publishing.
- `study-review` covers shared selection and scheduling, authored prompts, sequential hints, suspension, restoration and concurrent ratings.

## Impact

Keep the GitHub reader and Durable Object note index independent of publishing. Reuse the existing D1 tables and versioned `ts-fsrs` review path. Extend the schema through a forward migration. Back up the database before legacy cleanup.

**BREAKING** Rename the Worker binding from `STUDY` to `STUDY_DB` for the same `cloudrays-study` database. Update configuration, generated types, callers, fixtures, tests and setup instructions together.

The browser is the intended primary client. Its UI and local launcher belong to a separate change. No public API, separate CLI package or automatic Git hooks are required.
