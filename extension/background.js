/*
 * Tab Nap: background page.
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
      index: inNewWindow ? (k < liveCreated ? before : count) : nextIndex
    };
    if (t.cookieStoreId) props.cookieStoreId = t.cookieStoreId;
    if (isLive) {
      if (t.pinned) props.pinned = true;
    } else {
      props.discarded = true; // appears in the tab bar, loads nothing
      if (t.title) props.title = t.title;
    }
    try {
      const made = await createTab(props);
      // Firefox refuses to create a tab that is both pinned and discarded
      // ("Pinned tabs cannot be created and discarded"), but pinning it
      // afterwards works and keeps it discarded.
      if (t.pinned && !isLive) {
        try {
          await browser.tabs.update(made.id, { pinned: true });
        } catch (e) {
          /* pinning is cosmetic */
        }
      }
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

/* --------------------------- snapshots --------------------------- */
/*
 * A safety net. Every few minutes the open windows are saved inside the
 * extension's own storage (never sent anywhere), and every window you close
 * is copied there too, because Firefox itself keeps only the last five and, by
 * default, forgets them when it restarts. Private windows are never saved.
 */

const SNAP_KEY = 'lsr_snapshots';
const SETTINGS_KEY = 'lsr_settings';
const SNAP_HEALTH_KEY = 'lsr_snap_health';
const ALARM = 'lsr-snapshot';
const DEFAULT_SETTINGS = { snapshots: true, intervalMin: 5 };
const SCHEMA = 1; // format version of stored snapshot and settings records.
// A snapshot is considered stale when nothing successful has been taken for this long.
const STALE_MS = 24 * 60 * 60 * 1000;
/*
 * A record without `schema` was written before this constant existed, so it is
 * version 1 and is accepted as such. Unknown extra fields are ignored, so a
 * record from the future that only adds fields is still readable. A record
 * whose `schema` is newer than SCHEMA is refused: it is left in storage
 * untouched and never returned, so upgrading never destroys data this code
 * cannot read.
 *
 * To add version 2: bump SCHEMA to 2, write `schema: 2` everywhere a record is
 * created (below in takeSnapshot and archiveClosedWindows, and in cleanSettings),
 * add a migration step in loadSnaps()/applySettings() that converts version-1
 * records (the ones still missing `schema`) to version 2, and keep refusing
 * anything whose schema is above SCHEMA.
 */
function readableSchema(record) {
  const v = record && record.schema;
  return v === undefined || v <= SCHEMA; // missing => version 1; newer => refused
}

let settings = Object.assign({}, DEFAULT_SETTINGS);
let chain = Promise.resolve(); // storage writes happen one at a time
let archiveTimer = null;
let archiveDelay = 800;

