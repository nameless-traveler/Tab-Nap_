'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// background.js expects the browser's `browser` global and `LSR` to exist.
global.LSR = require('../extension/lib/lsr.js');

const { makeFirefox } = require('./helpers/fake-firefox.js');

/** Install a fresh fake Firefox as the global `browser`; returns its window map. */
function fakeFirefox(opts) {
  const ff = makeFirefox(opts);
  global.browser = ff.bg;
  return ff;
}

fakeFirefox();
const bg = require('../extension/background.js');

const mkTabs = (n, extra = () => ({})) =>
  Array.from({ length: n }, (_, i) => ({ url: `https://site.example/${i}`, title: `Tab ${i}`, ...extra(i) }));
const urls = (w) => w.tabs.map((t) => t.url);
const liveOf = (w) => w.tabs.filter((t) => !t.discarded);

test('new window: exactly one tab loads, the rest are discarded, order is preserved', async () => {
  for (const liveAt of [0, 3, 9]) {
    fakeFirefox();
    const tabs = mkTabs(10);
    await bg.runRestore([{ label: 'W', loadIndex: liveAt, tabs }], { target: 'window' });
    const [w] = [...global.browser.wins.values()];
    assert.deepEqual(urls(w), tabs.map((t) => t.url), `order with live tab at ${liveAt}`);
    assert.equal(liveOf(w).length, 1);
    assert.equal(liveOf(w)[0].url, tabs[liveAt].url);
    assert.ok(w.tabs.filter((t) => t.discarded).every((t) => t.title.startsWith('Tab ')), 'titles kept for waiting tabs');
    const s = bg.getState();
    assert.deepEqual([s.total, s.done, s.loaded, s.waiting, s.skipped.length], [10, 10, 1, 9, 0]);
  }
});

test('pinned tabs stay pinned', async () => {
  fakeFirefox();
  const tabs = mkTabs(4, (i) => ({ pinned: i < 2 }));
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs }], { target: 'window' });
  const [w] = [...global.browser.wins.values()];
  assert.deepEqual(w.tabs.map((t) => t.pinned), [true, true, false, false]);
});

test('addresses Firefox refuses are skipped and reported; a refused live tab falls back to the next', async () => {
  fakeFirefox();
  const tabs = [
    { url: 'about:support', title: 'Support' },
    { url: 'https://ok.example/1', title: 'One' },
    { url: 'file:///tmp/x.html', title: 'Local' },
    { url: 'https://ok.example/2', title: 'Two' }
  ];
  await bg.runRestore([{ label: 'Mixed', loadIndex: 0, tabs }], { target: 'window' });
  const [w] = [...global.browser.wins.values()];
  assert.deepEqual(urls(w), ['https://ok.example/1', 'https://ok.example/2']);
  assert.equal(liveOf(w).length, 1);
  const s = bg.getState();
  assert.equal(s.skipped.length, 2);
  assert.ok(s.skipped.every((k) => k.group === 'Mixed' && k.reason));
  assert.equal(s.finished, true);
  assert.equal(s.done, s.total);
});

test('the chosen live tab is skipped over if it cannot be opened', async () => {
  fakeFirefox({ refuse: (url) => url.endsWith('/bad') });
  const tabs = [
    { url: 'https://x.example/a', title: 'a' },
    { url: 'https://x.example/bad', title: 'bad' },
    { url: 'https://x.example/c', title: 'c' }
  ];
  await bg.runRestore([{ label: 'W', loadIndex: 1, tabs }], { target: 'window' });
  const [w] = [...global.browser.wins.values()];
  assert.deepEqual(urls(w), ['https://x.example/a', 'https://x.example/c']);
  assert.equal(liveOf(w).length, 1);
  assert.equal(bg.getState().skipped.length, 1);
});

test('current-window mode appends after existing tabs, one live tab', async () => {
  fakeFirefox();
  const host = { id: 1, tabs: [{ id: 999, windowId: 1, url: 'moz-extension://x/manager', discarded: false }] };
  global.browser.wins.set(1, host);
  const tabs = mkTabs(5);
  await bg.runRestore([{ label: 'W', loadIndex: 2, tabs }], { target: 'current', windowId: 1 });
  assert.deepEqual(urls(host), ['moz-extension://x/manager', ...tabs.map((t) => t.url)]);
  assert.deepEqual(host.tabs.map((t) => !t.discarded), [true, false, false, true, false, false]);
});

test('several windows in one run, and random choice without loadIndex', async () => {
  fakeFirefox();
  await bg.runRestore([{ label: 'A', tabs: mkTabs(20) }, { label: 'B', tabs: mkTabs(7) }], { target: 'window', loadMode: 'random' });
  const wins = [...global.browser.wins.values()];
  assert.equal(wins.length, 2);
  assert.deepEqual(wins.map((w) => w.tabs.length), [20, 7]);
  assert.deepEqual(wins.map((w) => liveOf(w).length), [1, 1]);
  assert.equal(bg.getState().windowsDone, 2);
});

test('a loadIndex that points at a skipped tab moves to the next restorable one', () => {
  const group = { loadIndex: 1, tabs: [{ i: 0 }, { i: 2 }, { i: 3 }] };
  assert.equal(bg.chooseLive(group), 1);
  assert.equal(bg.chooseLive({ loadIndex: 9, tabs: [{ i: 0 }, { i: 2 }] }), 0);
  assert.equal(bg.chooseLive({ tabs: [{ i: 0 }, { i: 1, active: true }] }, 'active'), 1);
});

