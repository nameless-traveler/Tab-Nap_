/*
 * Lazy Session Restore: background page.
 *
 * Does the actual restoring so it keeps going even if the manager tab is
 * closed. For every selected window it:
 *   1. opens a new window containing ONE tab that really loads, then
 *   2. adds all other tabs as "discarded" tabs: they show up in the tab bar
 *      with their title, but Firefox loads nothing and uses almost no memory
 *      until you click them.
 *
 * Needs the global `LSR` from lib/lsr.js (loaded first, see manifest.json).
 */
'use strict';

const MANAGER_PATH = 'manager/manager.html';

function freshState() {
  return {
    running: false,
    finished: false,
    cancelled: false,
    total: 0, // tabs we will try to open
    done: 0, // tabs handled so far (opened or failed)
    windowsTotal: 0,
    windowsDone: 0,
    loaded: 0, // opened normally (loading now)
    waiting: 0, // opened discarded (waiting for a click)
    inContainer: 0, // opened in their original container
    containerFallback: 0, // wanted a container that does not exist, opened in the default one
    skipped: [], // { url, title, group, reason }
    errors: []
  };
}

let state = freshState();
let lastBroadcast = 0;

function snapshot(full) {
  const copy = Object.assign({}, state, { skippedCount: state.skipped.length });
  if (!full) delete copy.skipped;
  return copy;
}

function broadcast(force) {
  const now = Date.now();
  if (!force && now - lastBroadcast < 120) return;
  lastBroadcast = now;
  // Rejects when the manager page is not open; that is fine.
  browser.runtime
    .sendMessage({ type: 'lsr-progress', state: snapshot(state.finished) })
    .catch(function () {});
}

function reasonOf(err) {
  if (typeof err === 'string') return err;
  return (err && err.message) || String(err);
}

function skipTab(tab, group, why) {
  state.skipped.push({ url: tab.url, title: tab.title || '', group: group, reason: reasonOf(why) });
}

function tick() {
  state.done++;
  broadcast(false);
}

/** Which tab of the group loads for real. `loadIndex` counts tabs of the original list. */
function chooseLive(group, loadMode) {
  const tabs = group.tabs;
  if (Number.isInteger(group.loadIndex)) {
    const k = tabs.findIndex(function (t) { return t.i >= group.loadIndex; });
    return k >= 0 ? k : 0;
  }
  if (loadMode === 'first') return 0;
  if (loadMode === 'active') {
    const k = tabs.findIndex(function (t) { return t.active; });
    return k >= 0 ? k : 0;
  }
  return Math.floor(Math.random() * tabs.length);
}

/** Open a tab; if its container is refused, open it in the default container instead. */
async function createTab(props) {
  try {
    const tab = await browser.tabs.create(props);
    if (props.cookieStoreId) state.inContainer++;
    return tab;
  } catch (e) {
    if (!props.cookieStoreId) throw e;
    const plain = Object.assign({}, props);
    delete plain.cookieStoreId;
    const tab = await browser.tabs.create(plain);
    state.containerFallback++;
    return tab;
  }
}

async function createWindow(url, cookieStoreId) {
  if (!cookieStoreId) return browser.windows.create({ url: url });
  try {
    const win = await browser.windows.create({ url: url, cookieStoreId: cookieStoreId });
    state.inContainer++;
    return win;
  } catch (e) {
    const win = await browser.windows.create({ url: url });
    state.containerFallback++;
    return win;
  }
}

async function restoreGroup(group, opts) {
  const tabs = group.tabs;
  const liveK = chooseLive(group, opts.loadMode);
  const inNewWindow = opts.target !== 'current';
  let windowId = inNewWindow ? null : opts.windowId;
  let nextIndex = 0; // current-window mode: where the next tab goes
  let before = 0; // new-window mode: tabs placed left of the live tab so far
  let count = 1; // new-window mode: tabs in the window so far
  let liveCreated = -1;

  if (inNewWindow) {
    // The window must open with one real tab. Try the chosen one first; if
    // Firefox refuses its address, fall through to the next tabs in order.
    for (let n = 0; n < tabs.length; n++) {
      const k = (liveK + n) % tabs.length;
      try {
        const win = await createWindow(tabs[k].url, tabs[k].cookieStoreId);
        windowId = win.id;
        if (tabs[k].pinned) {
          try {
            let tabId = win.tabs && win.tabs[0] && win.tabs[0].id;
            if (tabId == null) {
              const found = await browser.tabs.query({ windowId: windowId });
              tabId = found[0] && found[0].id;
            }
            if (tabId != null) await browser.tabs.update(tabId, { pinned: true });
          } catch (e) {
            /* pinning is cosmetic */
          }
        }
        liveCreated = k;
        state.loaded++;
        tick();
        break;
      } catch (e) {
        tabs[k].dead = true;
        skipTab(tabs[k], group.label, e);
        tick();
      }
    }
    if (liveCreated < 0) throw new Error('Firefox would not open a window for these tabs.');
  } else {
    nextIndex = (await browser.tabs.query({ windowId: windowId })).length;
  }

  for (let k = 0; k < tabs.length; k++) {
    if (state.cancelled) break;
    const t = tabs[k];
    if (t.dead || (inNewWindow && k === liveCreated)) continue;

    const isLive = !inNewWindow && k === liveK;
    const props = {
      windowId: windowId,
      url: t.url,
      active: false,
      pinned: !!t.pinned,
      index: inNewWindow ? (k < liveCreated ? before : count) : nextIndex
    };
    if (t.cookieStoreId) props.cookieStoreId = t.cookieStoreId;
    if (!isLive) {
      props.discarded = true; // appears in the tab bar, loads nothing
      if (t.title) props.title = t.title;
    }
    try {
      await createTab(props);
      if (inNewWindow) {
        count++;
        if (k < liveCreated) before++;
      } else {
        nextIndex++;
      }
      if (isLive) state.loaded++;
      else state.waiting++;
    } catch (e) {
      skipTab(t, group.label, e);
    }
    tick();
  }
}

