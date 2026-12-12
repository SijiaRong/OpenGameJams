import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, transaction } from './db.mjs';
import { saveJam, changePublication, getJam, setRegistration, decideRegistration } from './jams.mjs';
import { act, view } from './signup.mjs';

const host = { id: 'host' };
const reviewer = { id: 'reviewer', isReviewer: true };
const artist = { id: 'artist' };
const dev = { id: 'dev' };

function setup(t, signupMode = 'instant') {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  for (const { id } of [host, reviewer, artist, dev]) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(id, id, id);
  }
  const { id } = saveJam(db, host, {
    title: '报名测试', description: '自定义报名信息', venue: '线上', audience: 'reservation', signupMode,
    startsAt: new Date(Date.now() + 3600000).toISOString(),
    endsAt: new Date(Date.now() + 7200000).toISOString()
  });
  changePublication(db, id, host, { action: 'submit' });
  changePublication(db, id, reviewer, { action: 'approve' });
  return {
    db, id,
    read: user => view(db, getJam(db, id, user), user),
    write: (user, body) => transaction(db, () => act(db, getJam(db, id, user), user, body)),
    join: user => setRegistration(db, id, user, 'participant', true),
    cancel: user => setRegistration(db, id, user, 'participant', false)
  };
}

test('required answers gate participant enrollment and stay private until a successful signup', t => {
  const { db, id, read, write, join, cancel } = setup(t);
  const questions = [{ label: '到场时间', required: true }, { label: '备注', required: false }];
  const config = { action: 'configure', questions, revision: 0 };
  assert.throws(() => write(dev, config), { status: 403 });
  assert.throws(() => write(host, { ...config, questions: [null] }), { status: 400 });
  write(host, config);
  assert.equal(read().hasQuestions, true);
  assert.equal(read(dev).ready, false);
  assert.throws(() => join(dev), { status: 409 });
  setRegistration(db, id, dev, 'audience', true);
  const answer = { action: 'answer', answers: ['下午三点', ''], revision: 1 };
  assert.throws(() => write(dev, { ...answer, answers: [' ', ''] }), { status: 400 });
  write(dev, answer);
  assert.equal(read(dev).ready, true);
  assert.deepEqual(read(host).responses, []);
  write(host, { ...config, revision: 1 });
  assert.throws(() => write(dev, answer), { status: 409 });
  assert.throws(() => join(dev), { status: 409 });
  write(dev, { ...answer, revision: 2 });
  join(dev);
  assert.deepEqual(read(host).responses[0].answers, answer.answers);
  assert.throws(() => write(host, { ...config, revision: 2 }), { status: 409 });
  assert.deepEqual(read(dev).answers, answer.answers);
  for (const user of [undefined, artist, reviewer]) {
    assert.deepEqual(read(user).answers, []);
    assert.deepEqual(read(user).responses, []);
  }
  cancel(dev);
  assert.deepEqual(read(host).responses, []);
  assert.equal(read(dev).ready, false);
});

test('discovery requires confirmation and explicit opt-in, hides teammates and respects withdrawals', t => {
  const { db, id, read, write, join, cancel } = setup(t, 'review');
  const optIn = { action: 'profile', skills: ['原画', '动画'], looking: true };
  const confirm = user => decideRegistration(db, id, host, {
    userId: user.id, kind: 'participant', state: 'confirmed'
  });
  join(artist);
  join(dev);
  assert.throws(() => write(artist, optIn), { status: 403 });
  confirm(artist);
  assert.throws(() => write(artist, { ...optIn, looking: 1 }), { status: 400 });
  write(artist, optIn);
  for (const user of [dev, host, reviewer, undefined]) assert.deepEqual(read(user).profiles, []);
  confirm(dev);
  assert.deepEqual(read(dev).profiles[0].skills, optIn.skills);
  assert.deepEqual(read(artist).profiles, []);
  write(artist, { action: 'profile', looking: false });
  assert.deepEqual(read(dev).profiles, []);
  write(artist, optIn);
  cancel(artist);
  join(artist);
  confirm(artist);
  assert.deepEqual(read(dev).profiles, []);
  write(artist, optIn);
  db.prepare('INSERT INTO teams VALUES (?, ?, ?, ?)').run('t', id, artist.id, '动画组');
  db.prepare('INSERT INTO team_members VALUES (?, ?, ?)').run(id, 't', artist.id);
  assert.deepEqual(read(dev).profiles, []);
  db.prepare('DELETE FROM teams WHERE id = ?').run('t');
  assert.equal(read(dev).profiles.length, 1);
  db.prepare('UPDATE jams SET ends_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  assert.deepEqual(read(dev).profiles, []);
  assert.throws(() => write(artist, optIn), { status: 409 });
  write(artist, { action: 'profile', looking: false });
  assert.equal(read(artist).looking, false);
});
