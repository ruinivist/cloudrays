-- Confirmed selection -> due cards -> versioned reviews. Only one rating can commit per card version.
CREATE TABLE cards (
  id TEXT PRIMARY KEY NOT NULL, source TEXT NOT NULL,
  prompt TEXT NOT NULL, answer TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, due INTEGER NOT NULL, fsrs TEXT
);
CREATE INDEX cards_due ON cards(due, id);
CREATE TABLE reviews (
  id TEXT PRIMARY KEY NOT NULL, card_id TEXT NOT NULL, version INTEGER NOT NULL,
  rating TEXT NOT NULL, reviewed_at INTEGER NOT NULL, next_due INTEGER NOT NULL,
  UNIQUE (card_id, version)
);
