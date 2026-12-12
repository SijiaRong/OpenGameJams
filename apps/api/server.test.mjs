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
import { startSession } from './auth.mjs';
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

const at = (time, minutes) => new Date(Date.parse(time) + minutes * 60000).toISOString();
const stage = (kind, startsAt, extra = {}) => ({ kind, startsAt, ...extra });
const put = (request, path, token, body, status = 200) => request(path, status, { method: 'PUT', token, body });

async function published(request, host, reviewer, body) {
  const jam = await draft(request, host, body);
  await publication(request, jam, host, 'submit');
  return publication(request, jam, reviewer, 'approve');
}

test('stages are validated, sorted and rechecked when event times change', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const base = createBody();
  const { startsAt: S, endsAt: E } = base;
  const bad = (body) => request('/api/jams', 400, { method: 'POST', token: host, body: { ...base, ...body } });
  await bad({ stages: Array.from({ length: 13 }, () => stage('team', S)) });
  await bad({ stages: 'team' });
  await bad({ stages: ['team'] });
  await bad({ stages: [stage('team', S, { extra: 1 })] });
  await bad({ stages: [stage('party', S)] });
  await bad({ stages: [stage('team', 'bad')] });
  for (const kind of ['theme', 'submit', 'showcase']) await bad({ stages: [stage(kind, S), stage(kind, E)] });
  await bad({ stages: [stage('team', at(S, -24 * 60 - 1))] });
  await bad({ stages: [stage('team', at(E, 1))] });
  await bad({ stages: [stage('submit', E), stage('showcase', at(E, -1))] });
  await bad({ stages: [stage('custom', S)] });
  await bad({ stages: [stage('custom', S, { label: '长'.repeat(21) })] });
  await bad({ stages: [stage('team', S, { note: '长'.repeat(201) })] });
  await bad({ theme: '没有揭题阶段' });
  assert.equal((await draft(request, host, { ...base, stages: Array.from({ length: 12 }, () => stage('team', S)) }))
    .stages.length, 12);

  const jam = await draft(request, host, {
    ...base, stages: [
      stage('showcase', E, { label: '会被丢弃' }), stage('custom', S, { label: '茶歇', note: '一楼' }),
      stage('custom', S, { label: '开场' }), stage('checkin', at(S, -24 * 60)), stage('theme', S), stage('submit', E)
    ]
  });
  const expected = [
    { kind: 'checkin', startsAt: at(S, -24 * 60), label: '', note: '' },
    { kind: 'theme', startsAt: S, label: '', note: '' },
    { kind: 'custom', startsAt: S, label: '开场', note: '' },
    { kind: 'custom', startsAt: S, label: '茶歇', note: '一楼' },
    { kind: 'submit', startsAt: E, label: '', note: '' },
    { kind: 'showcase', startsAt: E, label: '', note: '' }
  ];
  assert.deepEqual(jam.stages, expected);
  assert.equal(jam.themeRevealAt, S);
  const detail = '/api/jams/' + jam.id;
  await put(request, detail, host, { ...base, startsAt: at(S, 30), endsAt: at(E, 30) }, 400);
  await put(request, detail, host, { ...base, endsAt: at(E, -10) }, 400);
  const longer = await put(request, detail, host, { ...base, endsAt: at(E, 60) });
  assert.deepEqual(longer.stages, expected);
  assert.equal((await draft(request, host, base)).themeRevealAt, '');
});

test('saves without the new fields keep stages, theme and external signup and send no notice', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const base = createBody();
  const extras = {
    stages: [stage('theme', at(base.startsAt, 30))], theme: '循环',
    externalSignupUrl: 'https://example.test/ggj', externalSignupNote: '在官网选择本站'
  };
  const bad = (body) => request('/api/jams', 400, { method: 'POST', token: host, body: { ...base, ...body } });
  await bad({ externalSignupNote: '只有说明' });
  await bad({ externalSignupUrl: 'http://example.test/ggj' });
  await bad({ externalSignupUrl: 'https://example.test/ggj', externalSignupNote: '长'.repeat(201) });
  await bad({ theme: '长'.repeat(101), stages: extras.stages });

  const keep = (jam) => {
    assert.deepEqual(jam.stages, [{ kind: 'theme', startsAt: extras.stages[0].startsAt, label: '', note: '' }]);
    assert.equal(jam.theme, extras.theme);
    assert.equal(jam.externalSignupUrl, extras.externalSignupUrl);
    assert.equal(jam.externalSignupNote, extras.externalSignupNote);
    assert.equal(jam.scheduleUpdatedAt, '');
    assert.deepEqual(jam.updates, []);
  };
  const jam = await draft(request, host, { ...base, ...extras });
  const detail = '/api/jams/' + jam.id;
  keep(await put(request, detail, host, base));
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');
  keep(await put(request, detail, host, base));
  await put(request, detail, host, { ...base, externalSignupUrl: '' }, 400);
  const cleared = await put(request, detail, host, { ...base, externalSignupUrl: '', externalSignupNote: '' });
  assert.equal(cleared.externalSignupUrl, '');
  assert.equal(cleared.updates[0].body, '活动安排已更新：外部登记');
});

