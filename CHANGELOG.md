# Changelog

## Unreleased

- **Snapshot health and visibility.** The *Saved snapshots* panel now shows a health line (when the last successful snapshot was taken, how many snapshots exist) and a plain warning if snapshots are off, stale (no successful write in over a day), or the last write failed. A failed write is stored under `lsr_snap_health` and shown plainly instead of being lost in the console, and a later successful write clears it. The toolbar button's tooltip shows the last snapshot.
- **Versioned stored data.** Snapshots and settings now carry a `schema` number (1). Records without one are treated as version 1, unknown extra fields are tolerated, and data from a newer schema version is refused without being deleted, so upgrading never loses snapshots this code cannot read.

## 1.1.1

- **Fixed: snapshots did not work in 1.1.0.** The manifest left out the `storage`, `unlimitedStorage` and `alarms` permissions, so the background script stopped at startup: the *Saved snapshots* panel stayed empty and no snapshot or closed-window archive was ever taken. Everything else (restoring, searching, containers) was unaffected.
- **Fixed: pinned tabs that were not the one loading were skipped.** Firefox refuses to create a tab that is both pinned and waiting, so such tabs are now created waiting and pinned afterwards.
- A restore that opens nothing (every selected tab already open, for example) now says so and shows the reasons straight away, instead of "Opened 0 tabs".
- Requires Firefox 142 or newer (was 120). Mozilla requires the manifest's data-collection declaration for new add-on submissions, and that key is only valid from Firefox 140 on desktop and 142 on Android.
- New end-to-end tests run the extension in a real Firefox (`npm run test:e2e`, and in CI). A manifest test now checks that the permissions match what the code uses.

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
