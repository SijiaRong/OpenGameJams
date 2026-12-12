import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { openDatabase } from './db.mjs';
import { getJam } from './jams.mjs';
import { modules } from './lifecycle.mjs';

const root = new URL('../miniprogram/', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');

function load(name, request, wx = {}) {
  let page;
  const path = 'pages/' + name + '/index';
  function local(key) {
    const module = { exports: {} };
    const file = new URL(key + '.js', new URL(path + '.js', root));
    runInNewContext(readFileSync(file, 'utf8'), { module }, { filename: file.pathname });
    return module.exports;
  }
  runInNewContext(read(path + '.js'), {
    Page: definition => { page = definition; },
    wx: { hideShareMenu() {}, showShareMenu() {}, ...wx },
    clearTimeout, setTimeout,
    require: key => key === '../../lib/api' ? { request, requireLogin: () => true } : local(key)
  }, { filename: path + '.js' });
  page.setData = changes => {
    for (const [key, value] of Object.entries(changes)) {
      const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
      const field = parts.pop();
      const target = parts.reduce((obj, part) => obj[part], page.data);
      target[field] = value;
    }
  };
  return page;
}

test('all lifecycle pages are reachable and template actions resolve to page methods', () => {
  const { pages } = JSON.parse(read('app.json'));
  const detail = read('pages/jam/index.wxml');
  const navigations = [];
  const jam = load('jam', null, { navigateTo: ({ url }) => navigations.push(url) });
  jam.onLoad({ id: 'test' });
  for (const name of ['jam', ...modules.keys()]) {
    const path = 'pages/' + name + '/index';
    assert.ok(pages.includes(path));
    JSON.parse(read(path + '.json'));
    const page = load(name);
    for (const [, handler] of read(path + '.wxml').matchAll(/(?:bind|catch):?\w+="(\w+)"/g)) {
      assert.equal(typeof page[handler], 'function', path + ' ' + handler);
    }
    if (name !== 'jam') {
      assert.ok(detail.includes('data-page="' + name + '"'));
      jam.openFeature({ currentTarget: { dataset: { page: name } } });
      assert.equal(navigations.pop(), '/' + path + '?id=test');
    }
  }
});

test('mini-program controllers consume migrated host and participant views', async t => {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  db.exec(`
    INSERT INTO users VALUES ('h','host','主办方'),('p','player','选手');
    INSERT INTO jams(id,host_id,title,description,venue,starts_at,ends_at,publication)
      VALUES ('demo','h','测试','演示','线上','2020-01-01T00:00:00.000Z','2099-01-01T00:00:00.000Z','published');
    INSERT INTO registrations(jam_id,user_id,kind,state) VALUES ('demo','p','participant','confirmed');
  `);
  for (const user of [{id: 'h'}, {id: 'p'}]) {
    const jam = getJam(db, 'demo', user);
    for (const [name, feature] of modules) {
      let calls = 0;
      const page = load(name, async path => {
        assert.equal(path, '/api/jams/demo/' + name);
        calls++;
        return feature.view(db, jam, user);
      });
      page.onLoad({ id: jam.id });
      page.onShow?.();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(page.data.error, '', name + ': ' + page.data.error);
      assert.equal(page.data.busy, false, name);
      assert.equal(calls, 1, name);
      page.onUnload?.();
    }
  }
});