test('theme stays hidden from lists and non-hosts until the reveal stage', async (t) => {
  const { db, request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest } = await demoUser(request, 'guest');
  const volunteer = startSession(db, 'demo:volunteer');
  const theme = '循环与回声';
  const base = createBody({ sponsorBrief: '需要奖品' });
  const revealAt = at(base.startsAt, 30);
  const jam = await draft(request, host, { ...base, theme, stages: [stage('theme', revealAt)] });
  const detail = '/api/jams/' + jam.id;
  assert.equal(jam.theme, theme);
  assert.equal(jam.themeRevealAt, revealAt);
  assert.equal((await request(detail, 200, { token: reviewer })).theme, '');
  await put(request, detail + '/staff', host, { userId: volunteer.user.id, active: true });
  await publication(request, jam, host, 'submit');
  assert.equal((await request(detail, 200, { token: reviewer })).theme, theme);
  const lists = async () => [
    await request('/api/jams', 200), await request('/api/jams?mode=sponsors', 200),
    await request('/api/jams?mode=review', 200, { token: reviewer }),
    ...await Promise.all([host, guest, volunteer.token].map((token) => request('/api/jams?mine=1', 200, { token })))
  ];
  const withoutTheme = (value) => {
    assert.ok(!JSON.stringify(value).includes(theme));
    for (const item of [value].flat()) assert.equal(Object.hasOwn(item, 'theme'), false);
  };
  for (const list of await lists()) withoutTheme(list);
  await publication(request, jam, reviewer, 'approve');

  const signup = await request(detail + '/registration', 200, { method: 'PUT', token: guest });
  assert.equal(signup.theme, '');
  assert.ok(!JSON.stringify(signup).includes(theme));
  for (const token of [undefined, guest, reviewer, volunteer.token]) {
    const seen = await request(detail, 200, { token });
    assert.equal(seen.theme, '');
    assert.equal(seen.themeRevealAt, revealAt);
  }
  assert.equal((await request(detail, 200, { token: volunteer.token })).isStaff, true);
  assert.equal((await request(detail, 200, { token: host })).theme, theme);
  const all = await lists();
  assert.ok(all.every((list) => list.length <= 1) && all[0].length === 1 && all[1].length === 1);
  for (const list of all) withoutTheme(list);
  assert.deepEqual(all.slice(3).map((list) => list[0].isStaff), [false, false, true]);

  const past = at(base.startsAt, -120);
  db.prepare('UPDATE jams SET stages = ? WHERE id = ?').run(JSON.stringify([stage('theme', past, { label: '', note: '' })]), jam.id);
  for (const token of [undefined, guest, reviewer, volunteer.token]) {
    const seen = await request(detail, 200, { token });
    assert.equal(seen.theme, theme);
    assert.equal(seen.themeRevealAt, past);
  }
  for (const list of await lists()) withoutTheme(list);
  await publication(request, jam, reviewer, 'take_down', 200, '内容下架');
  db.prepare('UPDATE jams SET stages = ? WHERE id = ?').run(JSON.stringify([stage('theme', revealAt, { label: '', note: '' })]), jam.id);
  assert.equal((await request(detail, 200, { token: reviewer })).theme, theme);
  await request(detail, 404, { token: volunteer.token });
});

