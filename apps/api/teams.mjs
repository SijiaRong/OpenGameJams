import { randomUUID } from 'node:crypto';
import { HttpError } from './auth.mjs';
import { field } from './jams.mjs';

export function migrate(db) {
  db.exec(`
    CREATE TABLE team_invites (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (team_id, user_id)
    ) STRICT;
    CREATE INDEX team_invites_user ON team_invites(user_id);
  `);
}

function confirmed(db, jamId, userId) {
  return !!db.prepare(`
    SELECT 1 FROM registrations WHERE jam_id = ? AND user_id = ?
      AND kind = 'participant' AND state = 'confirmed'
  `).get(jamId, userId);
}

function memberTeam(db, jamId, userId) {
  return db.prepare(`
    SELECT t.id, t.name, t.captain_id AS captainId
    FROM team_members m JOIN teams t ON t.id = m.team_id
    WHERE m.jam_id = ? AND m.user_id = ?
  `).get(jamId, userId);
}

function submitted(db, teamId) {
  return !!db.prepare('SELECT 1 FROM works WHERE team_id = ?').get(teamId);
}

function open(jam) {
  const time = new Date().toISOString();
  return jam.startsAt <= time && time < jam.submissionDeadline;
}

function roster(db, jamId) {
  const teams = new Map();
  const unassigned = [];
  const players = db.prepare(`
    SELECT u.nickname, t.id, t.name, t.captain_id = u.id AS captain
    FROM registrations r JOIN users u ON r.user_id = u.id
    LEFT JOIN team_members m ON m.jam_id = r.jam_id AND m.user_id = u.id
    LEFT JOIN teams t ON t.id = m.team_id
    WHERE r.jam_id = ? AND r.kind = 'participant' AND r.state = 'confirmed'
    ORDER BY t.name, captain DESC, u.nickname
  `).all(jamId);
  for (const { nickname, id, name, captain } of players) {
    if (!id) unassigned.push(nickname);
    else {
      if (!teams.has(id)) teams.set(id, { id, name, members: [] });
      teams.get(id).members.push({ nickname, captain: Boolean(captain) });
    }
  }
  return { teams: [...teams.values()], unassigned };
}

export function view(db, jam, user) {
  const info = { isHost: jam.isHost, open: open(jam), startsAt: jam.startsAt, deadline: jam.submissionDeadline };
  if (jam.isHost) return { ...info, ...roster(db, jam.id) };
  if (!user || !confirmed(db, jam.id, user.id)) throw new HttpError(403, '仅已确认参赛者和发起人可查看组队信息');
  const mine = memberTeam(db, jam.id, user.id);
  if (!mine) {
    const invitations = info.open ? db.prepare(`
      SELECT t.id AS teamId, t.name, u.nickname AS captain
      FROM team_invites i JOIN teams t ON t.id = i.team_id JOIN users u ON u.id = t.captain_id
      WHERE t.jam_id = ? AND i.user_id = ? AND NOT EXISTS (SELECT 1 FROM works WHERE team_id = t.id)
      ORDER BY t.name
    `).all(jam.id, user.id) : [];
    return { ...info, userId: user.id, team: null, invitations };
  }
  const members = db.prepare(`
    SELECT u.nickname, u.id = ? AS captain, u.id = ? AS me
    FROM team_members m JOIN users u ON u.id = m.user_id
    WHERE m.team_id = ? ORDER BY captain DESC, u.nickname
  `).all(mine.captainId, user.id, mine.id);
  const team = { id: mine.id, name: mine.name, members, isCaptain: mine.captainId === user.id,
    submitted: submitted(db, mine.id) };
  if (team.isCaptain && info.open && !team.submitted) {
    team.pending = db.prepare('SELECT user_id AS userId FROM team_invites WHERE team_id = ?').all(mine.id);
  }
  return { ...info, team, invitations: [] };
}

function join(db, jamId, teamId, userId) {
  db.prepare('INSERT INTO team_members (jam_id, team_id, user_id) VALUES (?, ?, ?)').run(jamId, teamId, userId);
  db.prepare('DELETE FROM team_invites WHERE user_id = ? AND team_id IN (SELECT id FROM teams WHERE jam_id = ?)')
    .run(userId, jamId);
}

// All mutations run inside the lifecycle route's transaction.
export function act(db, jam, user, body) {
  if (!confirmed(db, jam.id, user.id)) throw new HttpError(403, '仅已确认参赛者可组队');
  if (!open(jam)) throw new HttpError(409, '仅在开赛后至截稿前可以组队');
  const mine = memberTeam(db, jam.id, user.id);
  const action = body.action;
  if (action === 'create') {
    if (mine) throw new HttpError(409, '每场活动只能加入一支队伍');
    const name = field(body.name, '队名', 40);
    if (db.prepare('SELECT 1 FROM teams WHERE jam_id = ? AND name = ?').get(jam.id, name)) {
      throw new HttpError(409, '本场已有同名队伍');
    }
    const teamId = randomUUID();
    db.prepare('INSERT INTO teams (id, jam_id, captain_id, name) VALUES (?, ?, ?, ?)').run(teamId, jam.id, user.id, name);
    return join(db, jam.id, teamId, user.id);
  }
  if (action === 'accept' || action === 'decline') {
    const teamId = field(body.teamId, '队伍编号', 36);
    if (mine) throw new HttpError(409, '每场活动只能加入一支队伍');
    const invited = db.prepare(`
      SELECT 1 FROM team_invites i JOIN teams t ON t.id = i.team_id
      WHERE t.jam_id = ? AND i.team_id = ? AND i.user_id = ?
    `).get(jam.id, teamId, user.id);
    if (!invited) throw new HttpError(403, '本场没有对应邀请');
    if (action === 'decline') {
      db.prepare('DELETE FROM team_invites WHERE team_id = ? AND user_id = ?').run(teamId, user.id);
      return;
    }
    if (submitted(db, teamId)) throw new HttpError(409, '该队已交稿，成员已锁定');
    return join(db, jam.id, teamId, user.id);
  }
  if (!mine) throw new HttpError(403, '请先创建或加入队伍');
  if (submitted(db, mine.id)) throw new HttpError(409, '交稿后成员已锁定');
  if (action === 'leave') {
    if (mine.captainId === user.id) throw new HttpError(409, '队长需使用解散队伍');
    db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(mine.id, user.id);
    return;
  }
  if (mine.captainId !== user.id) throw new HttpError(403, '仅队长可管理队伍');
  if (action === 'dissolve') {
    db.prepare('DELETE FROM team_members WHERE team_id = ?').run(mine.id);
    db.prepare('DELETE FROM teams WHERE id = ?').run(mine.id);
    return;
  }
  if (action === 'invite' || action === 'revoke') {
    const userId = field(body.userId, '队友账号编号', 36);
    if (action === 'revoke') {
      db.prepare('DELETE FROM team_invites WHERE team_id = ? AND user_id = ?').run(mine.id, userId);
      return;
    }
    if (!confirmed(db, jam.id, userId) || memberTeam(db, jam.id, userId)) {
      throw new HttpError(409, '请核对账号，对方须已确认参赛且尚未组队');
    }
    db.prepare('INSERT INTO team_invites VALUES (?, ?) ON CONFLICT DO NOTHING').run(mine.id, userId);
    return;
  }
  throw new HttpError(400, '无效的组队操作');
}