function locked(fn) {
  const run = chain.then(fn);
  chain = run.catch(function () {});
  return run;
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

async function loadSnaps() {
  const r = await browser.storage.local.get(SNAP_KEY);
  const list = Array.isArray(r[SNAP_KEY]) ? r[SNAP_KEY] : [];
  return list.filter(function (s) { return readableSchema(s); });
}

/* --------------------------- snapshot health --------------------------- */
/*
 * Tracks whether snapshots are actually being taken and whether the last
 * write failed. A failed write (storage full, write error) is recorded and
 * shown plainly instead of being lost in the console. The health record is
 * keyed like everything else by the add-on's storage, so it survives
 * restarts and is never sent anywhere.
 */
const DEFAULT_HEALTH = { ok: true, lastError: null, lastErrorTime: 0, lastSuccess: 0, count: 0 };

async function loadHealth() {
  const r = await browser.storage.local.get(SNAP_HEALTH_KEY);
  const h = r[SNAP_HEALTH_KEY];
  if (h && typeof h === 'object') {
    return Object.assign({}, DEFAULT_HEALTH, h);
  }
  return Object.assign({}, DEFAULT_HEALTH);
}

async function saveHealth(h) {
  await browser.storage.local.set({ [SNAP_HEALTH_KEY]: h });
}

/*
 * recordSuccess/recordFailure are only ever called from within takeSnapshot
 * and archiveClosedWindows, which already run inside `locked`, so they write
 * storage directly instead of re-entering `locked` (which would deadlock).
 */
function recordSuccess() {
  return (async function () {
    const h = await loadHealth();
    h.ok = true;
    h.lastError = null;
    h.lastSuccess = Date.now();
    h.count = (h.count || 0) + 1;
    await saveHealth(h);
  })();
}

function recordFailure(err) {
  return (async function () {
    const h = await loadHealth();
    h.ok = false;
    h.lastError = reasonOf(err);
    h.lastErrorTime = Date.now();
    await saveHealth(h);
  })();
}

function healthStale(h) {
  return h.ok && h.lastSuccess && Date.now() - h.lastSuccess > STALE_MS;
}

async function saveSnaps(list) {
  await browser.storage.local.set({ [SNAP_KEY]: LSR.pruneSnapshots(list, Date.now()) });
}

function cleanSettings(raw) {
  const out = Object.assign({}, DEFAULT_SETTINGS, { schema: SCHEMA });
  if (raw && readableSchema(raw)) {
    if (typeof raw.snapshots === 'boolean') out.snapshots = raw.snapshots;
    const n = Math.round(Number(raw && raw.intervalMin));
    if (n >= 1 && n <= 240) out.intervalMin = n;
  }
  return out;
}

async function applySettings() {
  const r = await browser.storage.local.get(SETTINGS_KEY);
  settings = cleanSettings(r[SETTINGS_KEY]);
  await browser.alarms.clear(ALARM);
  if (settings.snapshots) {
    browser.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: settings.intervalMin });
  }
}

function snapTab(t, url) {
  const o = { url: url, title: t.title || '' };
  if (t.pinned) o.pinned = true;
  if (t.active) o.active = true;
  const used = LSR.toMillis(t.lastAccessed);
  if (used) o.lastAccessed = used;
  return o;
}

function countTabs(windows) {
  return windows.reduce(function (n, w) { return n + w.tabs.length; }, 0);
}

async function collectOpenWindows() {
  const own = browser.runtime.getURL('');
  const wins = await browser.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const out = [];
  wins.forEach(function (w) {
    if (w.incognito) return;
    const tabs = [];
    (w.tabs || []).forEach(function (t) {
      if (!t.url || t.url.indexOf(own) === 0) return;
      const p = LSR.prepareUrl(t.url);
      if (p.ok) tabs.push(snapTab(t, p.url));
    });
    if (tabs.length) out.push({ kind: 'open', label: 'Window ' + (out.length + 1), tabs: tabs });
  });
  return out;
}

/** Save the open windows. Returns the new snapshot's id, or null if nothing changed. */
async function takeSnapshot(force) {
  if (!settings.snapshots && !force) return null;
  const windows = await collectOpenWindows();
  const count = countTabs(windows);
  if (!count) return null;
  const sig = LSR.signature(windows);
  return locked(async function () {
    const list = await loadSnaps();
    const last = list.find(function (s) { return s.source === 'auto'; });
    if (last && last.sig === sig && last.tabCount === count) return null;
    const snap = { id: newId(), time: Date.now(), source: 'auto', schema: SCHEMA, sig: sig, tabCount: count, windows: windows };
    try {
      await saveSnaps([snap].concat(list));
      await recordSuccess();
      await updateToolbarTitle();
      return snap.id;
    } catch (e) {
      await recordFailure(e);
      throw e;
    }
  });
}

/** Copy the windows Firefox lists as recently closed into our own archive. */
async function archiveClosedWindows() {
  if (!settings.snapshots) return;
  let closed = [];
  try {
    closed = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
  } catch (e) {
    return;
  }
  const items = [];
  closed.forEach(function (s) {
    if (!s.window || !Array.isArray(s.window.tabs)) return;
    const tabs = [];
    s.window.tabs.forEach(function (t) {
      const p = t.url ? LSR.prepareUrl(t.url) : { ok: false };
      if (p.ok) tabs.push(snapTab(t, p.url));
    });
    if (tabs.length) items.push({ time: LSR.toMillis(s.lastModified) || Date.now(), tabs: tabs });
  });
  if (!items.length) return;
  await locked(async function () {
    const list = await loadSnaps();
    let added = false;
    items.forEach(function (it) {
      const sig = LSR.signature([{ tabs: it.tabs }]);
      const known = list.some(function (s) { return s.source === 'closed' && s.sig === sig && s.tabCount === it.tabs.length; });
      if (known) return;
      list.push({
        id: newId(), time: it.time, source: 'closed', schema: SCHEMA,
        sig: sig, tabCount: it.tabs.length,
        windows: [{ kind: 'closed', label: 'Closed window', tabs: it.tabs }]
      });
      added = true;
    });
    if (added) {
      try {
        await saveSnaps(list);
        await recordSuccess();
        await updateToolbarTitle();
      } catch (e) {
        await recordFailure(e);
      }
    }
  });
}

