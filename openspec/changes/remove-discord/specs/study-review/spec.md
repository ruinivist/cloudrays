## REMOVED Requirements

### Requirement: On-demand practice from notes
**Reason**: The owner studies exclusively in the browser. The dedicated bot workflow is retired.
**Migration**: Use local browser review against existing D1 cards. Bot-only features have no replacement.

### Requirement: Daily due-card nudges
**Reason**: The owner studies exclusively in the browser. The dedicated bot workflow is retired.
**Migration**: Use local browser review against existing D1 cards. Bot-only features have no replacement.

### Requirement: Consistent study behavior across clients
**Reason**: The owner studies exclusively in the browser. The dedicated bot workflow is retired.
**Migration**: Use local browser review against existing D1 cards. Bot-only features have no replacement.

### Requirement: Due-card practice
**Reason**: Slash-command practice and conversational hints belonged to the retired bot.
**Migration**: Use self-graded browser review.

## ADDED Requirements

### Requirement: Browser review
The local browser SHALL be the canonical review interface. It SHALL select the earliest active due card in scope, breaking ties by ID, and exclude suspended cards from counts and selection. Viewing and revealing SHALL leave scheduling unchanged.

#### Scenario: Review a cloze
- **WHEN** the owner reveals a card with multiple blanks
- **THEN** the browser reveals all blanks together and offers one rating for the card

#### Scenario: No cards are due
- **WHEN** all cards with elapsed due times are suspended
- **THEN** the browser reports zero due and displays no prompt

## MODIFIED Requirements

### Requirement: Confirmed review scheduling
An authorized rating SHALL atomically advance FSRS, increment the active card's version and record one review only if the submitted version is current. Content, source, suspension and restoration changes SHALL invalidate previous versions without advancing FSRS.

#### Scenario: Owner confirms a review
- **WHEN** the owner selects Good on a current revealed card
- **THEN** one review commits and the browser refreshes its queue

#### Scenario: Review already rated
- **WHEN** two tabs rate the same version
- **THEN** only the first successful rating commits and the other reports an outdated review

#### Scenario: Superseded card
- **WHEN** a rating targets a suspended card or a version preceding an edit, move, suspension or restoration
- **THEN** neither a review nor a scheduling update is written
