# github-notes Specification

## Purpose

Make Markdown from the owner's allowlisted public and private GitHub repositories searchable in the owner DM. GitHub access is read-only.

## Requirements

### Requirement: Repository allowlist
`/repo add`, `/repo list`, and `/repo remove` SHALL manage the owner's repository allowlist. Only public or private repositories owned by `ruinivist` with `main` as the default branch SHALL be eligible. Adding a repo SHALL start its initial import. Removing a repo SHALL exclude its notes from subsequent retrieval and prevent in-flight imports from restoring them.

#### Scenario: Add an eligible repository
- **WHEN** the owner adds an accessible public or private repository they own whose default branch is `main`
- **THEN** cloudrays lists it and starts importing its Markdown from `main`

#### Scenario: Repository is inaccessible or belongs to someone else
- **WHEN** the owner tries to add an inaccessible repository or another account's repository, even a public one
- **THEN** cloudrays rejects the import and leaves the allowlist unchanged

#### Scenario: Repository uses another default branch
- **WHEN** the owner adds a repository whose default branch is different from `main`
- **THEN** cloudrays explains the `main` requirement and leaves the allowlist unchanged

#### Scenario: Repo is removed
- **WHEN** the owner removes a repository
- **THEN** its notes are excluded from search and direct reads, even if an import was already running

### Requirement: Read-only Markdown snapshots
cloudrays SHALL require `GITHUB_TOKEN` on registration and `/repo sync`, authenticate every GitHub API request and never fall back to anonymous access. It SHALL publish only complete snapshots of a single `main` revision and report failures without replacing the last complete snapshot. GitHub pushes SHALL NOT trigger imports.

#### Scenario: Missing, expired or invalid token
- **WHEN** authentication is unavailable or rejected
- **THEN** cloudrays explains how to configure or renew the secret without revealing it and leaves existing notes, list, removal, chat, reviews and reminders available

#### Scenario: Pinned Markdown downloads
- **WHEN** cloudrays resolves the repository and default branch through GraphQL
- **THEN** an unchanged commit ends the sync after one request
- **AND** a changed commit requires a complete recursive REST tree pinned by SHA and bounded GraphQL batches for uncached regular Markdown blobs only
- **AND** cloudrays rejects redirects, partial queries and truncated trees or blobs and publishes the content SHA cache atomically with the notes

#### Scenario: Owner refreshes a repository
- **WHEN** the owner runs `/repo sync` after Markdown was added, changed, or deleted on `main`
- **THEN** the repo's notes and keyword index reflect those changes after the refresh completes

#### Scenario: Refresh cannot complete
- **WHEN** a refresh fails, exceeds its limits, or the token loses access
- **THEN** cloudrays reports the failure and leaves the last complete snapshot unchanged

#### Scenario: GitHub changes without an owner refresh
- **WHEN** `main` changes without a repo registration or `/repo sync`
- **THEN** cloudrays continues serving the last imported snapshot

### Requirement: Note indexing without enrollment
cloudrays SHALL index ordinary Markdown without study annotations or templates. It SHALL exclude the root `sr/` directory from note search, direct reads and practice retrieval. Repository registration, refresh and removal SHALL NOT generate practice questions, publish cards, change publication revisions or modify scheduling and reviews.

#### Scenario: Import ordinary prose
- **WHEN** the owner adds a repository containing ordinary notes and mirrors
- **THEN** the original notes are searchable and the mirrors are unavailable through note tools
- **AND** no cards or reviews are created

#### Scenario: Refresh the source of an enrolled card
- **WHEN** the owner runs `/repo sync` after editing or deleting a source note and its mirror
- **THEN** the index reflects the new notes while the existing card, source link, schedule and history remain unchanged

#### Scenario: Remove a repository
- **WHEN** the owner removes a repository from Discord
- **THEN** its notes become unavailable and its published cards remain unchanged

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
