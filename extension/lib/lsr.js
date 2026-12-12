/*
 * Tab Nap: shared helpers.
 *
 * Loaded as a plain script by the background page and the manager page,
 * and with require() by the Node tests. No browser APIs are used here, so
 * everything in this file can be tested without Firefox.
 *
 * Data model used everywhere:
 *   Group = { id, kind: 'open' | 'closed' | 'saved', label, note?, closedAt?, tabs: Tab[] }
 *   Tab   = { url, title, pinned, active, containerId? }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LSR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Written into exported files. It keeps its original value so files saved before the
  // project was renamed are still recognised.
  const FORMAT = 'lazy-session-restore';

  /* ------------------------------------------------------------------ *
   * Mozilla lz4 files (recovery.jsonlz4, previous.jsonlz4, *.baklz4 ...)
   * Layout: "mozLz40\0" + uint32 LE decompressed size + one LZ4 block.
   * ------------------------------------------------------------------ */

  const MOZ_MAGIC = [0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0x00];

  function isMozLz4(bytes) {
    if (!bytes || bytes.length < 12) return false;
    for (let i = 0; i < 8; i++) if (bytes[i] !== MOZ_MAGIC[i]) return false;
    return true;
  }

  function corrupt(why) {
    return new Error('This lz4 file is damaged or truncated' + (why ? ' (' + why + ')' : '') + '.');
  }

  function lz4Block(src, start, outSize) {
    const out = new Uint8Array(outSize);
    const end = src.length;
    let sp = start;
    let dp = 0;
    while (sp < end) {
      const token = src[sp++];
      let litLen = token >>> 4;
      if (litLen === 15) {
        let b;
        do {
          if (sp >= end) throw corrupt('literal length');
          b = src[sp++];
          litLen += b;
        } while (b === 255);
      }
      if (sp + litLen > end || dp + litLen > outSize) throw corrupt('literals');
      out.set(src.subarray(sp, sp + litLen), dp);
      sp += litLen;
      dp += litLen;
      if (sp >= end) break; // the last sequence only has literals
      if (sp + 2 > end) throw corrupt('offset');
      const offset = src[sp] | (src[sp + 1] << 8);
      sp += 2;
      if (offset === 0 || offset > dp) throw corrupt('bad offset');
      let matchLen = token & 15;
      if (matchLen === 15) {
        let b;
        do {
          if (sp >= end) throw corrupt('match length');
          b = src[sp++];
          matchLen += b;
        } while (b === 255);
      }
      matchLen += 4;
      if (dp + matchLen > outSize) throw corrupt('match');
      let from = dp - offset;
      if (offset >= matchLen) {
        out.copyWithin(dp, from, from + matchLen);
        dp += matchLen;
      } else {
        for (let i = 0; i < matchLen; i++) out[dp++] = out[from++]; // overlapping copy
      }
    }
    if (dp !== outSize) throw corrupt('size mismatch');
    return out;
  }

  function decompressMozLz4(bytes) {
    if (!isMozLz4(bytes)) throw new Error('Not a Mozilla lz4 file.');
    const size = (bytes[8] | (bytes[9] << 8) | (bytes[10] << 16) | (bytes[11] << 24)) >>> 0;
    if (size > 0x7fffffff) throw corrupt('size');
    return lz4Block(bytes, 12, size);
  }

  /* ------------------------------------------------------------------ *
   * Small helpers
   * ------------------------------------------------------------------ */

  function decodeText(bytes) {
    return new TextDecoder('utf-8').decode(bytes); // also drops a leading BOM
  }

  const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

  function decodeEntities(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (m, e) {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try {
          return String.fromCodePoint(cp);
        } catch (err) {
          return m;
        }
      }
      const v = NAMED_ENTITIES[e.toLowerCase()];
      return v !== undefined ? v : m;
    });
  }

  function htmlText(s) {
    return decodeEntities(String(s).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Timestamps come as seconds or milliseconds depending on the source. */
  function toMillis(v) {
    if (typeof v !== 'number' || !isFinite(v) || v <= 0) return undefined;
    return v < 1e11 ? v * 1000 : v;
  }

  /* ------------------------------------------------------------------ *
   * Turning parsed data into groups
   * ------------------------------------------------------------------ */

  /** One tab from Firefox's session store, from our own format, or from tabs.Tab. */
  function normTab(t) {
    if (typeof t === 'string') return { url: t, title: '', pinned: false, active: false };
    if (!t || typeof t !== 'object') return null;
    let url = t.url;
    let title = t.title;
    if (Array.isArray(t.entries) && t.entries.length) {
      // `index` is 1-based and points at the entry the tab was showing.
      const n = t.entries.length;
      const idx = Math.min(Math.max(Number(t.index) || n, 1), n);
      const entry = t.entries[idx - 1] || {};
      url = url || entry.url;
      title = title || entry.title;
    }
    if (!url && t.userTypedValue) url = t.userTypedValue; // tab that never finished loading
    if (!url) return null;
    const tab = { url: String(url), title: String(title || ''), pinned: !!t.pinned, active: !!t.active };
    const container = Number(t.userContextId || t.containerId);
    if (container > 0) tab.containerId = container;
    const used = toMillis(Number(t.lastAccessed));
    if (used) tab.lastAccessed = used;
    return tab;
  }

  const KINDS = ['open', 'closed', 'saved', 'closedTabs'];

  function groupsFromObject(obj) {
    const groups = [];
    const counters = { open: 0, closed: 0, saved: 0, closedTabs: 0 };

    function addWindows(list, defaultKind) {
      list.forEach(function (w) {
        if (!w || typeof w !== 'object') return;
        const kind = KINDS.indexOf(w.kind) >= 0 ? w.kind : defaultKind;
        counters[kind]++;
        const tabs = [];
        (Array.isArray(w.tabs) ? w.tabs : []).forEach(function (raw, i) {
          const tab = normTab(raw);
          if (!tab) return;
          // Firefox stores the selected tab of a window as a 1-based number.
          if (!tab.active && w.selected === i + 1) tab.active = true;
          tabs.push(tab);
        });
        const word = kind === 'open' ? 'Open window' : kind === 'closed' ? 'Closed window'
          : kind === 'closedTabs' ? 'Recently closed tabs' : 'Saved window';
        const label = w.label || word + ' ' + counters[kind];
        if (tabs.length) {
          const group = { kind: kind, label: label, tabs: tabs };
          const note = w.note || w.title;
          if (note) group.note = String(note);
          const closedAt = toMillis(w.closedAt);
          if (closedAt) group.closedAt = closedAt;
          groups.push(group);
        }
        // Tabs the person closed in this window: kept as their own optional group.
        const extra = [];
        (Array.isArray(w._closedTabs) ? w._closedTabs : []).forEach(function (item) {
          const tab = normTab(item && item.state ? item.state : item);
          if (!tab) return;
          if (!tab.title && item && item.title) tab.title = String(item.title);
          extra.push(tab);
        });
        if (extra.length) groups.push({ kind: 'closedTabs', label: 'Recently closed tabs from ' + label, tabs: extra });
      });
    }

    if (Array.isArray(obj)) {
      if (obj.length && obj.every(function (x) { return x && Array.isArray(x.tabs); })) {
        addWindows(obj, 'open');
      } else {
        addWindows([{ kind: 'saved', tabs: obj }], 'saved');
      }
    } else if (obj && typeof obj === 'object') {
      if (Array.isArray(obj.windows)) addWindows(obj.windows, 'open');
      if (Array.isArray(obj._closedWindows)) addWindows(obj._closedWindows, 'closed');
    }
    return groups;
  }

  /* ------------------------------------------------------------------ *
   * HTML inputs
   * ------------------------------------------------------------------ */

  /** The JSON block our own HTML export carries. */
  function extractEmbedded(text) {
    const m = /<script[^>]*\bid=["']lsr-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(text);
    return m ? JSON.parse(m[1]) : null;
  }

  /**
   * Mozilla "Session History Scrounger" (jeffersonscher.com/ffu/scrounger.html).
   * Layout: <h3>Open Window 1</h3> ... <h4>Tab 1</h4><div class="urllist">
   * <p><strong>title</strong> <span>[date]</span><br><a href="url">..</a></p>
   * <div class="backhist">... back/forward entries ...</div></div>
   * Only the first <p> after each "Tab N" heading is the tab itself; everything
   * in .backhist is history and must not become tabs. "Closed Tab N" entries
   * (recently closed tabs) are ignored.
   */
  function groupsFromScrounger(text) {
    const groups = [];
    let cur = null;
    let expect = null; // 'tab' or 'closed': the next <p> is that kind of tab
    let container = 0;
    const re = /<h3\b[^>]*>([\s\S]*?)<\/h3>|<h4\b[^>]*>([\s\S]*?)<\/h4>|<p\b[^>]*>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = re.exec(text))) {
      if (m[1] !== undefined) {
        const label = htmlText(m[1]);
        cur = { kind: /closed/i.test(label) ? 'closed' : 'open', label: label, tabs: [], closedTabs: [] };
        groups.push(cur);
        expect = null;
      } else if (m[2] !== undefined) {
        const heading = htmlText(m[2]);
        const tm = /^Tab\s+\d+(?:\s*\[Container ID (\d+)\])?/i.exec(heading);
        expect = !cur ? null : tm ? 'tab' : /^Closed Tab\s+\d+/i.test(heading) ? 'closed' : null;
        container = tm && tm[1] ? Number(tm[1]) : 0;
      } else if (expect) {
        const a = /<a\b[^>]*\bhref="([^"]*)"/i.exec(m[3]);
        const s = /<strong>([\s\S]*?)<\/strong>/i.exec(m[3]);
        if (a) {
          const tab = { url: decodeEntities(a[1]), title: s ? htmlText(s[1]) : '', pinned: false, active: false };
          if (container > 0) tab.containerId = container;
          (expect === 'tab' ? cur.tabs : cur.closedTabs).push(tab);
        }
        expect = null;
      }
    }
    const out = [];
    groups.forEach(function (g) {
      const closedTabs = g.closedTabs;
      delete g.closedTabs;
      if (g.tabs.length) out.push(g);
      if (closedTabs.length) out.push({ kind: 'closedTabs', label: 'Recently closed tabs from ' + g.label, tabs: closedTabs });
    });
    return out;
  }

  /** Any other HTML (bookmark exports, link pages): headings start groups, links are tabs. */
  function groupsFromGenericHtml(text) {
    if (typeof DOMParser === 'undefined') throw new Error('Reading plain HTML link pages only works inside Firefox.');
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const groups = [];
    let cur = null;
    doc.querySelectorAll('h1,h2,h3,h4,a[href]').forEach(function (el) {
      if (/^H\d$/.test(el.tagName)) {
        cur = { kind: 'saved', label: (el.textContent || '').trim() || 'Group ' + (groups.length + 1), tabs: [] };
        groups.push(cur);
      } else {
        if (el.closest('h1,h2,h3,h4')) return;
        const url = el.getAttribute('href') || '';
        if (!/^(https?|ftp):/i.test(url)) return;
        if (!cur) {
          cur = { kind: 'saved', label: 'Links', tabs: [] };
          groups.push(cur);
        }
        cur.tabs.push({ url: url, title: (el.textContent || '').trim(), pinned: false, active: false });
      }
    });
    return groups.filter(function (g) { return g.tabs.length; });
  }

  function groupsFromText(text) {
    const urls = text.match(/\b(?:https?|ftp):\/\/[^\s<>"']+/gi) || [];
    if (!urls.length) return [];
    return [{
      kind: 'saved',
      label: 'Addresses from text file',
      tabs: urls.map(function (u) { return { url: u, title: '', pinned: false, active: false }; })
    }];
  }

  function finalize(groups) {
    const out = groups.filter(function (g) { return g && Array.isArray(g.tabs) && g.tabs.length; });
    out.forEach(function (g, i) {
      g.id = 'g' + i;
      g.kind = g.kind || 'saved';
    });
    return out;
  }

  /**
   * Work out what a dropped file is and return its windows.
   * Accepts: Firefox's own *.jsonlz4 / *.baklz4, sessionstore JSON,
   * JSON or HTML written by this extension, Session History Scrounger HTML,
   * generic HTML link pages, and plain text with one address per line.
   */
  function parseFile(bytes) {
    let text;
    let via;
    if (isMozLz4(bytes)) {
      text = decodeText(decompressMozLz4(bytes));
      via = 'Firefox session file';
    } else {
      text = decodeText(bytes);
    }
    const head = text.trimStart();
    let groups = [];
    if (head[0] === '{' || head[0] === '[') {
      let obj;
      try {
        obj = JSON.parse(head);
      } catch (e) {
        throw new Error('This looks like JSON but could not be read: ' + e.message);
      }
      groups = groupsFromObject(obj);
      via = via || (obj && obj.format === FORMAT ? 'Tab Nap JSON' : 'session JSON');
    } else {
      const embedded = extractEmbedded(head);
      if (embedded) {
        groups = groupsFromObject(embedded);
        via = 'Tab Nap HTML';
      } else if (/id=["']scrounged["']|Extracted Session History/i.test(head.slice(0, 4000))) {
        groups = groupsFromScrounger(head);
        via = 'Session History Scrounger HTML';
      } else if (/<a\s[^>]*href=/i.test(head)) {
        groups = groupsFromGenericHtml(head);
        via = 'HTML page of links';
      } else {
        groups = groupsFromText(head);
        via = 'list of addresses';
      }
    }
    groups = finalize(groups);
    if (!groups.length) throw new Error('No windows or tabs were found in this file.');
    return { groups: groups, via: via };
  }

  /* ------------------------------------------------------------------ *
   * Exporting
   * ------------------------------------------------------------------ */

  function buildExport(groups, extra) {
    return Object.assign(
      { format: FORMAT, version: 1, exportedAt: new Date().toISOString() },
      extra || {},
      {
        windows: groups.map(function (g) {
          const w = { kind: g.kind, label: g.label };
          if (g.note) w.note = g.note;
          if (g.closedAt) w.closedAt = g.closedAt;
          w.tabs = g.tabs.map(function (t) {
            const o = { url: t.url };
            if (t.title) o.title = t.title;
            if (t.pinned) o.pinned = true;
            if (t.active) o.active = true;
            if (t.containerId) o.containerId = t.containerId;
            if (t.lastAccessed) o.lastAccessed = t.lastAccessed;
            return o;
          });
          return w;
        })
      }
    );
  }

  function toJson(groups, extra) {
    return JSON.stringify(buildExport(groups, extra), null, 2);
  }

  const HTML_CSS =
    ':root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem}' +
    'h2{margin:2rem 0 .25rem}h2 small{font-weight:400;opacity:.7;font-size:.8em}ol{padding-left:1.6rem}li{margin:.15rem 0}' +
    'a{word-break:break-all}.n{opacity:.7;margin:0}';

  function toHtml(groups, extra) {
    const data = buildExport(groups, extra);
    const total = data.windows.reduce(function (n, w) { return n + w.tabs.length; }, 0);
    // Keep the embedded JSON from ever closing the script element.
    const json = JSON.stringify(data)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const out = [];
    out.push('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n');
    out.push('<meta name="viewport" content="width=device-width, initial-scale=1">\n');
    out.push('<title>Firefox session ' + escapeHtml(data.exportedAt.slice(0, 10)) + '</title>\n');
    out.push('<style>' + HTML_CSS + '</style>\n</head>\n<body>\n');
    out.push('<h1>Firefox session</h1>\n<p>Saved ' + escapeHtml(data.exportedAt) + ': ' + data.windows.length +
      ' windows, ' + total + ' tabs. Open this file in the Tab Nap extension to bring windows back without loading every tab.</p>\n');
    data.windows.forEach(function (w) {
      out.push('<h2>' + escapeHtml(w.label) + ' <small>' + w.tabs.length + ' tabs</small></h2>\n');
      if (w.note) out.push('<p class="n">' + escapeHtml(w.note) + '</p>\n');
      out.push('<ol>\n');
      w.tabs.forEach(function (t) {
        const label = escapeHtml(t.title || t.url);
        if (/^(https?|ftp):/i.test(t.url)) {
          out.push('<li><a href="' + escapeHtml(t.url) + '" rel="noopener noreferrer">' + label + '</a></li>\n');
        } else {
          out.push('<li>' + label + '</li>\n');
        }
      });
      out.push('</ol>\n');
    });
    out.push('<script id="lsr-data" type="application/json">' + json + '</script>\n</body>\n</html>\n');
    return out.join('');
  }

  /* ------------------------------------------------------------------ *
   * Searching and filtering tabs
   * ------------------------------------------------------------------ */

  const DAY_MS = 86400000;
  /** [minimum age, maximum age] in ms of "last used" for each filter choice. */
  const AGE_RANGES = {
    day: [0, DAY_MS],
    week: [0, 7 * DAY_MS],
    month: [0, 30 * DAY_MS],
    quarter: [0, 90 * DAY_MS],
    older: [90 * DAY_MS, Infinity]
  };

  /**
   * Does a tab pass the search text (every word must appear in the title or
   * address) and the "last used" choice? Tabs with no known last-used time
   * never pass an age filter.
   */
  function tabMatches(tab, text, age, now) {
    const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      const hay = ((tab.title || '') + ' ' + (tab.url || '')).toLowerCase();
      for (let i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
    }
    const range = AGE_RANGES[age];
    if (range) {
      if (!tab.lastAccessed) return false;
      const used = (now || Date.now()) - tab.lastAccessed;
      if (used < range[0] || used > range[1]) return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   * Automatic snapshots
   * ------------------------------------------------------------------ */

  /** Short fingerprint of the tabs in some windows (FNV-1a), to spot "nothing changed". */
  function signature(windows) {
    let h = 0x811c9dc5;
    function feed(str) {
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
    windows.forEach(function (w) {
      feed('\u0001');
      w.tabs.forEach(function (t) { feed(t.url); feed('\u0002'); });
    });
    return h.toString(16);
  }

  const HOUR_MS = 3600000;

  /**
   * Which saved snapshots to keep. Automatic snapshots are thinned like backups:
   * everything from the last hour, then the fullest one per hour for a day, then
   * the fullest one per day for two weeks. (Fullest, so a fresh start with one
   * tab never pushes out a snapshot of a big session.) Archived closed windows
   * are kept for 60 days, at most 40 of them. Returns the list to keep, newest first.
   */
  function pruneSnapshots(list, now, opts) {
    const o = Object.assign({
      recentMs: HOUR_MS,
      hourlyMs: 24 * HOUR_MS,
      dailyMs: 14 * DAY_MS,
      closedMax: 40,
      closedMaxAgeMs: 60 * DAY_MS
    }, opts || {});
    const byNewest = function (a, b) { return b.time - a.time; };
    const auto = list.filter(function (s) { return s.source !== 'closed'; }).sort(byNewest);
    const closed = list.filter(function (s) { return s.source === 'closed'; }).sort(byNewest);

    const keep = [];
    const fullest = new Map();
    auto.forEach(function (s) {
      const age = now - s.time;
      let bucket;
      if (age <= o.recentMs) { keep.push(s); return; }
      if (age <= o.hourlyMs) bucket = 'h' + Math.floor(s.time / HOUR_MS);
      else if (age <= o.dailyMs) bucket = 'd' + Math.floor(s.time / DAY_MS);
      else return;
      const cur = fullest.get(bucket);
      if (!cur || s.tabCount > cur.tabCount) fullest.set(bucket, s); // newest wins ties
    });
    fullest.forEach(function (s) { keep.push(s); });

    const keptClosed = closed
      .filter(function (s) { return now - s.time <= o.closedMaxAgeMs; })
      .slice(0, o.closedMax);
    return keep.concat(keptClosed).sort(byNewest);
  }

  /* ------------------------------------------------------------------ *
   * Which addresses can an extension open?
   * ------------------------------------------------------------------ */

  /** Firefox refuses about:, file:, data:, chrome: ... when an extension opens a tab. */
  function prepareUrl(raw) {
    let url = String(raw || '').trim();
    if (!url) return { ok: false, reason: 'empty address' };
    const reader = /^about:reader\?url=(.+)$/i.exec(url);
    if (reader) {
      try {
        url = decodeURIComponent(reader[1]);
      } catch (e) {
        url = reader[1];
      }
    }
    if (/^about:(blank|newtab|home|sessionrestore|privatebrowsing)\b/i.test(url)) {
      return { ok: false, reason: 'blank or new-tab page' };
    }
    if (/^(https?|ftp):\/\//i.test(url)) return { ok: true, url: url };
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url);
    if (!scheme) return { ok: false, reason: 'address has no scheme' };
    const s = scheme[1].toLowerCase();
    if (s === 'about') return { ok: false, reason: 'Firefox does not let extensions open about: pages' };
    if (s === 'file') return { ok: false, reason: 'Firefox does not let extensions open file: pages' };
    return { ok: false, reason: 'Firefox does not let extensions open ' + s + ': addresses' };
  }

  return {
    FORMAT: FORMAT,
    isMozLz4: isMozLz4,
    decompressMozLz4: decompressMozLz4,
    parseFile: parseFile,
    groupsFromObject: groupsFromObject,
    groupsFromScrounger: groupsFromScrounger,
    finalize: finalize,
    buildExport: buildExport,
    toJson: toJson,
    toHtml: toHtml,
    prepareUrl: prepareUrl,
    tabMatches: tabMatches,
    signature: signature,
    pruneSnapshots: pruneSnapshots,
    toMillis: toMillis,
    decodeEntities: decodeEntities
  };
});
