import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase, transaction } from './db.mjs';
import { act, view } from './teams.mjs';

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const startsAt = new Date(Date.now() - 60000).toISOString();
  const submissionDeadline = new Date(Date.now() + 60000).toISOString();
  const jam = { id: 'jam', startsAt, submissionDeadline, isHost: false };
  for (const id of ['host', 'a', 'b', 'c', 'pending', 'viewer']) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(id, id, '昵称' + id);
  }
  for (const id of ['jam', 'other']) {
    db.prepare(`INSERT INTO jams(id, host_id, title, description, venue, starts_at, ends_at)
      VALUES (?, 'host', '活动', '内容', '场地', ?, ?)`).run(id, startsAt, submissionDeadline);
    for (const uid of ['a', 'b', 'c', 'pending', 'viewer']) {
      db.prepare('INSERT INTO registrations(jam_id, user_id, kind, state) VALUES (?, ?, ?, ?)')
        .run(id, uid, uid === 'viewer' ? 'audience' : 'participant', uid === 'pending' ? 'pending' : 'confirmed');
    }
  }
  const read = id => view(db, { ...jam, isHost: id === 'host' }, id && { id });
  const run = (id, action, data = {}) => transaction(db, () => act(db, jam, { id }, { action, ...data }));
  return { db, jam, read, run };
}

test('teams restrict formation to the event window and keep rosters private', t => {
  const { jam, run, read } = setup(t);
  for (const id of ['pending', 'viewer', undefined]) assert.throws(() => read(id), { status: 403 });
  for (const id of ['host', 'pending', 'viewer']) assert.throws(() => run(id, 'create', { name: 'A' }), { status: 403 });
  const { startsAt, submissionDeadline } = jam;
  jam.startsAt = submissionDeadline;
  assert.throws(() => run('a', 'create', { name: 'A' }), { status: 409 });
  jam.startsAt = startsAt;
  run('a', 'create', { name: ' A ' });
  assert.equal(read('a').team.name, 'A');
  assert.equal(read('a').team.members.length, 1);
  assert.equal(read('b').team, null);
  assert.equal(read('b').teams, undefined);
  assert.equal(read('host').teams.length, 1);
  assert.deepEqual(read('host').unassigned, ['昵称b', '昵称c']);
  assert.throws(() => run('b', 'create', { name: 'A' }), { status: 409 });
  assert.throws(() => run('a', 'create', { name: 'B' }), { status: 409 });
  for (const userId of ['pending', 'viewer', 'a']) assert.throws(() => run('a', 'invite', { userId }), { status: 409 });
  jam.submissionDeadline = new Date().toISOString();
  assert.throws(() => run('a', 'dissolve'), { status: 409 });
  assert.equal(read('a').open, false);
});

test('only the invited account can accept, and membership and invitations are event-scoped', t => {
  const { jam, run, read } = setup(t);
  run('a', 'create', { name: 'A' });
  const teamId = read('a').team.id;
  run('a', 'invite', { userId: 'b' });
  run('a', 'invite', { userId: 'b' });
  assert.equal(read('b').invitations.length, 1);
  assert.throws(() => run('c', 'accept', { teamId, userId: 'b' }), { status: 403 });
  jam.id = 'other';
  assert.throws(() => run('b', 'accept', { teamId }), { status: 403 });
  run('b', 'create', { name: 'B' });
  jam.id = 'jam';
  run('b', 'decline', { teamId });
  assert.equal(read('a').team.pending.length, 0);
  run('a', 'invite', { userId: 'b' });
  run('a', 'revoke', { userId: 'b' });
  assert.throws(() => run('b', 'accept', { teamId }), { status: 403 });
  run('a', 'invite', { userId: 'b' });
  run('b', 'accept', { teamId });
  assert.equal(read('b').team.members.length, 2);
  assert.equal(read('b').team.isCaptain, false);
  assert.throws(() => run('b', 'dissolve'), { status: 403 });
  assert.throws(() => run('b', 'invite', { userId: 'c' }), { status: 403 });
  run('b', 'leave');
  run('a', 'invite', { userId: 'c' });
  run('a', 'dissolve');
  assert.equal(read('c').invitations.length, 0);
  assert.equal(read('a').team, null);
});

test('a submitted work freezes team membership including outstanding invitations', t => {
  const { db, run, read } = setup(t);
  run('a', 'create', { name: 'A' });
  const teamId = read('a').team.id;
  run('a', 'invite', { userId: 'b' });
  run('b', 'accept', { teamId });
  run('a', 'invite', { userId: 'c' });
  db.prepare(`INSERT INTO works (id, jam_id, team_id, title, authors, description, url, instructions,
    revision, submitted_at, status, consent) VALUES ('w', 'jam', ?, '标题', '作者', '简介',
    'https://example.test/', '说明', 1, ?, 'submitted', 1)`).run(teamId, new Date().toISOString());
  assert.equal(read('a').team.submitted, true);
  assert.equal(read('c').invitations.length, 0);
  assert.throws(() => run('c', 'accept', { teamId }), { status: 409 });
  assert.throws(() => run('a', 'dissolve'), { status: 409 });
  assert.throws(() => run('b', 'leave'), { status: 409 });
});