async function runRestore(groups, options) {
  state = freshState();
  state.running = true;
  const opts = {
    target: options && options.target === 'current' ? 'current' : 'window',
    windowId: options && options.windowId,
    loadMode: options && options.loadMode
  };

  // Addresses that are already open in Firefox (the manager tab does not count).
  let openUrls = null;
  if (options && options.skipOpen) {
    openUrls = new Set();
    try {
      const own = browser.runtime.getURL('');
      (await browser.tabs.query({})).forEach(function (t) {
        if (t.url && t.url.indexOf(own) !== 0) openUrls.add(t.url);
      });
    } catch (e) {
      /* without the list we simply skip nothing */
    }
  }

  const prepared = [];
  for (const g of Array.isArray(groups) ? groups : []) {
    const tabs = [];
    const seen = new Set();
    (Array.isArray(g.tabs) ? g.tabs : []).forEach(function (t, i) {
      const p = LSR.prepareUrl(t && t.url);
      if (!p.ok) {
        skipTab({ url: t && t.url, title: t && t.title }, g.label, p.reason);
      } else if (openUrls && openUrls.has(p.url)) {
        skipTab({ url: p.url, title: t.title }, g.label, 'already open in Firefox');
      } else if (openUrls && seen.has(p.url)) {
        skipTab({ url: p.url, title: t.title }, g.label, 'repeated in the same window');
      } else {
        seen.add(p.url);
        const tab = { i: i, url: p.url, title: t.title || '', pinned: !!t.pinned, active: !!t.active };
        // Firefox refuses a container that no longer exists; createTab then falls back.
        if (options && options.containers && t.containerId > 0) tab.cookieStoreId = 'firefox-container-' + t.containerId;
        tabs.push(tab);
      }
    });
    if (tabs.length) prepared.push({ label: g.label, tabs: tabs, loadIndex: g.loadIndex });
  }
  state.windowsTotal = prepared.length;
  state.total = prepared.reduce(function (n, g) { return n + g.tabs.length; }, 0);
  broadcast(true);

  try {
    for (const g of prepared) {
      if (state.cancelled) break;
      try {
        await restoreGroup(g, opts);
      } catch (e) {
        state.errors.push(g.label + ': ' + reasonOf(e));
      }
      state.windowsDone++;
      broadcast(true);
    }
  } finally {
    state.running = false;
    state.finished = true;
    broadcast(true);
  }
}

/* ---------------------------- wiring ---------------------------- */

async function openManager() {
  const url = browser.runtime.getURL(MANAGER_PATH);
  const all = await browser.tabs.query({});
  const existing = all.find(function (t) { return t.url === url; });
  if (existing) {
    await browser.tabs.update(existing.id, { active: true });
    await browser.windows.update(existing.windowId, { focused: true });
  } else {
    await browser.tabs.create({ url: url });
  }
}

browser.browserAction.onClicked.addListener(function () {
  openManager().catch(function (e) { console.error(e); });
});

browser.runtime.onMessage.addListener(function (msg) {
  if (!msg || typeof msg.type !== 'string') return undefined;
  switch (msg.type) {
    case 'lsr-restore':
      if (state.running) return Promise.resolve({ ok: false, error: 'A restore is already running.' });
      runRestore(msg.groups, msg.options).catch(function (e) { console.error(e); });
      return Promise.resolve({ ok: true });
    case 'lsr-cancel':
      state.cancelled = true;
      return Promise.resolve({ ok: true });
    case 'lsr-status':
      return Promise.resolve(snapshot(true));
    default:
      return undefined;
  }
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runRestore: runRestore, chooseLive: chooseLive, getState: function () { return state; } };
}
