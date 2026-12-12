/*
 * Lazy Session Restore: manager page.
 * Loads a session (file or live), lets you pick windows, and asks the
 * background page to restore them lazily. Needs the global `LSR`.
 */
(function () {
  'use strict';

  var MAX_TICKS = 48; // ticks drawn in a window's tab strip
  var MAX_ROWS = 1500; // rows listed when a window's tabs are expanded

  var groups = [];
  var selected = new Set();
  var running = false;
  var lastSkipped = [];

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

  function setStatus(msg, kind) {
    var s = $('#status');
    s.textContent = msg || '';
    s.dataset.kind = kind || '';
  }

  function loadMode() { return $('input[name="loadMode"]:checked').value; }
  function target() { return $('input[name="target"]:checked').value; }
  function selectedGroups() { return groups.filter(function (g) { return selected.has(g.id); }); }

  /* ------------------------- which tab loads ------------------------- */

  function pickLoadIndex(g) {
    var mode = loadMode();
    if (mode === 'first') return 0;
    if (mode === 'active') {
      var i = g.tabs.findIndex(function (t) { return t.active; });
      return i >= 0 ? i : 0;
    }
    return Math.floor(Math.random() * g.tabs.length);
  }

  function rollLoadIndexes() {
    groups.forEach(function (g) { g.loadIndex = pickLoadIndex(g); });
  }

  /* ----------------------------- rendering ---------------------------- */

  function fillStrip(strip, g) {
    var n = Math.min(g.tabs.length, MAX_TICKS);
    var lit = Math.min(n - 1, Math.floor((g.loadIndex * n) / g.tabs.length));
    var ticks = [];
    for (var k = 0; k < n; k++) ticks.push(h('i', { class: k === lit ? 'awake' : '' }));
    strip.replaceChildren.apply(strip, ticks);
  }

  function renderRows(g, strip) {
    var ul = h('ul', { class: 'rows' });
    var shown = Math.min(g.tabs.length, MAX_ROWS);
    for (var i = 0; i < shown; i++) {
      var t = g.tabs[i];
      ul.append(h('li', {},
        h('button', { type: 'button', class: 'row', dataset: { i: i }, 'aria-pressed': String(i === g.loadIndex) },
          h('span', { class: 'dot' }),
          h('span', { class: 't', text: t.title || t.url }),
          h('span', { class: 'u', text: t.url }))));
    }
    if (g.tabs.length > shown) {
      ul.append(h('li', { class: 'more', text: (g.tabs.length - shown).toLocaleString() + ' more tabs are not listed here but will still be restored.' }));
    }
    ul.addEventListener('click', function (e) {
      var b = e.target.closest('button.row');
      if (!b) return;
      g.loadIndex = Number(b.dataset.i);
      ul.querySelectorAll('button.row').forEach(function (r) { r.setAttribute('aria-pressed', String(r === b)); });
      fillStrip(strip, g);
    });
    return ul;
  }

  function renderGroup(g) {
    var cbId = 'cb-' + g.id;
    var cb = h('input', { type: 'checkbox', id: cbId });
    cb.checked = selected.has(g.id);

    var strip = h('span', { class: 'strip', 'aria-hidden': 'true' });
    fillStrip(strip, g);

    var firstTab = g.tabs.find(function (t) { return t.active; }) || g.tabs[0];
    var noteText = g.note || firstTab.title || firstTab.url;
    var sub = h('div', { class: 'win-sub' },
      h('span', { class: 'count', text: plural(g.tabs.length, 'tab') }),
      g.closedAt ? h('span', { text: 'Closed ' + fmtDate(g.closedAt) }) : null,
      h('span', { class: 'note-text', text: noteText }));

    var details = h('details', { class: 'tabs' }, h('summary', { text: 'Show tabs' }));
    var rendered = false;
    details.addEventListener('toggle', function () {
      if (details.open && !rendered) {
        rendered = true;
        details.append(renderRows(g, strip));
      }
    });

    var li = h('li', { class: 'win' + (cb.checked ? ' on' : '') },
      h('div', { class: 'win-head' },
        cb,
        h('div', {}, h('label', { class: 'win-name', for: cbId, text: g.label }), sub),
        strip),
      details);

    cb.addEventListener('change', function () {
      if (cb.checked) selected.add(g.id); else selected.delete(g.id);
      li.classList.toggle('on', cb.checked);
      updateSummary();
    });
    return li;
  }

  function renderList() {
    var ul = $('#windows');
    ul.replaceChildren.apply(ul, groups.map(renderGroup));
  }

  function updateSummary() {
    var sel = selectedGroups();
    var tabs = sel.reduce(function (n, g) { return n + g.tabs.length; }, 0);
    var summary = $('#summary');
    if (!sel.length) {
      summary.textContent = 'Nothing selected yet. Tick the windows you want back.';
    } else {
      var live = sel.length;
      summary.textContent = plural(sel.length, 'window') + ' selected with ' + plural(tabs, 'tab') + '. ' +
        plural(live, 'tab') + ' will load now; ' + Math.max(tabs - live, 0).toLocaleString() + ' will wait until you click them.';
    }
    $('#restore').disabled = running || !sel.length;
    $('#save-json').disabled = !sel.length;
    $('#save-html').disabled = !sel.length;
  }

  function showGroups(list, note, preselect) {
    groups = list;
    selected = new Set(list.filter(preselect).map(function (g) { return g.id; }));
    rollLoadIndexes();
    $('#source-note').textContent = note;
    $('#picker').hidden = false;
    $('#bar').hidden = false;
    $('#result').hidden = true;
    renderList();
    updateSummary();
    var smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('#picker').scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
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
      if (cont) note += ' ' + plural(cont, 'tab') + ' came from container tabs and will open in the default container.';
      setStatus('');
      showGroups(res.groups, note, function () { return true; });
    } catch (e) {
      setStatus(e && e.message ? e.message : String(e), 'error');
    }
  }

  async function readLive() {
    var own = browser.runtime.getURL('');
    var list = [];
    var wins = await browser.windows.getAll({ populate: true, windowTypes: ['normal'] });
    var n = 0;
    wins.forEach(function (w) {
      var tabs = (w.tabs || [])
        .filter(function (t) { return t.url && t.url.indexOf(own) !== 0; })
        .map(function (t) { return { url: t.url, title: t.title || '', pinned: !!t.pinned, active: !!t.active }; });
      if (tabs.length) list.push({ kind: 'open', label: 'Open window ' + (++n), tabs: tabs });
    });
    var closed = [];
    try {
      closed = await browser.sessions.getRecentlyClosed({ maxResults: 25 });
    } catch (e) { /* sessions API unavailable: only open windows */ }
    var c = 0;
    closed.forEach(function (s) {
      if (!s.window || !Array.isArray(s.window.tabs)) return;
      var tabs = s.window.tabs
        .filter(function (t) { return t.url; })
        .map(function (t) { return { url: t.url, title: t.title || '', pinned: !!t.pinned, active: !!t.active }; });
      if (!tabs.length) return;
      var g = { kind: 'closed', label: 'Closed window ' + (++c), tabs: tabs };
      var when = LSR.toMillis(s.lastModified);
      if (when) g.closedAt = when;
      list.push(g);
    });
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
        ? 'Closed windows are ticked. Firefox only remembers the last few closed windows (3 by default).'
        : 'No recently closed windows were found. Firefox only remembers the last few (3 by default), and none are kept after a restart.';
      setStatus('');
      showGroups(list, note, function (g) { return g.kind === 'closed'; });
    } catch (e) {
      setStatus(e && e.message ? e.message : String(e), 'error');
    }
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
    var sel = selectedGroups();
    if (!sel.length) return;
    var win = await browser.windows.getCurrent();
    var payload = sel.map(function (g) {
      return {
        label: g.label,
        loadIndex: g.loadIndex,
        tabs: g.tabs.map(function (t) { return { url: t.url, title: t.title, pinned: t.pinned, active: t.active }; })
      };
    });
    $('#result').hidden = true;
    setRunning(true);
    renderProgress({ total: 0, done: 0, windowsDone: 0, windowsTotal: sel.length, running: true });
    try {
      var res = await browser.runtime.sendMessage({
        type: 'lsr-restore',
        groups: payload,
        options: { target: target(), windowId: win.id, loadMode: loadMode() }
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
    $('#result-text').textContent =
      'Opened ' + plural(opened, 'tab') + ': ' + (s.loaded || 0).toLocaleString() + ' loading now and ' +
      (s.waiting || 0).toLocaleString() + ' waiting. Click a waiting tab in the tab bar to load it.';

    var errs = $('#result-errors');
    errs.replaceChildren.apply(errs, (s.errors || []).map(function (e) { return h('li', { text: e }); }));

    var skipped = s.skipped || [];
    lastSkipped = skipped;
    $('#skipped-box').hidden = !skipped.length;
    if (skipped.length) {
      $('#skipped-sum').textContent = plural(skipped.length, 'tab') + ' could not be opened';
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

    $('#sel-all').addEventListener('click', function () {
      selected = new Set(groups.map(function (g) { return g.id; }));
      renderList();
      updateSummary();
    });
    $('#sel-none').addEventListener('click', function () {
      selected = new Set();
      renderList();
      updateSummary();
    });

    document.querySelectorAll('input[name="loadMode"]').forEach(function (r) {
      r.addEventListener('change', function () {
        rollLoadIndexes();
        renderList();
      });
    });

    $('#save-json').addEventListener('click', function () { exportGroups(selectedGroups(), 'json'); });
    $('#save-html').addEventListener('click', function () { exportGroups(selectedGroups(), 'html'); });

    $('#restore').addEventListener('click', startRestore);
    $('#stop').addEventListener('click', function () { browser.runtime.sendMessage({ type: 'lsr-cancel' }); });
    $('#copy-skipped').addEventListener('click', copySkipped);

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
})();
