import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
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
  return db;
}
