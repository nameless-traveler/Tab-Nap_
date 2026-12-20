# Tab Nap tasks

The plan and the reasoning are in [ROADMAP.md](ROADMAP.md). This file is the work list. Each task is written so it can become one issue.

**Priority:** P0 must be done before the milestone ships, P1 should be, P2 is worth doing, P3 is optional.
**Size:** XS under an hour, S half a day, M one to two days, L several days.
**Rule for every task:** finish with unit tests, lint, and the real-Firefox tests (`npm run test:e2e`) passing, and update the README and changelog if anything a user sees changes.

## Overview

| ID | Task | Priority | Size | Milestone | Depends on | Status |
|---|---|---|---|---|---|---|
| T-01 | Correct claims about Firefox's built-in restore | P0 | S | M1 | none | [x] done |
| T-02 | Own name in the license, final add-on id | P0 | XS | M1 | none | [ ] |
| T-03 | Signed build | P0 | S | M1 | T-02 | [ ] |
| T-04 | First-run disclosure for snapshots | P0 | S | M1 | none | [ ] |
| T-05 | Snapshot health and visibility | P0 | M | M1 | none | [x] done |
| T-06 | Version the stored data, with a migration test | P0 | S | M1 | none | [x] done |
| T-07 | Privacy controls: exclusions, export notice, delete wording | P1 | M | M1 | T-04 | [ ] |
| T-10 | "Recover" view | P0 | L | M2 | T-05, T-06 | [ ] |
| T-11 | Hint after a restart that lost tabs | P1 | M | M2 | T-05 | [ ] |
| T-12 | Discoverability: shortcut, first-run steps, tooltip | P1 | S | M2 | T-04 | [ ] |
| T-13 | Finish a stopped restore | P2 | S | M2 | none | [ ] |
| T-14 | Show the time a restore took | P3 | XS | M2 | none | [ ] |
| T-20 | Large sessions: 1,000, 3,000 and 10,000 tabs | P1 | M | M3 | none | [ ] |
| T-21 | Survive a restart, a crash and an upgrade | P1 | M | M3 | T-06 | [ ] |
| T-22 | Interrupted restores | P1 | M | M3 | T-13 | [ ] |
| T-23 | Invalid and inaccessible addresses in a real Firefox | P2 | S | M3 | none | [ ] |
| T-24 | Automate the Firefox-behaviour measurements | P2 | M | M3 | none | [ ] |
| T-25 | Memory and speed benchmark tool | P3 | M | M3 | T-24 | [ ] |
| T-26 | Decide the minimum Firefox version | P2 | S | M3 | none | [ ] |
| T-30 | Add-ons store submission checklist and listing | P1 | M | M4 | T-02, T-03, T-04 | [ ] |
| T-31 | Watch Manifest V2 | P3 | XS | M4 | none | [ ] |
| T-32 | Release automation | P2 | S | M4 | T-03 | [ ] |

---

## M1: trustworthy and installable (1.1.2)

### T-01 Correct claims about Firefox's built-in restore
Done. The README intro and comparison table, the manager's notes and `docs/FIREFOX-BEHAVIOUR.md` now say what was measured: Firefox reopens a closed window lazily, restoring closed tabs loads everything, it keeps 5 windows and 25 tabs, and by default forgets the windows on restart.

### T-02 Own name in the license, final add-on id
**Why:** `LICENSE` still reads `<your name>`, and the id `lazy-session-restore@example.com` is a placeholder that must be unique to this project before signing.
**Done when:**
- `LICENSE` names the copyright holder.
- `browser_specific_settings.gecko.id` is final and documented in the README.
- The changelog says that changing the id means Firefox treats the add-on as a new one, so anything stored under the old id (snapshots) is not carried over. Do this before real users have snapshots.

### T-03 Signed build
**Why:** an unsigned build is a temporary add-on removed at every restart, so the safety net would not run the next day.
**Done when:**
- The add-on is signed on addons.mozilla.org as unlisted (self-distributed) and the signed `.xpi` is attached to the GitHub release.
- The README's install section describes the signed install first and the temporary one as the fallback.
- The signed file is the exact build that passed the tests (same commit, same zip contents).

