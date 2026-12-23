## MODIFIED Requirements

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
