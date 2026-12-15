'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Like Firefox, only hand an extension the APIs its manifest asks for. A missing
// permission then shows up as `browser.alarms is undefined`, as it does for real.
const MANIFEST = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'extension', 'manifest.json'), 'utf8'));
const API_PERMISSION = { storage: 'storage', alarms: 'alarms', sessions: 'sessions' };
function withManifestPermissions(api) {
  Object.keys(API_PERMISSION).forEach((ns) => {
    if (!(MANIFEST.permissions || []).includes(API_PERMISSION[ns])) delete api[ns];
  });
  return api;
}

/**
 * A small stand-in for Firefox's WebExtension API, shared by the tests.
 *
 * It returns two `browser` objects over the same windows and tabs:
 *   bg   - what the background page sees
 *   page - what the manager page sees
 * Their `runtime.sendMessage` calls reach the other side's listeners, like a
 * real extension. Some addresses are refused, like Firefox does for about: ...
 */
function makeFirefox(opts = {}) {
  const refuse = opts.refuse || ((url) => /^(about|file):/.test(url));
  const containers = opts.containers || []; // cookieStoreIds that exist
  let nextWin = 100;
  let nextTab = 1;
  const wins = new Map();
  const bgListeners = [];
  const pageListeners = [];
  const store = new Map(); // storage.local
  const storageListeners = [];
  const alarms = new Map();
  const alarmListeners = [];
  const removedListeners = [];
  let closedList = opts.recentlyClosed || [];

  const checkStore = (id) => {
    if (id && !containers.includes(id)) throw new Error('No cookie store exists with ID ' + id);
  };
  const mkTab = (p, w) => ({
    id: nextTab++,
    windowId: w.id,
    url: p.url,
    title: p.title,
    discarded: !!p.discarded,
    pinned: !!p.pinned,
    cookieStoreId: p.cookieStoreId
  });

  const deliver = async (listeners, msg) => {
    for (const f of listeners.slice()) {
      const r = f(msg);
      if (r) return r;
    }
    return undefined;
  };

  const shared = {
    wins,
    windows: {
      create: async ({ url, cookieStoreId }) => {
        if (refuse(url)) throw new Error('Illegal URL: ' + url);
        checkStore(cookieStoreId);
        const w = { id: nextWin++, tabs: [] };
        const t = mkTab({ url, cookieStoreId }, w);
        w.tabs.push(t);
        wins.set(w.id, w);
        return { id: w.id, tabs: [t] };
      },
      getAll: async () => [...wins.values()].map((w) => ({ id: w.id, incognito: !!w.incognito, tabs: w.tabs.slice() })),
      getCurrent: async () => ({ id: opts.currentWindow || 1 }),
      update: async () => ({}),
      onRemoved: { addListener: (f) => removedListeners.push(f) }
    },
    tabs: {
      create: async (p) => {
        if (refuse(p.url)) throw new Error('Illegal URL: ' + p.url);
        if (p.pinned && p.discarded) throw new Error('Pinned tabs cannot be created and discarded.'); // as in real Firefox
        checkStore(p.cookieStoreId);
        const w = wins.get(p.windowId);
        const t = mkTab(p, w);
        w.tabs.splice(p.index == null ? w.tabs.length : p.index, 0, t);
        return t;
      },
      query: async (q = {}) => {
        const all = [...wins.values()].flatMap((w) => w.tabs);
        return q.windowId == null ? all : all.filter((t) => t.windowId === q.windowId);
      },
      update: async (id, props) => {
        for (const w of wins.values()) Object.assign(w.tabs.find((t) => t.id === id) || {}, props);
      }
    },
    sessions: { getRecentlyClosed: async () => closedList },
    storage: {
      local: {
        get: async (keys) => {
          const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys || {});
          const out = {};
          list.forEach((k) => { if (store.has(k)) out[k] = JSON.parse(store.get(k)); });
          return out;
        },
        set: async (obj) => {
          const changes = {};
          Object.keys(obj).forEach((k) => { store.set(k, JSON.stringify(obj[k])); changes[k] = { newValue: obj[k] }; });
          storageListeners.forEach((f) => f(changes, 'local'));
        }
      },
      onChanged: { addListener: (f) => storageListeners.push(f) }
    },
    alarms: {
      create: (name, info) => { alarms.set(name, info); },
      clear: async (name) => alarms.delete(name),
      onAlarm: { addListener: (f) => alarmListeners.push(f) }
    },
    permissions: {
      request: async (req) => { (opts.requested = opts.requested || []).push(req); return opts.deny ? false : true; },
      contains: async () => !!opts.granted
    },
    browserAction: { onClicked: { addListener() {} } }
  };

  const bg = withManifestPermissions(Object.assign({}, shared, {
    runtime: {
      getURL: (p) => 'moz-extension://x/' + p,
      onMessage: { addListener: (f) => bgListeners.push(f) },
      sendMessage: async (m) => deliver(pageListeners, m)
    }
  }));
  const page = withManifestPermissions(Object.assign({}, shared, {
    runtime: {
      getURL: (p) => 'moz-extension://x/' + p,
      onMessage: { addListener: (f) => pageListeners.push(f) },
      sendMessage: async (m) => deliver(bgListeners, m)
    }
  }));
  return {
    wins, bg, page, store, alarms,
    setClosed: (list) => { closedList = list; },
    fireAlarm: (name) => alarmListeners.forEach((f) => f({ name })),
    fireRemoved: (id) => removedListeners.forEach((f) => f(id))
  };
}

module.exports = { makeFirefox };
