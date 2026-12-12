'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { makeFirefox } = require('./fake-firefox.js');

const EXT = path.join(__dirname, '..', '..', 'extension');
const LSR = require(path.join(EXT, 'lib/lsr.js'));
const FIXTURES = path.join(__dirname, '..', 'fixtures');

/**
 * Loads the real manager page in jsdom, wired to the real background script
 * and a fake Firefox. Returns small helpers for driving it like a user.
 */
function bootManager(opts = {}) {
  const ff = makeFirefox(opts);
  global.browser = ff.bg;
  global.LSR = LSR;
  const bgPath = path.join(EXT, 'background.js');
  delete require.cache[require.resolve(bgPath)];
  const bg = require(bgPath);
  const ready = bg.ready;

  const html = fs.readFileSync(path.join(EXT, 'manager/manager.html'), 'utf8')
    .replace(/<script src="[^"]*"><\/script>/g, '')
    .replace(/<link[^>]*stylesheet[^>]*>/, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.browser = ff.page;
  w.LSR = LSR;
  w.Element.prototype.scrollIntoView = () => {};
  w.matchMedia = () => ({ matches: true });
  if (opts.now) w.Date.now = () => opts.now;
  w.eval(fs.readFileSync(path.join(EXT, 'manager/manager.js'), 'utf8'));

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const page = {
    w, ff, bg, wait, ready,
    $: (s) => w.document.querySelector(s),
    $$: (s) => [...w.document.querySelectorAll(s)],
    /** Drop a fixture file (by name in tests/fixtures) onto the page. */
    async drop(name) {
      const buf = fs.readFileSync(path.join(FIXTURES, name));
      const file = { name, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
      const ev = new w.Event('drop', { cancelable: true });
      ev.dataTransfer = { files: [file] };
      w.dispatchEvent(ev);
      await wait(120);
    },
    async search(text) {
      const q = page.$('#q');
      q.value = text;
      q.dispatchEvent(new w.Event('input', { bubbles: true }));
      await wait(200);
    },
    async choose(selectSel, value) {
      const el = page.$(selectSel);
      el.value = value;
      el.dispatchEvent(new w.Event('change', { bubbles: true }));
      await wait(30);
    },
    windowNames: () => page.$$('#windows .win:not([hidden]) .win-name').map((n) => n.textContent),
    win: (label) => page.$$('#windows .win').find((li) => li.querySelector('.win-name').textContent === label)
  };
  return page;
}

module.exports = { bootManager };
