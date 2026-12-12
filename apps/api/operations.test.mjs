import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase, transaction } from './db.mjs';
import { getJam, checkIn } from './jams.mjs';
import { act, view } from './operations.mjs';

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const start = new Date(Date.now() - 60000).toISOString();
  const end = new Date(Date.now() + 3600000).toISOString();
  for (const uid of ['host', 'staff', 'a', 'b', 'c', 'd']) {
    db.prepare('INSERT INTO users VALUES (?,?,?)').run(uid, uid, uid);
  }
  for (const jam of ['jam', 'other']) {
    db.prepare(`INSERT INTO jams(id,host_id,title,description,venue,starts_at,ends_at,publication)
      VALUES (?, 'host', 'Jam', '周末', '线上', ?, ?, 'published')`).run(jam, start, end);
    db.prepare("INSERT INTO jam_staff VALUES (?, 'staff', 'checkin', ?)").run(jam, start);
    for (const uid of ['a', 'b', 'c', 'd']) {
      db.prepare("INSERT INTO registrations(jam_id,user_id,kind,state) VALUES (?,?,'participant','confirmed')")
        .run(jam, uid);
      db.prepare('INSERT INTO teams VALUES (?,?,?,?)').run(jam + uid, jam, uid, uid);
      if (uid === 'd') continue;
      db.prepare(`INSERT INTO works(id,jam_id,team_id,title,authors,description,url,instructions,revision,submitted_at,status,consent)
        VALUES (?,?,?,?,?,'简介','https://example.org','开始',1,?,?,1)`)
        .run(jam + uid, jam, jam + uid, uid, uid, start, uid === 'c' ? 'submitted' : 'published');
    }
    db.prepare("INSERT INTO registrations(jam_id,user_id,kind,state) VALUES (?,'a','audience','confirmed')").run(jam);
  }
  const read = (id, jam = 'jam') => view(db, getJam(db, jam, id && { id }), id && { id });
  const run = (id, action, data, jam = 'jam') => transaction(db, () => {
    act(db, getJam(db, jam, { id }), { id }, { action, ...data });
    return read(id, jam);
  });
  return { db, read, run, end };
}

test('QR passes are private, single-use, event-scoped and role-specific', t => {
  const { db, read, run } = setup(t);
  assert.throws(() => run('b', 'issue', { kind: 'audience' }), { status: 403 });
  const data = run('a', 'issue', { kind: 'participant' });
  assert.match(data.tickets.find(ticket => ticket.image).image, /^data:image\/gif;base64,/);
  assert.deepEqual(read().tickets, []);
  assert.deepEqual(read('staff').tickets, []);
  assert.equal(read('staff').stats, undefined);
  const { code } = db.prepare('SELECT code FROM checkin_tickets').get();
  assert.throws(() => run('b', 'scan', { code }), { status: 403 });
  assert.throws(() => run('staff', 'scan', { code }, 'other'), { status: 409 });
  run('staff', 'scan', { code });
  assert.throws(() => run('host', 'scan', { code }), { status: 409 });
  assert.throws(() => run('a', 'issue', { kind: 'participant' }), { status: 409 });
  assert.deepEqual(read('host').stats, {
    participants: 4, participantCheckins: 1, audience: 1, audienceCheckins: 0,
    teams: 4, submitted: 3, published: 2
  });
  run('a', 'issue', { kind: 'audience' });
  const pass = db.prepare('SELECT code FROM checkin_tickets').get();
  assert.equal(run('host', 'scan', pass).stats.audienceCheckins, 1);
});

test('expiry, manual check-in, withdrawal and renewal invalidate previous QR codes', t => {
  const { db, run } = setup(t);
  function issue() {
    run('a', 'issue', { kind: 'participant' });
    return db.prepare('SELECT code FROM checkin_tickets').get();
  }
  const first = issue();
  const second = issue();
  assert.throws(() => run('host', 'scan', first), { status: 409 });
  db.exec("UPDATE checkin_tickets SET expires_at = '2000-01-01T00:00:00.000Z'");
  assert.throws(() => run('host', 'scan', second), { status: 409 });
  const third = issue();
  for (const checkedIn of [true, false]) {
    checkIn(db, 'jam', { id: 'host' }, { userId: 'a', kind: 'participant', checkedIn });
  }
  assert.throws(() => run('host', 'scan', third), { status: 409 });
  const fourth = issue();
  db.exec("UPDATE registrations SET state = 'canceled' WHERE user_id = 'a'");
  assert.throws(() => run('host', 'scan', fourth), { status: 409 });
  const fifth = run('b', 'issue', { kind: 'participant' });
  assert.ok(fifth.tickets[0].image);
  const pass = db.prepare('SELECT code FROM checkin_tickets').get();
  db.exec("UPDATE jams SET ends_at = '2000-01-01T00:00:00.000Z'");
  assert.throws(() => run('staff', 'scan', pass), { status: 409 });
  assert.throws(() => run('b', 'issue', { kind: 'participant' }), { status: 409 });
});

test('only host can publish, reorder or retract a schedule of public works', t => {
  const { run, read, end } = setup(t);
  const plan = { workIds: ['jamb', 'jama'], startsAt: end, minutes: 5 };
  assert.throws(() => run('staff', 'schedule', plan), { status: 403 });
  run('host', 'schedule', plan);
  for (const workIds of [['jama', 'jamc'], ['othera'], ['jama', 'jama']]) {
    assert.throws(() => run('host', 'schedule', { ...plan, workIds }), /只能/);
  }
  assert.throws(() => run('host', 'schedule', { ...plan, minutes: 0 }), { status: 400 });
  const data = read();
  assert.equal(data.available, undefined);
  assert.equal(data.stats, undefined);
  assert.deepEqual(data.program.map(slot => slot.id), plan.workIds);
  assert.equal(data.program[1].startsAt, new Date(Date.parse(end) + 300000).toISOString());
  assert.deepEqual(read(undefined, 'other').program, []);
  run('host', 'schedule', { ...plan, workIds: ['jama', 'jamb'] });
  assert.equal(read().program[0].id, 'jama');
  run('host', 'schedule', { workIds: [] });
  assert.deepEqual(read().program, []);
});
