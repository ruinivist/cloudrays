# Study review

## MODIFIED Requirements

### Requirement: Browser review
The browser SHALL be the canonical review interface. Local and hosted review SHALL use the same published cards, D1 schedule and review history. The browser SHALL select the earliest active due card in scope, breaking ties by ID, and exclude suspended cards from counts and selection. Viewing and revealing SHALL leave scheduling unchanged.

#### Scenario: Review a cloze
- **WHEN** the owner reveals a card with multiple blanks
- **THEN** the browser reveals all blanks together and offers one rating for the card

#### Scenario: No cards are due
- **WHEN** all cards with elapsed due times are suspended
- **THEN** the browser reports zero due and displays no prompt

#### Scenario: Switch devices
- **WHEN** the owner rates a card on the website and a local tab submits the same version
- **THEN** the local tab reports an outdated review and only the hosted rating commits

## ADDED Requirements

### Requirement: Owner-only website
The website SHALL serve the UI, static assets and study APIs only at `https://cloudrays.ruinivist.workers.dev` behind Cloudflare Access. Access SHALL allow only the owner's exact email address using a one-time email PIN with a 30-day application session. The site SHALL deny requests without a verified owner identity.

#### Scenario: Study away from the local machine
- **WHEN** the owner signs in on a phone or laptop with the local server stopped
- **THEN** the owner can select a scope, reveal answers and rate published cards

#### Scenario: Unauthorized access
- **WHEN** a signed-out visitor, a different user or a caller with a forged identity requests any asset, queue or rating endpoint
- **THEN** the request is challenged or denied without serving application content or changing D1

#### Scenario: Session expires before a rating
- **WHEN** Access blocks a rating because the session expired
- **THEN** the browser does not report success and lets the owner sign in again and reload the queue without replaying the rating

#### Scenario: Another website attempts a review
- **WHEN** another origin attempts to read the queue or rate a card using the owner's session
- **THEN** the service rejects the request without disclosing study data or recording a rating

### Requirement: Deployment boundaries
The deployment SHALL disable version URLs from its first release and SHALL create no branch previews, pull request previews or custom domains. The local service SHALL remain loopback-only. Draft preview and publication SHALL remain local operations.

#### Scenario: Deploy a revision
- **WHEN** the first or any subsequent revision is deployed
- **THEN** only the protected production hostname serves hosted review and no preview URL is created

#### Scenario: Keep authoring private
- **WHEN** an authenticated owner requests draft preview or publication through the website
- **THEN** no draft is served and no card content is published
