-- Back up and pause reviews first. Legacy Discord cards -> empty authored deck.
-- Only this migration retires linked reviews; publishing never deletes history.
DELETE FROM reviews WHERE card_id IN (SELECT id FROM cards);
DROP TABLE cards;
CREATE TABLE cards (
  id TEXT PRIMARY KEY NOT NULL, repository TEXT NOT NULL, slug TEXT NOT NULL,
  source TEXT NOT NULL, prompt TEXT NOT NULL, answer TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'qa' CHECK (kind IN ('qa', 'cloze')),
  hints TEXT NOT NULL DEFAULT '[]' CHECK (json_type(hints) = 'array'),
  suspended INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1, due INTEGER NOT NULL, fsrs TEXT,
  UNIQUE (repository, slug)
);
CREATE INDEX cards_due ON cards(due, id) WHERE suspended = 0;
CREATE TABLE publications (
  repository TEXT PRIMARY KEY NOT NULL, sha TEXT NOT NULL, generation INTEGER NOT NULL
);
