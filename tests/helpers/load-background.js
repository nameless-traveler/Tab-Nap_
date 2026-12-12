'use strict';
const path = require('node:path');
const { makeFirefox } = require('./fake-firefox.js');

const EXT = path.join(__dirname, '..', '..', 'extension');

/** A fresh fake Firefox with a freshly loaded background script listening on it. */
async function loadBackground(opts) {
  const ff = makeFirefox(opts);
  global.browser = ff.bg;
  global.LSR = require(path.join(EXT, 'lib/lsr.js'));
  const bgPath = path.join(EXT, 'background.js');
  delete require.cache[require.resolve(bgPath)];
  const bg = require(bgPath);
  await bg.ready;
  return { ff, bg };
}

module.exports = { loadBackground };
