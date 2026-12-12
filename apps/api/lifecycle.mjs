import * as teams from './teams.mjs';
import * as works from './works.mjs';
import * as judging from './judging.mjs';
import * as signup from './signup.mjs';
import * as operations from './operations.mjs';
import * as reminders from './reminders.mjs';

export const modules = new Map(Object.entries({ teams, works, judging, signup, operations, reminders }));

export function migrateLifecycle(db) {
  db.exec(`
    CREATE TABLE teams (
      id TEXT PRIMARY KEY,
      jam_id TEXT NOT NULL REFERENCES jams(id),
      captain_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      UNIQUE(jam_id, id),
      UNIQUE(jam_id, captain_id)
    ) STRICT;
    CREATE TABLE team_members (
      jam_id TEXT NOT NULL,
      team_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY(jam_id, user_id),
      FOREIGN KEY(jam_id, team_id) REFERENCES teams(jam_id, id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX members_by_team ON team_members(team_id);
    CREATE TABLE works (
      id TEXT PRIMARY KEY,
      jam_id TEXT NOT NULL,
      team_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      authors TEXT NOT NULL,
      description TEXT NOT NULL,
      url TEXT NOT NULL,
      instructions TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK(revision > 0),
      submitted_at TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('submitted','returned','approved','published')),
      consent INTEGER NOT NULL CHECK(consent IN (0,1)),
      FOREIGN KEY(jam_id, team_id) REFERENCES teams(jam_id, id)
    ) STRICT;
    CREATE INDEX works_by_status ON works(jam_id, status);
  `);
  for (const feature of modules.values()) feature.migrate(db);
}
