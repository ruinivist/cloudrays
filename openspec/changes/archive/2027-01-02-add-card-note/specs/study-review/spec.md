# Spec Delta

## ADDED Requirements

### Requirement: Per-card study note persistence

The hosted study service SHALL persist one optional note per card in D1 (`cards.note`, nullable `TEXT`) independently of Git content, publication, and FSRS scheduling. `/api/queue` SHALL return `card.note`. `POST /api/note` SHALL enforce the same Access, `Origin`, `Host`, `X-Study: 1`, and JSON checks as `/api/rate`, normalize blank text to `null`, cap raw notes at `10_000` UTF-16 code units, and leave `cards.version`, `due`, `fsrs`, and `reviews` unchanged.

#### Scenario: Save and retrieve a note

- **WHEN** the authenticated owner posts `{ id, note }` for an active card
- **THEN** D1 stores the exact nonblank text, the response returns `200` with `{ saved: true, note }`, and subsequent `/api/queue` reads return that `note`
- **AND** `cards.version`, `due`, `fsrs`, and `reviews` remain unchanged

#### Scenario: Clear a note with empty text or null

- **WHEN** the owner posts `note: ""`, whitespace-only text, or `note: null` for an active card
- **THEN** D1 stores `NULL` and the response returns `200` with `{ saved: true, note: null }`

#### Scenario: Note survives publication edits and moves

- **WHEN** `flashcards sync` edits, moves, suspends, or restores a card keeping the same slug
- **THEN** the card's saved `note` in D1 is preserved untouched

#### Scenario: Reject invalid, oversized, or untrusted note writes

- **WHEN** a request lacks the required origin, `Host`, `X-Study: 1`, or JSON header
- **THEN** the service rejects it (`403` or `415`) without writing to D1
- **WHEN** JSON is malformed, `id` is missing/blank, `note` is missing or neither `string` nor `null`, or `note.length > 10_000` (before trimming)
- **THEN** the service responds with `400` without writing to D1
- **WHEN** `id` targets a missing or suspended card
- **THEN** the service responds with `409` without writing to D1