test('revealed theme and started stages are locked on published events', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const base = createBody();
  const S = base.startsAt;
  const stages = [stage('checkin', at(S, -120)), stage('theme', at(S, -90), { note: '大屏公布' }), stage('team', at(S, 30))];
  const body = { ...base, theme: '旧主题', stages };
  const jam = await draft(request, host, body);
  const detail = '/api/jams/' + jam.id;
  assert.equal((await put(request, detail, host, { ...body, theme: '新主题' })).theme, '新主题');
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');

  const current = { ...body, theme: '新主题' };
  await put(request, detail, host, { ...current, theme: '再改主题' }, 409);
  await put(request, detail, host, { ...current, theme: '' }, 409);
  await put(request, detail, host, { ...current, stages: [stages[0], stages[2]] }, 409);
  await put(request, detail, host, { ...current, stages: [stages[0], { ...stages[1], note: '改说明' }, stages[2]] }, 409);
  await put(request, detail, host, { ...current, stages: [{ ...stages[0], startsAt: at(S, -100) }, stages[1], stages[2]] }, 409);
  await put(request, detail, host, { ...current, stages: stages.slice(1) }, 409);
  const changed = await put(request, detail, host, {
    ...current, stages: [stages[0], stages[1], stage('team', at(S, 45)), stage('custom', at(S, 50), { label: '午餐' })]
  });
  assert.deepEqual(changed.stages.map((item) => item.kind), ['checkin', 'theme', 'team', 'custom']);
  assert.equal(changed.updates[0].body, '活动安排已更新：赛程');
  assert.equal((await put(request, detail, host, base)).theme, '新主题');
});

test('published schedule changes record scheduleUpdatedAt and post a notice', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const base = createBody();
  const body = { ...base, theme: '甲', stages: [stage('theme', at(base.startsAt, 30))] };
  const jam = await draft(request, host, body);
  const detail = '/api/jams/' + jam.id;
  const edited = await put(request, detail, host, { ...body, venue: '草稿新场地' });
  assert.equal(edited.scheduleUpdatedAt, '');
  assert.deepEqual(edited.updates, []);
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');
  const current = { ...body, venue: '草稿新场地' };
  const same = await put(request, detail, host, current);
  assert.equal(same.scheduleUpdatedAt, '');
  assert.deepEqual(same.updates, []);
  const themed = await put(request, detail, host, { ...current, theme: '乙' });
  assert.equal(themed.scheduleUpdatedAt, '');
  assert.deepEqual(themed.updates, []);

  const moved = await put(request, detail, host, {
    ...current, theme: '乙', venue: '二层报告厅', stages: [stage('theme', at(base.startsAt, 40))]
  });
  assert.ok(moved.scheduleUpdatedAt);
  assert.equal(moved.scheduleUpdatedAt, moved.editedAt);
  assert.equal(moved.updates[0].body, '活动安排已更新：地点、赛程');
  assert.equal(moved.updates[0].kind, 'notice');
  const later = await put(request, detail, host, {
    ...current, theme: '乙', venue: '二层报告厅', stages: moved.stages, endsAt: at(base.endsAt, 30), schedule: '晚上有分享会',
    externalSignupUrl: 'https://example.test/ggj'
  });
  assert.equal(later.updates[0].body, '活动安排已更新：时间、其他安排、外部登记');
  assert.equal(later.updates.length, 2);
  assert.notEqual(later.scheduleUpdatedAt, moved.scheduleUpdatedAt);
});

