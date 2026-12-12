# Lazy Session Restore

A Firefox extension that brings back big windows and sessions **without loading every tab**.

Firefox's own *Restore previous session* / *Reopen all tabs* loads (or tries to load) every tab at once. With 60+ tabs that fills your RAM and Firefox crashes. This extension restores a window the way Firefox does on a normal startup with "load tabs on demand": **one tab loads, all the others appear in the tab bar with their titles but stay asleep** until you click them.

## What it does

1. You give it a session: a file, or the live session of the Firefox you are running.
2. It lists every window it finds (*Open window 1*, *Closed window 1*, *Closed window 2* …) with a tab count and a small tab strip.
3. You tick the windows you want back.
4. It opens each one as a new window, with one tab loading and every other tab **discarded** (shown in the tab bar, nothing loaded, almost no memory used).

Tab order, pinned state and titles are kept. You choose which tab loads: a random one, the one that was active, the first one, or any tab you click in the list.

## Where to get a session from

| Source | How |
|---|---|
| **Firefox's own session file** | Drop `recovery.jsonlz4`, `previous.jsonlz4` or `recovery.baklz4` straight in. No conversion needed. |
| **This Firefox, right now** | Press *Read current session*. Shows open windows and the windows you closed recently (no file needed). |
| **JSON / HTML from this extension** | Use *Back up everything* (or *Save the selected windows*) to write a file you can load later. |
| **Session JSON** | A decompressed `recovery.json` / `sessionstore` JSON. |
| **Session History Scrounger HTML** | The `.html` the [Session History Scrounger](https://www.jeffersonscher.com/ffu/scrounger.html) produces. Back/forward history is ignored; only the tabs are restored. |
| **Other HTML or text** | A bookmarks export, a page of links, or a text file with one address per line becomes a single window. |

### Finding Firefox's own session file

Open `about:support`, click **Open Folder** next to *Profile Folder*, then open `sessionstore-backups`:

- `recovery.jsonlz4`: the live session, rewritten every ~15 seconds
- `previous.jsonlz4`: the session as it was before the last restart
- `recovery.baklz4`: the backup before that

**Copy the file somewhere else first** and load the copy. Closed windows are in there too, which is how you get back a window you closed hours ago.

> **Privacy:** these files contain your open pages, history and often **cookies**. Never commit one to a public repository. A `private/` folder is already in `.gitignore` for that.

## Install

Firefox only runs unsigned extensions temporarily, so pick one of these:

**Quick try (lasts until you restart Firefox)**
1. Open `about:debugging#/runtime/this-firefox`
2. *Load Temporary Add-on…* and choose `extension/manifest.json` (or the built `.zip`)
3. Click the toolbar button to open the manager

**Permanent**
- **Sign it for free** on [addons.mozilla.org](https://addons.mozilla.org/developers/) as *"On your own"* (unlisted). Change the `id` in `extension/manifest.json` to one of your own first, then:
  ```bash
  npm install
  npx web-ext sign --source-dir extension --channel=unlisted \
      --api-key=<JWT issuer> --api-secret=<JWT secret>
  ```
  Install the `.xpi` it produces. It keeps working and updates only when you say so.
- Or use **Firefox Developer Edition / Nightly / ESR**, set `xpinstall.signatures.required` to `false` in `about:config`, and install the `.zip`.

## Using it

1. Click the toolbar button. The manager opens in a tab.
2. Drop a session file anywhere on the page, or press **Read current session**.
3. Tick the windows you want. Open a window's **Show tabs** list to see what is inside. The amber tick in its strip, and amber dot in its list, is the tab that will load. Click any row to pick a different one.
4. Choose **A new window for each selection** (default) or **In this window**.
5. Press **Restore selected windows**. A progress bar shows each tab as it is created; **Stop** cancels. Restoring continues in the background even if you close the manager tab.

Skipped tabs are listed afterwards with the reason, plus a *Copy addresses* button so nothing is lost.

## How it works

For each window the extension calls `windows.create` with one URL (that tab loads normally), then `tabs.create({ discarded: true, title })` for the rest, with explicit positions so the original order is rebuilt. Discarded tabs are exactly what Firefox's own on-demand session restore creates: they exist in the tab bar, but no page, process or memory is allocated until you select them.

Firefox's session files use Mozilla's `mozLz40` container (an LZ4 block with a small header). `extension/lib/lsr.js` contains a small decoder for it, so no external library is needed and nothing is sent anywhere.

## Limitations

- **Back/forward history is not restored.** The WebExtension API cannot write history entries; each tab restarts with just its current page.
- **Container tabs open in the default container.** The extension notes how many tabs this affects when you load a file.
- **`about:` pages, `file:` pages and similar are skipped** (e.g. `about:support`). Firefox does not let extensions open them. They are listed after the restore so you can open them by hand. `about:reader` tabs are converted back to the original article address.
- **Firefox only remembers a few closed windows** in a live session (3 by default; raise `browser.sessionstore.max_windows_undo` in `about:config`), and forgets them on restart. For older windows, use the session file.
- **Tab groups, window size and position** are not restored.
- The Session History Scrounger HTML has no "active tab" information, so *The one that was active* loads the first tab for those files.

## Permissions and privacy

- `tabs`: read the titles and addresses of your tabs (for backups) and create tabs.
- `sessions`: read recently closed windows.

The extension makes no network requests and has no analytics. Files you load are read in the page and never uploaded.

## Development

```bash
npm install
npm test        # unit tests (Node 18+), no browser needed
npm run lint    # Mozilla's web-ext linter
npm start       # run in a temporary Firefox profile
npm run build   # produces web-ext-artifacts/*.zip
```

```
extension/
  manifest.json
  background.js          restore engine (runs in the background)
  lib/lsr.js             lz4 decoder, file parsers, exporters, URL rules
  manager/               the page that opens from the toolbar button
tests/
  fixtures/              synthetic sessions; make_fixtures.py regenerates them
```

All test fixtures are synthetic. The `.jsonlz4` fixture is written with the reference `lz4` encoder, so the decoder is checked against an independent implementation.

## Uploading to GitHub

```bash
cd lazy-session-restore
git init -b main
git add .
git commit -m "Lazy Session Restore 1.0.0"
git remote add origin https://github.com/<you>/lazy-session-restore.git
git push -u origin main
```

Before publishing, put your own name in `LICENSE`, and change the `id` in `extension/manifest.json`.

## License

MIT. See [LICENSE](LICENSE).
