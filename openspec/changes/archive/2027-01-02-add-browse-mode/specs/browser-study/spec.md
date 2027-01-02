# Spec Delta

## ADDED Requirements

### Requirement: Browse published cards

The hosted app SHALL offer a Review and Browse switch above the scope tree and open in Review. Browse SHALL show every active card in the selected scope, whether due or not, as a grid of prompts ordered by repository, path and slug. Browsing SHALL offer no ratings and SHALL leave schedules, versions and review history unchanged.

#### Scenario: Browse when nothing is due

- **WHEN** the owner selects Browse in a scope with no due cards
- **THEN** the grid shows a prompt for each active card and the number of cards in that scope
- **AND** suspended cards are absent

#### Scenario: Keep answers hidden

- **WHEN** the grid contains question and cloze cards
- **THEN** tiles show question prompts and masked cloze blanks without answers, hints or explanations

#### Scenario: Open a card

- **WHEN** the owner selects a tile
- **THEN** the full card opens with its answer hidden, its position in the scope, and Previous, Show answer and Next controls
- **AND** its source link and personal note are available when present, and the note remains editable
- **AND** no rating or memory statistics appear, and number keys do nothing

#### Scenario: Navigate by keyboard

- **WHEN** a card is open and focus is outside a text field
- **THEN** Left and Right move between cards with the answer hidden again and Space on the prompt toggles the answer
- **AND** Escape returns to the grid with focus on the last opened tile

#### Scenario: Return to an edited note

- **WHEN** the owner edits a card's note, moves to another card and returns
- **THEN** the panel shows the latest confirmed note

#### Scenario: Change scope or mode

- **WHEN** the owner selects another scope or mode
- **THEN** the selected scope applies to both modes and any open card closes without rating
- **AND** a response from the previous scope or mode cannot replace the current view

#### Scenario: Failed read

- **WHEN** the service cannot load the cards
- **THEN** the app shows a retryable error instead of an empty grid

## MODIFIED Requirements

### Requirement: Published note hierarchy

The left pane SHALL show All cards followed by an alphabetical, collapsible hierarchy of repository, folders and note. Each row SHALL count active cards in its subtree: those due now in Review, and all of them in Browse. The hierarchy SHALL use the repository and required card file path relative to `sr/`, independent of the optional source URL. Only paths with active published cards SHALL appear, including those with zero due.

#### Scenario: Same path in different repositories

- **WHEN** two repositories publish cards from the same note path and several cards share a file
- **THEN** each repository has its own note row combining all cards for that path
- **AND** All cards counts each card once

#### Scenario: Counts follow the mode

- **WHEN** a note has three active cards and one is due
- **THEN** its row shows one in Review and three in Browse

#### Scenario: A note moves or loses its last active card

- **WHEN** the app reloads after publication moves a note or suspends its last active card
- **THEN** the old row and any empty ancestors disappear and moved cards appear under the new path

#### Scenario: Expand without changing scope

- **WHEN** the owner toggles a branch arrow
- **THEN** its children expand or collapse without changing the current review
