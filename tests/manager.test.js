'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootManager } = require('./helpers/page.js');

const NOW = 1796716000000; // the fixture's "now"; article N was last used 3*N days earlier

test('a dropped session file lists its windows, everything ticked', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  assert.deepEqual(p.windowNames(), ['Open window 1', 'Closed window 1', 'Closed window 2']);
  assert.match(p.$('#summary').textContent, /^66 tabs selected in 3 windows\. 3 tabs will load now; 63 will wait/);
  assert.ok(!p.$('#picker').hidden);
});

test('searching hides windows with no match and selects only matching tabs', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  assert.match(p.$('#summary').textContent, /^Nothing selected/);

  await p.search('articles/1');
  assert.deepEqual(p.windowNames(), ['Closed window 1']);
  assert.equal(p.$('#match-info').textContent, '11 matching tabs in 1 window');
  assert.equal(p.$$('#windows .win:not([hidden]) .trow').length, 11, 'the matching window opens with only matching rows');

  p.$('#match-on').click();
  assert.match(p.$('#summary').textContent, /^11 tabs selected in 1 window\. 1 tab will load now; 10 will wait/);
  const box = p.win('Closed window 1').querySelector('.win-head input');
  assert.equal(box.indeterminate, true, 'partly selected windows show a mixed checkbox');
  assert.match(p.win('Closed window 1').querySelector('.count').textContent, /^11 of 61 tabs selected/);

  await p.search('');
  assert.deepEqual(p.windowNames(), ['Open window 1', 'Closed window 1', 'Closed window 2']);
});

test('filtering by when a tab was last used', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  assert.ok(!p.$('#age-wrap').hidden, 'only offered when the file has last-used times');
  await p.choose('#age', 'week'); // articles 1 and 2: 3 and 6 days old
  assert.equal(p.$('#match-info').textContent, '2 matching tabs in 1 window');
  await p.choose('#age', 'month'); // articles 1 to 10
  assert.equal(p.$('#match-info').textContent, '10 matching tabs in 1 window');
  p.$('#sel-none').click();
  p.$('#match-on').click();
  assert.match(p.$('#summary').textContent, /^10 tabs selected in 1 window/);
  const ages = p.$$('#windows .win:not([hidden]) .age').map((e) => e.textContent);
  assert.equal(ages.length, 10);
  assert.match(ages[0], /3 days ago/);
});

test('unticking a tab moves the loading tab off it', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  await p.search('articles/1');
  p.$('#match-on').click();
  const rows = () => p.$$('#windows .win:not([hidden]) .trow');
  rows()[2].querySelector('button.row').click(); // make the third one load
  assert.equal(rows()[2].querySelector('button.row').getAttribute('aria-pressed'), 'true');
  rows()[2].querySelector('input.tcb').click(); // untick it
  assert.match(p.$('#summary').textContent, /^10 tabs selected/);
  const pressed = rows().filter((r) => r.querySelector('button.row').getAttribute('aria-pressed') === 'true');
  assert.equal(pressed.length, 1);
  assert.notEqual(pressed[0], rows()[2], 'the loading tab is always one that is ticked');
});

test('restore sends only the ticked tabs, in order, with the chosen tab loading', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  await p.search('articles/1');
  p.$('#match-on').click();
  p.$$('#windows .win:not([hidden]) .trow')[2].querySelector('button.row').click();
  p.$('#restore').click();
  await p.wait(300);

  const wins = [...p.ff.wins.values()];
  assert.equal(wins.length, 1);
  const w = wins[0];
  assert.deepEqual(w.tabs.map((t) => t.url), ['1', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19'].map((n) => 'https://example.com/articles/' + n));
  assert.deepEqual(w.tabs.map((t) => !t.discarded), [false, false, true, false, false, false, false, false, false, false, false].map((_, i) => i === 2));
  assert.ok(!p.$('#result').hidden);
  assert.match(p.$('#result-text').textContent, /Opened 11 tabs: 1 loading now and 10 waiting/);
});

test('already-open tabs are skipped by default and reported', async () => {
  const p = bootManager({ now: NOW });
  p.ff.wins.set(1, { id: 1, tabs: [{ id: 900, windowId: 1, url: 'https://example.com/articles/3', discarded: false }] });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  await p.search('articles/1');
  p.$('#match-on').click();
  assert.equal(p.$('#skip-open').checked, true);
  await p.search('articles/3');
  p.$('#match-on').click(); // articles/3, 30..39 now ticked as well
  p.$('#restore').click();
  await p.wait(300);
  const w = [...p.ff.wins.values()].find((x) => x.id !== 1);
  assert.ok(!w.tabs.some((t) => t.url === 'https://example.com/articles/3'), 'the tab that was already open is not opened again');
  assert.match(p.$('#skipped-sum').textContent, /1 tab skipped/);
  assert.match(p.$('#skipped-reasons').textContent, /already open in Firefox/);
});

test('container option appears only for files with container tabs, asks permission, and restores into the container', async () => {
  const opts = { now: NOW, containers: ['firefox-container-1'] };
  const p = bootManager(opts);
  await p.drop('scrounger.html'); // has a container tab too, so the option shows
  assert.ok(!p.$('#containers-wrap').hidden);
  await p.drop('recovery.jsonlz4');
  assert.ok(!p.$('#containers-wrap').hidden);
  assert.equal(p.$('#use-containers').checked, false, 'off until the person turns it on');

  p.$('#use-containers').click();
  await p.wait(30);
  assert.equal(p.$('#use-containers').checked, true);
  assert.equal(JSON.stringify(opts.requested), JSON.stringify([{ permissions: ['cookies'] }]), 'asks only when the box is ticked');

  p.$('#sel-none').click();
  await p.search('articles/7');
  p.$('#match-on').click(); // article 7 is the container tab
  p.$('#restore').click();
  await p.wait(300);
  const w = [...p.ff.wins.values()][0];
  assert.equal(w.tabs.length, 1);
  assert.equal(w.tabs[0].cookieStoreId, 'firefox-container-1');
  assert.match(p.$('#result-text').textContent, /1 tab opened in their original containers/);
});

test('files without container tabs do not show the container option; refusing the permission unticks it', async () => {
  const p = bootManager({ now: NOW, deny: true });
  await p.drop('recovery.jsonlz4');
  p.$('#use-containers').click();
  await p.wait(30);
  assert.equal(p.$('#use-containers').checked, false);
  assert.match(p.$('#status').textContent, /default container/);

  const q = bootManager({ now: NOW });
  const buf = Buffer.from('https://a.example/1\nhttps://a.example/2\n');
  const ev = new q.w.Event('drop', { cancelable: true });
  ev.dataTransfer = { files: [{ name: 'list.txt', arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) }] };
  q.w.dispatchEvent(ev);
  await q.wait(120);
  assert.ok(q.$('#containers-wrap').hidden);
});

