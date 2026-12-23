-- D1 schema for the daily leaderboard (design sketch, see docs/leaderboard.md). Not applied anywhere yet.
CREATE TABLE IF NOT EXISTS runs (
  id         INTEGER PRIMARY KEY,
  day        INTEGER NOT NULL,              -- Daily #N
  car        TEXT    NOT NULL,              -- gt | formula | hatch (one board per day per car)
  aero       TEXT    NOT NULL,              -- low | medium | high (free choice, shown on the board)
  player     TEXT    NOT NULL,              -- random id made by the browser, not personal data
  name       TEXT    NOT NULL,
  fmt        TEXT    NOT NULL,              -- code format, e.g. RLL2
  core       TEXT    NOT NULL,              -- short hash of src/core.js that verified it
  code       TEXT    NOT NULL,              -- the plan (canonical code), so any run can be re-checked later
  time       TEXT    NOT NULL,              -- official lap time, exact String(double)
  time_ms    INTEGER NOT NULL,              -- rounded, for the index and display
  splits     TEXT    NOT NULL,              -- JSON array of exact strings
  spins      INTEGER NOT NULL,
  status     TEXT    NOT NULL,              -- ok | mismatch | pending (design B) | rejected
  detail     TEXT,                          -- claimed values when they differed from the official ones
  created_at INTEGER NOT NULL,              -- unix ms
  UNIQUE (day, car, player)                 -- one best per player per board
);
CREATE INDEX IF NOT EXISTS runs_board ON runs (day, car, status, time_ms, time, created_at);
CREATE INDEX IF NOT EXISTS runs_age   ON runs (created_at);

CREATE TABLE IF NOT EXISTS rate (
  key    TEXT    NOT NULL,                  -- HMAC(daily salt, ip): never the ip itself
  hour   INTEGER NOT NULL,                  -- unix hour
  count  INTEGER NOT NULL,
  PRIMARY KEY (key, hour)
);
