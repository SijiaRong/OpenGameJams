import { randomUUID } from 'node:crypto';
import { HttpError } from './auth.mjs';

const jamQuery = `
  SELECT j.id, j.title, j.description, j.venue, j.starts_at AS startsAt,
    j.ends_at AS endsAt, j.host_id = ? AS isHost,
    EXISTS(SELECT 1 FROM registrations WHERE jam_id = j.id AND user_id = ?) AS registered,
    (SELECT count(*) FROM registrations WHERE jam_id = j.id) AS registrationCount
  FROM jams j
`;

export function field(input, label, max, required = true) {
  const value = typeof input === 'string' ? input.trim() : '';
  if ((required && !value) || value.length > max) {
    throw new HttpError(400, `${label}${required ? '必填，' : ''}最多 ${max} 字`);
  }
  return value;
}

function httpsLink(input, label) {
  const value = field(input, label, 2048, false);
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // Keep the error message consistent for invalid links.
  }
  throw new HttpError(400, `${label}需要有效的 HTTPS 地址`);
}

function iso(input) {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input)) {
    const date = new Date(input);
    if (Number.isFinite(date.valueOf()) && date.toISOString() === input) return input;
  }
  throw new HttpError(400, '请选择有效的活动时间');
}

function formatJam(row) {
  const now = new Date().toISOString();
  let status = '报名中';
  if (now >= row.endsAt) status = '已结束';
  else if (now >= row.startsAt) status = '进行中';
  return { ...row, isHost: row.isHost === 1, registered: row.registered === 1, status };
}

export function listJams(db, user, mine) {
  const filter = mine ? `
    WHERE j.host_id = ? OR EXISTS(
      SELECT 1 FROM registrations WHERE jam_id = j.id AND user_id = ?
    )
  ` : '';
  const userId = user?.id || '';
  const args = mine ? [userId, userId, userId, userId] : [userId, userId];
  return db.prepare(`
    ${jamQuery} ${filter}
    ORDER BY j.ends_at <= ?,
      CASE WHEN j.ends_at > ? THEN j.starts_at END ASC,
      j.ends_at DESC, j.id
    LIMIT 100
  `).all(...args, ...Array(2).fill(new Date().toISOString())).map(formatJam);
}

export function getJam(db, id, user) {
  const userId = user?.id || '';
  const row = db.prepare(`${jamQuery} WHERE j.id = ?`).get(userId, userId, id);
  if (!row) throw new HttpError(404, '找不到这个活动');
  const jam = formatJam(row);
  const updates = db.prepare(`
    SELECT id, kind, body, image_url AS imageUrl, work_url AS workUrl, published_at AS publishedAt
    FROM updates WHERE jam_id = ? ORDER BY published_at DESC, rowid DESC LIMIT 100
  `).all(id);
  const participants = jam.isHost ? db.prepare(`
    SELECT users.id, users.nickname FROM users JOIN registrations ON registrations.user_id = users.id
    WHERE registrations.jam_id = ? ORDER BY users.nickname, users.id
  `).all(id) : [];
  return { ...jam, updates, participants };
}

export function saveJam(db, user, body, id) {
  if (id && !getJam(db, id, user).isHost) throw new HttpError(403, '仅发起人可编辑活动');
  const title = field(body.title, '活动名称', 60);
  const description = field(body.description, '活动介绍', 2000);
  const venue = field(body.venue, '活动地点或线上入口', 300);
  const startsAt = iso(body.startsAt);
  const endsAt = iso(body.endsAt);
  if (endsAt <= startsAt) throw new HttpError(400, '结束时间需晚于开始时间');
  if (!id && startsAt <= new Date().toISOString()) throw new HttpError(400, '新活动需在未来开始');
  const jamId = id || randomUUID();
  if (id) {
    db.prepare(`
      UPDATE jams SET title = ?, description = ?, venue = ?, starts_at = ?, ends_at = ? WHERE id = ?
    `).run(title, description, venue, startsAt, endsAt, jamId);
  } else {
    db.prepare('INSERT INTO jams VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(jamId, user.id, title, description, venue, startsAt, endsAt);
  }
  return getJam(db, jamId, user);
}

export function setRegistration(db, id, user, join) {
  const jam = getJam(db, id, user);
  if (jam.isHost) throw new HttpError(409, '发起人已可以管理活动');
  if (join === jam.registered) return jam;
  if (jam.status !== '报名中') throw new HttpError(409, '活动开始后报名状态已锁定');
  if (join) {
    db.prepare('INSERT INTO registrations VALUES (?, ?)').run(id, user.id);
  } else {
    db.prepare('DELETE FROM registrations WHERE jam_id = ? AND user_id = ?').run(id, user.id);
  }
  return getJam(db, id, user);
}

export function publishUpdate(db, id, user, input) {
  const jam = getJam(db, id, user);
  if (!jam.isHost) throw new HttpError(403, '仅发起人可发布动态');
  if (!['notice', 'recap'].includes(input.kind)) throw new HttpError(400, '请选择动态类型');
  if (input.kind === 'recap' && jam.status !== '已结束') {
    throw new HttpError(409, '活动结束后即可发布回顾');
  }
  const body = field(input.body, '动态内容', 2000);
  const imageUrl = httpsLink(input.imageUrl, '照片链接');
  const workUrl = httpsLink(input.workUrl, '作品或相册链接');
  db.prepare('INSERT INTO updates VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), id, input.kind, body, imageUrl, workUrl, new Date().toISOString());
  return getJam(db, id, user);
}
