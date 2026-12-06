import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const createBody = (overrides = {}) => ({
  title: '周末 Game Jam',
  description: '场地、日程和作品提交说明',
  venue: '创客空间一层',
  schedule: '签到 · 09:00\n主题揭晓 · 10:00',
  startsAt: new Date(Date.now() + 3600000).toISOString(),
  endsAt: new Date(Date.now() + 7200000).toISOString(),
  ...overrides
});

async function demoUser(request, preset) {
  return request('/api/auth/demo', 200, { method: 'POST', body: { preset } });
}

async function draft(request, host, body = createBody()) {
  return request('/api/jams', 201, { method: 'POST', token: host, body });
}

const publication = (request, jam, token, action, status = 200, reason) =>
  request('/api/jams/' + jam.id + '/publication', status, { method: 'PUT', token, body: { action, reason } });

test('draft and review states are private, approved events are shareable and takedown hides them', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest } = await demoUser(request, 'guest');
  assert.equal((await request('/api/me', 200, { token: reviewer })).isReviewer, true);
  await request('/api/jams?mode=review', 403, { token: host });
  await request('/api/jams', 401, { method: 'POST', body: createBody() });
  await request('/api/jams', 400, { method: 'POST', token: host, body: createBody({ startsAt: 'bad' }) });

  const jam = await draft(request, host);
  const detail = '/api/jams/' + jam.id;
  assert.equal(jam.publication, 'draft');
  assert.equal(jam.isHost, true);
  await request(detail, 404);
  await request(detail, 404, { token: guest });
  assert.deepEqual(await request('/api/jams', 200), []);
  assert.equal((await request('/api/jams?mine=1', 200, { token: host }))[0].id, jam.id);
  assert.equal((await publication(request, jam, host, 'submit')).publication, 'pending');
  await publication(request, jam, guest, 'approve', 403);
  await request(detail, 409, { method: 'PUT', token: host, body: createBody() });
  assert.equal((await request('/api/jams?mode=review', 200, { token: reviewer }))[0].id, jam.id);
  assert.equal((await request(detail, 200, { token: reviewer })).canReview, true);
  await publication(request, jam, reviewer, 'return', 400);
  await publication(request, jam, reviewer, 'return', 200, '请补充入口位置');
  assert.equal((await request(detail, 200, { token: host })).reviews[0].reason, '请补充入口位置');
  await request(detail, 200, { method: 'PUT', token: host, body: createBody({ venue: '二层入口' }) });
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');

  const published = await request(detail, 200);
  assert.equal(published.publication, 'published');
  assert.equal(published.venue, '二层入口');
  assert.deepEqual(published.reviews, []);
  assert.equal((await request('/api/jams', 200))[0].id, jam.id);
  await request(detail, 403, { method: 'PUT', token: guest, body: createBody() });
  await request(detail, 409, { method: 'PUT', token: host, body: createBody({ title: '绕过审核的新标题' }) });
  await publication(request, jam, host, 'cancel', 200, '场地暂停开放');
  assert.equal((await request(detail, 200)).updates[0].body, '活动取消。场地暂停开放');
  assert.deepEqual(await request('/api/jams', 200), []);
  await publication(request, jam, reviewer, 'take_down', 200, '组织者已确认');
  await request(detail, 404);
});

test('participant approvals and audience reservations use separate quotas', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest, user: guestUser } = await demoUser(request, 'guest');
  const { token: sponsor, user: sponsorUser } = await demoUser(request, 'sponsor');
  const jam = await draft(request, host, createBody({
    signupMode: 'review', capacity: 1, audience: 'reservation', audienceCapacity: 1
  }));
  const detail = '/api/jams/' + jam.id;
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');

  const signUp = (token, status = 200) => request(detail + '/registration', status, { method: 'PUT', token });
  const reserve = (token, status = 200) => request(detail + '/audience', status, { method: 'PUT', token });
  const decide = (userId, token, status = 200) => request(detail + '/registration-review', status, {
    method: 'PUT', token, body: { userId, kind: 'participant', state: 'confirmed' }
  });
  assert.equal((await signUp(guest)).signupState, 'pending');
  assert.equal((await signUp(guest)).registrationCount, 0);
  assert.equal((await signUp(sponsor)).signupState, 'pending');
  await decide(guestUser.id, sponsor, 403);
  assert.equal((await decide(guestUser.id, host)).registrationCount, 1);
  await decide(sponsorUser.id, host, 409);
  assert.equal((await reserve(sponsor)).audienceState, 'confirmed');
  await reserve(guest, 409);
  const canceled = await request(detail + '/audience', 200, { method: 'DELETE', token: sponsor });
  assert.equal(canceled.audienceState, 'canceled');
  assert.equal((await reserve(guest)).audienceCount, 1);
  const ownerDetail = await request(detail, 200, { token: host });
  assert.equal(ownerDetail.registrations.length, 3);
  assert.deepEqual((await request(detail, 200, { token: guest })).registrations, []);
  assert.deepEqual((await request(detail, 200, { token: reviewer })).registrations, []);
  assert.equal((await request('/api/jams?mine=1', 200, { token: guest }))[0].id, jam.id);
});

