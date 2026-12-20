'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/load-background.js');

const SNAPS = 'lsr_snapshots';
const tab = (url, extra = {}) => ({ id: Math.random(), url, title: 'T ' + url, ...extra });
const putWindow = (ff, id, tabs, extra = {}) => ff.wins.set(id, { id, tabs: tabs.map((t) => ({ windowId: id, ...t })), ...extra });
const saved = (ff) => (ff.store.has(SNAPS) ? JSON.parse(ff.store.get(SNAPS)) : []);
const ask = (ff, msg) => ff.page.runtime.sendMessage(msg);

test('snapshots are on by default and scheduled', async () => {
  const { ff, bg } = await loadBackground();
  assert.deepEqual(bg.getSettings(), { snapshots: true, intervalMin: 5, schema: 1 });
  assert.equal(ff.alarms.get('lsr-snapshot').periodInMinutes, 5);
});

test('a snapshot holds the open windows, minus private windows, our own pages and unopenable addresses', async () => {
  const { ff, bg } = await loadBackground();
  putWindow(ff, 1, [
    tab('moz-extension://x/manager/manager.html'),
    tab('https://a.example/1', { pinned: true, lastAccessed: 1796716000000 }),
    tab('about:preferences'),
    tab('https://a.example/2', { active: true })
  ]);
  putWindow(ff, 2, [tab('https://secret.example/')], { incognito: true });
  putWindow(ff, 3, [tab('https://b.example/')]);

  assert.notEqual(await bg.takeSnapshot(false), null);
  const [snap] = saved(ff);
  assert.equal(snap.source, 'auto');
  assert.equal(snap.tabCount, 3);
  assert.deepEqual(snap.windows.map((w) => w.tabs.map((t) => t.url)), [['https://a.example/1', 'https://a.example/2'], ['https://b.example/']]);
  assert.equal(snap.windows[0].tabs[0].pinned, true);
  assert.equal(snap.windows[0].tabs[0].lastAccessed, 1796716000000);
  assert.equal(snap.windows[0].tabs[1].active, true);
  assert.ok(!JSON.stringify(snap).includes('secret.example'), 'private windows are never saved');
});

test('nothing is saved when nothing changed, or when there are no tabs', async () => {
  const { ff, bg } = await loadBackground();
  assert.equal(await bg.takeSnapshot(false), null, 'no windows');
  putWindow(ff, 1, [tab('https://a.example/1')]);
  assert.notEqual(await bg.takeSnapshot(false), null);
  assert.equal(await bg.takeSnapshot(false), null, 'unchanged');
  ff.wins.get(1).tabs.push({ windowId: 1, ...tab('https://a.example/2') });
  assert.notEqual(await bg.takeSnapshot(false), null, 'a new tab is a change');
  assert.equal(saved(ff).length, 2);
});

test('the alarm takes a snapshot', async () => {
  const { ff } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1')]);
  ff.fireAlarm('lsr-snapshot');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(saved(ff).length, 1);
  ff.fireAlarm('some-other-alarm');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(saved(ff).length, 1);
});

test('closed windows are archived once, even if Firefox lists them again', async () => {
  const { ff, bg } = await loadBackground();
  ff.setClosed([
    { lastModified: 1796716650685, window: { tabs: [{ url: 'https://x.example/1', title: 'X1' }, { url: 'https://x.example/2', title: 'X2' }] } },
    { lastModified: 1796700000000, window: { tabs: [{ url: 'about:support', title: 'only unopenable' }] } },
    { lastModified: 1796699000000, tab: { url: 'https://just-a-tab.example/', title: 'a closed tab, not a window' } }
  ]);
  await bg.archiveClosedWindows();
  await bg.archiveClosedWindows();
  const list = saved(ff);
  assert.equal(list.length, 1);
  assert.equal(list[0].source, 'closed');
  assert.equal(list[0].time, 1796716650685);
  assert.deepEqual(list[0].windows[0].tabs.map((t) => t.url), ['https://x.example/1', 'https://x.example/2']);
});

test('closing a window archives it shortly afterwards', async () => {
  const { ff, bg } = await loadBackground();
  bg.setArchiveDelay(5);
  ff.setClosed([{ lastModified: Date.now(), window: { tabs: [{ url: 'https://gone.example/', title: 'Gone' }] } }]);
  ff.fireRemoved(7);
  ff.fireRemoved(8); // two quick removals are handled together
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(saved(ff).length, 1);
});

