-- Markdown publication -> active cards -> one review per rated version.
CREATE TABLE cards (
  id TEXT PRIMARY KEY NOT NULL, repository TEXT NOT NULL, slug TEXT NOT NULL,
  path TEXT NOT NULL, source TEXT, prompt TEXT NOT NULL, answer TEXT NOT NULL,
  explanation TEXT,
  kind TEXT NOT NULL DEFAULT 'qa' CHECK (kind IN ('qa', 'cloze')),
  hints TEXT NOT NULL DEFAULT '[]' CHECK (json_type(hints) = 'array'),
  suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1, due INTEGER NOT NULL, fsrs TEXT,
  UNIQUE (repository, slug)
);
CREATE INDEX cards_due ON cards(due, id) WHERE suspended = 0;

CREATE TABLE reviews (
  id TEXT PRIMARY KEY NOT NULL, card_id TEXT NOT NULL, version INTEGER NOT NULL,
  rating TEXT NOT NULL, reviewed_at INTEGER NOT NULL, next_due INTEGER NOT NULL,
  UNIQUE (card_id, version)
);

CREATE TABLE publications (
  repository TEXT PRIMARY KEY NOT NULL, sha TEXT NOT NULL, generation INTEGER NOT NULL
);
