import { randomUUID } from 'node:crypto';
import { HttpError } from './auth.mjs';
import { field, httpsLink } from './jams.mjs';

export function migrate(db) {
  db.exec(`
    CREATE TABLE work_revisions (
      work_id TEXT NOT NULL REFERENCES works(id),
      revision INTEGER NOT NULL,
      snapshot TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      late_reason TEXT NOT NULL,
      feedback TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (work_id, revision)
    ) STRICT;
    CREATE TABLE work_permissions (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      granted_by TEXT NOT NULL REFERENCES users(id),
      granted_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      PRIMARY KEY (team_id, revision)
    ) STRICT;
  `);
}

function showcase(jam) {
  const stage = jam.stages.find(item => item.kind === 'showcase');
  return stage?.startsAt > jam.submissionDeadline ? stage.startsAt : jam.submissionDeadline;
}

export function view(db, jam, user) {
  const time = new Date().toISOString();
  const deadline = jam.submissionDeadline;
  const showcaseAt = showcase(jam);
  const gallery = db.prepare(`
    SELECT id, title, authors, description, url, instructions, revision
    FROM works WHERE jam_id = ? AND status = 'published' AND consent = 1 ORDER BY title, id
  `).all(jam.id);
  const teams = user ? db.prepare(`
    SELECT t.id AS teamId, t.name, t.captain_id AS captainId,
           w.id, w.title, w.authors, w.description, w.url, w.instructions, w.consent,
           w.revision, w.submitted_at AS submittedAt, w.status, p.reason AS lateReason
    FROM teams t
    LEFT JOIN works w ON w.jam_id = t.jam_id AND w.team_id = t.id
    LEFT JOIN work_permissions p ON p.team_id = t.id AND p.revision = coalesce(w.revision, 0) + 1
    WHERE t.jam_id = ? AND (? OR t.captain_id = ? OR EXISTS (
      SELECT 1 FROM team_members m WHERE m.jam_id = t.jam_id AND m.team_id = t.id AND m.user_id = ?
    )) ORDER BY t.name, t.id
  `).all(jam.id, Number(jam.isHost), user.id, user.id) : [];
  const versions = db.prepare(`
    SELECT revision, submitted_at AS submittedAt, late_reason AS lateReason, feedback, snapshot
    FROM work_revisions WHERE work_id = ? ORDER BY revision DESC
  `);
  return {
    title: jam.title, deadline, showcaseAt, isHost: jam.isHost, gallery,
    closed: time >= deadline, showReady: time >= showcaseAt && time >= deadline,
    teams: teams.map(({ teamId, name, captainId, lateReason, ...item }) => {
      const published = item.status === 'published';
      const history = item.id ? versions.all(item.id).map(({ snapshot, ...row }) => ({
        ...row, ...JSON.parse(snapshot)
      })) : [];
      return {
        teamId, name, lateReason: published ? '' : lateReason || '', history,
        work: item.id ? { ...item, consent: !!item.consent, feedback: history[0]?.feedback || '' } : null,
        canSubmit: captainId === user.id && !published && time >= jam.startsAt &&
          (time < deadline || !!lateReason)
      };
    })
  };
}

function submit(db, jam, teamId, work, body, time) {
  if (time < jam.startsAt) throw new HttpError(409, '活动尚未开始');
  const revision = (work?.revision || 0) + 1;
  const late = time >= jam.submissionDeadline;
  const permit = db.prepare('SELECT reason FROM work_permissions WHERE team_id = ? AND revision = ?')
    .get(teamId, revision);
  if (late && !permit) throw new HttpError(409, '已截稿，请联系发起人申请补交');
  const title = field(body.title, '作品名', 80);
  const authors = field(body.authors, '署名', 300);
  const description = field(body.description, '作品简介', 1000);
  const instructions = field(body.instructions, '运行说明', 500);
  const url = httpsLink(body.url, '试玩或下载地址');
  if (!url) throw new HttpError(400, '请填写试玩或下载地址');
  if (typeof body.consent !== 'boolean') throw new HttpError(400, '请选择是否同意公开作品');
  const id = work?.id || randomUUID();
  db.prepare(`
    INSERT INTO works(id, jam_id, team_id, title, authors, description, url, instructions,
                      revision, submitted_at, status, consent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, authors = excluded.authors,
      description = excluded.description, url = excluded.url, instructions = excluded.instructions,
      revision = excluded.revision, submitted_at = excluded.submitted_at, status = 'submitted',
      consent = excluded.consent
  `).run(id, jam.id, teamId, title, authors, description, url, instructions, revision, time, Number(body.consent));
  const snapshot = JSON.stringify({ title, authors, description, instructions, url, consent: body.consent });
  db.prepare(`INSERT INTO work_revisions(work_id, revision, snapshot, submitted_at, late_reason)
    VALUES (?, ?, ?, ?, ?)`).run(id, revision, snapshot, time, late ? permit.reason : '');
}

export function act(db, jam, user, body) {
  const time = new Date().toISOString();
  const teamId = field(body.teamId, '队伍编号', 36);
  const team = db.prepare('SELECT captain_id FROM teams WHERE jam_id = ? AND id = ?').get(jam.id, teamId);
  if (!team) throw new HttpError(404, '找不到本场队伍');
  if (body.action === 'submit') {
    if (team.captain_id !== user.id || jam.signupState !== 'confirmed') {
      throw new HttpError(403, '仅已确认报名的本队队长可提交作品');
    }
  } else if (!jam.isHost) throw new HttpError(403, '仅发起人可管理作品');
  const work = db.prepare('SELECT id, revision, status, consent FROM works WHERE jam_id = ? AND team_id = ?')
    .get(jam.id, teamId);
  if (body.revision !== (work?.revision || 0)) throw new HttpError(409, '作品版本已变化，请刷新后重试');
  if (work?.status === 'published') throw new HttpError(409, '已公开的作品不可修改');
  if (body.action === 'submit') return submit(db, jam, teamId, work, body, time);
  if (body.action === 'grantLate') {
    if (time < jam.submissionDeadline || time < jam.startsAt) throw new HttpError(409, '尚未截稿');
    const reason = field(body.reason, '补交原因', 200);
    const grant = db.prepare(`
      INSERT OR IGNORE INTO work_permissions(team_id, revision, granted_by, granted_at, reason)
      VALUES (?, ?, ?, ?, ?)
    `).run(teamId, body.revision + 1, user.id, time, reason);
    if (!grant.changes) throw new HttpError(409, '该队已有一次补交机会');
    return;
  }
  if (!work) throw new HttpError(409, '该队尚未提交作品');
  const setStatus = status => db.prepare('UPDATE works SET status = ? WHERE id = ?').run(status, work.id);
  if (body.action === 'return') {
    if (work.status === 'returned') throw new HttpError(409, '该作品已退回');
    db.prepare('UPDATE work_revisions SET feedback = ? WHERE work_id = ? AND revision = ?')
      .run(field(body.reason, '退回原因', 200), work.id, work.revision);
    setStatus('returned');
  } else if (body.action === 'approve') {
    if (work.status !== 'submitted') throw new HttpError(409, '只能审核待处理作品');
    setStatus('approved');
  } else if (body.action === 'publish') {
    if (time < jam.submissionDeadline || time < showcase(jam)) throw new HttpError(409, '未到公开展示时间');
    if (work.status !== 'approved' || !work.consent) throw new HttpError(409, '请完成审核并确认作者同意公开');
    setStatus('published');
  } else throw new HttpError(400, '不支持的作品操作');
}
