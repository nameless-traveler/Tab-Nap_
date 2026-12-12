'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const LSR = require('../extension/lib/lsr.js');

const fx = (name) => new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', name)));
const enc = (s) => new TextEncoder().encode(s);

test('decodes a .jsonlz4 written by the reference lz4 encoder', () => {
  const bytes = fx('recovery.jsonlz4');
  assert.ok(LSR.isMozLz4(bytes));
  const text = new TextDecoder().decode(LSR.decompressMozLz4(bytes));
  assert.deepEqual(JSON.parse(text), JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'recovery.json'), 'utf8')));
});

test('lz4 handles overlapping matches (run-length style copies)', () => {
  // literal "a", then a match of length 9 at offset 1 => ten a's
  const block = [0x15, 0x61, 0x01, 0x00];
  const bytes = new Uint8Array([0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0, 10, 0, 0, 0, ...block]);
  assert.equal(new TextDecoder().decode(LSR.decompressMozLz4(bytes)), 'aaaaaaaaaa');
});

test('damaged lz4 data gives a clear error instead of garbage', () => {
  const bytes = fx('recovery.jsonlz4').slice(0, 200);
  assert.throws(() => LSR.parseFile(bytes), /damaged or truncated/);
});

test('Firefox session file: open and closed windows, tab details', () => {
  for (const name of ['recovery.jsonlz4', 'recovery.json']) {
    const { groups } = LSR.parseFile(fx(name));
    assert.deepEqual(groups.map((g) => g.label),
      ['Open window 1', 'Recently closed tabs from Open window 1', 'Closed window 1', 'Closed window 2'], name);
    assert.deepEqual(groups.map((g) => g.kind), ['open', 'closedTabs', 'closed', 'closed']);

    const [open, closedTabs, big, tiny] = groups;
    assert.deepEqual(closedTabs.tabs.map((t) => [t.url, t.title]), [['https://recently.closed/', 'Closed tab title']],
      'the title falls back to the one stored beside the closed tab');
    // 4 tabs: pinned, history tab (index 2 => middle entry), about:support, never-loaded tab
    assert.equal(open.tabs.length, 4);
    assert.equal(open.tabs[0].pinned, true);
    assert.equal(open.tabs[1].url, 'https://a.example/two?x=1&y=2');
    assert.equal(open.tabs[1].title, 'Two & more');
    assert.equal(open.tabs[1].active, true, '`selected` is 1-based');
    assert.equal(open.tabs[3].url, 'https://typed.example/never-loaded');

    assert.equal(big.tabs.length, 61);
    assert.equal(big.note, 'Big closed window');
    assert.equal(big.closedAt, 1796716650685);
    assert.equal(big.tabs[39].active, true);
    assert.equal(big.tabs[6].containerId, 1);
    assert.equal(tiny.tabs.length, 1);
  }
});

test('Session History Scrounger HTML: tabs only, history is ignored, closed tabs are a separate group', () => {
  const { groups, via } = LSR.parseFile(fx('scrounger.html'));
  assert.equal(via, 'Session History Scrounger HTML');
  assert.deepEqual(groups.map((g) => [g.label, g.kind, g.tabs.length]), [
    ['Open Window 1', 'open', 3],
    ['Closed Window 1', 'closed', 2],
    ['Recently closed tabs from Closed Window 1', 'closedTabs', 1]
  ]);
  const t = groups[0].tabs;
  assert.equal(t[0].url, 'https://a.example/one?x=1&y=2', 'entities are decoded');
  assert.equal(t[0].title, 'Page One & Friends');
  assert.equal(t[1].containerId, 1);
  const windows = groups.filter((g) => g.kind !== 'closedTabs').flatMap((g) => g.tabs.map((x) => x.url));
  assert.ok(!windows.includes('https://history.example/'), 'back-forward history is not a tab');
  assert.ok(!windows.includes('https://recently.closed/'), 'recently closed tabs stay out of the windows');
  assert.equal(groups[2].tabs[0].url, 'https://recently.closed/');
});

test('export to JSON and HTML, then read them back', () => {
  const { groups } = LSR.parseFile(fx('recovery.jsonlz4'));
  groups[0].tabs[0].title = 'Nasty </script><b>"title"</b> & more';

  for (const [make, kind] of [[LSR.toJson, 'Lazy Session Restore JSON'], [LSR.toHtml, 'Lazy Session Restore HTML']]) {
    const text = make(groups);
    const back = LSR.parseFile(enc(text));
    assert.equal(back.via, kind);
    assert.equal(back.groups.length, groups.length);
    back.groups.forEach((g, i) => {
      assert.equal(g.label, groups[i].label);
      assert.equal(g.kind, groups[i].kind);
      assert.equal(g.closedAt, groups[i].closedAt);
      assert.deepEqual(g.tabs.map((t) => [t.url, t.title, t.pinned, t.active]),
        groups[i].tabs.map((t) => [t.url, t.title, t.pinned, t.active]));
    });
  }
  const html = LSR.toHtml(groups);
  assert.ok(!html.includes('</script><b>'), 'titles cannot break out of the embedded data block');
});

test('plain list of addresses', () => {
  const { groups } = LSR.parseFile(enc('hello\nhttps://one.example/a\nsee http://two.example/b, ok\n'));
  assert.deepEqual(groups[0].tabs.map((t) => t.url), ['https://one.example/a', 'http://two.example/b,']);
});

test('files with nothing usable are rejected', () => {
  assert.throws(() => LSR.parseFile(enc('just words')), /No windows or tabs/);
  assert.throws(() => LSR.parseFile(enc('{"windows": []}')), /No windows or tabs/);
  assert.throws(() => LSR.parseFile(enc('{ broken json')), /could not be read/);
});

