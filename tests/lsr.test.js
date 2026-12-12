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
    assert.deepEqual(groups.map((g) => g.label), ['Open window 1', 'Closed window 1', 'Closed window 2'], name);
    assert.deepEqual(groups.map((g) => g.kind), ['open', 'closed', 'closed']);

    const [open, big, tiny] = groups;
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

test('Session History Scrounger HTML: tabs only, history and closed tabs ignored', () => {
  const { groups, via } = LSR.parseFile(fx('scrounger.html'));
  assert.equal(via, 'Session History Scrounger HTML');
  assert.deepEqual(groups.map((g) => [g.label, g.kind, g.tabs.length]), [
    ['Open Window 1', 'open', 3],
    ['Closed Window 1', 'closed', 2]
  ]);
  const t = groups[0].tabs;
  assert.equal(t[0].url, 'https://a.example/one?x=1&y=2', 'entities are decoded');
  assert.equal(t[0].title, 'Page One & Friends');
  assert.equal(t[1].containerId, 1);
  const all = groups.flatMap((g) => g.tabs.map((x) => x.url));
  assert.ok(!all.includes('https://history.example/'), 'back-forward history is not a tab');
  assert.ok(!all.includes('https://recently.closed/'), 'recently closed tabs are not restored');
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
