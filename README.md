# Tab Nap

Restore Firefox windows and tabs **selectively and lazily**, and keep a safety net for windows Firefox itself has forgotten.

Pick a window from a session file, from your running Firefox or from Tab Nap's own snapshots, tick only the tabs you want, and Tab Nap opens each window with **one tab loaded while all the others wait in the tab bar** (with their titles) until you click them.

## What Firefox already does, and what Tab Nap adds

Firefox can already reopen a recently closed window lazily, so lazy loading alone is not the point. Tab Nap is for what Firefox does not do. These results were measured in Firefox 162 with its default settings; [docs/FIREFOX-BEHAVIOUR.md](docs/FIREFOX-BEHAVIOUR.md) has the details and the limits of the measurement.

| Situation | Firefox on its own | With Tab Nap |
|---|---|---|
| Reopen a recently closed window | Lazy: of 30 tabs, 1 loaded and 29 waiting | The same, and you choose which tabs |
| "Restore all" recently closed tabs | Every tab loads at once | One tab loads, the rest wait |
| How much it remembers | The last 5 closed windows and 25 closed tabs | Every closed window it sees, for up to 60 days (at most 40), plus rolling snapshots |
| After a restart | Closed windows are forgotten, unless Firefox is set to restore your previous session | The archive and snapshots survive restarts |
| A session file such as `recovery.jsonlz4` | No way to open it and pick from it | Drop it in, then tick what you want |
| Choosing tabs, searching, filtering by last used | Not possible | Yes |

## What it does

1. You give it a session: a file, the live session of the Firefox you are running, or one of the snapshots the extension keeps for you.
2. It lists every window it finds (*Open window 1*, *Closed window 1*, *Closed window 2* …) with a tab count and a small tab strip.
3. You tick the windows (or just some of their tabs) you want back.
4. It opens each one as a new window, with one tab loading and every other tab **discarded** (shown in the tab bar, nothing loaded, almost no memory used).

Tab order, pinned state and titles are kept. You can restore whole windows or only the tabs you tick, and you choose which tab loads: a random one, the one that was active, the first one, or any tab you click in the list.

## Where to get a session from