### T-04 First-run disclosure for snapshots
**Why:** snapshots are on by default and keep tab addresses and titles. A new user is never told.
**Done when:**
- The first time the manager opens, a short notice says what is saved, that it stays on this computer, that private windows are never saved, how long it is kept, and offers **Keep snapshots** and **Turn off** in one click.
- The choice is remembered, and the notice does not return.
- Unit and real-Firefox tests cover both choices, and that nothing is saved before the choice is made if the person turns it off.
**Decide first:** keep snapshots on by default (recommended: the safety net only helps if it is already running) or ask first. Either is fine if the notice appears before the first snapshot matters.

### T-05 Snapshot health and visibility
**Done.** The snapshot panel now shows a health line ("Last snapshot X ago, N snapshots taken") after each list refresh, and a plain warning when snapshots are off, stale (no successful write in over 24 hours), or the last write failed. A failed write (storage full, write error) is stored under `lsr_snap_health` and shown plainly instead of being lost in the console, and a later successful write clears it. The toolbar button's tooltip shows the last snapshot (reused by T-12). Unit tests cover successful health recording, a storage write failure being recorded without deleting snapshots, stale snapshots, and snapshots off; a real-Firefox e2e test confirms the health info appears in the snapshot panel.

### T-06 Version the stored data, with a migration test
**Done.** Snapshots and settings carry `schema: 1`. Records without `schema` are treated as version 1, unknown extra fields are tolerated, and data from a newer schema version is refused without being deleted. A comment next to `SCHEMA` describes the version-2 migration process. Unit tests cover a missing schema, unknown fields, a newer-schema record (refused but kept), and newer-schema settings (fall back to defaults).

### T-07 Privacy controls
**Why:** tab titles and addresses can expose private documents or internal dashboards.
**Done when:**
- **Never save these addresses:** a list (host names, or simple patterns such as `*.internal.example`) that snapshots and the closed-window archive skip. Matching tabs are left out, and a window of only excluded tabs is not saved.
- **Pause snapshots** for an hour, or until Firefox restarts, in one click.
- A one-line notice next to the JSON and HTML export buttons: the file contains the address and title of every selected tab.
- *Delete all* says exactly what it erases (all snapshots and archived windows) and what it keeps (settings).
- Tests cover exclusions in both snapshots and the archive.

---

## M2: one-click emergency recovery (1.2.0)

### T-10 "Recover" view
**Why:** the most common visit is "I lost a window". The person should not have to know what a session file is.
**What it can and cannot do:** an extension cannot read Firefox's session files from disk. The view uses what it can see: Firefox's recently closed windows and tabs, Tab Nap's archive, and recent snapshots, and falls back to guidance for session files.
**Done when:**
- A prominent **Recover** action (the default screen) gathers those sources, removes what is already open, and ranks the rest by recency.
- Each candidate shows when it was saved or closed, its window and tab counts and a preview of its first tabs, and a single **Restore** that uses the lazy restore.
- With nothing found, it explains why and shows how to find a session file (the existing instructions) with the drop area.
- **Drill:** with a closed window in the archive, a person gets it back in three clicks or fewer from the toolbar button (open, check preview, restore). An end-to-end test does this in a real Firefox.
- The aggregation is a plain module with unit tests (ranking, de-duplication, empty sources).

### T-11 Hint after a restart that lost tabs
**Why:** after a crash or restart with an empty session, people do not think to open the extension.
**Done when:**
- A short time after Firefox starts, if far fewer tabs are open than in the last snapshot (for example under a third), the toolbar button shows a badge and a tooltip such as "Your last session had 212 tabs. Click to recover."
- It uses the badge and tooltip only: no pop-ups, no new permission.
- The thresholds are named constants. Tests cover a normal start, a big drop, and snapshots turned off.

### T-12 Discoverability
**Done when:**
- A keyboard shortcut opens the manager (choose a combination Firefox does not use, and document it).
- The first-run notice (T-04) ends with where to find the toolbar button and how to pin it.
- The toolbar tooltip shows the last snapshot (from T-05).

### T-13 Finish a stopped restore
**Why:** pressing **Stop**, or a crash during a restore, leaves a window half done. Because duplicates are skipped, running the same restore again already continues where it stopped, but nothing says so.
**Done when:**
- After a stop, the result offers **Restore the rest** with the same selection.
- A test stops a restore partway and checks that the second run opens only what is missing.

