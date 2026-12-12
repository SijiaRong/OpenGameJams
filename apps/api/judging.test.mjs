import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase, transaction } from './db.mjs';
import { act, view } from './judging.mjs';

const setup = { awards: ['最佳创意'], criteria: ['玩法', '美术'], voting: true };
const assignment = { workId: 'a', judgeId: 'judge' };
const shortlist = { winners: ['a'] };

function fixture(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  for (const id of ['host', 'a', 'b', 'c', 'd', 'member', 'judge', 'player']) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(id, id, '账号' + id);
  }
  for (const id of ['jam', 'other']) {
    db.prepare(`INSERT INTO jams(id, host_id, title, description, venue, starts_at, ends_at)
      VALUES (?, 'host', '活动', '简介', '场地', '2026-01-01', '2026-01-02')`).run(id);
  }
  for (const id of ['a', 'b', 'c', 'd']) {
    const jam = id === 'd' ? 'other' : 'jam';
    db.prepare('INSERT INTO teams VALUES (?, ?, ?, ?)').run(id, jam, id, id);
    db.prepare(`INSERT INTO works VALUES (?, ?, ?, ?, '署名', '说明', 'https://example.org/', '', 1, '', ?, 1)`)
      .run(id, jam, id, id, id === 'c' ? 'approved' : 'published');
  }
  db.exec("INSERT INTO team_members VALUES ('jam', 'a', 'member')");
  const jam = id => ({ id: 'jam', isHost: id === 'host' });
  const read = id => view(db, jam(id), id && { id });
  const run = (id, action, body) => transaction(db, () => act(db, jam(id), { id }, { action, ...body }));
  return { read, run };
}

test('judging limits assignments and ballots to the correct gallery and blocks conflicts', t => {
  const { read, run } = fixture(t);
  assert.equal(read().state, 'off');
  assert.throws(() => run('player', 'configure', setup), { status: 403 });
  assert.throws(() => run('host', 'configure', { ...setup, awards: ['重复', ' 重复'] }), { status: 400 });
  run('host', 'configure', setup);
  assert.throws(() => run('host', 'configure', setup), { status: 409 });
  assert.deepEqual(read().works.map(w => w.id), ['a', 'b']);
  for (const workId of ['c', 'd']) {
    assert.throws(() => run('player', 'vote', { workId }), { status: 404 });
    assert.throws(() => run('host', 'assign', { ...assignment, workId }), { status: 404 });
  }
  for (const judgeId of ['a', 'member']) {
    assert.throws(() => run('host', 'assign', { ...assignment, judgeId }), { status: 403 });
    assert.throws(() => run(judgeId, 'vote', { workId: 'a' }), { status: 403 });
  }
  run('host', 'assign', assignment);
  assert.deepEqual(read('judge').works[0].myScores, []);
  assert.equal(read('judge').works[1].myScores, undefined);
  assert.throws(() => run('host', 'review', shortlist), { status: 409 });
  run('host', 'unassign', assignment);
  assert.throws(() => run('host', 'review', shortlist), { status: 400 });
  run('player', 'vote', { workId: 'a' });
  assert.throws(() => run('player', 'vote', { workId: 'b' }), { status: 409 });
  assert.equal(read('player').works[0].voted, true);
  assert.equal(read().works[0].votes, undefined);
  assert.equal(read('host').works[0].votes, 1);
});

test('scores stay private until host reviews and publishes, then results are immutable', t => {
  const { read, run } = fixture(t);
  run('host', 'configure', { ...setup, voting: false });
  assert.throws(() => run('player', 'vote', { workId: 'b' }), { status: 409 });
  run('host', 'assign', assignment);
  run('host', 'assign', { workId: 'a', judgeId: 'player' });
  for (const scores of [[1], [0, 1], [10, 11], [2.5, 7], ['1', 2]]) {
    assert.throws(() => run('judge', 'score', { workId: 'a', scores }), { status: 400 });
  }
  const score = { workId: 'a', scores: [8, 10] };
  assert.throws(() => run('b', 'score', score), { status: 403 });
  assert.throws(() => run('judge', 'score', { ...score, workId: 'b' }), { status: 403 });
  run('judge', 'score', score);
  run('player', 'score', { workId: 'a', scores: [6, 8] });
  assert.equal(read('host').works[0].average, 8);
  assert.throws(() => run('host', 'unassign', assignment), { status: 409 });
  assert.throws(() => run('judge', 'review', shortlist), { status: 403 });
  run('host', 'review', shortlist);
  assert.throws(() => run('judge', 'score', score), { status: 409 });
  run('host', 'reopen');
  assert.deepEqual(read('host').results, []);
  run('host', 'review', shortlist);
  assert.deepEqual(read().results, []);
  assert.equal(read('judge').works[0].average, undefined);
  assert.equal(read('host').results[0].award, '最佳创意');
  assert.throws(() => run('host', 'publish', { winners: ['b'] }), { status: 409 });
  run('host', 'publish', shortlist);
  assert.equal(read().results[0].workId, 'a');
  assert.equal(read().works[0].average, 8);
  assert.equal(read().works[0].tasks, undefined);
  assert.throws(() => run('host', 'reopen'), { status: 409 });
  assert.throws(() => run('judge', 'score', score), { status: 409 });
});
