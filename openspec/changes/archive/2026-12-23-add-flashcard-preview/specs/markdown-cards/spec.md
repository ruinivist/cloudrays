## ADDED Requirements

### Requirement: Local card preview
The installed skill SHALL provide `flashcards validate` and `flashcards preview [sr/path.md]` from the notes root. Both SHALL validate the complete working tree offline without Git, Wrangler, credentials or file changes. Preview SHALL serve only local browser assets and parsed cards on loopback, with folder and note navigation, Markdown, KaTeX, ordered hints, masked clozes and answer reveal. It SHALL NOT offer ratings, access D1 or issue approval receipts.

#### Scenario: Inspect uncommitted edits
- **WHEN** an author opens preview and reloads after editing an untracked mirror
- **THEN** the browser shows the latest local prompts and can reveal their answers without a commit or push

#### Scenario: Select one mirror
- **WHEN** the author supplies a mirror path
- **THEN** only that mirror's cards are shown and an unknown mirror fails clearly

#### Scenario: Invalid local deck
- **WHEN** any mirror fails validation even outside the selected note
- **THEN** preview reports diagnostics instead of serving a partial deck

## MODIFIED Requirements

### Requirement: Read-only publication preview
With authenticated local Wrangler, `flashcards sync` SHALL compare complete validated pushed `main` against D1 without writes or Discord registration, identifying repository, revision, additions, edits, suspensions and restorations by slug. Only `flashcards sync --apply <receipt>` SHALL request approved publication. Malformed arguments SHALL fail before network access.

#### Scenario: Local edits are ahead of main
- **WHEN** mirror changes exist only locally
- **THEN** the preview flags the discrepancy and excludes those changes from publication

#### Scenario: Nothing changed
- **WHEN** the published deck matches the pushed snapshot
- **THEN** the preview reports no card changes and leaves the publication record untouched

#### Scenario: Cannot establish a complete deck
- **WHEN** the remote revision is unavailable, incomplete or invalid
- **THEN** publishing stops with a diagnostic and no cards are suspended

#### Scenario: Invalid sync invocation
- **WHEN** an author runs `flashcards sync --apply` without a receipt
- **THEN** the command exits with usage instructions before fetching or accessing D1
