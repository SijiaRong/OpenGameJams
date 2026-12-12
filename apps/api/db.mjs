import { migrateLifecycle } from './lifecycle.mjs';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      identity TEXT NOT NULL UNIQUE,
      nickname TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS jams (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      venue TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS registrations (
      jam_id TEXT NOT NULL REFERENCES jams(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (jam_id, user_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS registrations_user ON registrations(user_id);
    CREATE TABLE IF NOT EXISTS updates (
      id TEXT PRIMARY KEY,
      jam_id TEXT NOT NULL REFERENCES jams(id),
      kind TEXT NOT NULL CHECK (kind IN ('notice', 'recap')),
      body TEXT NOT NULL,
      image_url TEXT NOT NULL,
      work_url TEXT NOT NULL,
      published_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS updates_jam ON updates(jam_id, published_at);
  `);
  if (db.prepare('PRAGMA user_version').get().user_version === 0) {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version !== 0) return;
      db.exec(`
        ALTER TABLE jams ADD COLUMN publication TEXT NOT NULL DEFAULT 'published';
        ALTER TABLE jams ADD COLUMN schedule TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN submission_url TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN signup_deadline TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN signup_mode TEXT NOT NULL DEFAULT 'instant';
        ALTER TABLE jams ADD COLUMN capacity INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE jams ADD COLUMN audience TEXT NOT NULL DEFAULT 'none';
        ALTER TABLE jams ADD COLUMN audience_capacity INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE jams ADD COLUMN sponsor_brief TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN edited_at TEXT NOT NULL DEFAULT '';
        DROP INDEX registrations_user;
        ALTER TABLE registrations RENAME TO legacy_registrations;
        CREATE TABLE registrations (
          jam_id TEXT NOT NULL REFERENCES jams(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          kind TEXT NOT NULL CHECK (kind IN ('participant', 'audience')),
          state TEXT NOT NULL CHECK (state IN ('pending', 'confirmed', 'declined', 'canceled')),
          PRIMARY KEY (jam_id, user_id, kind)
        ) STRICT;
        INSERT INTO registrations SELECT jam_id, user_id, 'participant', 'confirmed' FROM legacy_registrations;
        DROP TABLE legacy_registrations;
        CREATE INDEX registrations_user ON registrations(user_id);
        CREATE INDEX registrations_count ON registrations(jam_id, kind, state);
        CREATE TABLE reviews (
          jam_id TEXT NOT NULL REFERENCES jams(id),
          reviewer_id TEXT NOT NULL REFERENCES users(id),
          action TEXT NOT NULL,
          reason TEXT NOT NULL,
          created_at TEXT NOT NULL
        ) STRICT;
        CREATE INDEX reviews_jam ON reviews(jam_id);
        CREATE TABLE sponsorships (
          jam_id TEXT NOT NULL REFERENCES jams(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          organization TEXT NOT NULL,
          contact TEXT NOT NULL,
          offer TEXT NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'declined', 'withdrawn', 'delivered')),
          PRIMARY KEY (jam_id, user_id)
        ) STRICT;
        CREATE INDEX sponsorships_user ON sponsorships(user_id);
        PRAGMA user_version = 1;
      `);
    });
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 1) {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version !== 1) return;
      db.exec(`
        ALTER TABLE jams ADD COLUMN cover_url TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN content_blocks TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE jams ADD COLUMN content_revision INTEGER NOT NULL DEFAULT 0;
        CREATE TABLE jam_editor_tokens (
          jam_id TEXT PRIMARY KEY REFERENCES jams(id),
          digest TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        ) STRICT;
        PRAGMA user_version = 2;
      `);
    });
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 2) {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version !== 2) return;
      db.exec(`
        CREATE TABLE jam_page_packages (
          jam_id TEXT PRIMARY KEY REFERENCES jams(id),
          revision INTEGER NOT NULL,
          package TEXT
        ) STRICT;
        CREATE TABLE jam_page_previews (
          digest TEXT PRIMARY KEY,
          jam_id TEXT NOT NULL REFERENCES jam_page_packages(jam_id),
          revision INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX jam_page_preview_expiry ON jam_page_previews(expires_at);
        CREATE INDEX jam_page_preview_jam ON jam_page_previews(jam_id);
        PRAGMA user_version = 3;
      `);
    });
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 3) {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version !== 3) return;
      db.exec(`
        ALTER TABLE jams ADD COLUMN stages TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE jams ADD COLUMN theme TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN schedule_updated_at TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN external_signup_url TEXT NOT NULL DEFAULT '';
        ALTER TABLE jams ADD COLUMN external_signup_note TEXT NOT NULL DEFAULT '';
        ALTER TABLE registrations ADD COLUMN checked_in_at TEXT NOT NULL DEFAULT '';
        ALTER TABLE updates ADD COLUMN hidden_at TEXT NOT NULL DEFAULT '';
        CREATE TABLE jam_staff (
          jam_id TEXT NOT NULL REFERENCES jams(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          role TEXT NOT NULL CHECK (role IN ('checkin')),
          created_at TEXT NOT NULL,
          PRIMARY KEY (jam_id, user_id)
        ) STRICT;
        CREATE INDEX jam_staff_user ON jam_staff(user_id);
        PRAGMA user_version = 4;
      `);
    });
  }
  if (db.prepare('PRAGMA user_version').get().user_version === 4) {
    transaction(db, () => {
      if (db.prepare('PRAGMA user_version').get().user_version !== 4) return;
      migrateLifecycle(db);
      db.exec('PRAGMA user_version = 5');
    });
  }
  return db;
}

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
