/*
 * Tab Nap: manager page.
 * Loads a session (file or live), lets you pick windows and tabs, and asks the
 * background page to restore them lazily. Needs the global `LSR`.
 */
(function () {
  'use strict';

  var MAX_TICKS = 48; // ticks drawn in a window's tab strip
  var MAX_ROWS = 1500; // rows listed when a window's tabs are expanded
  var CONTAINER_PERMS = { permissions: ['cookies'] };
  var STALE_MS = 24 * 60 * 60 * 1000; // no successful snapshot for a day = warn

  var groups = [];
  var running = false;
  var lastSkipped = [];
  var filter = { text: '', age: 'any' };
  var searchTimer = null;
  var showClosedTabs = false; // list the "recently closed tabs" groups too?

  function $(sel) { return document.querySelector(sel); }

  /** Tiny DOM builder. Text always goes in as text, never as HTML. */
  function h(tag, props) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var kids = [].concat(arguments[i]);
      for (var j = 0; j < kids.length; j++) if (kids[j] != null) node.append(kids[j]);
    }
    return node;
  }

  function plural(n, word) {
    return n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');
  }

  function fmtDate(ms) {
    try { return new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }
    catch (e) { return new Date(ms).toLocaleString(); }
  }

  function fmtAgo(ms) {
    var diff = Math.max(Date.now() - ms, 0);
    var days = Math.round(diff / 86400000);
    var hours = Math.round(diff / 3600000);
    var mins = Math.round(diff / 60000);
    var rtf = null;
    try { rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }); } catch (e) { /* old engine */ }
    if (days >= 60) return rtf ? rtf.format(-Math.round(days / 30), 'month') : Math.round(days / 30) + ' months ago';
    if (days >= 1) return rtf ? rtf.format(-days, 'day') : days + ' days ago';
    if (hours >= 1) return rtf ? rtf.format(-hours, 'hour') : hours + ' hours ago';
    return rtf ? rtf.format(-mins, 'minute') : mins + ' minutes ago';
  }

  function setStatus(msg, kind) {
    var s = $('#status');
    s.textContent = msg || '';
    s.dataset.kind = kind || '';
  }

  function loadMode() { return $('input[name="loadMode"]:checked').value; }
  function target() { return $('input[name="target"]:checked').value; }

  /* ---------------------------- selection ---------------------------- */

  function isVisible(g) { return g.kind !== 'closedTabs' || showClosedTabs; }
  function visibleGroups() { return groups.filter(isVisible); }

  function selIdx(g) {
    var out = [];
    for (var i = 0; i < g.tabs.length; i++) if (g.tabs[i].sel) out.push(i);
    return out;
  }

  /** Which tab loads: chosen among the ticked tabs, by the "which tab loads" option. */
  function pickLoadIndex(g) {
    var idx = selIdx(g);
    if (!idx.length) return 0;
    var mode = loadMode();
    if (mode === 'first') return idx[0];
    if (mode === 'active') {
      var a = idx.find(function (i) { return g.tabs[i].active; });
      return a !== undefined ? a : idx[0];
    }
    return idx[Math.floor(Math.random() * idx.length)];
  }

  function ensureLive(g) {
    var t = g.tabs[g.loadIndex];
    if (!t || !t.sel) g.loadIndex = pickLoadIndex(g);
  }

  function rollLoadIndexes() {
    groups.forEach(function (g) { g.loadIndex = pickLoadIndex(g); });
  }

  function afterChange(g) {
    ensureLive(g);
    refreshGroup(g);
    updateSummary();
  }

  function setAll(list, value) {
    list.forEach(function (g) { g.tabs.forEach(function (t) { t.sel = value; }); });
    list.forEach(function (g) { ensureLive(g); refreshGroup(g); });
    updateSummary();
  }

  /** Tabs of the visible windows that pass the current search and age filter. */
  function setMatching(value) {
    var now = Date.now();
    visibleGroups().forEach(function (g) {
      g.tabs.forEach(function (t) {
        if (LSR.tabMatches(t, filter.text, filter.age, now)) t.sel = value;
      });
      ensureLive(g);
      refreshGroup(g);
    });
    updateSummary();
  }

  function isFiltering() { return filter.text.trim() !== '' || filter.age !== 'any'; }

  /** What the restore/export acts on: only ticked tabs, only windows with some. */
  function collectSelected() {
    return visibleGroups().map(function (g) {
      var sub = g.tabs.filter(function (t) { return t.sel; });
      if (!sub.length) return null;
      var live = sub.indexOf(g.tabs[g.loadIndex]);
      return { group: g, tabs: sub, loadIndex: live < 0 ? 0 : live };
    }).filter(Boolean);
  }

  /* ----------------------------- rendering ---------------------------- */

  function fillStrip(strip, g, idx) {
    var n = Math.min(idx.length, MAX_TICKS);
    var pos = idx.indexOf(g.loadIndex);
    var lit = pos < 0 ? -1 : Math.min(n - 1, Math.floor((pos * n) / idx.length));
    var ticks = [];
    for (var k = 0; k < n; k++) ticks.push(h('i', { class: k === lit ? 'awake' : '' }));
    strip.replaceChildren.apply(strip, ticks);
  }

  function refreshGroup(g) {
    var ui = g.ui;
    if (!ui) return;
    var idx = selIdx(g);
    ui.cb.checked = idx.length === g.tabs.length;
    ui.cb.indeterminate = idx.length > 0 && idx.length < g.tabs.length;
    ui.li.classList.toggle('on', idx.length > 0);
    ui.count.textContent = idx.length === g.tabs.length
      ? plural(g.tabs.length, 'tab')
      : idx.length.toLocaleString() + ' of ' + plural(g.tabs.length, 'tab') + ' selected';
    fillStrip(ui.strip, g, idx);
    if (ui.rows) {
      ui.rows.forEach(function (r, i) {
        r.cb.checked = !!g.tabs[i].sel;
        r.btn.setAttribute('aria-pressed', String(i === g.loadIndex));
      });
    }
  }

  function renderRow(g, i) {
    var t = g.tabs[i];
    var cb = h('input', { type: 'checkbox', class: 'tcb', 'aria-label': 'Restore this tab' });
    cb.checked = !!t.sel;
    var btn = h('button', { type: 'button', class: 'row', title: 'Make this the tab that loads', 'aria-pressed': String(i === g.loadIndex) },
      h('span', { class: 'dot' }),
      h('span', { class: 't', text: t.title || t.url }),
      h('span', { class: 'u', text: t.url }),
      t.lastAccessed ? h('span', { class: 'age', text: fmtAgo(t.lastAccessed) }) : null);
    cb.addEventListener('change', function () { t.sel = cb.checked; afterChange(g); });
    btn.addEventListener('click', function () { t.sel = true; g.loadIndex = i; afterChange(g); });
    g.ui.rows.set(i, { cb: cb, btn: btn });
    return h('li', { class: 'trow' }, cb, btn);
  }

  /** (Re)build the tab list of one window, honouring the search and age filter. */
  function renderRows(g) {
    var ui = g.ui;
    if (!ui) return;
    var ul = h('ul', { class: 'rows' });
    ui.rows = new Map();
    var now = Date.now();
    var total = 0;
    var shown = 0;
    for (var i = 0; i < g.tabs.length; i++) {
      if (isFiltering() && !LSR.tabMatches(g.tabs[i], filter.text, filter.age, now)) continue;
      total++;
      if (shown >= MAX_ROWS) continue;
      shown++;
      ul.append(renderRow(g, i));
    }
    if (total > shown) {
      ul.append(h('li', { class: 'more', text: (total - shown).toLocaleString() + ' more tabs are not listed here but are still part of the selection.' }));
    }
    if (ui.rowsEl) ui.rowsEl.replaceWith(ul); else ui.details.append(ul);
    ui.rowsEl = ul;
  }

  function renderGroup(g) {
    var cbId = 'cb-' + g.id;
    var cb = h('input', { type: 'checkbox', id: cbId });
    var strip = h('span', { class: 'strip', 'aria-hidden': 'true' });
    var count = h('span', { class: 'count' });

    var firstTab = g.tabs.find(function (t) { return t.active; }) || g.tabs[0];
    var noteText = g.note || firstTab.title || firstTab.url;
    var sub = h('div', { class: 'win-sub' },
      count,
      g.closedAt ? h('span', { text: 'Closed ' + fmtDate(g.closedAt) }) : null,
      h('span', { class: 'note-text', text: noteText }));

    var details = h('details', { class: 'tabs' }, h('summary', { text: 'Show tabs' }));
    var li = h('li', { class: 'win' },
      h('div', { class: 'win-head' },
        cb,
        h('div', {}, h('label', { class: 'win-name', for: cbId, text: g.label }), sub),
        strip),
      details);

    g.ui = { li: li, cb: cb, count: count, strip: strip, details: details, rows: null, rowsEl: null };
    details.addEventListener('toggle', function () {
      if (details.open && !g.ui.rowsEl) renderRows(g);
    });
    cb.addEventListener('change', function () {
      g.tabs.forEach(function (t) { t.sel = cb.checked; });
      afterChange(g);
    });
    return li;
  }

  function renderList() {
    var ul = $('#windows');
    ul.replaceChildren.apply(ul, groups.map(renderGroup));
    groups.forEach(refreshGroup);
  }

  function updateSummary() {
    var wins = 0;
    var tabs = 0;
    visibleGroups().forEach(function (g) {
      var n = selIdx(g).length;
      if (n) { wins++; tabs += n; }
    });
    var summary = $('#summary');
    if (!tabs) {
      summary.textContent = 'Nothing selected yet. Tick the windows or tabs you want back.';
    } else {
      summary.textContent = plural(tabs, 'tab') + ' selected in ' + plural(wins, 'window') + '. ' +
        plural(wins, 'tab') + ' will load now; ' + (tabs - wins).toLocaleString() + ' will wait until you click them.';
    }
    $('#restore').disabled = running || !tabs;
    $('#save-json').disabled = !tabs;
    $('#save-html').disabled = !tabs;
  }

  /** Apply the search text and age choice: hide windows with no match, open the ones with some. */
  function applyFilter() {
    var active = isFiltering();
    var now = Date.now();
    var winHits = 0;
    var tabHits = 0;
    groups.forEach(function (g) {
      if (!g.ui) return;
      var hits = 0;
      if (active) {
        for (var i = 0; i < g.tabs.length; i++) {
          if (LSR.tabMatches(g.tabs[i], filter.text, filter.age, now)) hits++;
        }
      }
      var show = isVisible(g) && (!active || hits > 0);
      g.ui.li.hidden = !show;
      if (show && active) {
        winHits++;
        tabHits += hits;
        g.ui.details.open = true;
        renderRows(g);
      } else if (g.ui.rowsEl) {
        renderRows(g);
      }
    });
    $('#match-info').textContent = active ? plural(tabHits, 'matching tab') + ' in ' + plural(winHits, 'window') : '';
    $('#match-actions').hidden = !active;
  }

  function showGroups(list, note, preselect) {
    list.forEach(function (g) {
      var on = g.kind !== 'closedTabs' && !!preselect(g); // closed tabs are never ticked for you
      g.tabs.forEach(function (t) { t.sel = on; });
    });
    groups = list;
    filter = { text: '', age: 'any' };
    $('#q').value = '';
    $('#age').value = 'any';
    $('#age-wrap').hidden = !list.some(function (g) {
      return g.tabs.some(function (t) { return t.lastAccessed; });
    });
    rollLoadIndexes();
    updateClosedTabsOption();
    updateContainerOption();
    $('#source-note').textContent = note;
    $('#picker').hidden = false;
    $('#bar').hidden = false;
    $('#result').hidden = true;
    renderList();
    applyFilter();
    updateSummary();
    var smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('#picker').scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }

  /* ------------------------- recently closed tabs ---------------------- */

  function updateClosedTabsOption() {
    var closed = groups.filter(function (g) { return g.kind === 'closedTabs'; });
    var total = closed.reduce(function (n, g) { return n + g.tabs.length; }, 0);
    showClosedTabs = false;
    $('#show-closed-tabs').checked = false;
    $('#closed-wrap').hidden = !closed.length;
    $('#closed-label').textContent = 'Also list recently closed tabs (' + total.toLocaleString() + ')';
  }

  /* ------------------------------ containers --------------------------- */

  /** Offer the container option only when the loaded tabs include container tabs. */
  function updateContainerOption() {
    var any = countContainers(groups) > 0;
    $('#containers-wrap').hidden = !any;
    var box = $('#use-containers');
    box.checked = false;
    if (any) {
      // If the permissions were granted on an earlier visit, keep the option on.
      browser.permissions.contains(CONTAINER_PERMS).then(function (has) { box.checked = !!has; }).catch(function () {});
    }
  }

  async function onContainerToggle(e) {
    if (!e.target.checked) return;
    var granted = false;
    try { granted = await browser.permissions.request(CONTAINER_PERMS); } catch (err) { /* treated as denied */ }
    if (!granted) {
      e.target.checked = false;
      setStatus('Without that permission, container tabs open in the default container.', 'error');
    } else {
      setStatus('');
    }
  }

  /* ------------------------------ sources ----------------------------- */

  function countContainers(list) {
    return list.reduce(function (n, g) {
      return n + g.tabs.filter(function (t) { return t.containerId; }).length;
    }, 0);
  }

  async function handleFile(file) {
    try {
      setStatus('Reading ' + file.name + '…');
      await new Promise(function (r) { setTimeout(r, 30); }); // let the message paint first
      var bytes = new Uint8Array(await file.arrayBuffer());
      var res = LSR.parseFile(bytes);
      var total = res.groups.reduce(function (n, g) { return n + g.tabs.length; }, 0);
      var note = file.name + ' (' + res.via + ') holds ' + plural(res.groups.length, 'window') + ' and ' + plural(total, 'tab') + '.';
      var cont = countContainers(res.groups);
      if (cont) note += ' ' + plural(cont, 'tab') + ' came from container tabs. Tick "Open container tabs in their original containers" below to keep them there; otherwise they open in the default container.';
      setStatus('');
      showGroups(res.groups, note, function () { return true; });
    } catch (e) {
      setStatus(e && e.message ? e.message : String(e), 'error');
    }
  }

  function liveTab(t) {
    var tab = { url: t.url, title: t.title || '', pinned: !!t.pinned, active: !!t.active };
    var used = LSR.toMillis(t.lastAccessed);
    if (used) tab.lastAccessed = used;
    return tab;
  }

  async function readLive() {
    var own = browser.runtime.getURL('');
    var list = [];
    var wins = await browser.windows.getAll({ populate: true, windowTypes: ['normal'] });
    var n = 0;
    wins.forEach(function (w) {
      var tabs = (w.tabs || [])
        .filter(function (t) { return t.url && t.url.indexOf(own) !== 0; })
        .map(liveTab);
      if (tabs.length) list.push({ kind: 'open', label: 'Open window ' + (++n), tabs: tabs });
    });
    var closed = [];
    try {
      closed = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
    } catch (e) { /* sessions API unavailable: only open windows */ }
    var c = 0;
    var closedTabs = [];
    closed.forEach(function (s) {
      if (s.tab && s.tab.url) closedTabs.push(liveTab(s.tab));
      if (!s.window || !Array.isArray(s.window.tabs)) return;
      var tabs = s.window.tabs.filter(function (t) { return t.url; }).map(liveTab);
      if (!tabs.length) return;
      var g = { kind: 'closed', label: 'Closed window ' + (++c), tabs: tabs };
      var when = LSR.toMillis(s.lastModified);
      if (when) g.closedAt = when;
      list.push(g);
    });
    if (closedTabs.length) list.push({ kind: 'closedTabs', label: 'Recently closed tabs', tabs: closedTabs });
    return LSR.finalize(list);
  }

  async function handleLive() {
    try {
      setStatus('Reading this Firefox…');
      var list = await readLive();
      if (!list.length) {
        setStatus('Firefox reported no windows to read.', 'error');
        return;
      }
      var closedCount = list.filter(function (g) { return g.kind === 'closed'; }).length;
      var note = closedCount
        ? 'Closed windows are ticked. Firefox itself only remembers the last 5 closed windows by default.'
        : 'No recently closed windows were found. Firefox only remembers the last 5 by default, and normally forgets them when it restarts.';
      setStatus('');
      showGroups(list, note, function (g) { return g.kind === 'closed'; });
    } catch (e) {
      setStatus(e && e.message ? e.message : String(e), 'error');
    }
  }

  /* ------------------------------ snapshots --------------------------- */

  function send(msg) { return browser.runtime.sendMessage(msg); }

  async function refreshSnaps() {
    var res;
    try { res = await send({ type: 'lsr-snap-list' }); } catch (e) { return; }
    if (!res || !res.settings) return;
    $('#snap-on').checked = !!res.settings.snapshots;
    var sel = $('#snap-interval');
    var want = String(res.settings.intervalMin);
    var known = Array.prototype.some.call(sel.options, function (o) { return o.value === want; });
    if (!known) sel.append(h('option', { value: want, text: want + ' minutes' }));
    sel.value = want;
    sel.disabled = !res.settings.snapshots;
    $('#snaps-summary').textContent = 'Saved snapshots (' + res.items.length.toLocaleString() + ')';
    $('#snap-empty').hidden = res.items.length > 0;
    $('#snap-clear').disabled = !res.items.length;
    var ul = $('#snap-list');
    ul.replaceChildren.apply(ul, res.items.map(renderSnapItem));
    renderSnapHealth(res.health);
    renderSnapWarning(res.settings, res.health, res.items);
  }

  function renderSnapItem(it) {
    var closed = it.source === 'closed';
    var counts = closed ? plural(it.tabCount, 'tab') : plural(it.windowCount, 'window') + ', ' + plural(it.tabCount, 'tab');
    var open = h('button', { type: 'button', class: 'ghost', text: 'Open' });
    var del = h('button', { type: 'button', class: 'ghost', text: 'Delete', 'aria-label': 'Delete this snapshot' });
    open.addEventListener('click', function () { openSnapshot(it); });
    del.addEventListener('click', async function () {
      await send({ type: 'lsr-snap-delete', id: it.id });
      refreshSnaps();
    });
    return h('li', { class: 'snap' },
      h('span', { class: 'snap-kind', text: closed ? 'Closed window' : 'Snapshot' }),
      h('span', { class: 'snap-when', text: fmtDate(it.time) }),
      h('span', { class: 'snap-count', text: counts }),
      h('span', { class: 'pair' }, open, del));
  }

  function renderSnapHealth(health) {
    var box = $('#snap-health');
    if (!box) return;
    if (!health) { box.hidden = true; return; }
    box.hidden = false;
    var now = Date.now();
    var lines = [];
    if (!health.ok) {
      lines.push(h('span', { class: 'health-bad', text: 'Snapshot failed: ' + (health.lastError || 'write error') }));
      if (health.lastErrorTime) lines.push(h('span', { text: 'Last failure ' + fmtAgo(health.lastErrorTime) + '.' }));
    } else if (health.lastSuccess) {
      lines.push(h('span', { class: 'health-good', text: 'Last snapshot ' + fmtAgo(health.lastSuccess) + ' ago.' }));
      lines.push(h('span', { text: plural(health.count || 0, 'snapshot') + ' taken.' }));
    } else {
      lines.push(h('span', { text: 'No snapshot has been taken yet.' }));
    }
    box.replaceChildren.apply(box, lines);
  }

  function renderSnapWarning(settings, health, items) {
    var box = $('#snap-warning');
    if (!box) return;
    var now = Date.now();
    var stale = health.ok && health.lastSuccess && now - health.lastSuccess > STALE_MS;
    var show = !settings.snapshots || stale || (!health.ok && !health.lastSuccess);
    box.hidden = !show;
    if (!show) return;
    var msg;
    if (!settings.snapshots) msg = 'Snapshots are off: nothing is being saved for recovery.';
    else if (stale) msg = 'No snapshot has been taken for over a day. Your recovery record may be out of date.';
    else msg = 'The last snapshot write failed. Your recovery record may be incomplete.';
    box.textContent = msg;
  }

  async function openSnapshot(it) {
    var res = await send({ type: 'lsr-snap-get', id: it.id });
    if (!res) {
      setStatus('That snapshot is no longer available.', 'error');
      refreshSnaps();
      return;
    }
    var list = LSR.finalize(res.windows.map(function (w) {
      var g = { kind: w.kind, label: w.label, tabs: w.tabs };
      if (res.source === 'closed') g.closedAt = res.time;
      return g;
    }));
    var note = (res.source === 'closed' ? 'Window closed ' : 'Snapshot taken ') + fmtDate(res.time) + '.';
    if (res.source !== 'closed') note += ' Tick the windows you want back.';
    setStatus('');
    showGroups(list, note, function (g) { return g.kind === 'closed'; });
  }

  function sendSettings() {
    return send({
      type: 'lsr-settings-set',
      settings: { snapshots: $('#snap-on').checked, intervalMin: Number($('#snap-interval').value) }
    }).then(refreshSnaps);
  }

  /* ------------------------------ exporting --------------------------- */

  function stamp() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
  }

  function download(name, text, mime) {
    var url = URL.createObjectURL(new Blob([text], { type: mime }));
    var a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  function exportGroups(list, fmt) {
    if (fmt === 'json') download('firefox-session-' + stamp() + '.json', LSR.toJson(list), 'application/json');
    else download('firefox-session-' + stamp() + '.html', LSR.toHtml(list), 'text/html');
  }

  function exportSelected(fmt) {
    exportGroups(collectSelected().map(function (s) {
      return Object.assign({}, s.group, { tabs: s.tabs });
    }), fmt);
  }

  async function backupLive(fmt) {
    try {
      var list = await readLive();
      if (!list.length) { setStatus('Nothing to back up.', 'error'); return; }
      exportGroups(list, fmt);
      setStatus('Saved ' + plural(list.length, 'window') + ' to your downloads.');
    } catch (e) {
      setStatus(e && e.message ? e.message : String(e), 'error');
    }
  }

  /* ------------------------------ restoring --------------------------- */

  function setRunning(on) {
    running = on;
    $('#idle-row').hidden = on;
    $('#busy-row').hidden = !on;
    updateSummary();
  }

  async function startRestore() {
    var sel = collectSelected();
    if (!sel.length) return;
    var win = await browser.windows.getCurrent();
    var payload = sel.map(function (s) {
      return {
        label: s.group.label,
        loadIndex: s.loadIndex,
        tabs: s.tabs.map(function (t) { return { url: t.url, title: t.title, pinned: t.pinned, active: t.active, containerId: t.containerId }; })
      };
    });
    $('#result').hidden = true;
    setRunning(true);
    renderProgress({ total: 0, done: 0, windowsDone: 0, windowsTotal: sel.length, running: true });
    try {
      var res = await browser.runtime.sendMessage({
        type: 'lsr-restore',
        groups: payload,
        options: { target: target(), windowId: win.id, loadMode: loadMode(), skipOpen: $('#skip-open').checked,
          containers: $('#use-containers').checked && !$('#containers-wrap').hidden }
      });
      if (!res || !res.ok) throw new Error((res && res.error) || 'The background page did not answer.');
    } catch (e) {
      setRunning(false);
      setStatus(e.message || String(e), 'error');
    }
  }

  function renderProgress(s) {
    var prog = $('#prog');
    prog.max = Math.max(s.total || 0, 1);
    prog.value = s.done || 0;
    $('#progress-text').textContent =
      (s.done || 0).toLocaleString() + ' of ' + (s.total || 0).toLocaleString() + ' tabs, window ' +
      Math.min((s.windowsDone || 0) + 1, s.windowsTotal || 1) + ' of ' + (s.windowsTotal || 1);
    if (s.finished) {
      setRunning(false);
      showResult(s);
    } else if (s.running && !running) {
      setRunning(true);
    }
  }

  function showResult(s) {
    $('#result').hidden = false;
    $('#result-title').textContent = s.cancelled ? 'Restore stopped' : 'Restore finished';
    var opened = (s.loaded || 0) + (s.waiting || 0);
    var skippedCount = (s.skipped || []).length;
    if (!opened && skippedCount) {
      $('#result-text').textContent = 'No tabs were opened. ' + plural(skippedCount, 'selected tab') +
        (skippedCount === 1 ? ' was' : ' were') + ' skipped; the reasons are listed here.';
    } else {
      $('#result-text').textContent =
        'Opened ' + plural(opened, 'tab') + ': ' + (s.loaded || 0).toLocaleString() + ' loading now and ' +
        (s.waiting || 0).toLocaleString() + ' waiting. Click a waiting tab in the tab bar to load it.';
    }

    var boxes = [];
    if (s.inContainer) boxes.push(plural(s.inContainer, 'tab') + ' opened in their original containers.');
    if (s.containerFallback) boxes.push(plural(s.containerFallback, 'tab') + ' opened in the default container because their container no longer exists.');
    if (boxes.length) $('#result-text').textContent += ' ' + boxes.join(' ');

    var errs = $('#result-errors');
    errs.replaceChildren.apply(errs, (s.errors || []).map(function (e) { return h('li', { text: e }); }));

    var skipped = s.skipped || [];
    lastSkipped = skipped;
    $('#skipped-box').hidden = !skipped.length;
    $('#skipped-box').open = !opened && skipped.length > 0; // nothing opened: show why straight away
    if (skipped.length) {
      $('#skipped-sum').textContent = plural(skipped.length, 'tab') + ' skipped';
      var counts = {};
      skipped.forEach(function (k) { counts[k.reason] = (counts[k.reason] || 0) + 1; });
      var reasons = $('#skipped-reasons');
      reasons.replaceChildren.apply(reasons, Object.keys(counts).map(function (r) {
        return h('li', { text: counts[r].toLocaleString() + ' × ' + r });
      }));
      $('#skipped-text').value = skipped.map(function (k) { return k.url; }).join('\n');
    }
    $('#result').scrollIntoView({ block: 'nearest' });
  }

  async function copySkipped() {
    var text = lastSkipped.map(function (k) { return k.url; }).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      $('#copy-skipped').textContent = 'Copied';
    } catch (e) {
      var area = $('#skipped-text');
      area.select();
      document.execCommand('copy');
      $('#copy-skipped').textContent = 'Copied';
    }
    setTimeout(function () { $('#copy-skipped').textContent = 'Copy addresses'; }, 2000);
  }

  /* ------------------------------- wiring ----------------------------- */

  function wire() {
    $('#file').addEventListener('change', function (e) {
      var f = e.target.files[0];
      e.target.value = '';
      if (f) handleFile(f);
    });

    var depth = 0;
    window.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; document.body.classList.add('dragging'); });
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('dragleave', function () { if (--depth <= 0) { depth = 0; document.body.classList.remove('dragging'); } });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      depth = 0;
      document.body.classList.remove('dragging');
      var f = e.dataTransfer && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });

    $('#read-live').addEventListener('click', handleLive);
    $('#backup-json').addEventListener('click', function () { backupLive('json'); });
    $('#backup-html').addEventListener('click', function () { backupLive('html'); });

    $('#sel-all').addEventListener('click', function () { setAll(visibleGroups(), true); });
    $('#sel-none').addEventListener('click', function () { setAll(visibleGroups(), false); });
    $('#match-on').addEventListener('click', function () { setMatching(true); });
    $('#match-off').addEventListener('click', function () { setMatching(false); });

    $('#q').addEventListener('input', function (e) {
      clearTimeout(searchTimer);
      var value = e.target.value;
      searchTimer = setTimeout(function () { filter.text = value; applyFilter(); }, 120);
    });
    $('#age').addEventListener('change', function (e) {
      filter.age = e.target.value;
      applyFilter();
    });

    $('#show-closed-tabs').addEventListener('change', function (e) {
      showClosedTabs = e.target.checked;
      applyFilter();
      updateSummary();
    });

    document.querySelectorAll('input[name="loadMode"]').forEach(function (r) {
      r.addEventListener('change', function () {
        rollLoadIndexes();
        groups.forEach(refreshGroup);
      });
    });

    $('#save-json').addEventListener('click', function () { exportSelected('json'); });
    $('#save-html').addEventListener('click', function () { exportSelected('html'); });

    $('#snaps').addEventListener('toggle', function (e) { if (e.target.open) refreshSnaps(); });
    $('#snap-on').addEventListener('change', sendSettings);
    $('#snap-interval').addEventListener('change', sendSettings);
    $('#snap-now').addEventListener('click', async function () {
      var r = await send({ type: 'lsr-snap-now' });
      setStatus(r && r.saved ? 'Snapshot saved.' : 'Nothing has changed since the last snapshot.');
      refreshSnaps();
    });
    $('#snap-clear').addEventListener('click', async function () {
      if (!window.confirm('Delete all saved snapshots? This cannot be undone.')) return;
      await send({ type: 'lsr-snap-clear' });
      refreshSnaps();
    });

    $('#restore').addEventListener('click', startRestore);
    $('#stop').addEventListener('click', function () { browser.runtime.sendMessage({ type: 'lsr-cancel' }); });
    $('#copy-skipped').addEventListener('click', copySkipped);
    $('#use-containers').addEventListener('change', onContainerToggle);

    browser.runtime.onMessage.addListener(function (msg) {
      if (msg && msg.type === 'lsr-progress') renderProgress(msg.state);
    });

    // If a restore is still running (page was reopened), pick up its progress.
    browser.runtime.sendMessage({ type: 'lsr-status' }).then(function (s) {
      if (s && s.running) {
        $('#bar').hidden = false;
        renderProgress(s);
      }
    }).catch(function () {});
  }

  wire();
  refreshSnaps();
})();
