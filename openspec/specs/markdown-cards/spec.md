# markdown-cards Specification

## Purpose

Let agents author and check review cards alongside technical notes while preserving the original Markdown and stable card identity.

## Requirements

### Requirement: Mirror authoring
The authoring skill SHALL read the source and applicable repository conventions, inspect existing cards, write only the corresponding root `sr/<path>.md` mirror and run the local validation script after edits. It SHALL preserve readable, immutable `<!-- sr:slug -->` identifiers on edits and moves within a repository. Every card SHALL have a repository-unique slug independent of its text and path. The mirror path alone SHALL identify the source.

#### Scenario: Refine a card
- **WHEN** an agent corrects a formula for `bond-zcb-sensitivity` in `Bond durations.md`'s deck
- **THEN** only `sr/Bond durations.md` changes and the card retains its marker without adding source frontmatter or scheduling data

#### Scenario: Nested source
- **WHEN** the skill authors cards for `Options/Black scholes.md`
- **THEN** it writes `sr/Options/Black scholes.md` and leaves all notes and assets byte-for-byte unchanged

### Requirement: Card bodies and references
Cards SHALL use Markdown and standard dollar-delimited KaTeX without custom macros. The most recent preceding heading of any level SHALL supply the original note's GitHub fragment. Cards before any heading SHALL link to the note top. Fenced code SHALL be literal and SHALL NOT introduce markers, headings, hints or blanks.

#### Scenario: Optional heading
- **WHEN** the first card precedes all headings and two later cards follow `## Macaulay duration` with a fenced example containing another heading
- **THEN** the first links to the note top and both later links end in `Bond%20durations.md#macaulay-duration`

#### Scenario: Question with hints
- **WHEN** a marker precedes an outer `<details>` with a question summary, two nested details with summary `Hint`, and an answer
- **THEN** the parser returns the question, both hint bodies in order and the remaining answer separately, preserving inline and display math
- **AND** the same structure without hints yields an empty hint list

#### Scenario: Multiline cloze
- **WHEN** a marker precedes `$E[X]$ is ==the mean==`, a blank line and `Its unit is ==the unit of X==`
- **THEN** the prompt masks both blanks together and the answer restores both in one card
- **AND** the block ends at the next marker, heading or end of file, whichever comes first

#### Scenario: Validation fails after authoring
- **WHEN** the script reports errors after an edit
- **THEN** the skill reruns validation after corrections and reports any unresolved errors without modifying source notes

### Requirement: Read-only validation
Local validation SHALL check an entire checkout offline using the same card rules as import. It SHALL reject missing sources, missing or duplicate slugs, malformed details, empty questions, hints or answers, and empty or unmatched cloze delimiters. Diagnostics SHALL identify path, line and reason without exposing card text.

#### Scenario: Duplicate across mirrors
- **WHEN** two mirrors declare the same slug
- **THEN** validation exits nonzero and identifies both locations

#### Scenario: Valid deck
- **WHEN** a checkout contains valid mirrors and ordinary notes without mirrors
- **THEN** validation exits zero without credentials, network calls or file changes

### Requirement: Portable authoring and commit
The installed skill SHALL include format guidance and bundled validation and sync scripts usable in a notes repository without a Cloudrays checkout. After successful validation it SHALL commit only mirror edits it authored, preserving unrelated working and staged changes. The commit SHALL NOT trigger publication.

#### Scenario: Other work is staged
- **WHEN** the skill validates a new mirror while an unrelated note edit is staged
- **THEN** the agent commits only its mirror changes and leaves the note edit staged

#### Scenario: Unsafe to commit
- **WHEN** validation fails or the agent cannot isolate its edits from existing work
- **THEN** it leaves the work uncommitted and explains the issue

### Requirement: Mirror comments and commit messages
The agent SHALL follow the notes repository's commit instructions and keep authoring commentary out of card files. When no commit format is specified, it SHALL use a lowercase Conventional Commits subject of at most eight words, a blank line and a body explaining the change and its purpose.

#### Scenario: Correct an existing card
- **WHEN** the agent clarifies a question without changing its recall target
- **THEN** the mirror retains its identity comment and the commit explains the correction without adding an edit log to the card or claiming D1 was updated

### Requirement: Read-only publication preview
The skill SHALL use authenticated local Wrangler access for D1 and support only `diff` and `apply` for sync. The diff SHALL compare a complete validated snapshot of pushed `main` with the repository's published content, identify the repository and revision, and list additions, edits, suspensions and restorations by slug. It SHALL NOT change D1 or require Discord registration.

#### Scenario: Local edits are ahead of main
- **WHEN** mirror changes exist only locally
- **THEN** the preview flags the discrepancy and excludes those changes from publication

#### Scenario: Nothing changed
- **WHEN** the published deck matches the pushed snapshot
- **THEN** the preview reports no card changes and leaves the publication record untouched

#### Scenario: Cannot establish a complete deck
- **WHEN** the remote revision is unavailable, incomplete or invalid
- **THEN** publishing stops with a diagnostic and no cards are suspended

### Requirement: Approved publication
The skill SHALL obtain explicit owner approval for the displayed diff before applying it. Apply SHALL reject missing or stale previews, commit exactly the approved content changes and repository revision atomically, and preserve existing schedules and reviews. Only material card changes SHALL advance card versions.

#### Scenario: First publication
- **WHEN** the owner approves a new deck and apply succeeds
- **THEN** the new cards are immediately due with no reviews and D1 records the published commit

#### Scenario: Edit or move
- **WHEN** a question changes or a mirror and note move with the same slug
- **THEN** approved publication updates content and source while preserving card ID, due date, FSRS state and reviews

#### Scenario: Remove and restore
- **WHEN** an approved complete snapshot omits a slug, including the last card in the repository
- **THEN** apply suspends that card without affecting other repositories
- **AND** a later approved restoration recovers the same identity, history and schedule

#### Scenario: No approval or stale preview
- **WHEN** approval is absent, pushed main changes, or a different publication supersedes the preview
- **THEN** no changes are applied and a stale preview requires a new diff and approval

#### Scenario: Failed write
- **WHEN** a publication fails during the database transaction
- **THEN** both the previous deck and its publication record remain intact