| Source | How |
|---|---|
| **Firefox's own session file** | Drop `recovery.jsonlz4`, `previous.jsonlz4` or `recovery.baklz4` straight in. No conversion needed. |
| **This Firefox, right now** | Press *Read current session*. Shows open windows and the windows you closed recently (no file needed). |
| **Saved snapshots** | The extension's own automatic record of your windows (see [Snapshots](#snapshots-a-safety-net)). Nothing to find or copy. |
| **JSON / HTML from this extension** | Use *Back up everything* (or *Save the selected windows*) to write a file you can load later. |
| **Session JSON** | A decompressed `recovery.json` / `sessionstore` JSON (for example the text the Scrounger shows in its box, saved as a `.json` file). |
| **Session History Scrounger HTML** | The `.html` the [Session History Scrounger](https://www.jeffersonscher.com/ffu/scrounger.html) saves. Back/forward history is ignored; only the tabs are restored. |
| **Other HTML or text** | A bookmarks export, a page of links, or a text file with one address per line becomes a single window. |

The next section shows how to get each of these files.

## Getting a session file

You never have to convert anything yourself: the extension reads Firefox's own files directly. Pick the route that matches your situation.

### A. The windows are still open, or you only just closed them

Use the extension itself. This is the easiest route and gives you the cleanest file.

1. Click the toolbar button to open the manager. If you cannot see it, open the puzzle-piece **Extensions** menu in the toolbar and pin *Tab Nap*.
2. To save everything at once, press **JSON** or **HTML** next to *Back up everything to a file*. Firefox downloads `firefox-session-YYYY-MM-DD_HHMM.json` (or `.html`) to your Downloads folder.
3. To save only some windows, press **Read current session**, tick the windows you want, then press **JSON** or **HTML** next to *Save the selected windows to a file*.

*Read current session* also lists windows you closed recently, ready to restore with no file at all. Firefox only remembers the last 5 closed windows by default and normally forgets them when it restarts, so save a backup **before** you restart. Making a backup now and then is a good habit; it takes two clicks.

### B. Firefox crashed or restarted: use Firefox's own session file

Firefox keeps session files in your profile folder. This is how you get back a window you closed hours ago.

1. In Firefox, open `about:support`.
2. Next to **Profile Folder** click **Open Folder** (the button is called **Show in Finder** on macOS and **Open Directory** on Linux). If Firefox will not start, the usual locations are:
   - Windows: `%APPDATA%\Mozilla\Firefox\Profiles\<name>`
   - macOS: `~/Library/Application Support/Firefox/Profiles/<name>`
   - Linux: `~/.mozilla/firefox/<name>` (Snap and Flatpak installs keep it elsewhere; `about:profiles` shows the exact folder)
3. Open the `sessionstore-backups` folder. **Copy** the files you want to a safe place, because Firefox keeps rewriting them.
4. Drop the copy onto the manager page (or use the file chooser).

| File | What it holds |
|---|---|
| `recovery.jsonlz4` | The live session, rewritten about every 15 seconds. Contains open windows and recently closed windows. |
| `previous.jsonlz4` | The session as it was before the last restart. |
| `recovery.baklz4` | The backup made before `recovery.jsonlz4` was last replaced. |
| `sessionstore.jsonlz4` (one folder up, in the profile folder) | Written when Firefox shuts down cleanly. |

If you are not sure which file has the window you need, load them one at a time; each shows its windows and tab counts before anything is restored. Copy the files as soon as you notice something is missing: the next restart replaces `previous.jsonlz4`.

### C. Optional: make a readable HTML page with the Session History Scrounger

You do not need this to use the extension, but it is handy for a clickable list of links you can keep. The Scrounger is a separate web page by Jefferson Scher that runs in your browser.

1. Copy the `.jsonlz4` file as described in route B.
2. Open <https://www.jeffersonscher.com/ffu/scrounger.html> in Firefox.
3. Drag the copied file onto the large text box. The decompressed session text appears in the box.
4. Press **Scrounge URLs**. A list of every window and tab opens.
5. Press the save button on that list (labelled **Save HTML** or **Save List**, depending on the page version). You get a file named like `sessionhist_recovery_jsonlz4_.html`.
6. Drop that `.html` file onto the manager page.

If you copy the text from the Scrounger's box into a file ending in `.json`, the extension reads that as well.

Two things to know. The Scrounger's list only holds each tab's current page and does not say which tab was active, so *The one that was active* loads the first tab for those files. And very large session files can slow or freeze the Scrounger page; dropping the raw `.jsonlz4` into this extension avoids that and keeps more detail (the active tab, window titles and when each window was closed).

> **Privacy:** session files contain your open pages, history and often **cookies**. Never commit one to a public repository. A `private/` folder is already in `.gitignore` for that.

## Snapshots: a safety net

Firefox only remembers the last 5 closed windows, and by default it forgets them when it restarts (unless it is set to restore your previous session), so the window you need is often already gone. To cover that, the extension keeps its own copy, on by default:

- **A rolling record of your open windows.** A snapshot is taken a minute after Firefox starts and then every 5 minutes, but only when something has changed.
- **A copy of every window you close**, taken a moment after you close it.
- Open the manager and expand **Saved snapshots** to see them. **Open** loads a snapshot into the normal window list, so everything above works on it: pick tabs, search, restore lazily.

Snapshots are thinned over time so storage stays small: all of them for the last hour, then the fullest one per hour for a day, then the fullest one per day for two weeks. Archived closed windows are kept for 60 days (at most 40). Choosing the *fullest* snapshot in each period means a fresh start with a single tab never pushes out a snapshot of a big session.

You can turn snapshots off, change the interval, save one on demand, or delete one or all of them in the same panel.

**Snapshot health.** Expanding **Saved snapshots** shows a health line: when the last successful snapshot was taken, how many snapshots exist, and a plain warning if snapshots are off, stale (no successful write in over a day), or the last write failed. The toolbar button's tooltip shows the last snapshot too. A failed write is stored and shown instead of being lost.

**Privacy.** Snapshots hold the addresses and titles of your tabs, saved in the extension's storage inside your Firefox profile on this computer. Nothing is sent anywhere. **Private windows are never saved**, and neither are `about:` pages or the manager itself. Because the extension keeps your browsing record, treat your profile folder with the same care as before, and turn snapshots off if you would rather not have one.

Limits: snapshots only hold what the WebExtension API exposes (address, title, pinned state, last used), not back/forward history. If Firefox crashes, you lose at most the changes since the last snapshot.

## Install

Requires desktop Firefox 142 or newer. Firefox only runs unsigned extensions temporarily, so pick one of these:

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
2. Drop a session file anywhere on the page, or press **Read current session**. See [Getting a session file](#getting-a-session-file) if you do not have one yet.
3. Tick the windows you want. Open a window's **Show tabs** list to untick individual tabs. The amber tick in its strip, and amber dot in its list, is the tab that will load; click a tab's title to pick a different one.
   - **Search** finds tabs by title or address across every window (all words must match). Windows with no match are hidden. **Select matching** and **Unselect matching** then act on exactly the tabs you see.
   - **Last used** narrows the list by when you last used a tab (past day, week, month, 3 months, or older). It is available for Firefox session files and for *Read current session*, because those record it. This is handy for leaving old tabs behind.
   Tabs you closed on purpose are kept too: when a file or the live session has them, **Also list recently closed tabs** shows them as extra entries ("Recently closed tabs from Open window 1" and so on). They are never ticked for you.
4. Choose **A new window for each selection** (default) or **In this window**. Leave **Skip tabs that are already open or repeated** ticked to avoid duplicates: a tab whose address is already open in any Firefox window is not opened again, and a window never gets the same address twice. Untick it to restore everything exactly as saved.
   If the file contains tabs from Firefox containers, a **Open container tabs in their original containers** option appears. Ticking it asks Firefox for one extra permission (see below); a tab whose container no longer exists opens in the default container instead of being lost.
5. Press **Restore selected windows**. A progress bar shows each tab as it is created; **Stop** cancels. Restoring continues in the background even if you close the manager tab.

Skipped tabs are listed afterwards with the reason, plus a *Copy addresses* button so nothing is lost.

## How it works

For each window the extension calls `windows.create` with one URL (that tab loads normally), then `tabs.create({ discarded: true, title })` for the rest, with explicit positions so the original order is rebuilt. Discarded tabs are exactly what Firefox's own on-demand session restore creates: they exist in the tab bar, but no page, process or memory is allocated until you select them.

Firefox's session files use Mozilla's `mozLz40` container (an LZ4 block with a small header). `extension/lib/lsr.js` contains a small decoder for it, so no external library is needed and nothing is sent anywhere.

## Limitations

- **Back/forward history is not restored.** The WebExtension API cannot write history entries; each tab restarts with just its current page.
- **Container tabs open in the default container** unless you tick the container option. It only works for containers that still exist with the same id in the current profile.
- **`about:` pages, `file:` pages and similar are skipped** (e.g. `about:support`). Firefox does not let extensions open them. They are listed after the restore so you can open them by hand. `about:reader` tabs are converted back to the original article address.
- **Firefox only remembers a few closed windows** (5 by default; raise `browser.sessionstore.max_windows_undo` in `about:config`), and by default forgets them on restart. For older windows, use a saved snapshot or the session file.
- **Tab groups, window size and position** are not restored.
- The Session History Scrounger HTML has no "active tab" information, so *The one that was active* loads the first tab for those files.

## Permissions and privacy

- `tabs`: read the titles and addresses of your tabs (for backups) and create tabs.
- `sessions`: read recently closed windows and tabs.
- `storage` and `unlimitedStorage`: keep snapshots inside the extension. Unlimited, because a snapshot of a very large session can be big; the retention policy above keeps the total bounded.
- `alarms`: run the snapshot timer.

Optional, asked for only when you tick *Open container tabs in their original containers*:

- `cookies`: required by Firefox to open a tab inside a container. Firefox shows no warning for it, and the extension does not read or change any cookie.

The extension makes no network requests and has no analytics. Files you load are read in the page and never uploaded, and snapshots never leave your profile.

## Development

```bash
npm install
npm test        # unit tests (Node 22 or newer), no browser needed
npm run test:e2e   # end-to-end tests in a real headless Firefox (see below)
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

The unit tests use a simulated Firefox. The **end-to-end tests** (`tests/e2e`) run the real extension in a real headless Firefox and look at the actual tab bar: how many tabs are loaded, which are pinned, what the server really received. They need Firefox 142 or newer and geckodriver, found on the `PATH` or through two optional variables:

```bash
FIREFOX_BIN=/path/to/firefox GECKODRIVER=/path/to/geckodriver npm run test:e2e
```

They run in CI too (`.github/workflows/e2e.yml`). They exist because the simulation once hid a missing manifest permission and a pinned-tab rule that only the real browser enforces.

All test fixtures are synthetic. The `.jsonlz4` fixture is written with the reference `lz4` encoder, so the decoder is checked against an independent implementation.

## Dependency updates

Dependabot (see `.github/dependabot.yml`) checks the npm packages and the GitHub Actions every Monday and opens **one pull request per update**; nothing is grouped. For each one, CI runs the tests, the linter and a build on Node 22 and Node 24, so merge a pull request when its checks are green. A new npm release waits 7 days before it is proposed (14 days for a major version). GitHub Actions are pinned by major version, so each of their updates is a major one and waits 14 days. Security fixes are not delayed.

If an update does not suit you, close its pull request, or comment `@dependabot ignore this major version` on it. The other updates are unaffected.

Only development tooling (`web-ext`, `jsdom`) and CI are touched. The extension itself has no dependencies.

## Roadmap

What is planned and why is in [docs/ROADMAP.md](docs/ROADMAP.md), and the work list is in [docs/TASKS.md](docs/TASKS.md). What Firefox does on its own, measured, is in [docs/FIREFOX-BEHAVIOUR.md](docs/FIREFOX-BEHAVIOUR.md).

## Publishing your own copy

Before you publish or sign your own build, put your own name in `LICENSE` and change the `id` in `extension/manifest.json` to one that is yours. Firefox treats a different `id` as a different add-on, so snapshots saved under the old `id` are not carried over.

## License

MIT. See [LICENSE](LICENSE).
