import { HttpError } from './auth.mjs';
import { transaction } from './db.mjs';

const lead = 30 * 60 * 1000;
const labels = { start: '开赛', submit: '截稿' };

function config() {
  if (process.env.NODE_ENV !== 'production') return null;
  const { WECHAT_APP_ID: appId, WECHAT_APP_SECRET: secret, WECHAT_REMINDER_TEMPLATE_ID: template } = process.env;
  return appId && secret && template ? { appId, secret, template } : null;
}

export function migrate(db) {
  db.exec(`
    CREATE TABLE jam_reminders (
      jam_id TEXT NOT NULL REFERENCES jams(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('start','submit')),
      template TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending','sending','sent','failed','expired')),
      attempted_at INTEGER,
      error TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (jam_id,user_id,kind)
    ) STRICT;
    CREATE INDEX reminders_state ON jam_reminders(state,attempted_at);
    CREATE TRIGGER reminders_withdraw AFTER UPDATE OF state ON registrations
    WHEN NEW.kind='participant' AND NEW.state!='confirmed'
    BEGIN
      DELETE FROM jam_reminders WHERE jam_id=NEW.jam_id AND user_id=NEW.user_id AND state='pending';
    END;
    CREATE TRIGGER reminders_cancel AFTER UPDATE OF publication ON jams
    WHEN NEW.publication!='published'
    BEGIN
      DELETE FROM jam_reminders WHERE jam_id=NEW.id AND state='pending';
    END;
  `);
}

function target(jam, kind) {
  if (kind === 'start') return jam.startsAt;
  return jam.stages.find(s => s.kind === 'submit')?.startsAt || jam.endsAt;
}

function eligible(db, jam, user, settings) {
  if (!settings || !user || jam.signupState !== 'confirmed' || jam.publication !== 'published') return false;
  const identity = db.prepare('SELECT identity FROM users WHERE id=?').get(user.id)?.identity;
  return Boolean(identity?.startsWith('wx:' + settings.appId + ':'));
}

export function view(db, jam, user, settings = config()) {
  const ready = eligible(db, jam, user, settings);
  const rows = user ? db.prepare('SELECT kind,state,error FROM jam_reminders WHERE jam_id=? AND user_id=?')
    .all(jam.id, user.id) : [];
  return {
    title: jam.title, configured: !!settings, templateId: ready ? settings.template : '',
    reminders: Object.keys(labels).map(kind => {
      const at = target(jam, kind);
      const row = rows.find(item => item.kind === kind);
      return {
        kind, label: labels[kind], at, due: new Date(Date.parse(at) - lead).toISOString(),
        state: row?.state || '', error: row?.error || '',
        canSubscribe: ready && !row && Date.parse(at) > Date.now()
      };
    })
  };
}

export function act(db, jam, user, body, settings = config()) {
  const { kind, action } = body;
  if (!user) throw new HttpError(401, '请先登录');
  if (!Object.hasOwn(labels, kind)) throw new HttpError(400, '提醒类型无效');
  if (action === 'cancel') {
    const removed = db.prepare("DELETE FROM jam_reminders WHERE jam_id=? AND user_id=? AND kind=? AND state='pending'")
      .run(jam.id, user.id, kind);
    if (!removed.changes) throw new HttpError(409, '提醒已处理，请刷新');
    return;
  }
  if (action !== 'subscribe') throw new HttpError(400, '提醒操作无效');
  if (!settings) throw new HttpError(503, '暂未启用订阅提醒');
  if (!eligible(db, jam, user, settings)) throw new HttpError(403, '仅已确认参赛的微信账号可订阅');
  if (body.templateId !== settings.template || body.accepted !== true) throw new HttpError(400, '请先授权订阅此模板');
  if (Date.parse(target(jam, kind)) <= Date.now()) throw new HttpError(409, '该时间已过');
  db.prepare(`INSERT INTO jam_reminders(jam_id,user_id,kind,template,state)
    VALUES (?,?,?,?,'pending') ON CONFLICT DO NOTHING`).run(jam.id, user.id, kind, settings.template);
}