test('recently closed tabs are hidden until asked for, then listed unticked and restorable', async () => {
  const p = bootManager({ now: NOW });
  await p.drop('recovery.jsonlz4');
  assert.ok(!p.$('#closed-wrap').hidden);
  assert.equal(p.$('#closed-label').textContent, 'Also list recently closed tabs (1)');
  assert.deepEqual(p.windowNames(), ['Open window 1', 'Closed window 1', 'Closed window 2']);
  assert.match(p.$('#summary').textContent, /^66 tabs selected in 3 windows/, 'closed tabs never count until shown and ticked');

  p.$('#show-closed-tabs').click();
  assert.deepEqual(p.windowNames(), ['Open window 1', 'Recently closed tabs from Open window 1', 'Closed window 1', 'Closed window 2']);
  assert.match(p.$('#summary').textContent, /^66 tabs selected in 3 windows/, 'listed, but not ticked for you');

  p.$('#sel-none').click();
  p.win('Recently closed tabs from Open window 1').querySelector('.win-head input').click();
  assert.match(p.$('#summary').textContent, /^1 tab selected in 1 window/);
  p.$('#restore').click();
  await p.wait(300);
  const w = [...p.ff.wins.values()][0];
  assert.deepEqual(w.tabs.map((t) => t.url), ['https://recently.closed/']);

  p.$('#show-closed-tabs').click(); // hide again: hidden groups are ignored
  assert.match(p.$('#summary').textContent, /^Nothing selected/);
});

test('reading the live session adds Firefox\'s recently closed tabs as one group', async () => {
  const now = NOW;
  const live = {
    recentlyClosed: [
      { lastModified: now - 1000, tab: { url: 'https://closed.example/a', title: 'Closed A' } },
      { lastModified: now - 2000, window: { tabs: [{ url: 'https://gone.example/1', title: 'Gone 1' }, { url: 'https://gone.example/2', title: 'Gone 2' }] } },
      { lastModified: now - 3000, tab: { url: 'https://closed.example/b', title: 'Closed B' } }
    ]
  };
  const p = bootManager({ now, ...live });
  p.ff.wins.set(1, { id: 1, tabs: [{ id: 5, windowId: 1, url: 'https://open.example/', title: 'Open', active: true }] });
  p.$('#read-live').click();
  await p.wait(100);
  p.$('#show-closed-tabs').click();
  assert.deepEqual(p.windowNames(), ['Open window 1', 'Closed window 1', 'Recently closed tabs']);
  assert.match(p.$('#summary').textContent, /^2 tabs selected in 1 window/, 'only the closed window is ticked');
  assert.equal(p.$('#closed-label').textContent, 'Also list recently closed tabs (2)');
});

async function openSnapsPanel(p) {
  const d = p.$('#snaps');
  d.open = true;
  d.dispatchEvent(new p.w.Event('toggle'));
  await p.wait(60);
}

