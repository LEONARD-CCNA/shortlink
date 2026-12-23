import { DatabaseSync } from 'node:sqlite';

/** Each step brings an older database up to date. Add to the end; never change one that's been used. */
const STEPS = [
  `CREATE TABLE keys (
     id      INTEGER PRIMARY KEY,
     name    TEXT NOT NULL UNIQUE,
     hash    TEXT NOT NULL UNIQUE,
     created INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE links (
     code      TEXT PRIMARY KEY,
     url       TEXT NOT NULL,
     title     TEXT NOT NULL DEFAULT '',
     active    INTEGER NOT NULL DEFAULT 1,
     expires   INTEGER,
     max_opens INTEGER,
     opens     INTEGER NOT NULL DEFAULT 0, -- everyone, bots too
     clicks    INTEGER NOT NULL DEFAULT 0, -- people only
     created   INTEGER NOT NULL,
     author    TEXT NOT NULL
   ) STRICT;
   CREATE INDEX links_newest ON links (created DESC, code);
   CREATE TABLE clicks (
     id       INTEGER PRIMARY KEY,
     code     TEXT NOT NULL REFERENCES links (code) ON DELETE CASCADE,
     at       INTEGER NOT NULL,
     day      TEXT NOT NULL,
     visitor  TEXT NOT NULL,
     referrer TEXT NOT NULL,
     device   TEXT NOT NULL,
     browser  TEXT NOT NULL,
     bot      INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX clicks_by_day ON clicks (code, bot, day);
   -- One random value for today, so that a visitor can be recognised within a day but not after it.
   CREATE TABLE salt (only_row INTEGER PRIMARY KEY CHECK (only_row = 1), day TEXT NOT NULL, value BLOB NOT NULL) STRICT;`,
];

export function open(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const { user_version: done } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (done > STEPS.length) throw new Error(`${path} was made by a newer version of shortlink`);
  for (let i = done; i < STEPS.length; i++) {
    transaction(db, () => db.exec(`${STEPS[i]}; PRAGMA user_version = ${i + 1};`));
  }
  return db;
}

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