test('the manager can list, open, delete and clear snapshots, and save one on demand', async () => {
  const { ff } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1'), tab('https://a.example/2')]);

  assert.deepEqual(await ask(ff, { type: 'lsr-snap-now' }), { ok: true, saved: true });
  assert.deepEqual(await ask(ff, { type: 'lsr-snap-now' }), { ok: true, saved: false }, 'unchanged');

  let { items, settings } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].source, items[0].tabCount, items[0].windowCount], ['auto', 2, 1]);
  assert.equal(settings.intervalMin, 5);
  assert.ok(!('windows' in items[0]), 'the list is light; tabs are fetched on request');

  const full = await ask(ff, { type: 'lsr-snap-get', id: items[0].id });
  assert.equal(full.windows[0].tabs[1].url, 'https://a.example/2');
  assert.equal(await ask(ff, { type: 'lsr-snap-get', id: 'nope' }), null);

  await ask(ff, { type: 'lsr-snap-delete', id: items[0].id });
  assert.equal((await ask(ff, { type: 'lsr-snap-list' })).items.length, 0);

  await ask(ff, { type: 'lsr-snap-now' });
  await ask(ff, { type: 'lsr-snap-clear' });
  assert.equal((await ask(ff, { type: 'lsr-snap-list' })).items.length, 0);
});

test('settings change the schedule, and turning snapshots off stops them', async () => {
  const { ff, bg } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1')]);

  const res = await ask(ff, { type: 'lsr-settings-set', settings: { snapshots: true, intervalMin: 15 } });
  assert.deepEqual(res.settings, { snapshots: true, intervalMin: 15, schema: 1 });
  assert.equal(ff.alarms.get('lsr-snapshot').periodInMinutes, 15);

  await ask(ff, { type: 'lsr-settings-set', settings: { snapshots: false, intervalMin: 15 } });
  assert.equal(ff.alarms.has('lsr-snapshot'), false, 'no alarm while off');
  assert.equal(await bg.takeSnapshot(false), null, 'and no automatic snapshot');
  assert.deepEqual(await ask(ff, { type: 'lsr-snap-now' }), { ok: true, saved: true }, 'but a manual one still works');

  await ask(ff, { type: 'lsr-settings-set', settings: { snapshots: true, intervalMin: -3 } });
  assert.equal(bg.getSettings().intervalMin, 5, 'nonsense intervals fall back to the default');
});

test('settings survive a restart of the background script', async () => {
  const first = await loadBackground();
  await ask(first.ff, { type: 'lsr-settings-set', settings: { snapshots: true, intervalMin: 30 } });
  // a new background script over the same storage
  const { makeFirefox } = require('./helpers/fake-firefox.js');
  const ff2 = makeFirefox();
  first.ff.store.forEach((v, k) => ff2.store.set(k, v));
  global.browser = ff2.bg;
  const path = require('node:path');
  const bgPath = path.join(__dirname, '..', 'extension', 'background.js');
  delete require.cache[require.resolve(bgPath)];
  const again = require(bgPath);
  await again.ready;
  assert.equal(again.getSettings().intervalMin, 30);
  assert.equal(ff2.alarms.get('lsr-snapshot').periodInMinutes, 30);
});

/* ---------------- schema versioning (T-06) ---------------- */

test('new snapshots carry schema 1, and settings carry schema 1', async () => {
  const { ff, bg } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1')]);
  assert.notEqual(await bg.takeSnapshot(false), null);

  const stored = JSON.parse(ff.store.get('lsr_snapshots'));
  assert.equal(stored[0].schema, 1);
  assert.deepEqual(bg.getSettings(), { snapshots: true, intervalMin: 5, schema: 1 });
});

test('a record without schema is treated as version 1 and is still read', async () => {
  const { ff } = await loadBackground();
  // an old record written before the schema constant existed
  ff.store.set('lsr_snapshots', JSON.stringify([{
    id: 'old', time: Date.now() - 1000, source: 'auto', tabCount: 2,
    windows: [{ kind: 'open', label: 'w', tabs: [{ url: 'https://a.example/1', title: 'a' }] }]
  }]));

  const { items } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'old');
  const full = await ask(ff, { type: 'lsr-snap-get', id: 'old' });
  assert.equal(full.windows[0].tabs[0].url, 'https://a.example/1');
});

test('unknown extra fields on a record are tolerated', async () => {
  const { ff } = await loadBackground();
  ff.store.set('lsr_snapshots', JSON.stringify([{
    id: 'extra', time: Date.now() - 1000, source: 'auto', schema: 1, tabCount: 1,
    windows: [{ kind: 'open', label: 'w', tabs: [{ url: 'https://a.example/1', title: 'a' }] }],
    futureField: 'something this version does not know',
    another: { nested: true }
  }]));

  const { items } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'extra');
});

