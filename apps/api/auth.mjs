import { createHash, randomBytes, randomUUID } from 'node:crypto';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const EDITOR_TOKEN_MS = 24 * 60 * 60 * 1000;
const digest = (token) => createHash('sha256').update(token).digest('hex');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function wechatIdentity(code, { appId, appSecret, fetcher = fetch }) {
  if (!appId || !appSecret) throw new HttpError(503, '微信登录尚未配置');
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
  url.search = new URLSearchParams({
    appid: appId,
    secret: appSecret,
    js_code: code,
    grant_type: 'authorization_code'
  });
  let data;
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('WeChat service unavailable');
    data = await response.json();
  } catch {
    throw new HttpError(502, '微信服务暂不可用，请稍后再试');
  }
  if (data?.errcode === 45011) throw new HttpError(429, '操作过于频繁，请稍后再试');
  if (data?.errcode === -1) throw new HttpError(502, '微信服务繁忙，请稍后再试');
  if (data?.errcode || typeof data?.openid !== 'string' || !data.openid) {
    throw new HttpError(401, '微信登录失败，请重新登录');
  }
  return `wx:${appId}:${data.openid}`;
}

export function startSession(db, identity) {
  const user = db.prepare(`
    INSERT INTO users (id, identity, nickname) VALUES (?, ?, 'Game Jam 玩家')
    ON CONFLICT (identity) DO UPDATE SET identity = excluded.identity
    RETURNING id, nickname
  `).get(randomUUID(), identity);
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), user.id, now + SESSION_MS);
  return { token, user };
}

export function getSession(db, authorization, required = false) {
  if (!authorization && !required) return null;
  const token = /^Bearer ([a-zA-Z0-9_-]{43})$/.exec(authorization || '')?.[1];
  if (token) {
    const key = digest(token);
    const user = db.prepare(`
      SELECT users.id, users.nickname FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.digest = ? AND expires_at > ?
    `).get(key, Date.now());
    if (user) return { user, key };
  }
  throw new HttpError(401, '请重新登录');
}

export function startEditorToken(db, jamId) {
  const token = 'ogj_' + randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + EDITOR_TOKEN_MS;
  db.prepare(`
    INSERT INTO jam_editor_tokens VALUES (?, ?, ?)
    ON CONFLICT (jam_id) DO UPDATE SET digest = excluded.digest, expires_at = excluded.expires_at
  `).run(jamId, digest(token), expiresAt);
  return { token, expiresAt: new Date(expiresAt).toISOString() };
}

export function editorTokenStatus(db, jamId) {
  const row = db.prepare('SELECT expires_at FROM jam_editor_tokens WHERE jam_id = ? AND expires_at > ?')
    .get(jamId, Date.now());
  return { expiresAt: row ? new Date(row.expires_at).toISOString() : null };
}

export function requireEditorToken(db, jamId, authorization) {
  const token = /^Bearer (ogj_[a-zA-Z0-9_-]{43})$/.exec(authorization || '')?.[1];
  if (token && db.prepare('SELECT 1 FROM jam_editor_tokens WHERE jam_id = ? AND digest = ? AND expires_at > ?')
    .get(jamId, digest(token), Date.now())) return;
  throw new HttpError(401, '活动编辑令牌无效或已过期');
}

export function revokeEditorToken(db, jamId) {
  db.prepare('DELETE FROM jam_editor_tokens WHERE jam_id = ?').run(jamId);
  return { ok: true };
}
