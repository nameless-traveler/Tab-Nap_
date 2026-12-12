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
