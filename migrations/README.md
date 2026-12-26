# Migrations

This is Wrangler's default D1 migrations folder (`migrations_dir` defaults to `./migrations`). Code and `wrangler.jsonc` do not reference it; Wrangler picks up SQL files here automatically and applies them to D1 (via `wrangler d1 migrations apply STUDY_DB --remote` and `worker.applyD1Migrations("STUDY_DB")` in [fixtures/study-db.mjs](../fixtures/study-db.mjs)).

## Schema

Defined in [0001_study.sql](0001_study.sql) and [0002_card_note.sql](0002_card_note.sql). Relationships are logical; no SQL `FOREIGN KEY` constraints are declared.

```mermaid
erDiagram
    publications ||--o{ cards : "repository (logical)"
    cards ||--o{ reviews : "card_id (logical)"

    cards {
        TEXT id PK "NOT NULL"
        TEXT repository UK "NOT NULL; unique with slug"
        TEXT slug UK "NOT NULL; unique with repository"
        TEXT path "NOT NULL"
        TEXT source "nullable"
        TEXT prompt "NOT NULL"
        TEXT answer "NOT NULL"
        TEXT explanation "nullable"
        TEXT kind "NOT NULL default 'qa'; qa or cloze"
        TEXT hints "NOT NULL default '[]'; JSON array"
        INTEGER suspended "NOT NULL default 0; 0 or 1"
        INTEGER version "NOT NULL default 1"
        INTEGER due "NOT NULL; Unix ms"
        TEXT fsrs "nullable; serialized ts-fsrs card JSON"
        TEXT note "nullable Markdown owned by the reviewer, preserved by sync"
    }

    reviews {
        TEXT id PK "NOT NULL"
        TEXT card_id UK "NOT NULL; unique with version"
        INTEGER version UK "NOT NULL; unique with card_id"
        TEXT rating "NOT NULL"
        INTEGER reviewed_at "NOT NULL"
        INTEGER next_due "NOT NULL"
    }

    publications {
        TEXT repository PK "NOT NULL"
        TEXT sha "NOT NULL"
        INTEGER generation "NOT NULL"
    }
```

Constraints and indexes not shown in the diagram:

- `cards`: `UNIQUE (repository, slug)`, `CHECK (kind IN ('qa', 'cloze'))`, `CHECK (json_type(hints) = 'array')`, `CHECK (suspended IN (0, 1))`
- `reviews`: `UNIQUE (card_id, version)`
- Partial index: `CREATE INDEX cards_due ON cards(due, id) WHERE suspended = 0`