test('skipOpen leaves out tabs that are already open and repeats inside a window', async () => {
  const ff = fakeFirefox();
  ff.wins.set(1, { id: 1, tabs: [
    { id: 900, windowId: 1, url: 'moz-extension://x/manager/manager.html' },
    { id: 901, windowId: 1, url: 'https://site.example/1', discarded: true },
    { id: 902, windowId: 1, url: 'https://site.example/3' }
  ] });
  const tabs = [...mkTabs(5), { url: 'https://site.example/4', title: 'again' }]; // 0..4, then 4 repeated
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs }], { target: 'window', skipOpen: true });
  const w = [...global.browser.wins.values()].find((x) => x.id !== 1);
  assert.deepEqual(urls(w), ['https://site.example/0', 'https://site.example/2', 'https://site.example/4']);
  const s = bg.getState();
  assert.deepEqual(s.skipped.map((k) => k.reason).sort(), ['already open in Firefox', 'already open in Firefox', 'repeated in the same window']);
  assert.equal(s.total, 3);
  assert.equal(s.done, 3);
});

test('without skipOpen everything is opened, duplicates included', async () => {
  const ff = fakeFirefox();
  ff.wins.set(1, { id: 1, tabs: [{ id: 901, windowId: 1, url: 'https://site.example/1' }] });
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs: [...mkTabs(3), { url: 'https://site.example/2', title: 'dup' }] }], { target: 'window' });
  const w = [...global.browser.wins.values()].find((x) => x.id !== 1);
  assert.equal(w.tabs.length, 4);
  assert.equal(bg.getState().skipped.length, 0);
});

test('the loading tab moves on when the chosen one is skipped as already open', async () => {
  const ff = fakeFirefox();
  ff.wins.set(1, { id: 1, tabs: [{ id: 901, windowId: 1, url: 'https://site.example/1' }] });
  await bg.runRestore([{ label: 'W', loadIndex: 1, tabs: mkTabs(4) }], { target: 'window', skipOpen: true });
  const w = [...global.browser.wins.values()].find((x) => x.id !== 1);
  assert.equal(liveOf(w).length, 1);
  assert.equal(liveOf(w)[0].url, 'https://site.example/2');
});

test('container tabs go back into their containers; a missing container falls back to the default', async () => {
  fakeFirefox({ containers: ['firefox-container-1'] });
  const tabs = [
    { url: 'https://c.example/0', title: 'plain' },
    { url: 'https://c.example/1', title: 'in container 1', containerId: 1 },
    { url: 'https://c.example/2', title: 'container 9 is gone', containerId: 9 },
    { url: 'https://c.example/3', title: 'also container 1', containerId: 1 }
  ];
  await bg.runRestore([{ label: 'W', loadIndex: 1, tabs }], { target: 'window', containers: true });
  const [w] = [...global.browser.wins.values()];
  assert.deepEqual(w.tabs.map((t) => t.cookieStoreId), [undefined, 'firefox-container-1', undefined, 'firefox-container-1']);
  const s = bg.getState();
  assert.equal(s.inContainer, 2);
  assert.equal(s.containerFallback, 1);
  assert.equal(s.skipped.length, 0, 'a missing container never costs a tab');
});

test('container ids are ignored unless the option is on', async () => {
  fakeFirefox({ containers: ['firefox-container-1'] });
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs: [{ url: 'https://c.example/1', containerId: 1 }, { url: 'https://c.example/2', containerId: 1 }] }], { target: 'window' });
  const [w] = [...global.browser.wins.values()];
  assert.deepEqual(w.tabs.map((t) => t.cookieStoreId), [undefined, undefined]);
  assert.equal(bg.getState().inContainer, 0);
});

test('when containers are switched off in Firefox everything still opens', async () => {
  const ff = fakeFirefox(); // no containers exist: Firefox refuses every container id
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs: [{ url: 'https://c.example/1', containerId: 1 }, { url: 'https://c.example/2' }] }], { target: 'window', containers: true });
  const [w] = [...ff.wins.values()];
  assert.equal(w.tabs.length, 2);
  assert.equal(bg.getState().containerFallback, 1);
});

test('pinned tabs that are not the loading one are created waiting, then pinned', async () => {
  // Firefox refuses to create a tab that is both pinned and discarded, so the
  // restore has to pin each waiting tab after creating it.
  const ff = fakeFirefox();
  const tabs = mkTabs(6, (i) => ({ pinned: i < 3 }));
  await bg.runRestore([{ label: 'W', loadIndex: 4, tabs }], { target: 'window' });
  const [w] = [...ff.wins.values()];
  assert.deepEqual(w.tabs.map((t) => t.pinned), [true, true, true, false, false, false]);
  assert.deepEqual(w.tabs.map((t) => t.discarded), [true, true, true, true, false, true], 'the pinned ones still wait');
  assert.deepEqual(urls(w), tabs.map((t) => t.url));
  assert.equal(bg.getState().skipped.length, 0, 'none of them is skipped');
});

test('a pinned loading tab in the current window is created pinned', async () => {
  const ff = fakeFirefox();
  ff.wins.set(1, { id: 1, tabs: [{ id: 999, windowId: 1, url: 'moz-extension://x/manager', discarded: false }] });
  const tabs = mkTabs(3, (i) => ({ pinned: i < 2 }));
  await bg.runRestore([{ label: 'W', loadIndex: 0, tabs }], { target: 'current', windowId: 1 });
  const host = ff.wins.get(1);
  assert.deepEqual(host.tabs.slice(1).map((t) => [t.pinned, t.discarded]), [[true, false], [true, true], [false, true]]);
});