test('host manages check-in staff within state, size and identity limits', async (t) => {
  const { db, request } = await start(t, { demo: true });
  const { token: host, user: hostUser } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest, user: guestUser } = await demoUser(request, 'guest');
  const volunteer = startSession(db, 'demo:volunteer');
  const jam = await draft(request, host);
  const detail = '/api/jams/' + jam.id;
  const staff = (token, body, status) => put(request, detail + '/staff', token, body, status);
  await staff(guest, { userId: volunteer.user.id, active: true }, 403);
  await staff(host, { userId: hostUser.id, active: true }, 400);
  await staff(host, { userId: volunteer.user.id }, 400);
  await staff(host, { userId: '', active: true }, 400);
  await staff(host, { userId: 'missing-account', active: true }, 404);
  const expected = [{ userId: volunteer.user.id, nickname: volunteer.user.nickname }];
  assert.deepEqual((await staff(host, { userId: volunteer.user.id, active: true })).staff, expected);
  assert.deepEqual((await staff(host, { userId: volunteer.user.id, active: true })).staff, expected);
  assert.deepEqual((await staff(host, { userId: guestUser.id, active: false })).staff, expected);
  assert.deepEqual((await staff(host, { userId: 'missing-account', active: false })).staff, expected);
  assert.deepEqual(await request('/api/jams?mine=1', 200, { token: volunteer.token }), []);
  await request(detail, 404, { token: volunteer.token });
  await publication(request, jam, host, 'submit');
  await staff(host, { userId: guestUser.id, active: true });
  await publication(request, jam, reviewer, 'approve');
  const mine = await request('/api/jams?mine=1', 200, { token: volunteer.token });
  assert.deepEqual(mine.map((item) => [item.id, item.isStaff, item.isHost]), [[jam.id, true, false]]);
  assert.deepEqual((await request(detail, 200, { token: guest })).staff, []);

  for (let index = 0; index < 18; index++) {
    db.prepare("INSERT INTO users VALUES (?, ?, '志愿者')").run('helper-' + index, 'demo:helper-' + index);
    db.prepare("INSERT INTO jam_staff VALUES (?, ?, 'checkin', '')").run(jam.id, 'helper-' + index);
  }
  db.prepare("INSERT INTO users VALUES ('extra', 'demo:extra', '志愿者')").run();
  await staff(host, { userId: 'extra', active: true }, 409);
  assert.equal((await staff(host, { userId: guestUser.id, active: true })).staff.length, 20);
  assert.equal((await staff(host, { userId: 'helper-0', active: false })).staff.length, 19);
  assert.equal((await staff(host, { userId: 'extra', active: true })).staff.length, 20);

  db.prepare('UPDATE jams SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), jam.id);
  await staff(host, { userId: 'extra', active: false }, 409);
  db.prepare('UPDATE jams SET ends_at = ? WHERE id = ?').run(jam.endsAt, jam.id);
  await publication(request, jam, host, 'cancel', 200, '场地暂停开放');
  await staff(host, { userId: 'extra', active: false }, 409);
});

