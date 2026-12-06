import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getSession, HttpError, startSession, wechatIdentity } from './auth.mjs';
import { openDatabase } from './db.mjs';
import { field, getJam, listJams, publishUpdate, saveJam, setRegistration } from './jams.mjs';

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new HttpError(415, '请求需要 JSON 格式');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 16 * 1024) {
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

export function buildServer({ db, appId, appSecret, fetcher, demo = false }) {
  return createServer({ requestTimeout: 15000 }, async (req, res) => {
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      const method = req.method;
      const route = `${method} ${pathname}`;
      const auth = (required = true) => getSession(db, req.headers.authorization, required);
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
        if (!['host', 'guest'].includes(preset)) throw new HttpError(400, '请选择演示身份');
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
        return json(res, 200, { id: user.id, nickname });
      }
      if (route === 'GET /api/jams') {
        const mine = searchParams.get('mine') === '1';
        return json(res, 200, listJams(db, auth(mine)?.user, mine));
      }
      if (route === 'POST /api/jams') {
        const { user } = auth();
        return json(res, 201, saveJam(db, user, await readJson(req)));
      }
      const match = /^\/api\/jams\/([a-f0-9-]{36})(?:\/(registration|updates))?$/.exec(pathname);
      if (match) {
        const [, id, action] = match;
        if (!action && method === 'GET') return json(res, 200, getJam(db, id, auth(false)?.user));
        if (!action && method === 'PUT') {
          const { user } = auth();
          return json(res, 200, saveJam(db, user, await readJson(req), id));
        }
        if (action === 'registration' && ['PUT', 'DELETE'].includes(method)) {
          return json(res, 200, setRegistration(db, id, auth().user, method === 'PUT'));
        }
        if (action === 'updates' && method === 'POST') {
          const { user } = auth();
          return json(res, 201, publishUpdate(db, id, user, await readJson(req)));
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
    appSecret: process.env.WECHAT_APP_SECRET
  };
  const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8787);
  buildServer(config).listen(port, host, () => console.log(`Game Jam API listening on ${host}:${port}`));
}