async function post(fetcher, path, body) {
  const res = await fetcher(new URL(path, 'https://api.weixin.qq.com/'), {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error();
  return res.json();
}

// Resolve event times from the current schedule, including edits since consent.
// A conditional claim before sending prevents a second process from dispatching the same alert.
export async function dispatch(db, settings, fetcher, now = Date.now) {
  db.prepare(`UPDATE jam_reminders SET state='failed', error='发送结果未知'
    WHERE state='sending' AND attempted_at < ?`).run(now() - 120000);
  const pending = `
    SELECT r.rowid AS id,r.jam_id,r.kind,r.template,u.identity,j.title,
      CASE r.kind WHEN 'start' THEN j.starts_at ELSE COALESCE(
        (SELECT json_extract(value,'$.startsAt') FROM json_each(j.stages)
         WHERE json_extract(value,'$.kind')='submit'),j.ends_at) END AS at
    FROM jam_reminders r JOIN jams j ON j.id=r.jam_id JOIN users u ON u.id=r.user_id
    JOIN registrations p ON p.jam_id=j.id AND p.user_id=u.id AND p.kind='participant'
    WHERE r.state='pending' AND j.publication='published' AND p.state='confirmed' AND at<=?
  `;
  const horizon = () => new Date(now() + lead).toISOString();
  const candidates = db.prepare(pending + ' ORDER BY at LIMIT 100').all(horizon());
  if (!candidates.length) return;
  let token;
  try {
    const response = await post(fetcher, 'cgi-bin/stable_token', {
      grant_type: 'client_credential', appid: settings.appId, secret: settings.secret, force_refresh: false
    });
    token = response?.access_token;
  } catch {
    // Never log credentials, recipient IDs or raw provider errors.
  }
  if (typeof token !== 'string' || !token) {
    console.error('订阅提醒获取凭证失败，下轮重试');
    return;
  }
  const claim = db.prepare("UPDATE jam_reminders SET state='sending', attempted_at=? WHERE rowid=? AND state='pending'");
  const finish = db.prepare("UPDATE jam_reminders SET state=?,error=? WHERE rowid=? AND state='sending'");
  const prefix = 'wx:' + settings.appId + ':';
  // Re-read after each async operation so cancellations and reschedules take effect.
  const recheck = db.prepare(pending + ' AND r.rowid=?');
  for (const candidate of candidates) {
    const row = transaction(db, () => {
      const current = recheck.get(horizon(), candidate.id);
      if (current && claim.run(now(), current.id).changes) return current;
    });
    if (!row) continue;
    if (Date.parse(row.at) <= now()) {
      finish.run('expired', '已错过提醒时间', row.id);
      continue;
    }
    if (!row.identity.startsWith(prefix) || row.template !== settings.template) {
      finish.run('failed', '微信账号或模板已变更', row.id);
      continue;
    }
    const title = Array.from(row.title.replace(/\s+/g, ' ')).slice(0, 17).join('');
    const time = new Date(Date.parse(row.at) + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
    let error = '发送结果未知';
    try {
      const response = await post(fetcher, 'cgi-bin/message/subscribe/send?access_token=' + encodeURIComponent(token), {
        touser: row.identity.slice(prefix.length), template_id: row.template,
        page: 'pages/jam/index?id=' + row.jam_id,
        data: { thing1: { value: title + ' ' + labels[row.kind] }, time2: { value: time } }
      });
      if (Number.isInteger(response?.errcode)) error = response.errcode === 0 ? '' : '微信错误码 ' + response.errcode;
    } catch {
      // A timeout can mean WeChat accepted the request. Avoid consuming a second consent.
    }
    finish.run(error ? 'failed' : 'sent', error, row.id);
  }
}

export function startReminders(db) {
  const settings = config();
  if (!settings) return;
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try { await dispatch(db, settings, fetch); }
    catch { console.error('订阅提醒任务异常，请检查数据库'); }
    finally { busy = false; }
  }
  void tick();
  return setInterval(tick, 30000).unref();
}
