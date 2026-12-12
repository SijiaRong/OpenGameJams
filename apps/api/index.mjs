import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSession, HttpError, startSession, wechatIdentity } from './auth.mjs';
import { modules } from './lifecycle.mjs';
import { startReminders } from './reminders.mjs';
import { openDatabase, transaction } from './db.mjs';
import {
  changePublication, checkIn, decideRegistration, decideSponsorship, field, getJam, getJamEditor, hideUpdate,
  listJams, manageJamEditorToken, publishUpdate, saveJam, saveJamEditor, setRegistration, setSponsorship, setStaff
} from './jams.mjs';
import { createPreview, getPageDocument, PAGE_BODY_BYTES, pageStatus, publicPagePath, savePagePackage } from './page-packages.mjs';
import { respondPage } from './page-renderer.mjs';

const JAM_BODY_BYTES = 128 * 1024;

async function readJson(req, maxBytes = 32 * 1024) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, '请求需要 JSON 格式');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      throw new HttpError(413, '提交的内容过长');
    }
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new HttpError(400, '无法读取提交内容');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, '无法读取提交内容');
  }
  return body;
}

function json(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(value));
}

export function buildServer({ db, appId, appSecret, fetcher, demo = false, reviewerIds = new Set(), pageOrigin = '' }) {
  if (pageOrigin) {
    const parsed = new URL(pageOrigin);
    if (parsed.protocol !== 'https:' || ![parsed.origin, parsed.origin + '/'].includes(pageOrigin)) {
      throw new Error('OGJ_PAGE_ORIGIN must be an HTTPS origin');
    }
    pageOrigin = parsed.origin;
  }
  const customPages = demo || Boolean(pageOrigin);
  return createServer({ requestTimeout: 15000 }, async (req, res) => {
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      const method = req.method;
      const route = `${method} ${pathname}`;
      const markRole = (user) => ({
        ...user,
        isReviewer: reviewerIds.has(user.id) || (demo && db.prepare('SELECT identity FROM users WHERE id = ?')
          .get(user.id)?.identity === 'demo:reviewer')
      });
      const auth = (required = true) => {
        const session = getSession(db, req.headers.authorization, required);
        if (!session) return null;
        return { ...session, user: markRole(session.user) };
      };
      const jamJson = (status, jam) => {
        if (!customPages) return json(res, status, jam);
        const page = publicPagePath(db, jam);
        return json(res, status, {
          ...jam, ...page, pagePackagesEnabled: true, pageUrl: page.pageUrl ? pageOrigin + page.pageUrl : ''
        });
      };
      if (route === 'GET /health') return json(res, 200, { ok: true, demo });
      if (route === 'POST /api/auth/wechat') {
        if (demo) throw new HttpError(503, '当前为本地演示模式');
        const input = await readJson(req);
        const identity = await wechatIdentity(field(input.code, '登录凭证', 256), { appId, appSecret, fetcher });
        return json(res, 200, startSession(db, identity));
      }
      if (demo && route === 'POST /api/auth/demo') {
        const input = await readJson(req);
        const preset = field(input.preset, '演示身份', 20);
        if (!['host', 'guest', 'reviewer', 'sponsor', 'teammate', 'judge', 'solo'].includes(preset)) throw new HttpError(400, '请选择演示身份');
        return json(res, 200, startSession(db, `demo:${preset}`));
      }
      if (route === 'POST /api/auth/logout') {
        db.prepare('DELETE FROM sessions WHERE digest = ?').run(auth().key);
        return json(res, 200, { ok: true });
      }
      if (route === 'GET /api/me') return json(res, 200, auth().user);
      if (route === 'PUT /api/me') {
        const { user } = auth();
        const input = await readJson(req);
        const nickname = field(input.nickname, '昵称', 30);
        db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run(nickname, user.id);
        return json(res, 200, { ...user, nickname });
      }
      if (route === 'GET /api/jams') {
        const mode = searchParams.get('mode') || (searchParams.get('mine') === '1' ? 'mine' : 'public');
        const user = auth(['mine', 'review'].includes(mode))?.user;
        return json(res, 200, listJams(db, user, mode));
      }
      if (route === 'POST /api/jams') {
        const { user } = auth();
        return jamJson(201, saveJam(db, user, await readJson(req, JAM_BODY_BYTES)));
      }
      const eventPage = /^\/event-pages\/([a-f0-9-]{36})$/.exec(pathname);
      if (customPages && eventPage && method === 'GET') {
        return respondPage(res, getPageDocument(db, eventPage[1], searchParams.get('preview')));
      }
      const hidden = /^\/api\/jams\/([a-f0-9-]{36})\/updates\/([a-f0-9-]{36})$/.exec(pathname);
      if (hidden && method === 'DELETE') return jamJson(200, hideUpdate(db, hidden[1], hidden[2], auth().user));
      const featureRoute = /^\/api\/jams\/([a-f0-9-]{36})\/([a-z]+)$/.exec(pathname);
      const feature = featureRoute && modules.get(featureRoute[2]);
      if (feature && (method === 'GET' || method === 'POST')) {
        const id = featureRoute[1];
        const body = method === 'POST' ? await readJson(req) : null;
        const user = auth(method === 'POST')?.user;
        const run = () => {
          const jam = getJam(db, id, user);
          if (jam.publication !== 'published') throw new HttpError(409, '仅已发布且未取消的活动可使用赛程服务');
          if (body) feature.act(db, jam, user, body);
          return feature.view(db, body ? getJam(db, id, user) : jam, user);
        };
        return json(res, 200, body ? transaction(db, run) : run());
      }
      const match = /^\/api\/jams\/([a-f0-9-]{36})(?:\/(registration|audience|registration-review|publication|updates|sponsorship|sponsorship-review|editor|editor-token|page-package|page-preview|staff|checkin))?$/.exec(pathname);
      if (match) {
        const [, id, action] = match;
        if (!action && method === 'GET') return jamJson(200, getJam(db, id, auth(false)?.user));
        if (!action && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, saveJam(db, user, await readJson(req, JAM_BODY_BYTES), id));
        }
        if (action === 'editor' && ['GET', 'PUT'].includes(method)) {
          const authorization = req.headers.authorization;
          const user = authorization?.startsWith('Bearer ogj_') ? null : auth(false)?.user;
          const result = method === 'GET'
            ? getJamEditor(db, id, user, authorization)
            : saveJamEditor(db, id, user, authorization, await readJson(req, JAM_BODY_BYTES));
          return json(res, 200, result);
        }
        if (customPages && ((action === 'page-package' && ['GET', 'PUT'].includes(method)) ||
                            (action === 'page-preview' && method === 'POST'))) {
          const authorization = req.headers.authorization;
          const user = authorization?.startsWith('Bearer ogj_') ? null : auth(false)?.user;
          if (action === 'page-preview') {
            req.resume();
            const preview = createPreview(db, id, user, authorization);
            return json(res, 200, { ...preview, url: pageOrigin + preview.url });
          }
          const result = method === 'GET'
            ? pageStatus(db, id, user, authorization)
            : savePagePackage(db, id, user, authorization, await readJson(req, PAGE_BODY_BYTES));
          return json(res, 200, result);
        }
        if (action === 'editor-token' && ['GET', 'POST', 'DELETE'].includes(method)) {
          const { user } = auth();
          if (method === 'POST') req.resume();
          return json(res, 200, manageJamEditorToken(db, id, user, method));
        }
        if (['registration', 'audience'].includes(action) && ['PUT', 'DELETE'].includes(method)) {
          const kind = action === 'audience' ? 'audience' : 'participant';
          return jamJson(200, setRegistration(db, id, auth().user, kind, method === 'PUT'));
        }
        if (action === 'registration-review' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, decideRegistration(db, id, user, await readJson(req)));
        }
        if (action === 'publication' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, changePublication(db, id, user, await readJson(req)));
        }
        if (action === 'sponsorship' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, setSponsorship(db, id, user, await readJson(req)));
        }
        if (action === 'sponsorship-review' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, decideSponsorship(db, id, user, await readJson(req)));
        }
        if (action === 'staff' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, setStaff(db, id, user, await readJson(req)));
        }
        if (action === 'checkin' && method === 'PUT') {
          const { user } = auth();
          return jamJson(200, checkIn(db, id, user, await readJson(req)));
        }
        if (action === 'updates' && method === 'POST') {
          const { user } = auth();
          return jamJson(201, publishUpdate(db, id, user, await readJson(req)));
        }
      }
      throw new HttpError(404, '找不到请求的内容');
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error.name, error.code || '');
      const status = error instanceof HttpError ? error.status : 500;
      json(res, status, { message: status === 500 ? '服务暂不可用' : error.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const demo = process.argv.includes('--demo');
  const config = {
    demo,
    db: openDatabase(demo ? 'data/demo.sqlite' : process.env.DATABASE_PATH || 'data/game-jam.sqlite'),
    appId: process.env.WECHAT_APP_ID,
    appSecret: process.env.WECHAT_APP_SECRET,
    pageOrigin: process.env.OGJ_PAGE_ORIGIN,
    reviewerIds: new Set((process.env.REVIEWER_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean))
  };
  if (!demo && process.env.NODE_ENV === 'production' && (!config.appId || !config.appSecret)) {
    throw new Error('Production requires WECHAT_APP_ID and WECHAT_APP_SECRET');
  }
  const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8787);
  if (!demo && process.env.NODE_ENV === 'production') startReminders(config.db);
  buildServer(config).listen(port, host, () => console.log(`Game Jam API listening on ${host}:${port}`));
}
