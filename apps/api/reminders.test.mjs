import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.mjs';
import { getJam } from './jams.mjs';
import { view, act, dispatch } from './reminders.mjs';

const settings = { appId: 'trial', secret: 'private', template: 'schedule' };
const user = { id: 'u' };
const minute = 60000;
const subscribe = { action: 'subscribe', kind: 'start', accepted: true, templateId: 'schedule' };

function setup(t) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const start = Date.now() + 60 * minute;
  const at = minutes => new Date(start + minutes * minute).toISOString();
  db.exec(`
    INSERT INTO users VALUES ('u','wx:trial:person','参赛者'), ('host','demo:host','主办方');
    INSERT INTO jams(id,host_id,title,description,venue,starts_at,ends_at,stages)
      VALUES ('j','host','周末 Jam','比赛','线上','${at(0)}','${at(120)}','[{"kind":"submit","startsAt":"${at(90)}"}]');
    INSERT INTO registrations(jam_id,user_id,kind,state) VALUES ('j','u','participant','confirmed');
  `);
  const jam = getJam(db, 'j', user);
  const load = () => view(db, jam, user, settings).reminders;
  const run = (body = subscribe) => act(db, jam, user, body, settings);
  return { db, jam, run, load, start, at };
}

test('reminders require a confirmed WeChat participant, correct template and opt-in', t => {
  const { db, jam, run, load } = setup(t);
  assert.equal(view(db, jam, user, null).configured, false);
  assert.throws(() => act(db, jam, user, subscribe, null), { status: 503 });
  assert.throws(() => act(db, jam, { id: 'host' }, subscribe, settings), { status: 403 });
  assert.throws(() => act(db, { ...jam, signupState: 'pending' }, user, subscribe, settings), { status: 403 });
  assert.throws(() => run({ ...subscribe, accepted: false }), { status: 400 });
  assert.throws(() => run({ ...subscribe, templateId: 'wrong' }), { status: 400 });
  run();
  run();
  assert.equal(load()[0].state, 'pending');
  assert.equal(view(db, jam, undefined, settings).reminders[0].state, '');
  run({ action: 'cancel', kind: 'start' });
  assert.equal(load()[0].state, '');
  run();
  db.exec("UPDATE registrations SET state='canceled'");
  assert.equal(load()[0].state, '');
});

test('reminders use current schedule, send once at the inclusive boundary, and expose only sanitized failures', async t => {
  const { db, load, run, start, at } = setup(t);
  run();
  run({ ...subscribe, kind: 'submit' });
  assert.equal(load()[1].due, at(60));
  const messages = [];
  let grants = 0;
  const fetcher = async (url, options) => {
    if (url.pathname === '/cgi-bin/stable_token') {
      grants++;
      return Response.json({ access_token: 'temporary' });
    }
    messages.push(JSON.parse(options.body));
    return Response.json({ errcode: messages.length === 1 ? 0 : 43101, errmsg: 'private' });
  };
  const tick = minutes => dispatch(db, settings, fetcher, () => start + minutes * minute);
  await tick(-31);
  assert.equal(grants, 0);
  await Promise.all([tick(-30), tick(-30)]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].touser, 'person');
  assert.equal(messages[0].data.thing1.value, '周末 Jam 开赛');
  assert.equal(messages[0].page, 'pages/jam/index?id=j');
  assert.equal(load()[0].state, 'sent');
  db.exec("UPDATE jams SET stages='[]'");
  await tick(60);
  assert.equal(messages.length, 1);
  await tick(90);
  await tick(91);
  assert.equal(messages.length, 2);
  assert.equal(load()[1].state, 'failed');
  assert.equal(load()[1].error, '微信错误码 43101');
});

test('reminders recheck cancellation after token fetch and never send after the event', async t => {
  const { db, run, start, load } = setup(t);
  run();
  run({ ...subscribe, kind: 'submit' });
  const paths = [];
  const send = async url => {
    paths.push(url.pathname);
    if (paths.length === 2) db.exec("UPDATE jams SET publication='canceled'");
    return Response.json({ access_token: 'temporary' });
  };
  await dispatch(db, settings, send, () => start);
  assert.equal(load()[0].state, 'expired');
  await dispatch(db, settings, send, () => start + 65 * minute);
  assert.equal(load()[1].state, '');
  assert.deepEqual(paths, ['/cgi-bin/stable_token', '/cgi-bin/stable_token']);
});

test('mini-program posts only on explicit template acceptance', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const source = readFileSync(new URL('../miniprogram/pages/reminders/index.js', import.meta.url), 'utf8');
  const posts = [];
  let page;
  let result = 'reject';
  runInNewContext(source, {
    Page: obj => { page = obj; },
    require: () => ({
      requireLogin: () => true,
      request: async (path, options) => {
        posts.push({ path, options });
        return { reminders: [] };
      }
    }),
    wx: {
      hideShareMenu() {},
      requestSubscribeMessage: options => options.success({ schedule: result })
    }
  });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ id: 'j' });
  page.data.info = { templateId: 'schedule' };
  const tap = { currentTarget: { dataset: { kind: 'start' } } };
  page.subscribe(tap);
  assert.equal(posts.length, 0);
  result = 'accept';
  page.subscribe(tap);
  await Promise.resolve();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/api/jams/j/reminders');
  assert.deepEqual({ ...posts[0].options.data }, subscribe);
});