### T-14 Show the time a restore took
**Done when:** the result line includes the elapsed time ("Opened 150 tabs in 1.4 s"). Plain measurement, no comparison claims.

---

## M3: proven at scale (1.3.0)

### T-20 Large sessions
**Why:** real sessions have hundreds or thousands of tabs. Only 200 have been tried (about 1.4 s in a real Firefox).
**Done when:**
- Real-Firefox tests restore 1,000 and 3,000 tabs (and 10,000 by hand), and record time, whether the manager stays responsive, the size of the message sent to the background page, and the storage a snapshot of that size takes.
- Any limit found (list size, message size, a snapshot too large to keep) is handled with a clear message instead of a hang or silent loss, and the limit is documented.
- Exactly one tab per window is loaded in every case.

### T-21 Survive a restart, a crash and an upgrade
**Done when** (real Firefox with a persistent profile):
- Snapshots and the archive are still there after a normal restart and after the browser process is killed.
- A restore after the crash works from them.
- Data written by the previous release (T-06's fixture) loads in the new one.
- Optional: the same checks on Firefox ESR as well as the latest release.

### T-22 Interrupted restores
**Done when**, in a real Firefox:
- **Stop** leaves a coherent window and a correct count.
- Closing the manager tab mid-restore does not stop the restore.
- Killing Firefox mid-restore and restarting leaves nothing corrupt, and running the restore again (T-13) completes it.

### T-23 Invalid and inaccessible addresses in a real Firefox
**Why:** only simulated so far.
**Done when:** a session containing `about:`, `file:`, `data:`, `javascript:` and malformed addresses restores everything else, and lists each skipped one with the right reason.

### T-24 Automate the Firefox-behaviour measurements
**Why:** the README comparison is true today for Firefox 162. Firefox changes.
**Done when:**
- The four measurements in `docs/FIREFOX-BEHAVIOUR.md` run as a script or end-to-end test and fail if a README claim stops being true.
- A weekly scheduled workflow runs it against the latest Firefox (and ESR if available), so the README cannot drift unnoticed.

### T-25 Memory and speed benchmark tool
**Why:** a measured comparison would be the strongest honest selling point, but only if it is real.
**Rules:**
- Measured on real pages (a person's own saved session), not the tiny test pages, on the same machine, with Firefox's memory reporter, median of at least five runs, with the Firefox version and date written down.
- Compare against loading everything, and against Firefox's own restore only where an equivalent exists (reopening a closed window is already lazy, so there is nothing to beat there).
- It is a maintainer tool (`npm run bench`) and not part of CI. No number is quoted in the README or the store listing until it has been measured this way.

### T-26 Decide the minimum Firefox version
**Why:** it is 142 only because the linter ties the Android requirement of the manifest's data-collection key to the single minimum. Desktop needs only 140, an ESR release.
**Done when:** the project has tested whether `gecko` 140 with a separate `gecko_android` 142 passes the linter and the store validator. If it does, lower the desktop minimum; if not, keep 142 and say why.

---

## M4: store listing and release process

### T-30 Add-ons store submission checklist and listing
**Done when:**
- The id is unique (T-02) and the signed build exists (T-03).
- The listing text uses only verified claims (the README comparison table), and does not say that Firefox cannot restore tabs lazily.
- Each permission has a one-line justification: `tabs` (read titles and addresses), `sessions` (recently closed windows and tabs), `storage` and `unlimitedStorage` (snapshots), `alarms` (the snapshot timer), optional `cookies` (opening container tabs).
- Confirmed against Mozilla's current policy: that declaring "no data collection" is correct for data kept only on the device, and that source code upload is not needed because there is no build step or minification.
- A privacy statement, screenshots and a support link.

### T-31 Watch Manifest V2
Mozilla says it keeps Manifest V2 alongside V3 "for the foreseeable future". No work now. Re-check when Mozilla publishes anything about deprecation, and note what a migration would involve (the persistent background page and its in-memory restore state would become an event page).

### T-32 Release automation
**Done when:** pushing a tag `vX.Y.Z` builds the zip, attaches it with a checksum to a GitHub release, and (once T-03 exists) signs it, so the manual steps used for 1.1.1 are repeatable.
