CREATE TABLE trail_state (
  trail_id TEXT PRIMARY KEY NOT NULL,
  solved INTEGER NOT NULL DEFAULT 0 CHECK (solved >= 0),
  released INTEGER NOT NULL DEFAULT 0 CHECK (released IN (0, 1))
);