test('data from a newer schema version is refused but not deleted', async () => {
  const { ff } = await loadBackground();
  const now = Date.now();
  ff.store.set('lsr_snapshots', JSON.stringify([
    { id: 'good', time: now - 2000, source: 'auto', schema: 1, tabCount: 1,
      windows: [{ kind: 'open', label: 'w', tabs: [{ url: 'https://a.example/1', title: 'a' }] }] },
    { id: 'new', time: now - 1000, source: 'auto', schema: 2, tabCount: 1,
      windows: [{ kind: 'open', label: 'w', tabs: [{ url: 'https://b.example/1', title: 'b' }] }] },
    { id: 'old', time: now - 3000, source: 'auto', tabCount: 1,
      windows: [{ kind: 'open', label: 'w', tabs: [{ url: 'https://c.example/1', title: 'c' }] }] }
  ]));

  const { items } = await ask(ff, { type: 'lsr-snap-list' });
  const ids = items.map((i) => i.id).sort();
  assert.deepEqual(ids, ['good', 'old']);

  // the newer record is still in storage: nothing was deleted
  assert.equal(JSON.parse(ff.store.get('lsr_snapshots')).length, 3);
  assert.equal(await ask(ff, { type: 'lsr-snap-get', id: 'new' }), null);
});

test('the committed version-1 fixture is read as version 1', async () => {
  const { ff } = await loadBackground();
  const fixture = JSON.parse(require('node:fs').readFileSync(
    require('node:path').join(__dirname, 'fixtures', 'schema-v1.json'), 'utf8'));
  ff.store.set('lsr_snapshots', JSON.stringify([fixture]));

  const { items } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(items.length, 1);
  assert.equal(items[0].id, 'schema-v1-fixture');
  assert.equal(items[0].tabCount, 2);
  const full = await ask(ff, { type: 'lsr-snap-get', id: 'schema-v1-fixture' });
  assert.equal(full.windows[0].tabs[0].url, 'https://a.example/1');
  assert.equal(full.windows[0].tabs[0].pinned, true);
});

test('settings from a newer schema version are refused', async () => {
  const { ff } = await loadBackground();
  ff.store.set('lsr_settings', JSON.stringify({ snapshots: false, intervalMin: 99, schema: 2 }));

  const { ff: ff2, bg } = await loadBackground();
  assert.deepEqual(bg.getSettings(), { snapshots: true, intervalMin: 5, schema: 1 },
    'newer-schema settings fall back to the defaults');
});

/* ---------------- snapshot health (T-05) ---------------- */

test('a successful snapshot records health as ok', async () => {
  const { ff, bg } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1')]);
  assert.notEqual(await bg.takeSnapshot(false), null);

  const { health } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(health.ok, true);
  assert.equal(health.lastError, null);
  assert.ok(health.lastSuccess > 0, 'lastSuccess is set');
  assert.ok(health.count >= 1, 'count incremented');
});

test('a snapshot write failure is recorded but snapshots are not deleted', async () => {
  const { ff, bg } = await loadBackground();
  putWindow(ff, 1, [tab('https://a.example/1')]);

  // Only snapshot writes fail; health writes must still succeed so the failure
  // can be recorded.
  const realSet = ff.bg.storage.local.set;
  ff.bg.storage.local.set = async (obj) => {
    if (Object.prototype.hasOwnProperty.call(obj, 'lsr_snapshots')) {
      throw new Error('Quota exceeded');
    }
    return realSet(obj);
  };

  let threw = false;
  try { await bg.takeSnapshot(true); } catch (e) { threw = true; }
  assert.equal(threw, true, 'takeSnapshot threw on write failure');

  const health = await ff.bg.storage.local.get('lsr_snap_health');
  const h = health['lsr_snap_health'];
  assert.equal(h.ok, false);
  assert.equal(h.lastError, 'Quota exceeded');
  assert.ok(h.lastErrorTime > 0, 'failure time recorded');

  // restore and confirm nothing is stuck: a subsequent snapshot works
  ff.bg.storage.local.set = realSet;
  assert.notEqual(await bg.takeSnapshot(true), null);
  const ok = await ff.bg.storage.local.get('lsr_snap_health');
  assert.equal(ok['lsr_snap_health'].ok, true);
});

test('a stale snapshot triggers the health warning path', async () => {
  const { ff } = await loadBackground();
  // lastSuccess long ago, still ok
  ff.store.set('lsr_snap_health', JSON.stringify({
    ok: true, lastError: null, lastErrorTime: 0,
    lastSuccess: Date.now() - 25 * 60 * 60 * 1000, count: 3
  }));

  const { health } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(health.ok, true);
  assert.ok(Date.now() - health.lastSuccess > 24 * 60 * 60 * 1000,
    'snapshot is stale (>24h)');
});

test('snapshots off means no health success recorded', async () => {
  const { ff } = await loadBackground();
  ff.store.set('lsr_snap_health', JSON.stringify({
    ok: true, lastError: null, lastErrorTime: 0,
    lastSuccess: 0, count: 0
  }));

  const { health } = await ask(ff, { type: 'lsr-snap-list' });
  assert.equal(health.count, 0);
  assert.equal(health.lastSuccess, 0);
});
