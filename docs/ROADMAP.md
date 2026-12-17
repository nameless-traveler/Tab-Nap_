# Tab Nap roadmap

Last reviewed: 16 December 2026, at version 1.1.1.
The task list behind this plan is in [TASKS.md](TASKS.md). What Firefox does on its own is recorded in [FIREFOX-BEHAVIOUR.md](FIREFOX-BEHAVIOUR.md).

## Where things stand

1.1.1 is the first public release. It restores windows lazily from session files, the live session and its own snapshots, lets you pick windows and tabs, and is tested in a real Firefox (7 end-to-end tests) as well as by unit tests. Its safety net, the snapshots, was found broken in an earlier build only by running in a real browser, which shapes the plan: **trust comes before features**.

## What makes it worth installing

Firefox already reopens a recently closed window lazily (measured in [FIREFOX-BEHAVIOUR.md](FIREFOX-BEHAVIOUR.md)), so "lazy restore" alone is not the pitch. What Firefox does not offer:

1. **Recovery beyond Firefox's memory.** It keeps 5 closed windows and 25 closed tabs, and by default forgets the windows on restart.
2. **Restoring from a session file** such as `recovery.jsonlz4`, with a choice of windows and tabs.
3. **Choosing.** Individual tabs, search, a last-used filter, skipping duplicates.
4. **"Restore all" closed tabs without loading them all.**
5. **A safety net that does not depend on remembering to copy a file.**

Everything on this roadmap should make one of these more trustworthy or easier to reach. Anything that does not is out of scope.

## Principles

1. **Recovery must be trustworthy.** A feature that could lose or hide a session is worse than no feature. Data safety comes before new capability.
2. **Claims are measured.** Say only what has been tested, with the Firefox version and the date. No invented benchmarks.
3. **Private by default.** Tab addresses and titles can be sensitive. Nothing leaves the computer, the person is told what is kept, and can stop it, limit it or erase it.
4. **Few features, done well.** Improve the core experience instead of adding many things.
5. **Every release is checked in a real Firefox.** Passing only against a simulation is not enough.

## The plan

| Milestone | Release | Theme | Tasks |
|---|---|---|---|
| M1 | 1.1.2 | Trustworthy and installable | T-01 to T-07 |
| M2 | 1.2.0 | One-click emergency recovery | T-10 to T-14 |
| M3 | 1.3.0 | Proven at scale | T-20 to T-26 |
| M4 | alongside M2 | Store listing and release process | T-30 to T-32 |

**Why this order.**

- **Signing comes first (T-03).** An unsigned build is a temporary add-on that Firefox removes at every restart, so the snapshot safety net would not even be running the next day. A permanent, signed install is the first thing a real user needs.
- **Then visibility and disclosure (T-04 to T-07).** Snapshots are on by default and keep browsing data, so people must be told, must be able to see that it works, and must be able to limit it, before more people install it.
- **Then the single most valuable feature (M2).** A panicked user should not need to know what `recovery.jsonlz4` is.
- **Proof comes last, but is not optional (M3).** The large-session and crash tests decide whether the claims can be made.

## What each suggestion from the outside review became

An external review of the project made the points below. Each was checked against the code and, where possible, against a real Firefox.

| Suggestion | Decision | Reason |
|---|---|---|
| Firefox already loads tabs on demand, so do not market lazy loading as unique | **Accepted, and checked.** | True for reopening a closed window (measured). Not true for "restore all" closed tabs. The README is rewritten around the real differences (done, T-01). |
| Investigate Manifest V2 and the store before submitting | **Accepted as a checklist, not a blocker.** | Mozilla has said it keeps Manifest V2 alongside V3 "for the foreseeable future" (its add-ons blog, March 2024 and February 2025), so no migration is planned; it is a watch item (T-31). The real submission risks are the placeholder add-on id, the permission justifications and the minimum Firefox version (T-02, T-26, T-30). |
| Explain automatic snapshots during onboarding | **Accepted.** | Snapshots are on by default and silent today. T-04. |
| An easy way to disable snapshots; a delete-all control | **Already there, wording to improve.** | The *Keep snapshots* switch and *Delete all* exist since 1.1.0. T-07 makes it clear what *Delete all* erases. |
| Warn before exporting a backup | **Accepted.** | Exported files hold every address and title. T-07, a one-line notice. |
| Limit what is saved (implied by the privacy concern) | **Added.** | Work dashboards and private documents are the real exposure. A list of addresses that are never saved is a stronger answer than a warning. T-07. |
| Test interrupted restores, crashes, huge sessions, duplicates, invalid addresses, storage problems, upgrades | **Accepted, ordered by real risk.** | Duplicates and invalid addresses are already covered. Storage failures, restarts and upgrades come first (T-05, T-06, T-21), then scale and interruption (T-20, T-22). |
| One-click emergency recovery | **Accepted as the top feature.** | With one limit: an extension cannot read Firefox's session files from disk, so it can only offer what it can see (recently closed windows, its own archive and snapshots), plus guidance for the rest. T-10. |
| Show when the last snapshot happened and what it contains | **Accepted, and promoted.** | Cheap, and it is what makes people trust a safety net. T-05. |
| Restore performance statistics | **Split.** | Time taken is cheap and goes in the result (T-14). Memory before and after cannot be measured honestly from inside an extension, and tiny test pages prove nothing, so it becomes a maintainer tool run on real sessions (T-25), never quoted until measured. |
| Make recovery discoverable | **Accepted.** | T-10 (Recover view), T-11 (a hint after a restart that lost tabs) and T-12 (shortcut, first-run steps). |
| Do not add 20 more features | **Agreed.** | See "Not planned". |

## Not planned

| Idea | Why not |
|---|---|
| Restoring back/forward history | The extension API cannot write history entries. |
| Cloud sync, accounts, telemetry, "usage analytics" | Against principle 3. There is no server and there should not be one. |
| Migrating to Manifest V3 now | Firefox supports V2 and intends to keep it. Revisit only if Mozilla announces otherwise (T-31). |
| Firefox for Android | Its extension APIs differ (for example, it has no separate browser windows), so it would need its own design. |
| Automatically loading waiting tabs over time | Defeats the point: the person decides what loads. |
| Restoring tab groups, window size and position | Possible later, but no evidence people need it. Revisit if asked. |
| Importing from other session managers | Only if asked; the plain-link and HTML importers already cover many cases. |

## How we will know it works

There is no telemetry, so progress is checked by tests and drills rather than by counting users.

- **Recovery drill (end to end):** from a Firefox that has lost a window, a person reaches that window again in **three clicks or fewer** from the toolbar button. Automated in T-10.
- **Persistence drill:** snapshots survive a restart and a forced kill, and a session restored after that matches what was saved (T-21).
- **Scale drill:** restoring 1,000 and 3,000 tabs stays responsive and loads exactly one tab per window (T-20).
- **Honesty check:** every sentence in the README comparison table is backed by a repeatable measurement (T-24).
- **Release gate:** unit tests, lint and the real-Firefox tests pass on the exact build that is signed.

## Reviewing this plan

Revisit it after each milestone and whenever a Firefox release changes session behaviour. Move finished tasks to the changelog, and write down why anything is dropped.