test('sponsorship sharing is restricted to the two parties and supports delivery and withdrawal', async (t) => {
  const { db, request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest } = await demoUser(request, 'guest');
  const { token: sponsor, user } = await demoUser(request, 'sponsor');
  const jam = await draft(request, host, createBody({ sponsorBrief: '需要场地和奖品，可提供现场鸣谢。' }));
  const detail = '/api/jams/' + jam.id;
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');

  assert.equal((await request('/api/jams?mode=sponsors', 200))[0].id, jam.id);
  const offer = { organization: '示例团队', contact: 'sponsor@example.test', offer: '可提供 5 张工具授权' };
  await request(detail + '/sponsorship', 200, { method: 'PUT', token: sponsor, body: offer });
  const hidden = await request(detail, 200, { token: guest });
  assert.deepEqual(hidden.sponsorships, []);
  assert.equal(hidden.sponsorIntent, null);
  const owner = await request(detail, 200, { token: host });
  assert.equal(owner.sponsorships[0].contact, offer.contact);
  assert.equal(owner.sponsorships[0].state, 'pending');
  await request(detail + '/sponsorship', 200, { method: 'PUT', token: sponsor, body: { action: 'withdraw' } });
  assert.deepEqual((await request(detail, 200, { token: host })).sponsorships, []);
  await request(detail + '/sponsorship', 200, { method: 'PUT', token: sponsor, body: offer });

  const decide = (state, token, status = 200) => request(detail + '/sponsorship-review', status, {
    method: 'PUT', token, body: { userId: user.id, state }
  });
  await decide('accepted', guest, 403);
  await decide('delivered', host, 409);
  await decide('accepted', host);
  await decide('delivered', host);
  assert.equal((await request(detail, 200, { token: sponsor })).sponsorIntent.state, 'delivered');

  const recap = { kind: 'recap', body: '作品回顾', imageUrl: 'https://example.test/photo.jpg' };
  await request(detail + '/updates', 409, { method: 'POST', token: host, body: recap });
  db.prepare('UPDATE jams SET starts_at = ?, ends_at = ? WHERE id = ?')
    .run('2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z', jam.id);
  await request(detail + '/updates', 403, { method: 'POST', token: guest, body: recap });
  await request(detail + '/updates', 201, { method: 'POST', token: host, body: recap });
  assert.equal((await request(detail, 200)).updates[0].imageUrl, recap.imageUrl);
});

test('legacy event and confirmed registration survive migration and reopening the database', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'open-game-jams-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'earlier.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL) STRICT;
    CREATE TABLE jams (id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
      description TEXT NOT NULL, venue TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL) STRICT;
    CREATE TABLE registrations (jam_id TEXT NOT NULL REFERENCES jams(id), user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY(jam_id, user_id)) STRICT;
    INSERT INTO users VALUES ('host', 'demo:host', '发起人'), ('guest', 'demo:guest', '参赛者');
    INSERT INTO jams VALUES ('jam', 'host', '旧活动', '介绍', '场地', '2026-05-01T00:00:00.000Z', '2026-05-02T00:00:00.000Z');
    INSERT INTO registrations VALUES ('jam', 'guest');
  `);
  old.close();
  for (let opening = 0; opening < 2; opening++) {
    const db = openDatabase(path);
    assert.equal(db.prepare('SELECT publication FROM jams').get().publication, 'published');
    assert.equal(db.prepare("SELECT state FROM registrations WHERE kind = 'participant'").get().state, 'confirmed');
    db.close();
  }
});
