import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { openDatabase } from './db.mjs';
import { buildServer } from './index.mjs';

async function start(t, config) {
  const db = openDatabase(':memory:');
  const server = buildServer({ db, ...config }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(path, status, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.authorization = 'Bearer ' + token;
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method, headers, body: body && JSON.stringify(body)
    });
    const data = await res.json();
    assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
    return data;
  }
  return { db, request };
}

test('WeChat exchange creates a stable account and logout revokes only its session', async (t) => {
  const { db, request } = await start(t, {
    appId: 'test-app',
    appSecret: 'test-secret',
    async fetcher(url) {
      assert.equal(url.origin, 'https://api.weixin.qq.com');
      assert.equal(url.pathname, '/sns/jscode2session');
      assert.equal(url.searchParams.get('appid'), 'test-app');
      assert.equal(url.searchParams.get('secret'), 'test-secret');
      const valid = ['first-code', 'second-code'].includes(url.searchParams.get('js_code'));
      return Response.json(valid ? { openid: 'test-openid', session_key: 'secret-session-key' } : { errcode: 40029 });
    }
  });

  const login = (code, status) => request('/api/auth/wechat', status, { method: 'POST', body: { code } });
  await login('bad-code', 401);
  await request('/api/auth/demo', 404, { method: 'POST', body: { preset: 'host' } });
  const first = await login('first-code', 200);
  assert.deepEqual(Object.keys(first).sort(), ['token', 'user']);
  assert.deepEqual(Object.keys(first.user).sort(), ['id', 'nickname']);
  assert.notEqual(db.prepare('SELECT digest FROM sessions').get().digest, first.token);
  await request('/api/me', 200, { method: 'PUT', token: first.token, body: { nickname: '关卡设计师' } });
  const second = await login('second-code', 200);
  assert.equal(second.user.id, first.user.id);
  assert.equal(second.user.nickname, '关卡设计师');
  assert.notEqual(first.token, second.token);

  await request('/api/auth/logout', 200, { method: 'POST', token: first.token });
  await request('/api/me', 401, { token: first.token });
  await request('/api/me', 200, { token: second.token });
  db.prepare('UPDATE sessions SET expires_at = 0').run();
  await request('/api/me', 401, { token: second.token });
});

test('host and participant complete publishing, registration, notices and recap', async (t) => {
  const { db, request } = await start(t, { demo: true });
  const login = (preset) => request('/api/auth/demo', 200, { method: 'POST', body: { preset } });
  const { token: host } = await login('host');
  const { token: guest, user: participant } = await login('guest');
  const body = {
    title: '周末 Game Jam',
    description: '场地、日程和作品提交说明',
    venue: '创客空间一层',
    startsAt: new Date(Date.now() + 3600000).toISOString(),
    endsAt: new Date(Date.now() + 7200000).toISOString()
  };

  await request('/api/jams', 401, { method: 'POST', body });
  await request('/api/jams', 400, { method: 'POST', token: host, body: { ...body, endsAt: body.startsAt } });
  const created = await request('/api/jams', 201, { method: 'POST', token: host, body });
  assert.equal(created.isHost, true);
  assert.equal(created.status, '报名中');
  const detail = '/api/jams/' + created.id;
  const registration = detail + '/registration';
  const updates = detail + '/updates';

  assert.equal((await request('/api/jams', 200)).length, 1);
  assert.equal((await request(detail, 200)).isHost, false);
  await request(detail, 403, { method: 'PUT', token: guest, body });
  await request(registration, 409, { method: 'PUT', token: host });
  assert.equal((await request(registration, 200, { method: 'PUT', token: guest })).registered, true);
  assert.equal((await request(registration, 200, { method: 'PUT', token: guest })).registrationCount, 1);
  assert.equal((await request(detail, 200, { token: host })).participants[0].id, participant.id);
  assert.deepEqual((await request(detail, 200)).participants, []);
  assert.equal((await request('/api/jams?mine=1', 200, { token: guest })).length, 1);
  assert.equal((await request(registration, 200, { method: 'DELETE', token: guest })).registered, false);
  assert.deepEqual(await request('/api/jams?mine=1', 200, { token: guest }), []);
  await request(registration, 200, { method: 'PUT', token: guest });

  const notice = { kind: 'notice', body: '入口已改到二层' };
  await request(updates, 403, { method: 'POST', token: guest, body: notice });
  await request(updates, 400, { method: 'POST', token: host, body: { ...notice, workUrl: 'http://example.com' } });
  assert.equal((await request(detail, 200, { method: 'PUT', token: host, body: { ...body, venue: '二层' } })).venue, '二层');
  await request(updates, 201, { method: 'POST', token: host, body: notice });

  const recap = {
    kind: 'recap', body: '活动照片和作品',
    imageUrl: 'https://example.com/jam.jpg', workUrl: 'https://example.com/games'
  };
  await request(updates, 409, { method: 'POST', token: host, body: recap });
  db.prepare('UPDATE jams SET starts_at = ?, ends_at = ? WHERE id = ?')
    .run('2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z', created.id);
  await request(registration, 409, { method: 'DELETE', token: guest });
  await request(updates, 201, { method: 'POST', token: host, body: recap });
  const archive = await request(detail, 200);
  assert.equal(archive.status, '已结束');
  assert.equal(archive.updates[0].kind, 'recap');
  assert.equal(archive.updates[0].imageUrl, recap.imageUrl);
  assert.equal(archive.updates[1].body, notice.body);
});
