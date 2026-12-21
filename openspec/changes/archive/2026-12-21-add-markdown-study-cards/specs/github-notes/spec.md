# Spec Delta

## MODIFIED Requirements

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
