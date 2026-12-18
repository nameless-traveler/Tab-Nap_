# Instructions for coding agents and new contributors

Tab Nap is a Firefox extension that restores windows and tabs selectively and lazily (one tab loads, the rest wait) and keeps its own snapshots of windows Firefox has forgotten. Read these first, in this order:

1. [docs/ROADMAP.md](docs/ROADMAP.md) for what to build and why, and what is deliberately not planned
2. [docs/TASKS.md](docs/TASKS.md) for the work list (pick by priority and dependencies)
3. [docs/FIREFOX-BEHAVIOUR.md](docs/FIREFOX-BEHAVIOUR.md) for what Firefox does on its own, measured

## How the maintainer works

- **You do not push.** Produce patches with `git format-patch`, numbered after the last one, one logical change per commit. The maintainer applies them with `git am` on a branch, opens a pull request for each, and merges them in order.
- **The maintainer is the author of every commit.** Use the identity already in the history (`git log -1 --format='%an <%ae>'`). Never invent an identity or leave a placeholder email.
- **Credit AI help with a trailer and no model name or version:** `Co-authored-by: Claude <noreply@anthropic.com>` (use the tool's own name if it is not Claude).
- **Commit style:** Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `ci:`, `chore:`). The body explains why, not only what. Every commit must pass the checks on its own.
- **Fetch `origin/main` right before you export.** Dependabot merges change `package.json` and `package-lock.json`, and a patch built on an older base fails to apply (this happened once). If the lockfile conflicts, keep main's version and run `npm install --package-lock-only`.
- **Prove the patch applies:** clone `main` fresh, run `git am` on it, then run every check below from a clean `npm ci`.

## Checks (all must pass, on a fresh clone)

```bash
npm ci
npm test          # unit and jsdom UI tests, against a simulated Firefox
npm run lint      # web-ext lint: 0 errors and 0 warnings
npm run test:e2e  # the real extension in a real headless Firefox 142+
npm run build     # produces web-ext-artifacts/tab_nap-<version>.zip
```

Needs a current Node 22 or 24 (at the time of writing `selenium-webdriver` requires 22.23.4+ or 24.22.1+; check the `engines` of the dev dependencies if installs complain). For workflow files also run `actionlint`. Read the test output itself before committing: a pipe such as `node --test | grep` reports `grep`'s exit status, and a missing `node_modules` shows up as one failing file, not as an error.

### A real Firefox without root access

```bash
curl -L https://github.com/mamba-org/micromamba-releases/releases/latest/download/micromamba-linux-64 -o micromamba && chmod +x micromamba
./micromamba create -y -p ~/ffenv -c conda-forge firefox geckodriver
FIREFOX_BIN=~/ffenv/bin/firefox GECKODRIVER=~/ffenv/bin/geckodriver npm run test:e2e
```

On a normal machine, install Firefox 142+ and geckodriver and run `npm run test:e2e` directly.

## Where things are

| Path | What it does |
|---|---|
| `extension/background.js` | restore engine, snapshots, closed-window archive, and the message API |
| `extension/lib/lsr.js` | file parsers, exporters, search filter, snapshot pruning, address rules (also loaded by the tests) |
| `extension/manager/` | the page that opens from the toolbar button |
| `tests/*.test.js` | unit and UI tests; `tests/helpers/fake-firefox.js` is the simulated browser |
| `tests/e2e/` | real-Firefox tests |
| `tests/fixtures/` | synthetic sessions; `make_fixtures.py` regenerates them |

Messages between the manager and the background page: `lsr-restore`, `lsr-cancel`, `lsr-status`, `lsr-progress` (background to page), `lsr-snap-list`, `lsr-snap-get`, `lsr-snap-delete`, `lsr-snap-clear`, `lsr-snap-now` and `lsr-settings-set`. Stored data lives under `lsr_snapshots` and `lsr_settings`.

## Rules learned the hard way

1. **A real Firefox is the source of truth.** The simulated one hid a missing manifest permission and a pinned-tab rule, and the snapshot feature shipped broken as a result. When code depends on how a browser API behaves, check it in real Firefox first, then teach `fake-firefox.js` the same rule (it already enforces manifest permissions and refuses a pinned and discarded tab).
2. **A scripted edit that matches nothing is not an error.** A `str.replace` that found nothing left the manifest without three permissions. After any scripted change, check that it happened (`git diff`, `grep`, or an assertion).
3. **Declare every permission you use, and document it.** `tests/manifest.test.js` fails if the code calls a gated API the manifest does not declare, if a permission is declared but unused, or if the README does not mention it. A new permission needs a stated reason.
4. **Never put text from tabs or files into `innerHTML`.** Titles and addresses are untrusted. The code uses `textContent` everywhere; keep it that way.
5. **Do not break stored data or file compatibility.** The add-on id (storage is keyed to it), the `lsr_*` storage keys, the `lazy-session-restore` format tag written into exports and the `lsr-*` message names are compatibility surface. Changing the id orphans every user's snapshots (T-02 decides the final one).
6. **No network requests, no analytics, no runtime dependencies.** The extension has none, and that is a promise made to users in the README.
7. **Never commit a real session file or anything from one.** They contain cookies and browsing history. Fixtures are synthetic. Before you send a patch, search it for addresses and titles from any real file you were given.
8. **Claim only what has been measured.** The README comparison with Firefox is backed by `docs/FIREFOX-BEHAVIOUR.md`. Do not say Firefox cannot restore tabs lazily (it can, for a closed window), and do not quote memory figures until T-25 has measured them properly.
9. **Stay inside the roadmap.** If an idea is on the "not planned" list, or is not on the roadmap at all, ask first.

## Facts that cost time to find

- `tabs.create({ pinned: true, discarded: true })` fails ("Pinned tabs cannot be created and discarded"). Create the tab discarded, then pin it.
- Extensions cannot open `about:`, `file:`, `data:` or `javascript:` addresses with `tabs.create`. The restore skips them and lists why.
- Opening a tab in a container needs the `cookies` permission (kept optional). `contextualIdentities` cannot be an optional permission, so the code does not look containers up: a container id that no longer exists is expected to be refused by Firefox, and the restore then falls back to the default container. That fallback has only been tested against the simulation, not in a real Firefox; add a real check if you touch it.
- The manifest's `data_collection_permissions` key needs Firefox 140 (desktop) or 142 (Android), and `web-ext lint` applies one minimum to both, which is why the minimum is 142 (see T-26).
- `.github/dependabot.yml`: the `semver-*-days` cooldown options are rejected for the `github-actions` ecosystem. The public JSON schema does not catch this; only GitHub does.
- In the real-Firefox tests, WebDriver cannot navigate to a `moz-extension:` address, so the manager page is opened from Firefox's privileged context, which needs the environment variable `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` (the helpers set it). Close windows from the privileged side (`win.close()`) so Firefox records them as closed. Give every session file a unique name, because the tests wait for the manager to mention it. Read text inside a collapsed `<details>` with `textContent`, since `getText()` skips it.

## Decisions that belong to the maintainer

Do not decide these. Ask, and record the answer in `docs/TASKS.md`.

- The copyright holder's name in `LICENSE` and the final add-on id (T-02)
- Whether snapshots stay on by default (T-04)
- The minimum Firefox version (T-26)
- Anything that needs credentials, such as signing on addons.mozilla.org. Never ask for a token in chat.

## Definition of done

- Every check above passes on a fresh clone with the patches applied
- The README and the changelog say what changed, if a user could notice it
- The task's status in `docs/TASKS.md` is updated
- A change that touches a browser API has been run in a real Firefox, not only in the simulation
