# Changelog

## Unreleased

- Requires Firefox 142 or newer (was 120). Mozilla requires the manifest's data-collection declaration for new add-on submissions, and that key is only valid from Firefox 140 on desktop and 142 on Android.

## 1.1.0

- **Renamed from Lazy Session Restore to Tab Nap.** The add-on id, saved-file format and stored snapshots are unchanged, so older backups and snapshots keep working.
- **Pick individual tabs.** Every tab has its own checkbox. A search box finds tabs by title or address across all windows, and *Select matching* / *Unselect matching* act on what you see.
- **Filter by last used** (past day, week, month, 3 months, older), using the times Firefox records.
- **Skip tabs that are already open or repeated**, on by default.
- **Container tabs** can be restored into their original containers (asks for the optional `cookies` permission only when you tick the option).
- **Recently closed tabs** from session files, the Scrounger and the live session can be listed and restored.
- **Automatic snapshots**: a rolling record of open windows and a copy of every closed window, kept inside the extension. A *Saved snapshots* panel opens, deletes and configures them. On by default; private windows are never saved.
- Requires Firefox 120 or newer.
- New permissions: `storage`, `unlimitedStorage`, `alarms`. Optional: `cookies`.

## 1.0.0

- First release: restore windows lazily from Firefox session files (`.jsonlz4`), session JSON, Session History Scrounger HTML, this extension's own JSON/HTML, or a list of links. One tab per window loads, the rest wait.
