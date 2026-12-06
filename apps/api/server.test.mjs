import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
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
  return { db, base, request };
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
    const jam = db.prepare('SELECT publication, cover_url, content_blocks, content_revision FROM jams').get();
    assert.deepEqual({ ...jam }, { publication: 'published', cover_url: '', content_blocks: '[]', content_revision: 0 });
    assert.equal(db.prepare("SELECT state FROM registrations WHERE kind = 'participant'").get().state, 'confirmed');
    db.close();
  }
});

test('agent and mini-program edit the same private versioned article, with event-scoped token and review', async (t) => {
  const { db, base, request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: guest } = await demoUser(request, 'guest');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const jam = await draft(request, host);
  const other = await draft(request, host);
  const detail = '/api/jams/' + jam.id;
  const editor = detail + '/editor';
  const credentials = detail + '/editor-token';
  const issue = (token, status) => request(credentials, status, { token, method: 'POST' });
  await issue(guest, 403);
  assert.deepEqual(await request(credentials, 200, { token: host }), { expiresAt: null });
  const first = await issue(host, 200);
  assert.deepEqual(await request(credentials, 200, { token: host }), { expiresAt: first.expiresAt });
  assert.notEqual(db.prepare('SELECT digest FROM jam_editor_tokens').get().digest, first.token);
  const second = await issue(host, 200);
  await request(editor, 401, { token: first.token });
  await request('/api/jams/' + other.id + '/editor', 401, { token: second.token });
  await request(detail, 401, { token: second.token });
  await publication(request, jam, second.token, 'submit', 401);
  await issue(second.token, 401);
  await request(editor, 403, { token: guest });
  const unset = await request(editor, 200, { token: host });
  assert.deepEqual(unset.contentBlocks, []);
  assert.equal(unset.contentRevision, 0);

  const location = mkdtempSync(join(tmpdir(), 'open-game-jams-cli-'));
  t.after(() => rmSync(location, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../cli/ogj.mjs', import.meta.url));
  const runCli = (command, ...args) => promisify(execFile)(process.execPath, [cli, command, jam.id, ...args], {
    env: { ...process.env, OGJ_API_URL: base, OGJ_EDITOR_TOKEN: second.token }
  });
  const exported = JSON.parse((await runCli('show')).stdout);
  assert.deepEqual(exported, unset);
  const file = join(location, 'page.json');
  const coverUrl = 'https://example.test/jam.png';
  const contentBlocks = [
    { type: 'heading', text: '赛程与场地' },
    { type: 'text', text: '<script>仅作文字显示</script>\n周末一起做游戏。' },
    { type: 'image', url: 'https://example.test/map.png', caption: '场地图' },
    { type: 'faq', question: '可以独立报名吗？', answer: '可以。' }
  ];
  writeFileSync(file, JSON.stringify({ ...exported, coverUrl, contentBlocks }));
  for (const blocks of [[{ type: 'script', text: 'script' }], [{ type: 'image', url: 'javascript:void(0)' }]]) {
    await request(editor, 400, {
      token: second.token, method: 'PUT', body: { contentRevision: 0, contentBlocks: blocks }
    });
  }
  await request(editor, 400, { token: second.token, method: 'PUT', body: { title: '修改活动名' } });
  const saved = JSON.parse((await runCli('save', file)).stdout);
  assert.equal(saved.contentRevision, 1);
  assert.deepEqual(saved.contentBlocks, contentBlocks);
  const preview = (await runCli('preview')).stdout;
  assert.match(preview, /&lt;script&gt;仅作文字显示&lt;\/script&gt;/);
  assert.doesNotMatch(preview, /<script>/);
  assert.equal((await request(detail, 200, { token: host })).coverUrl, coverUrl);
  await request(detail, 404);

  const edited = await request(detail, 200, {
    method: 'PUT', token: host, body: createBody({ contentRevision: 1, coverUrl: '' })
  });
  assert.equal(edited.contentRevision, 2);
  assert.deepEqual(edited.contentBlocks, contentBlocks);
  await assert.rejects(runCli('save', file), (error) => error.code === 1 && /HTTP 409/.test(error.stderr));
  const legacySave = await request(detail, 200, { method: 'PUT', token: host, body: createBody() });
  assert.equal(legacySave.contentRevision, edited.contentRevision);
  assert.deepEqual(legacySave.contentBlocks, contentBlocks);

  await request(credentials, 200, { token: host, method: 'DELETE' });
  await request(editor, 401, { token: second.token });
  const expired = await issue(host, 200);
  db.prepare('UPDATE jam_editor_tokens SET expires_at = 0 WHERE jam_id = ?').run(jam.id);
  await request(editor, 401, { token: expired.token });
  const final = await issue(host, 200);
  await publication(request, jam, host, 'submit');
  await request(editor, 401, { token: final.token });
  assert.deepEqual((await request(detail, 200, { token: reviewer })).contentBlocks, contentBlocks);
  await publication(request, jam, reviewer, 'approve');
  const approved = await request(detail, 200);
  assert.deepEqual(approved.contentBlocks, contentBlocks);
  await issue(host, 409);
  await request(detail, 409, { method: 'PUT', token: host, body: createBody({ contentRevision: 2, contentBlocks: [] }) });
});

test('SDK activity package validates required components and publishes only the reviewed revision', async (t) => {
  const { base, db, request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest } = await demoUser(request, 'guest');
  const jam = await draft(request, host, createBody({ audience: 'reservation' }));
  const other = await draft(request, host);
  const detail = '/api/jams/' + jam.id;
  const endpoint = detail + '/page-package';
  const publicUrl = '/event-pages/' + jam.id;
  const { token: agent } = await request(detail + '/editor-token', 200, { method: 'POST', token: host });
  const page = {
    sdkVersion: 1, theme: 'paper', organizer: { name: '创作小组', logo: 'mark' },
    partners: [{ role: 'sponsor', name: 'Action Link' }, { role: 'media', name: '游戏媒体' }],
    assets: { mark: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4ioAAAAASUVORK5CYII=' },
    sections: [
      { type: 'intro' }, { type: 'organizer' }, { type: 'partners' }, { type: 'registration' },
      {
        type: 'custom', html: '<div>自定义海报<img src="mark" alt="海报"><a href="https://invalid.example">入口</a></div>',
        css: '.poster { display: grid }'
      }
    ]
  };
  const save = (status, pkg, revision = 0, token = agent) =>
    request(endpoint, status, { method: 'PUT', token, body: { revision, package: pkg } });

  assert.deepEqual(await request(endpoint, 200, { token: agent }), { revision: 0, hasPage: false });
  await request('/api/jams/' + other.id + '/page-package', 401, { token: agent });
  await save(403, page, 0, guest);
  await save(400, { ...page, sections: page.sections.slice(0, 3) });
  await save(400, { ...page, sections: [...page.sections.slice(0, 3), { type: 'intro' }] });
  await save(400, { ...page, organizer: {} });
  await save(400, { ...page, sections: [{ ...page.sections[0], html: '不能覆盖赛事介绍' }, ...page.sections.slice(1)] });
  await save(400, { ...page, assets: { mark: 'AAAA' } });
  const saved = await save(200, page);
  assert.deepEqual(saved, { revision: 1, hasPage: true });
  await save(409, page);

  const cli = fileURLToPath(new URL('../cli/ogj.mjs', import.meta.url));
  const example = fileURLToPath(new URL('../../examples/activity-page/', import.meta.url));
  const runCli = async (command, ...args) => JSON.parse((await promisify(execFile)(
    process.execPath, [cli, command, jam.id, ...args],
    { env: { ...process.env, OGJ_API_URL: base, OGJ_EDITOR_TOKEN: agent } }
  )).stdout);
  assert.deepEqual(await runCli('page-status'), saved);
  const preview = await runCli('page-preview');
  assert.equal(await fetch(base + publicUrl).then((res) => res.status), 404);
  assert.equal(await fetch(preview.url.replace(jam.id, other.id)).then((res) => res.status), 404);
  const draftPage = await fetch(preview.url);
  assert.equal(draftPage.status, 200);
  assert.equal(draftPage.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(draftPage.headers.get('content-security-policy'), /default-src 'none'/);
  const markup = await draftPage.text();
  for (const text of ['赛事介绍', '主办方', '赞助方', '媒体合作方', '活动报名', '自定义海报', '预览模式']) {
    assert.ok(markup.includes(text), text);
  }
  assert.doesNotMatch(markup, /invalid\.example|data-ogj-signup="participant"/);
  db.prepare('UPDATE jam_page_previews SET expires_at = 0').run();
  assert.equal(await fetch(preview.url).then((res) => res.status), 404);
  const priorRevision = await runCli('page-preview');
  assert.deepEqual(await runCli('page-upload', example, '1'), { revision: 2, hasPage: true });
  assert.equal(await fetch(priorRevision.url).then((res) => res.status), 404);

  await publication(request, jam, host, 'submit');
  await request(endpoint, 401, { token: agent });
  await save(409, page, 2, host);
  const reviewDetail = await request(detail, 200, { token: reviewer });
  assert.equal(reviewDetail.canPreviewPage, true);
  assert.equal(reviewDetail.pageRevision, 2);
  const review = await request(detail + '/page-preview', 200, { method: 'POST', token: reviewer });
  assert.match(await fetch(base + review.url).then((res) => res.text()), /周末造游戏工作室/);
  await publication(request, jam, reviewer, 'approve', 409);
  const published = await request(detail + '/publication', 200, {
    method: 'PUT', token: reviewer, body: { action: 'approve', pageRevision: reviewDetail.pageRevision }
  });
  assert.equal(published.pageUrl, publicUrl);
  const publicRes = await fetch(base + publicUrl);
  assert.equal(publicRes.status, 200);
  const publicMarkup = await publicRes.text();
  assert.match(publicMarkup, /data-ogj-signup="participant"/);
  assert.match(publicMarkup, /data-ogj-signup="audience"/);
  assert.match(publicMarkup, /暂无合作方/);
  await request(detail + '/registration', 200, { method: 'PUT', token: guest });
  const canceled = await publication(request, jam, host, 'cancel', 200, '活动取消');
  assert.equal(canceled.pageUrl, publicUrl);
  assert.doesNotMatch(await fetch(base + publicUrl).then((res) => res.text()), /data-ogj-signup="participant"/);
  await publication(request, jam, reviewer, 'take_down', 200, '内容下架');
  assert.equal(await fetch(base + publicUrl).then((res) => res.status), 404);
  assert.equal(await fetch(base + review.url).then((res) => res.status), 404);
});
