# markdown-cards Specification

## Purpose

Let agents author and check review cards alongside technical notes while preserving the original Markdown and stable card identity.

## Publication decision

Edit drafts in the working tree. Commit to save a reproducible local snapshot.
Sync to publish that snapshot after review. Push to back up commits on GitHub.
For one owner, local `HEAD` gives a deliberate, recoverable boundary between
draft and published content without making study depend on a push, fetch,
rebase or CI job. The owner can select an older revision and sync again.
Stable slugs and suspension preserve D1 review history across that rollback.

This deliberately allows an older checkout to supersede newer published
content after approval. See [why sync uses local HEAD](../../../docs/architecture.md#why-sync-uses-local-head)
for the trade-offs and conditions for reconsidering this decision.

## Requirements

### Requirement: Mirror authoring

The skill SHALL read repository conventions, supplied notes and related cards, edit only files under the root `sr/` directory and validate after edits. It SHOULD mirror note paths and SHALL allow standalone files. Each card SHALL keep its repository-unique `<!-- sr:slug -->` identifier across edits and moves.

#### Scenario: Refine a card

- **WHEN** an agent corrects a formula for `bond-zcb-sensitivity` in `Bond durations.md`'s deck
- **THEN** only `sr/Bond durations.md` changes and the card retains its marker without adding source frontmatter or scheduling data

#### Scenario: Nested source

- **WHEN** the skill authors cards for `Options/Black scholes.md`
- **THEN** it writes `sr/Options/Black scholes.md` and leaves all notes and assets byte-for-byte unchanged

### Requirement: Card bodies and references

Cards SHALL use Markdown and standard dollar-delimited KaTeX without custom macros. Headings SHALL delimit cards without validation against notes. Sync SHALL record whether the committed tree contains a regular file outside `sr/` matching the path after removing the first `sr/` prefix. Inline and fenced code SHALL NOT introduce card markers, headings or hints.

#### Scenario: Optional heading

- **WHEN** the first card precedes all headings and two later cards follow `## Macaulay duration` with a fenced example containing another heading
- **THEN** all three cards share the same path without a fragment or heading diagnostics

#### Scenario: Optional explanation

- **WHEN** a Q&A or cloze card includes a `<details><summary>Explanation</summary>...</details>` outside code
- **THEN** the parser stores the explanation separately from the answer
- **AND** validation rejects duplicate explanation blocks or an empty answer or explanation

#### Scenario: Semantic emphasis

- **WHEN** Markdown links use the exact fragments `#target`, `#concept` or `#condition`
- **THEN** the renderer treats them as emphasis without navigation
- **AND** KaTeX permits only those three role names in `\htmlClass` while other trusted HTML commands remain disabled

#### Scenario: Question with hints

- **WHEN** a marker precedes an outer `<details>` with a question summary, two nested details with summary `Hint`, and an answer
- **THEN** the parser returns the question, both hint bodies in order and the remaining answer separately, preserving inline and display math
- **AND** the same structure without hints yields an empty hint list

#### Scenario: Validation fails after authoring

- **WHEN** the script reports errors after an edit
- **THEN** the skill reruns validation after corrections and reports any unresolved errors without modifying source notes

### Requirement: Cloze syntax

Cloze cards SHALL recognize only non-nested `⟦...⟧` blanks in prose, math, inline code and fenced code. Blanks MAY span multiple lines. Equality operators SHALL remain literal.

#### Scenario: Code cloze

- **WHEN** a fenced code block contains `if x == ⟦42⟧:` and an indented `⟦return x⟧`
- **THEN** the parsed prompt keeps `⟦42⟧` and the indented `⟦return x⟧` so the renderer displays blank lines
- **AND** reveal restores both blanks in place with the original indentation and equality operator

#### Scenario: Multiline cloze

- **WHEN** a marker precedes `$E[X]$ is ⟦the mean⟧`, a blank line and `Its unit is ⟦the unit of X⟧`
- **THEN** the prompt masks both blanks together and the answer restores both in one card
- **AND** the block ends at the next marker, heading or end of file, whichever comes first

### Requirement: Read-only validation

Local validation SHALL check an entire checkout offline using the same card rules as import. It SHALL accept missing notes without warnings and reject missing or duplicate slugs, malformed details, empty questions, hints or answers, and empty or unmatched cloze delimiters. Diagnostics SHALL identify path, line and reason without exposing card text.

#### Scenario: Duplicate across mirrors

- **WHEN** two mirrors declare the same slug
- **THEN** validation exits nonzero and identifies both locations

#### Scenario: Valid deck

- **WHEN** a checkout contains valid mirrors and ordinary notes without mirrors
- **THEN** validation exits zero without credentials, network calls or file changes

### Requirement: Optional terminal shortcut

The installer SHALL show the direct bundled Wrangler login command and the full flashcards executable path. It SHALL recommend the optional `flashcards` shortcut and create it only after explicit confirmation. Building alone SHALL leave PATH directories untouched.

#### Scenario: No confirmation

- **WHEN** the user declines, accepts the default or installs without an interactive terminal
- **THEN** the skill remains usable by path and no shortcut is created

#### Scenario: Approved shortcut

- **WHEN** the user approves a free destination on PATH
- **THEN** the installer links only the flashcards executable and leaves Wrangler local to the skill

#### Scenario: Existing command

- **WHEN** a shortcut or competing executable already exists
- **THEN** installation preserves it without replacement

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

### Requirement: Independent publication and backup

Only an approved `flashcards sync` SHALL publish card content to D1. A commit or push alone SHALL leave the published deck unchanged. Sync SHALL use the selected local commit without requiring that GitHub contain it or that any branch be current.

#### Scenario: Back up a draft deck

- **WHEN** the owner commits and pushes cards without approving a sync
- **THEN** the published deck remains unchanged

#### Scenario: Republish an older snapshot

- **WHEN** the owner checks out a previous commit and approves its diff
- **THEN** that repository's active cards match the selected commit and existing schedules and review history survive by slug

### Requirement: Read-only publication preview

With authenticated local Wrangler, `flashcards sync` SHALL compare the complete validated local `HEAD` against D1 without writes, identifying repository, revision, additions, edits, suspensions and restorations by slug. Only an interactive yes in the same invocation SHALL authorize publication. No approval file SHALL be required or written. Extra arguments SHALL fail before network access.

#### Scenario: Uncommitted work

- **WHEN** the checkout contains staged, unstaged or untracked changes
- **THEN** sync first reports the number of excluded Git status entries and asks the user to commit them for inclusion
- **AND** a clean checkout shows no such warning

#### Scenario: Local commit

- **WHEN** HEAD points to an unpushed commit on any branch or a detached revision
- **THEN** sync identifies the repository from the configured GitHub origin and reads that local commit without fetching, pushing or modifying the checkout
- **AND** the diff identifies the local branch or detached state and commit

#### Scenario: Decline or noninteractive use

- **WHEN** the response is anything other than y or yes, input ends, or the terminal is noninteractive
- **THEN** sync exits without writing to D1

#### Scenario: Nothing changed

- **WHEN** the published deck matches the committed snapshot
- **THEN** the preview reports no card changes without prompting and leaves the publication record untouched

#### Scenario: Cannot establish a complete deck

- **WHEN** the local revision is unavailable, incomplete or invalid
- **THEN** publishing stops with a diagnostic and no cards are suspended

#### Scenario: Invalid sync invocation

- **WHEN** an author supplies any arguments to `flashcards sync`
- **THEN** the command exits with usage instructions before accessing Git or D1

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

- **WHEN** approval is absent, local HEAD or repository identity changes, or a different publication supersedes the preview
- **THEN** no changes are applied and a stale preview requires a new diff and approval

#### Scenario: Failed write

- **WHEN** a publication fails during the database transaction
- **THEN** both the previous deck and its publication record remain intact

### Requirement: Local card preview

`flashcards validate` and `flashcards preview [sr/path.md]` SHALL check the full deck offline at the Git worktree root or, if unavailable, the current directory, without Wrangler, credentials or file changes. Preview SHALL serve only local browser assets and parsed cards on loopback, with folder and note navigation, Markdown, KaTeX, ordered hints, masked clozes and answer reveal. It SHALL NOT offer ratings or access D1.

#### Scenario: Launch from a nested directory

- **WHEN** an author runs either local command inside a Git worktree
- **THEN** discovery and explicit mirror paths use the worktree root regardless of the launch directory

#### Scenario: No worktree

- **WHEN** Git is unavailable or the current directory is outside a Git worktree
- **THEN** discovery uses the current directory

#### Scenario: Inspect uncommitted edits

- **WHEN** an author opens preview and reloads after editing an untracked mirror
- **THEN** the browser shows the latest local prompts and can reveal their answers without a commit or push

#### Scenario: Select one mirror

- **WHEN** the author supplies a mirror path
- **THEN** only that mirror's cards are shown and an unknown mirror fails clearly

#### Scenario: Invalid local deck

- **WHEN** any mirror fails validation even outside the selected note
- **THEN** preview reports diagnostics instead of serving a partial deck