test('check-in is limited to staff, confirmed registrations and the event window', async (t) => {
  const { db, request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest, user: guestUser } = await demoUser(request, 'guest');
  const { token: sponsor, user: sponsorUser } = await demoUser(request, 'sponsor');
  const volunteer = startSession(db, 'demo:volunteer');
  const outsider = startSession(db, 'demo:outsider');
  const jam = await draft(request, host, createBody({ signupMode: 'review', audience: 'reservation', sponsorBrief: '需要奖品' }));
  const detail = '/api/jams/' + jam.id;
  const checkin = (token, body, status) => put(request, detail + '/checkin', token, body, status);
  const entry = (userId, kind = 'participant', checkedIn = true) => ({ userId, kind, checkedIn });
  await put(request, detail + '/staff', host, { userId: volunteer.user.id, active: true });
  await checkin(host, entry(guestUser.id), 409);
  await publication(request, jam, host, 'submit');
  await publication(request, jam, reviewer, 'approve');
  await request(detail + '/registration', 200, { method: 'PUT', token: guest });
  await request(detail + '/registration', 200, { method: 'PUT', token: sponsor });
  await put(request, detail + '/registration-review', host, { userId: guestUser.id, kind: 'participant', state: 'confirmed' });
  await request(detail + '/audience', 200, { method: 'PUT', token: volunteer.token });
  await put(request, detail + '/sponsorship', sponsor, { organization: '示例团队', contact: 'a@example.test', offer: '奖品' });

  await checkin(outsider.token, entry(guestUser.id), 403);
  await checkin(sponsor, entry(guestUser.id), 403);
  await checkin(volunteer.token, { ...entry(guestUser.id), checkedIn: 'yes' }, 400);
  await checkin(volunteer.token, entry(guestUser.id, 'team'), 400);
  await checkin(volunteer.token, entry(sponsorUser.id), 409);
  await checkin(volunteer.token, entry(guestUser.id, 'audience'), 409);
  const first = await checkin(volunteer.token, entry(guestUser.id));
  assert.equal(first.isStaff, true);
  assert.equal(first.checkedInCount, 1);
  assert.deepEqual(first.registrations, []);
  assert.deepEqual(first.sponsorships, []);
  assert.deepEqual(first.staff, []);
  assert.equal(first.sponsorIntent, null);
  assert.deepEqual(first.checkinRoster.map((item) => Object.keys(item).sort()),
    [['checkedInAt', 'kind', 'nickname', 'userId'], ['checkedInAt', 'kind', 'nickname', 'userId']]);
  assert.deepEqual(first.checkinRoster.map((item) => [item.userId, item.kind]),
    [[volunteer.user.id, 'audience'], [guestUser.id, 'participant']]);
  const time = first.checkinRoster[1].checkedInAt;
  assert.ok(time);
  assert.equal((await checkin(volunteer.token, entry(guestUser.id))).checkinRoster[1].checkedInAt, time);
  const owner = await request(detail, 200, { token: host });
  assert.equal(owner.registrations.find((item) => item.id === guestUser.id).checkedInAt, time);
  assert.equal(owner.registrations.find((item) => item.id === sponsorUser.id).checkedInAt, '');
  const self = await checkin(volunteer.token, entry(volunteer.user.id, 'audience'));
  assert.deepEqual([self.checkedInCount, self.audienceCheckedInCount], [1, 1]);
  const undone = await checkin(volunteer.token, entry(guestUser.id, 'participant', false));
  assert.equal(undone.checkedInCount, 0);
  assert.equal(undone.checkinRoster[1].checkedInAt, '');
  assert.equal((await checkin(host, entry(guestUser.id))).checkedInCount, 1);
  const publicView = await request(detail, 200);
  assert.deepEqual([publicView.checkedInCount, publicView.audienceCheckedInCount], [1, 1]);
  assert.deepEqual(publicView.checkinRoster, []);
  assert.equal(publicView.isStaff, false);

  const stored = (userId) => db.prepare("SELECT checked_in_at FROM registrations WHERE user_id = ? AND kind = 'participant'")
    .get(userId).checked_in_at;
  assert.equal((await request(detail + '/registration', 200, { method: 'DELETE', token: guest })).checkedInCount, 0);
  assert.equal(stored(guestUser.id), '');
  db.prepare("UPDATE registrations SET checked_in_at = ? WHERE user_id = ?").run(time, guestUser.id);
  assert.equal((await request(detail + '/registration', 200, { method: 'PUT', token: guest })).signupState, 'pending');
  assert.equal(stored(guestUser.id), '');
  db.prepare("UPDATE registrations SET checked_in_at = ? WHERE user_id IN (?, ?)").run(time, guestUser.id, sponsorUser.id);
  assert.equal((await request(detail, 200)).checkedInCount, 0);

  const move = (startsAt, endsAt) => db.prepare('UPDATE jams SET starts_at = ?, ends_at = ? WHERE id = ?').run(startsAt, endsAt, jam.id);
  const hour = 3600000;
  move(new Date(Date.now() + 25 * hour).toISOString(), new Date(Date.now() + 26 * hour).toISOString());
  await checkin(volunteer.token, entry(volunteer.user.id, 'audience', false), 409);
  move(new Date(Date.now() - 2 * hour).toISOString(), new Date(Date.now() - hour).toISOString());
  await checkin(volunteer.token, entry(volunteer.user.id, 'audience', false), 409);
  move(jam.startsAt, jam.endsAt);
  await publication(request, jam, host, 'cancel', 200, '场地暂停开放');
  await checkin(volunteer.token, entry(volunteer.user.id, 'audience', false), 409);
  assert.equal((await request(detail, 200, { token: volunteer.token })).checkinRoster.length, 1);
  await publication(request, jam, reviewer, 'take_down', 200, '内容下架');
  await request(detail, 404, { token: volunteer.token });
  await checkin(volunteer.token, entry(volunteer.user.id, 'audience', false), 404);
});

test('host or reviewer hides a single update idempotently', async (t) => {
  const { request } = await start(t, { demo: true });
  const { token: host } = await demoUser(request, 'host');
  const { token: reviewer } = await demoUser(request, 'reviewer');
  const { token: guest } = await demoUser(request, 'guest');
  const jam = await published(request, host, reviewer, createBody());
  const other = await published(request, host, reviewer, createBody());
  const detail = '/api/jams/' + jam.id;
  await request(detail + '/updates', 201, { method: 'POST', token: host, body: { kind: 'notice', body: '第一条' } });
  const posted = await request(detail + '/updates', 201, { method: 'POST', token: host, body: { kind: 'notice', body: '第二条' } });
  const [second, first] = posted.updates;
  const hide = (id, token, status, jamId = jam.id) =>
    request('/api/jams/' + jamId + '/updates/' + id, status, { method: 'DELETE', token });
  await hide(first.id, undefined, 401);
  await hide(first.id, guest, 403);
  await hide('00000000-0000-0000-0000-000000000000', host, 404);
  await hide(first.id, host, 404, other.id);
  assert.deepEqual((await hide(first.id, host, 200)).updates.map((item) => item.id), [second.id]);
  assert.deepEqual((await hide(first.id, host, 200)).updates.map((item) => item.id), [second.id]);
  assert.deepEqual((await hide(second.id, reviewer, 200)).updates, []);
  assert.deepEqual((await request(detail, 200, { token: guest })).updates, []);
});

