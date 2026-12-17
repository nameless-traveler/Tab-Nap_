# What Firefox does on its own

The README compares Tab Nap with Firefox's built-in session restore. This page records what was actually measured, so those statements can be checked, repeated and corrected when Firefox changes.

**Measured:** 16 December 2026, Firefox 162.0, headless, on Linux (conda-forge build), driven through Marionette. Settings were Firefox's defaults unless stated. The pages were 30 small pages from a local web server, so the counts below are reliable, but they say nothing about memory.

## Defaults that matter

| Preference | Value in Firefox 162 | Meaning |
|---|---|---|
| `browser.sessionstore.restore_on_demand` | `true` | restored tabs wait until selected |
| `browser.sessionstore.restore_tabs_lazily` | `true` | restored tabs are not all loaded together |
| `browser.sessionstore.max_windows_undo` | `5` | closed windows remembered |
| `browser.sessionstore.max_tabs_undo` | `25` | closed tabs remembered (per window) |

## Results

| # | What was done | Result |
|---|---|---|
| 1 | Reopened a closed 30-tab window (`SessionStore.undoCloseWindow`, which History > Recently Closed Windows uses) | 30 tabs: **1 loaded, 29 waiting** |
| 2 | Reopened closed tabs one by one until none were left (`SessionStore.undoCloseTab`, which "Restore All Tabs" repeats) | 25 reopened (the limit above); the window then had 26 tabs, **all 26 loaded, none waiting** |
| 3 | Closed a window, then did a normal shutdown and restart with Firefox's factory startup setting (home page) | closed windows remembered: 1 before the restart, **0 after** |
| 4 | The same, with startup set to "restore previous session" (`browser.startup.page = 3`) | 1 before, **1 after** |

What this means:

- Firefox **already reopens a closed window lazily**. Tab Nap does not claim otherwise.
- Firefox's "restore closed tabs" path **loads every tab**, and remembers at most 25.
- Firefox remembers **5 closed windows**, and by default **forgets them on restart**.

## Limits of this measurement

- The History menu items were not clicked. The same `SessionStore` functions they call were run directly.
- Headless Firefox on one platform and one version. Other versions, other platforms and profiles with session-management add-ons may behave differently.
- Local test pages are tiny. The counts of loaded and waiting tabs are exact; **no memory figures were taken**, and none should be quoted from this page. Memory is a planned, separate measurement (see `docs/TASKS.md`, T-25).
- It was done by hand. `docs/TASKS.md` (T-24) turns it into a repeatable check, so the README cannot drift from what Firefox really does.

## If a statement here stops being true

Update the README table and this page together, and say which Firefox version changed the behaviour.
