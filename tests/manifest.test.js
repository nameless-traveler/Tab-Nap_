'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? jsFiles(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
}
const code = jsFiles(EXT).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

// WebExtension namespaces that only exist when their permission is declared.
const GATED = { storage: 'storage', alarms: 'alarms', sessions: 'sessions', tabs: 'tabs' };

test('every gated API the code calls has its permission in the manifest', () => {
  for (const [ns, perm] of Object.entries(GATED)) {
    if (new RegExp('\\bbrowser\\.' + ns + '\\.').test(code)) {
      assert.ok(manifest.permissions.includes(perm), `the code calls browser.${ns} but the manifest does not declare "${perm}"`);
    }
  }
});

test('the manifest does not ask for a gated permission the code never uses', () => {
  for (const [ns, perm] of Object.entries(GATED)) {
    if (manifest.permissions.includes(perm)) {
      assert.ok(new RegExp('\\bbrowser\\.' + ns + '\\.').test(code), `"${perm}" is declared but browser.${ns} is never used`);
    }
  }
});

test('the README documents every permission the manifest declares', () => {
  const all = [...(manifest.permissions || []), ...(manifest.optional_permissions || [])];
  for (const perm of all) assert.ok(readme.includes('`' + perm + '`'), `README does not mention the "${perm}" permission`);
});