test('version 3 database upgrades to version 5 without changing existing data', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'open-game-jams-v3-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'v3.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL) STRICT;
    CREATE TABLE sessions (digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX sessions_expiry ON sessions(expires_at);
    CREATE TABLE jams (id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
      description TEXT NOT NULL, venue TEXT NOT NULL, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
      publication TEXT NOT NULL DEFAULT 'published', schedule TEXT NOT NULL DEFAULT '',
      submission_url TEXT NOT NULL DEFAULT '', signup_deadline TEXT NOT NULL DEFAULT '',
      signup_mode TEXT NOT NULL DEFAULT 'instant', capacity INTEGER NOT NULL DEFAULT 0,
      audience TEXT NOT NULL DEFAULT 'none', audience_capacity INTEGER NOT NULL DEFAULT 0,
      sponsor_brief TEXT NOT NULL DEFAULT '', edited_at TEXT NOT NULL DEFAULT '', cover_url TEXT NOT NULL DEFAULT '',
      content_blocks TEXT NOT NULL DEFAULT '[]', content_revision INTEGER NOT NULL DEFAULT 0) STRICT;
    CREATE TABLE updates (id TEXT PRIMARY KEY, jam_id TEXT NOT NULL REFERENCES jams(id),
      kind TEXT NOT NULL CHECK (kind IN ('notice', 'recap')), body TEXT NOT NULL, image_url TEXT NOT NULL,
      work_url TEXT NOT NULL, published_at TEXT NOT NULL) STRICT;
    CREATE INDEX updates_jam ON updates(jam_id, published_at);
    CREATE TABLE registrations (jam_id TEXT NOT NULL REFERENCES jams(id), user_id TEXT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('participant', 'audience')),
      state TEXT NOT NULL CHECK (state IN ('pending', 'confirmed', 'declined', 'canceled')),
      PRIMARY KEY (jam_id, user_id, kind)) STRICT;
    CREATE INDEX registrations_user ON registrations(user_id);
    CREATE INDEX registrations_count ON registrations(jam_id, kind, state);
    CREATE TABLE reviews (jam_id TEXT NOT NULL REFERENCES jams(id), reviewer_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
    CREATE INDEX reviews_jam ON reviews(jam_id);
    CREATE TABLE sponsorships (jam_id TEXT NOT NULL REFERENCES jams(id), user_id TEXT NOT NULL REFERENCES users(id),
      organization TEXT NOT NULL, contact TEXT NOT NULL, offer TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'declined', 'withdrawn', 'delivered')),
      PRIMARY KEY (jam_id, user_id)) STRICT;
    CREATE INDEX sponsorships_user ON sponsorships(user_id);
    CREATE TABLE jam_editor_tokens (jam_id TEXT PRIMARY KEY REFERENCES jams(id), digest TEXT NOT NULL,
      expires_at INTEGER NOT NULL) STRICT;
    CREATE TABLE jam_page_packages (jam_id TEXT PRIMARY KEY REFERENCES jams(id), revision INTEGER NOT NULL,
      package TEXT) STRICT;
    CREATE TABLE jam_page_previews (digest TEXT PRIMARY KEY, jam_id TEXT NOT NULL REFERENCES jam_page_packages(jam_id),
      revision INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
    CREATE INDEX jam_page_preview_expiry ON jam_page_previews(expires_at);
    CREATE INDEX jam_page_preview_jam ON jam_page_previews(jam_id);
    PRAGMA user_version = 3;
    INSERT INTO users VALUES ('host', 'demo:host', '发起人'), ('guest', 'demo:guest', '参赛者');
    INSERT INTO jams VALUES ('jam', 'host', '旧活动', '介绍', '场地', '2026-05-01T00:00:00.000Z',
      '2026-05-02T00:00:00.000Z', 'published', '签到 · 09:00', 'https://example.test/submit', '', 'review', 30,
      'reservation', 20, '需要奖品', '2026-04-01T00:00:00.000Z', 'https://example.test/cover.png',
      '[{"type":"text","text":"正文"}]', 3),
      ('draft', 'host', '草稿', '介绍', '场地', '2026-06-01T00:00:00.000Z', '2026-06-02T00:00:00.000Z',
      'draft', '', '', '', 'instant', 0, 'none', 0, '', '2026-04-02T00:00:00.000Z', '', '[]', 0);
    INSERT INTO registrations VALUES ('jam', 'guest', 'participant', 'confirmed'), ('jam', 'guest', 'audience', 'canceled');
    INSERT INTO updates VALUES ('update', 'jam', 'recap', '回顾', 'https://example.test/a.png',
      'https://example.test/works', '2026-05-03T00:00:00.000Z');
    INSERT INTO reviews VALUES ('jam', 'host', 'submit', '', '2026-04-01T00:00:00.000Z');
    INSERT INTO sponsorships VALUES ('jam', 'guest', '团队', 'a@example.test', '奖品', 'delivered');
    INSERT INTO jam_editor_tokens VALUES ('draft', 'digest', 4102444800000);
    INSERT INTO jam_page_packages VALUES ('jam', 2, '{"sdkVersion":1}');
    INSERT INTO jam_page_previews VALUES ('preview', 'jam', 2, 4102444800000);
  `);
  const tables = old.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
  const snapshot = (db) => Object.fromEntries(tables.map((name) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()
    .map((row) => ({ ...row }))]));
  const before = snapshot(old);
  old.close();
  const fresh = openDatabase(':memory:');
  t.after(() => fresh.close());
  const shape = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL ORDER BY name")
    .all().map(({ name }) => [name, db.prepare(`PRAGMA table_xinfo(${name})`).all().map((column) => ({ ...column }))]);
  for (let opening = 0; opening < 2; opening++) {
    const db = openDatabase(path);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 5);
    const after = snapshot(db);
    for (const name of tables) {
      assert.deepEqual(after[name].map((row) => Object.fromEntries(Object.keys(before[name][0] || {})
        .map((key) => [key, row[key]]))), before[name], name);
    }
    assert.deepEqual(after.jams.map(({ stages, theme, schedule_updated_at: updated, external_signup_url: url,
      external_signup_note: note }) => [stages, theme, updated, url, note]), [['[]', '', '', '', ''], ['[]', '', '', '', '']]);
    assert.deepEqual(after.registrations.map((row) => row.checked_in_at), ['', '']);
    assert.equal(after.updates[0].hidden_at, '');
    assert.deepEqual(db.prepare('SELECT * FROM jam_staff').all(), []);
    assert.deepEqual(shape(db), shape(fresh));
    db.close();
  }
});

test('organizer rehearsal: registration through team submissions, public gallery, judging and rerun', async t => {
  const epoch = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: epoch });
  const at = minutes => new Date(epoch + minutes * 60000).toISOString();
  const advance = minutes => t.mock.timers.setTime(Date.parse(at(minutes)));
  const { request, db } = await start(t, { demo: true });
  const [host, reviewer, captain, mate, solo, judge, voter] = await Promise.all(
    ['host', 'reviewer', 'guest', 'teammate', 'solo', 'judge', 'sponsor'].map(role => demoUser(request, role)));
  const event = createBody({
    theme: '雨后', submissionUrl: 'https://example.org/external', startsAt: at(60), endsAt: at(240),
    stages: [{ kind: 'theme', startsAt: at(60) }, { kind: 'submit', startsAt: at(180) },
      { kind: 'showcase', startsAt: at(190) }]
  });
  async function publish(data) {
    const jam = await draft(request, host.token, data);
    await publication(request, jam, host.token, 'submit');
    await publication(request, jam, reviewer.token, 'approve');
    return '/api/jams/' + jam.id;
  }
  const path = await publish(event);
  const call = (feature, actor, body, status = 200, method = body ? 'POST' : 'GET') =>
    request(path + '/' + feature, status, { token: actor?.token, method, body });
  const register = (actor, status) => call('registration', actor, undefined, status, 'PUT');
  assert.equal((await request(path, 200)).theme, '');
  assert.equal((await request(path, 200)).submissionUrl, '');
  assert.equal((await request(path, 200, { token: host.token })).submissionUrl, event.submissionUrl);
  await call('signup', host, { action: 'configure', revision: 0, questions: [{ label: '参赛方式', required: true }] });
  await register(captain, 409);
  for (const actor of [captain, mate, solo, voter]) {
    await call('signup', actor, { action: 'answer', revision: 1, answers: ['现场'] });
    await register(actor, 200);
  }
  await call('signup', mate, { action: 'profile', looking: true, skills: ['音乐'] });
  assert.equal((await call('signup', captain)).profiles[0].userId, mate.user.id);
  await call('staff', host, { userId: judge.user.id, active: true }, 200, 'PUT');
  await call('operations', captain, { action: 'issue', kind: 'participant' });
  const { code } = db.prepare('SELECT code FROM checkin_tickets').get();
  await call('operations', judge, { action: 'scan', code });
  assert.equal((await call('operations', host)).stats.participantCheckins, 1);
  advance(60);
  assert.equal((await request(path, 200)).submissionUrl, event.submissionUrl);
  assert.equal((await request(path, 200)).theme, event.theme);
  const create = async (actor, name) => (await call('teams', actor, { action: 'create', name })).team.id;
  const teamId = await create(captain, '小雨');
  await call('teams', captain, { action: 'invite', userId: mate.user.id });
  await call('teams', mate, { action: 'accept', teamId });
  const soloId = await create(solo, '个人');
  await create(voter, '未交组');
  const entry = {
    action: 'submit', teamId, revision: 0, title: '雨声', authors: '小雨', instructions: '浏览器打开',
    description: '音乐游戏', url: 'https://example.org/play', consent: true
  };
  await call('works', mate, entry, 403);
  await call('works', captain, entry);
  await call('works', captain, { ...entry, revision: 1, title: '雨声 2' });
  await call('works', solo, { ...entry, teamId: soloId, title: '落雨' });
  const inbox = await call('works', host);
  assert.equal(inbox.teams.length, 3);
  assert.equal(inbox.teams.filter(row => !row.work).length, 1);
  assert.equal(inbox.teams.find(row => row.teamId === teamId).history.length, 2);
  advance(180);
  assert.equal((await request(path, 200)).submissionUrl, '');
  assert.equal((await request('/api/jams', 200))[0].submissionUrl, undefined);
  await call('works', captain, { ...entry, revision: 2 }, 409);
  await call('works', host, { action: 'grantLate', teamId, revision: 2, reason: '现场断网' });
  await call('works', captain, { ...entry, revision: 2, title: '雨声 3' });
  await call('works', host, { action: 'approve', teamId, revision: 3 });
  await call('works', host, { action: 'return', teamId: soloId, revision: 1, reason: '请补充操作说明' });
  assert.deepEqual((await call('works')).gallery, []);
  await call('works', host, { action: 'publish', teamId, revision: 3 }, 409);
  advance(190);
  await call('works', host, { action: 'publish', teamId, revision: 3 });
  const gallery = await call('works');
  assert.equal(gallery.gallery.length, 1);
  assert.deepEqual(gallery.teams, []);
  const workId = gallery.gallery[0].id;
  await call('operations', host, { action: 'schedule', workIds: [workId], startsAt: at(200), minutes: 5 });
  assert.equal((await call('operations')).program[0].title, '雨声 3');
  assert.equal((await call('judging')).state, 'off');
  await call('judging', host, { action: 'configure', awards: ['最佳游戏'], criteria: ['创意', '音效'], voting: true });
  await call('judging', host, { action: 'assign', workId, judgeId: judge.user.id });
  const mine = await request('/api/jams?mine=1', 200, { token: judge.token });
  assert.ok(mine.some(row => row.isJudge && path.endsWith(row.id)));
  await call('judging', judge, { action: 'score', workId, scores: [9, 8] });
  await call('judging', mate, { action: 'vote', workId }, 403);
  await call('judging', voter, { action: 'vote', workId });
  await call('judging', host, { action: 'review', winners: [workId] });
  assert.deepEqual((await call('judging')).results, []);
  await call('judging', host, { action: 'publish', winners: [workId] });
  assert.equal((await call('judging')).results[0].title, '雨声 3');
  advance(240);
  await call('updates', host, { kind: 'recap', body: '感谢参与' }, 201);
  assert.equal((await call('works')).gallery.length, 1);
  const rerun = await publish(createBody({ title: event.title }));
  assert.deepEqual((await request(rerun + '/works', 200, { token: host.token })).teams, []);
  assert.equal((await request(rerun + '/judging', 200)).state, 'off');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