test('which addresses can an extension open', () => {
  assert.deepEqual(LSR.prepareUrl('https://a.example/x?y=1'), { ok: true, url: 'https://a.example/x?y=1' });
  assert.deepEqual(LSR.prepareUrl('about:reader?url=https%3A%2F%2Fr.example%2Fp'), { ok: true, url: 'https://r.example/p' });
  assert.match(LSR.prepareUrl('about:support').reason, /about:/);
  assert.match(LSR.prepareUrl('file:///etc/hosts').reason, /file:/);
  assert.match(LSR.prepareUrl('data:text/html,hi').reason, /data:/);
  assert.match(LSR.prepareUrl('about:newtab').reason, /blank/);
  assert.match(LSR.prepareUrl('example.com').reason, /no scheme/);
  assert.equal(LSR.prepareUrl('').ok, false);
});

test('last-used times are kept and survive an export round trip', () => {
  const { groups } = LSR.parseFile(fx('recovery.jsonlz4'));
  const big = groups.find((g) => g.label === 'Closed window 1');
  assert.equal(big.tabs[0].lastAccessed, 1796716000000 - 3 * 86400000);
  assert.equal(groups[0].tabs[0].lastAccessed, undefined);
  const back = LSR.parseFile(enc(LSR.toJson(groups))).groups.find((g) => g.label === 'Closed window 1');
  assert.equal(back.tabs[0].lastAccessed, big.tabs[0].lastAccessed);
});

test('tabMatches: every word must match, and age filters need a last-used time', () => {
  const NOW = 1000 * 86400000;
  const tab = { url: 'https://docs.example/Guide', title: 'Lazy Loading Guide', lastAccessed: NOW - 2 * 86400000 };
  assert.ok(LSR.tabMatches(tab, '', 'any', NOW));
  assert.ok(LSR.tabMatches(tab, 'lazy GUIDE', 'any', NOW), 'case-insensitive, words in any order');
  assert.ok(LSR.tabMatches(tab, 'docs.example', 'any', NOW), 'addresses are searched too');
  assert.ok(!LSR.tabMatches(tab, 'lazy missing', 'any', NOW), 'all words are required');
  assert.ok(LSR.tabMatches(tab, '', 'week', NOW));
  assert.ok(!LSR.tabMatches(tab, '', 'day', NOW));
  assert.ok(!LSR.tabMatches(tab, '', 'older', NOW));
  assert.ok(LSR.tabMatches({ url: 'u', lastAccessed: NOW - 200 * 86400000 }, '', 'older', NOW));
  assert.ok(!LSR.tabMatches({ url: 'https://no-time.example/' }, '', 'week', NOW), 'unknown age never matches an age filter');
  assert.ok(LSR.tabMatches({ url: 'https://no-time.example/' }, 'no-time', 'any', NOW));
});

test('signature changes when tabs change and ignores titles', () => {
  const a = [{ tabs: [{ url: 'https://a.example/' }, { url: 'https://b.example/' }] }];
  const same = [{ tabs: [{ url: 'https://a.example/', title: 'new title' }, { url: 'https://b.example/' }] }];
  const moved = [{ tabs: [{ url: 'https://b.example/' }, { url: 'https://a.example/' }] }];
  const split = [{ tabs: [{ url: 'https://a.example/' }] }, { tabs: [{ url: 'https://b.example/' }] }];
  assert.equal(LSR.signature(a), LSR.signature(same));
  assert.notEqual(LSR.signature(a), LSR.signature(moved));
  assert.notEqual(LSR.signature(a), LSR.signature(split), 'which window a tab is in matters');
});

test('pruneSnapshots thins automatic snapshots like backups and caps archived windows', () => {
  const H = 3600000;
  const D = 24 * H;
  const NOW = 100 * D + 5 * H; // 05:00 on some day
  const snap = (agoMs, tabCount, source = 'auto') => ({ id: source + agoMs + '-' + tabCount, time: NOW - agoMs, tabCount, source });

  const list = [
    snap(1 * 60000, 10), snap(20 * 60000, 12), snap(50 * 60000, 12),     // last hour: all kept
    snap(70 * 60000, 5), snap(80 * 60000, 40), snap(90 * 60000, 8),      // the same hour: only the fullest
    snap(5 * H + 10 * 60000, 3),                                          // a different hour: kept
    snap(3 * D, 20), snap(3 * D + 2 * H, 9),                              // same day (3 days back): fullest
    snap(20 * D, 99),                                                     // older than two weeks: dropped
    snap(1 * H, 7, 'closed'), snap(70 * D, 7, 'closed')                   // closed windows: 70 days old is dropped
  ];
  const kept = LSR.pruneSnapshots(list, NOW);
  const ids = kept.map((s) => s.id);
  assert.ok(ids.includes(list[0].id) && ids.includes(list[1].id) && ids.includes(list[2].id), 'recent ones all stay');
  const hourOfBig = [list[3], list[4], list[5]];
  assert.deepEqual(hourOfBig.filter((s) => ids.includes(s.id)).map((s) => s.tabCount), [40], 'fullest of that hour');
  assert.ok(ids.includes(list[6].id));
  assert.deepEqual([list[7], list[8]].filter((s) => ids.includes(s.id)).map((s) => s.tabCount), [20]);
  assert.ok(!ids.includes(list[9].id), 'older than 14 days');
  assert.ok(ids.includes(list[10].id) && !ids.includes(list[11].id));
  assert.deepEqual(kept.map((s) => s.time), kept.map((s) => s.time).sort((a, b) => b - a), 'newest first');

  const many = Array.from({ length: 60 }, (_, i) => snap(i * 1000, 3, 'closed'));
  assert.equal(LSR.pruneSnapshots(many, NOW).length, 40, 'archived windows are capped');
});
