import { randomBytes } from 'node:crypto';
import qrcode from 'qrcode-generator';
import { HttpError } from './auth.mjs';

export function migrate(db) {
  db.exec(`
    CREATE TABLE checkin_tickets (
      jam_id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
      PRIMARY KEY (jam_id, user_id, kind),
      FOREIGN KEY (jam_id, user_id, kind) REFERENCES registrations(jam_id, user_id, kind)
    ) STRICT;
    CREATE TRIGGER invalidate_checkin_ticket AFTER UPDATE OF state, checked_in_at ON registrations
      BEGIN
        DELETE FROM checkin_tickets WHERE jam_id = OLD.jam_id AND user_id = OLD.user_id AND kind = OLD.kind;
      END;
    CREATE TABLE presentations (
      jam_id TEXT NOT NULL REFERENCES jams(id), work_id TEXT NOT NULL REFERENCES works(id),
      starts_at TEXT NOT NULL, minutes INTEGER NOT NULL,
      PRIMARY KEY (jam_id, work_id), UNIQUE (jam_id, starts_at)
    ) STRICT;
  `);
}

function checkinOpen(jam, now) {
  return Date.parse(now) >= Date.parse(jam.startsAt) - 86400000 && now <= jam.endsAt;
}

function issue(db, jam, user, kind, now) {
  if (!['participant', 'audience'].includes(kind)) throw new HttpError(400, '请选择参赛或观众身份');
  const registration = db.prepare(`
    SELECT checked_in_at FROM registrations
    WHERE jam_id = ? AND user_id = ? AND kind = ? AND state = 'confirmed'
  `).get(jam.id, user.id, kind);
  if (!registration) throw new HttpError(403, '仅已确认报名者可领取签到码');
  if (registration.checked_in_at) throw new HttpError(409, '已经签到');
  const expiry = Math.min(Date.parse(jam.endsAt), Date.parse(now) + 120000);
  const code = 'ogj:' + randomBytes(24).toString('base64url');
  db.prepare(`
    INSERT INTO checkin_tickets (jam_id, user_id, kind, code, expires_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (jam_id, user_id, kind) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at
  `).run(jam.id, user.id, kind, code, new Date(expiry).toISOString());
}

function scan(db, jam, code, now) {
  if (!jam.isHost && !jam.isStaff) throw new HttpError(403, '仅本场发起人或签到员可扫码');
  if (typeof code !== 'string' || !/^ogj:[A-Za-z0-9_-]{32}$/.test(code)) {
    throw new HttpError(400, '请扫描活动签到码');
  }
  // The registration trigger consumes the pass on success, including manual check-ins.
  const result = db.prepare(`
    UPDATE registrations SET checked_in_at = ?
    WHERE jam_id = ? AND state = 'confirmed' AND checked_in_at = ''
      AND (user_id, kind) IN (
        SELECT user_id, kind FROM checkin_tickets WHERE jam_id = ? AND code = ? AND expires_at > ?
      )
  `).run(now, jam.id, jam.id, code, now);
  if (!result.changes) throw new HttpError(409, '签到码已过期、已核销或不属于本场活动');
}

function schedule(db, jam, { workIds, startsAt, minutes }) {
  if (!jam.isHost) throw new HttpError(403, '仅发起人可以发布演示排期');
  if (!Array.isArray(workIds) || workIds.some(id => typeof id !== 'string') ||
      new Set(workIds).size !== workIds.length) {
    throw new HttpError(400, '请按顺序选择作品，每件作品只能排一次');
  }
  if (workIds.length) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) {
      throw new HttpError(400, '每件作品的演示时间应为 1 至 120 分钟');
    }
    if (typeof startsAt !== 'string' || startsAt.length !== 24 || !Number.isFinite(Date.parse(startsAt)) ||
        new Date(startsAt).toISOString() !== startsAt || startsAt < jam.startsAt) {
      throw new HttpError(400, '演示时间不能早于活动开始时间');
    }
  }
  db.prepare('DELETE FROM presentations WHERE jam_id = ?').run(jam.id);
  const insert = db.prepare(`
    INSERT INTO presentations (jam_id, work_id, starts_at, minutes)
    SELECT jam_id, id, ?, ? FROM works WHERE jam_id = ? AND id = ? AND status = 'published' AND consent = 1
  `);
  workIds.forEach((workId, index) => {
    const time = new Date(Date.parse(startsAt) + index * minutes * 60000).toISOString();
    if (!insert.run(time, minutes, jam.id, workId).changes) {
      throw new HttpError(409, '只能安排本场已公开的作品，请刷新后重试');
    }
  });
}

export function act(db, jam, user, body) {
  if (body.action === 'schedule') return schedule(db, jam, body);
  const now = new Date().toISOString();
  if (!checkinOpen(jam, now)) throw new HttpError(409, '签到时间为活动开始前 24 小时至活动结束');
  if (body.action === 'issue') return issue(db, jam, user, body.kind, now);
  if (body.action === 'scan') return scan(db, jam, body.code, now);
  throw new HttpError(400, '未知的现场操作');
}

function tickets(db, jam, user, now) {
  if (!user) return [];
  const rows = db.prepare(`
    SELECT r.kind, r.checked_in_at AS checkedInAt, t.code, t.expires_at AS expiresAt
    FROM registrations r LEFT JOIN checkin_tickets t USING (jam_id, user_id, kind)
    WHERE r.jam_id = ? AND r.user_id = ? AND r.state = 'confirmed'
  `).all(jam.id, user.id);
  return rows.map(({ kind, checkedInAt, code, expiresAt }) => {
    if (!code || expiresAt <= now || !checkinOpen(jam, now)) return { kind, checkedInAt };
    const qr = qrcode(0, 'M');
    qr.addData(code);
    qr.make();
    return { kind, checkedInAt, expiresAt, image: qr.createDataURL(8) };
  });
}

export function view(db, jam, user) {
  const now = new Date().toISOString();
  const program = db.prepare(`
    SELECT w.id, w.title, w.authors, p.starts_at AS startsAt, p.minutes
    FROM presentations p JOIN works w ON p.work_id = w.id AND p.jam_id = w.jam_id
    WHERE p.jam_id = ? AND w.status = 'published' AND w.consent = 1 ORDER BY p.starts_at
  `).all(jam.id);
  const data = {
    title: jam.title, isHost: jam.isHost, canScan: jam.isHost || jam.isStaff,
    checkinOpen: checkinOpen(jam, now), tickets: tickets(db, jam, user, now), program
  };
  if (jam.isHost) {
    data.available = db.prepare(`
      SELECT id, title, authors FROM works WHERE jam_id = ? AND status = 'published' AND consent = 1
      ORDER BY title, id
    `).all(jam.id);
    data.startsAt = program[0]?.startsAt || jam.stages.find(stage => stage.kind === 'showcase')?.startsAt || jam.endsAt;
    data.minutes = program[0]?.minutes || 5;
    data.stats = {
      participants: jam.registrationCount, participantCheckins: jam.checkedInCount,
      audience: jam.audienceCount, audienceCheckins: jam.audienceCheckedInCount,
      teams: db.prepare('SELECT count(*) AS n FROM teams WHERE jam_id = ?').get(jam.id).n,
      submitted: db.prepare('SELECT count(*) AS n FROM works WHERE jam_id = ?').get(jam.id).n,
      published: data.available.length
    };
  }
  return data;
}