function describeSnap(s) {
  return { id: s.id, time: s.time, source: s.source, tabCount: s.tabCount, windowCount: s.windows.length };
}

async function handleSnapshotMessage(msg) {
  switch (msg.type) {
    case 'lsr-snap-list':
      return { settings: settings, items: (await loadSnaps()).map(describeSnap), health: await loadHealth() };
    case 'lsr-snap-health':
      return { ok: true, health: await loadHealth() };
    case 'lsr-snap-get': {
      const found = (await loadSnaps()).find(function (s) { return s.id === msg.id; });
      return found ? { time: found.time, source: found.source, windows: found.windows } : null;
    }
    case 'lsr-snap-delete':
      await locked(async function () {
        await saveSnaps((await loadSnaps()).filter(function (s) { return s.id !== msg.id; }));
      });
      return { ok: true };
    case 'lsr-snap-clear':
      await locked(function () { return browser.storage.local.set({ [SNAP_KEY]: [] }); });
      return { ok: true };
    case 'lsr-snap-now':
      return { ok: true, saved: (await takeSnapshot(true)) !== null };
    case 'lsr-settings-set':
      await browser.storage.local.set({ [SETTINGS_KEY]: cleanSettings(msg.settings) });
      await applySettings();
      return { ok: true, settings: settings };
    default:
      return undefined;
  }
}

/* ---------------------------- wiring ---------------------------- */

function fmtAgoMs(ms) {
  const days = Math.round(ms / 86400000);
  const hours = Math.round(ms / 3600000);
  const mins = Math.round(ms / 60000);
  if (days >= 1) return days + ' day' + (days === 1 ? '' : 's') + ' ago';
  if (hours >= 1) return hours + ' hour' + (hours === 1 ? '' : 's') + ' ago';
  return mins + ' minute' + (mins === 1 ? '' : 's') + ' ago';
}

async function updateToolbarTitle() {
  try {
    if (!browser.browserAction || typeof browser.browserAction.setTitle !== 'function') return;
    const list = await loadSnaps();
    browser.browserAction.setTitle({ title: fmtSnapTitleWithList(list) });
  } catch (e) { /* best effort */ }
}

function fmtSnapTitleWithList(list) {
  if (!list.length) return 'Tab Nap';
  const newest = list[0];
  return 'Tab Nap · last snapshot ' + fmtAgoMs(Date.now() - newest.time);
}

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
      if (msg.type.indexOf('lsr-snap-') === 0 || msg.type === 'lsr-settings-set') {
        return handleSnapshotMessage(msg);
      }
      return undefined;
  }
});

browser.alarms.onAlarm.addListener(function (alarm) {
  if (alarm.name === ALARM) takeSnapshot(false).catch(function (e) { recordFailure(e).catch(function () {}); console.error(e); });
});

browser.windows.onRemoved.addListener(function () {
  clearTimeout(archiveTimer);
  archiveTimer = setTimeout(function () {
    archiveClosedWindows().catch(function (e) { console.error(e); });
  }, archiveDelay);
});

const ready = applySettings().catch(function (e) { console.error(e); });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    runRestore: runRestore,
    chooseLive: chooseLive,
    getState: function () { return state; },
    ready: ready,
    takeSnapshot: takeSnapshot,
    archiveClosedWindows: archiveClosedWindows,
    getSettings: function () { return settings; },
    setArchiveDelay: function (ms) { archiveDelay = ms; }
  };
}
