"""Regenerates the synthetic test fixtures (no personal data).

    pip install lz4
    python3 tests/fixtures/make_fixtures.py

The .jsonlz4 file is written with the reference lz4 library, so it checks our
JavaScript decoder against an independent encoder.
"""
import json, os, struct
import lz4.block

here = os.path.dirname(os.path.abspath(__file__))

BASE = 1796716000000          # "now" for the fixture: 3 days apart per article tab
DAY = 86400000

def tab(url, title, extra=None, history=()):
    entries = [{"url": u, "title": t} for u, t in history] + [{"url": url, "title": title}]
    t = {"entries": entries, "index": len(entries), "userContextId": 0, "hidden": False}
    t.update(extra or {})
    return t

session = {
    "version": ["sessionrestore", 1],
    "windows": [
        {   # open window: pinned tab, tab with history (index points at middle entry), unloaded tab
            "selected": 2,
            "tabs": [
                tab("https://pinned.example/", "Pinned", {"pinned": True}),
                {"entries": [{"url": "https://a.example/one", "title": "One"},
                             {"url": "https://a.example/two?x=1&y=2", "title": "Two & more"},
                             {"url": "https://a.example/three", "title": "Three"}], "index": 2},
                tab("about:support", "Troubleshooting Information"),
                {"entries": [], "userTypedValue": "https://typed.example/never-loaded", "index": 1},
            ],
            "_closedTabs": [{"state": tab("https://recently.closed/", ""), "title": "Closed tab title", "closedAt": 1796700000000}],
        }
    ],
    "_closedWindows": [
        {   # big closed window: repetitive on purpose so lz4 produces back-references
            "title": "Big closed window", "closedAt": 1796716650685, "selected": 40,
            "tabs": [tab("https://example.com/articles/%d" % i, "Article number %d about lazy loading" % i,
                         dict({"lastAccessed": BASE - i * 3 * DAY}, **({"userContextId": 1} if i == 7 else {}))) for i in range(1, 61)]
                    + [tab("about:reader?url=https%3A%2F%2Freader.example%2Fpost", "Reader view")],
        },
        {"title": "Tiny", "closedAt": 1796658025603, "selected": 1, "tabs": [tab("https://tiny.example/", "Tiny")]},
    ],
    "cookies": [{"host": "secret.example", "name": "never", "value": "read"}],
}

raw = json.dumps(session, separators=(",", ":")).encode("utf-8")
open(os.path.join(here, "recovery.json"), "wb").write(raw)
block = lz4.block.compress(raw, store_size=False)
open(os.path.join(here, "recovery.jsonlz4"), "wb").write(b"mozLz40\0" + struct.pack("<I", len(raw)) + block)
print("recovery.json", len(raw), "bytes -> recovery.jsonlz4", 12 + len(block), "bytes")

# --- HTML in the layout of the Session History Scrounger
def p(title, url, date=None):
    d = f" <span>[{date}]</span>" if date else ""
    return f'<p><strong>{title}</strong>{d}<br><a href="{url}" target="_blank">{url}</a></p>'

def esc(s): return s.replace("&", "&amp;")

def scr_tab(n, title, url, hist, label=None):
    back = "".join(p(esc(t), esc(u)) for t, u in hist)
    return (f'<h4>{label or "Tab %d" % n}</h4>\n<div class="urllist">\n  {p(esc(title), esc(url), "8/10/2026, 10:53:02 pm")}\n'
            f'  <div class="backhist"><span class="bhtoggle" onclick="toggleBH(this);">&larr; Back-Forward History:</span>\n<div>\n{back}\n</div></div>\n</div>\n')

html = ['<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><title>Extracted Session History</title></head><body>',
        '<div id="scrounged"><h1>Session History</h1>', '<p><em>Extracted from</em> recovery.jsonlz4</p>', '<div>', '<h2>Open Windows</h2>',
        '<h3 style="border-bottom:1px solid #000">Open Window 1</h3>', '<div style="margin-left:2.25em">',
        scr_tab(1, "Page One & Friends", "https://a.example/one?x=1&y=2", [("Old page", "https://old.example/"), ("Older", "https://older.example/")]),
        scr_tab(2, "Container tab", "https://c.example/", [], "Tab 2 [Container ID 1]"),
        scr_tab(3, "Support", "about:support", []),
        '</div>', '<h2>Closed Windows</h2>',
        '<h3 style="border-bottom:1px solid #000">Closed Window 1</h3>', '<div style="margin-left:2.25em">',
        scr_tab(1, "Closed A", "https://closed.example/a", [("History must not become a tab", "https://history.example/")]),
        scr_tab(2, "Closed B", "https://closed.example/b", []),
        '<h4>(Closed Tabs)</h4>',
        scr_tab(1, "Recently closed tab", "https://recently.closed/", [], "Closed Tab 1"),
        '</div>', '</div></div></body></html>']
open(os.path.join(here, "scrounger.html"), "wb").write(("\ufeff" + "\n".join(html)).encode("utf-8"))
print("scrounger.html written")
