# GitHub notes

## Purpose

Make Markdown from allowlisted public GitHub repositories searchable in Discord. GitHub access is read-only.

## ADDED Requirements

### Requirement: Repository allowlist
`/repo add`, `/repo list`, and `/repo remove` SHALL manage the owner's repository allowlist. An added repo SHALL be public on GitHub and use `main` as its default branch. Adding a repo SHALL start its initial import. Removing a repo SHALL exclude its notes from subsequent retrieval and prevent in-flight imports from restoring them.

#### Scenario: Add an eligible repository
- **WHEN** the owner adds a public GitHub repository whose default branch is `main`
- **THEN** cloudrays lists it and starts importing its Markdown from `main`

#### Scenario: Repository is not publicly accessible
- **WHEN** the owner tries to add a private or inaccessible repository
- **THEN** cloudrays leaves the allowlist unchanged and does not request GitHub credentials

#### Scenario: Repository uses another default branch
- **WHEN** the owner adds a repository whose default branch is different from `main`
- **THEN** cloudrays explains the `main` requirement and leaves the allowlist unchanged

#### Scenario: Repo is removed
- **WHEN** the owner removes a repository
- **THEN** its notes are excluded from search and direct reads, even if an import was already running

### Requirement: Read-only Markdown snapshots
cloudrays SHALL fetch public Markdown snapshots over unauthenticated HTTPS on registration and on the owner's `/repo sync` command for an allowlisted repo. It SHALL publish only complete snapshots of a single `main` revision and report failures without replacing the last complete snapshot. GitHub pushes SHALL NOT trigger imports.

#### Scenario: Owner refreshes a repository
- **WHEN** the owner runs `/repo sync` after Markdown was added, changed, or deleted on `main`
- **THEN** the repo's notes and keyword index reflect those changes after the refresh completes

#### Scenario: Refresh cannot complete
- **WHEN** a refresh fails, exceeds its limits, or the repo is no longer publicly accessible
- **THEN** cloudrays reports the failure and leaves the last complete snapshot unchanged

#### Scenario: GitHub changes without an owner refresh
- **WHEN** `main` changes without a repo registration or `/repo sync`
- **THEN** cloudrays continues serving the last imported snapshot

### Requirement: Note indexing without enrollment
cloudrays SHALL index ordinary Markdown without requiring question and answer blocks, annotations, or a card template. Neither initial import nor manual sync SHALL generate practice questions, enroll cards, or change existing cards, review history, or due dates.

#### Scenario: Import ordinary prose
- **WHEN** the owner adds a public repository containing Markdown notes with no study markup
- **THEN** the imported text is searchable without generating questions or adding anything to `/study`

#### Scenario: Refresh the source of an enrolled card
- **WHEN** `/repo sync` imports an edit or deletion of a note used for an enrolled card
- **THEN** search reflects the new snapshot and the enrolled card keeps its original source reference, content, review history, and schedule

### Requirement: Notes retrieval
cloudrays SHALL support keyword search across permitted Markdown and direct lookup by repo and path. Replies grounded in notes SHALL identify the GitHub sources used.

#### Scenario: Search across repositories
- **WHEN** the owner asks for a keyword appearing in notes in multiple allowlisted repos
- **THEN** cloudrays can retrieve matches with distinct repo and path references and cite the relevant sources in its reply

### Requirement: Web lookup
cloudrays SHALL support web search within the Tavily Free allocation and retrieval of text from public HTTP or HTTPS pages. A URL fetch SHALL cap extracted text at 8 KB and reject disallowed destinations, including redirects to them.

#### Scenario: Public page exceeds the extraction budget
- **WHEN** a public HTML page contains more than 8 KB of extracted text
- **THEN** the tool returns at most 8 KB of text

#### Scenario: URL redirects outside the allowed destinations
- **WHEN** a requested page redirects to a private or otherwise disallowed destination
- **THEN** the tool rejects that destination before following the redirect
