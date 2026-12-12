import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, transaction } from './db.mjs';
import { act, view } from './works.mjs';

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const jam = {
    id: 'j', title: '试赛', startsAt: '2020-01-01T00:00:00.000Z',
    submissionDeadline: '2099-01-01T00:00:00.000Z', stages: []
  };
  for (const id of ['host', 'captain', 'member', 'other']) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(id, id, id);
  }
  db.prepare(`INSERT INTO jams(id, host_id, title, description, venue, starts_at, ends_at)
    VALUES ('j', 'host', '试赛', '内容', '线上', ?, ?)`).run(jam.startsAt, jam.submissionDeadline);
  db.exec(`
    INSERT INTO teams VALUES ('a','j','captain','甲队'), ('b','j','other','乙队');
    INSERT INTO team_members VALUES ('j','a','captain'), ('j','a','member'), ('j','b','other');
  `);
  const context = id => ({ ...jam, isHost: id === 'host', signupState: 'confirmed' });
  const read = id => view(db, context(id), id && { id });
  const run = (id, action, revision, data) => transaction(db, () =>
    act(db, context(id), { id }, { action, revision, teamId: 'a', ...data }));
  const submit = (revision, data) => run('captain', 'submit', revision, {
    title: '游戏', authors: '作者', description: '介绍', url: 'https://example.org/game',
    instructions: '浏览器打开', consent: true, ...data
  });
  return { db, jam, read, run, submit };
}

test('作品按场次、队长及版本隔离，改稿自动重新送审', t => {
  const { jam, read, run, submit } = setup(t);
  for (const id of ['member', 'other']) assert.throws(() => run(id, 'submit', 0), { status: 403 });
  assert.throws(() => submit(0, { teamId: 'b' }), { status: 403 });
  assert.throws(() => submit(0, { url: 'http://example.org' }), { status: 400 });
  assert.throws(() => submit(0, { consent: 'yes' }), { status: 400 });
  const start = jam.startsAt;
  jam.startsAt = jam.submissionDeadline;
  assert.throws(() => submit(0), { status: 409 });
  jam.startsAt = start;
  submit(0);
  assert.equal(read('member').teams[0].canSubmit, false);
  assert.equal(read('other').teams[0].work, null);
  assert.equal(read('host').teams.filter(x => x.work).length, 1);
  assert.equal(read('host').teams.length, 2);
  assert.deepEqual(read().teams, []);
  assert.throws(() => run('captain', 'approve', 1), { status: 403 });
  run('host', 'approve', 1);
  submit(1, { title: '新版' });
  assert.throws(() => run('host', 'publish', 1), { status: 409 });
  assert.throws(() => submit(1), { status: 409 });
  const { history, work } = read('captain').teams[0];
  assert.equal(work.status, 'submitted');
  assert.equal(work.submittedAt, history[0].submittedAt);
  assert.deepEqual(history.map(item => item.title), ['新版', '游戏']);
  jam.id = 'new';
  assert.deepEqual(read('host').teams, []);
  assert.throws(() => submit(2), { status: 404 });
});

test('补交授权限定一队一次，退回和补交记录只供主办方与队员查阅', t => {
  const { db, jam, read, run, submit } = setup(t);
  assert.throws(() => run('host', 'grantLate', 0, { reason: '还早' }), { status: 409 });
  jam.submissionDeadline = new Date().toISOString();
  assert.throws(() => submit(0), { status: 409 });
  assert.throws(() => run('host', 'grantLate', 0), { status: 400 });
  run('host', 'grantLate', 0, { reason: '断网' });
  assert.equal(read('captain').teams[0].canSubmit, true);
  assert.equal(db.prepare('SELECT granted_by FROM work_permissions').get().granted_by, 'host');
  assert.throws(() => run('other', 'submit', 0, { teamId: 'b' }), { status: 409 });
  submit(0);
  assert.throws(() => submit(1), { status: 409 });
  run('host', 'return', 1, { reason: '修复链接' });
  run('host', 'grantLate', 1, { reason: '允许修正' });
  submit(1);
  const { history } = read('host').teams.find(x => x.teamId === 'a');
  assert.equal(history[1].feedback, '修复链接');
  assert.equal(history[1].lateReason, '断网');
  assert.equal(history[0].lateReason, '允许修正');
  assert.deepEqual(read().gallery, []);
});

test('展厅需授权、审核和展示时间，公开后不可再改稿', t => {
  const { jam, read, run, submit } = setup(t);
  jam.stages = [{ kind: 'showcase', startsAt: jam.submissionDeadline }];
  submit(0, { consent: false });
  run('host', 'approve', 1);
  submit(1);
  jam.submissionDeadline = new Date().toISOString();
  run('host', 'approve', 2);
  assert.throws(() => run('host', 'publish', 2), /未到公开/);
  jam.stages = [];
  run('host', 'grantLate', 2, { reason: '修正' });
  submit(2, { consent: false });
  run('host', 'approve', 3);
  assert.throws(() => run('host', 'publish', 3), /同意公开/);
  run('host', 'grantLate', 3, { reason: '重新授权' });
  submit(3);
  assert.throws(() => run('host', 'publish', 4), { status: 409 });
  run('host', 'approve', 4);
  run('host', 'publish', 4);
  assert.throws(() => run('host', 'return', 4), { status: 409 });
  assert.throws(() => run('host', 'grantLate', 4), { status: 409 });
  assert.throws(() => submit(4), { status: 409 });
  assert.equal(read().gallery.length, 1);
  assert.deepEqual(Object.keys(read().gallery[0]).sort(),
    ['authors', 'description', 'id', 'instructions', 'revision', 'title', 'url']);
});