test('snapshots panel: list, save now, open a snapshot, restore from it', async () => {
  const p = bootManager({ now: NOW });
  await p.ready;
  p.ff.wins.set(1, { id: 1, tabs: [
    { id: 1, windowId: 1, url: 'https://snap.example/a', title: 'Snap A' },
    { id: 2, windowId: 1, url: 'https://snap.example/b', title: 'Snap B' }
  ] });
  await p.wait(30);
  assert.match(p.$('#snaps-summary').textContent, /^Saved snapshots \(0\)/);
  assert.ok(!p.$('#snap-empty').hidden);

  p.$('#snap-now').click();
  await p.wait(80);
  assert.equal(p.$('#status').textContent, 'Snapshot saved.');
  assert.match(p.$('#snaps-summary').textContent, /\(1\)/);
  p.$('#snap-now').click();
  await p.wait(80);
  assert.equal(p.$('#status').textContent, 'Nothing has changed since the last snapshot.');

  await openSnapsPanel(p);
  const rows = p.$$('#snap-list .snap');
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /Snapshot.*1 window, 2 tabs/);

  p.ff.wins.delete(1); // the live windows are gone; the snapshot still has them
  rows[0].querySelector('button').click(); // Open
  await p.wait(80);
  assert.deepEqual(p.windowNames(), ['Window 1']);
  assert.match(p.$('#summary').textContent, /^Nothing selected yet/, 'windows of a plain snapshot are not ticked for you');
  p.$('#sel-all').click();
  p.$('#restore').click();
  await p.wait(300);
  const w = [...p.ff.wins.values()][0];
  assert.deepEqual(w.tabs.map((t) => t.url), ['https://snap.example/a', 'https://snap.example/b']);
});

test('archived closed windows open already ticked', async () => {
  const p = bootManager({ now: NOW });
  await p.ready;
  p.ff.setClosed([{ lastModified: NOW - 5000, window: { tabs: [{ url: 'https://gone.example/1', title: 'Gone' }] } }]);
  await p.bg.archiveClosedWindows();
  await openSnapsPanel(p);
  const row = p.$$('#snap-list .snap')[0];
  assert.match(row.textContent, /Closed window.*1 tab/);
  row.querySelector('button').click();
  await p.wait(80);
  assert.deepEqual(p.windowNames(), ['Closed window']);
  assert.match(p.$('#summary').textContent, /^1 tab selected in 1 window/);
  assert.match(p.$('#source-note').textContent, /^Window closed /);
});

test('snapshot settings, delete and delete-all', async () => {
  const p = bootManager({ now: NOW });
  await p.ready;
  p.w.confirm = () => true;
  p.ff.wins.set(1, { id: 1, tabs: [{ id: 1, windowId: 1, url: 'https://snap.example/a', title: 'A' }] });
  await p.bg.takeSnapshot(true);
  p.ff.wins.get(1).tabs.push({ id: 2, windowId: 1, url: 'https://snap.example/b', title: 'B' });
  await p.bg.takeSnapshot(true);
  await openSnapsPanel(p);
  assert.equal(p.$$('#snap-list .snap').length, 2);

  p.$$('#snap-list .snap')[0].querySelectorAll('button')[1].click(); // Delete
  await p.wait(80);
  assert.equal(p.$$('#snap-list .snap').length, 1);

  await p.choose('#snap-interval', '30');
  await p.wait(60);
  assert.equal(p.bg.getSettings().intervalMin, 30);
  p.$('#snap-on').click();
  await p.wait(60);
  assert.equal(p.bg.getSettings().snapshots, false);
  assert.equal(p.$('#snap-interval').disabled, true);

  p.$('#snap-clear').click();
  await p.wait(60);
  assert.equal(p.$$('#snap-list .snap').length, 0);
  assert.ok(!p.$('#snap-empty').hidden);
});

test('when every selected tab is skipped the result says so and shows the reasons', async () => {
  const p = bootManager({ now: NOW });
  const open = Array.from({ length: 40 }, (_, i) => i).filter((i) => i === 3 || (i >= 30 && i <= 39));
  p.ff.wins.set(1, { id: 1, tabs: open.map((i) => ({ id: 100 + i, windowId: 1, url: 'https://example.com/articles/' + i })) });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  await p.search('articles/3');
  p.$('#match-on').click(); // articles 3 and 30 to 39: eleven tabs, all already open
  p.$('#restore').click();
  await p.wait(300);
  assert.equal(p.$('#result-text').textContent, 'No tabs were opened. 11 selected tabs were skipped; the reasons are listed here.');
  assert.equal(p.$('#skipped-box').open, true, 'the reasons are shown without another click');
  assert.match(p.$('#skipped-reasons').textContent, /11 × already open in Firefox/);
  assert.equal([...p.ff.wins.values()].length, 1, 'no window was created');
});

test('a normal result keeps the skipped list collapsed', async () => {
  const p = bootManager({ now: NOW });
  p.ff.wins.set(1, { id: 1, tabs: [{ id: 900, windowId: 1, url: 'https://example.com/articles/3' }] });
  await p.drop('recovery.jsonlz4');
  p.$('#sel-none').click();
  await p.search('articles/3');
  p.$('#match-on').click();
  p.$('#restore').click();
  await p.wait(300);
  assert.match(p.$('#result-text').textContent, /^Opened 10 tabs: 1 loading now and 9 waiting/);
  assert.equal(p.$('#skipped-box').open, false);
  assert.match(p.$('#skipped-sum').textContent, /1 tab skipped/);
});
