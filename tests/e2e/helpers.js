'use strict';
/*
 * Helpers for the end-to-end tests, which run the real extension in a real
 * headless Firefox. They need Firefox 142+ and geckodriver:
 *
 *   FIREFOX_BIN=/path/to/firefox GECKODRIVER=/path/to/geckodriver npm run test:e2e
 *
 * Both variables are optional; without them Selenium looks for Firefox and
 * geckodriver on the PATH (GitHub's ubuntu runners have both).
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Builder, By, Browser } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');

const EXT = path.join(__dirname, '..', '..', 'extension');
const GECKO_ID = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
// A fixed internal address lets the test open the extension's own page.
const UUID = '7c1d0b5a-3f2e-4c8a-9b61-0a5e2d4f8c11';
const MANAGER_URL = `moz-extension://${UUID}/manager/manager.html`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A tiny web server for the restored tabs, counting which pages Firefox really asks for. */
async function startServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const n = req.url.split('/').pop();
    const body = `<!doctype html><title>Served page ${n}</title><p>page ${n}</p>`;
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    hits,
    url: (n) => `http://127.0.0.1:${port}/p/${n}`,
    /** How many different content pages (not the favicon) Firefox has fetched. */
    pagesFetched: () => hits.filter((h) => h.startsWith('/p/')).length,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

let sessionCount = 0;

/**
 * Write a Firefox-style session file with one open window and one closed window.
 * Each file gets its own name, because the tests wait for the manager to mention
 * the name of the file it has just read.
 */
function writeSession(server, closedTabs, openTabs = 3) {
  const tab = (n, title, pinned) => {
    const t = { entries: [{ url: server.url(n), title }], index: 1 };
    if (pinned) t.pinned = true;
    return t;
  };
  const session = {
    windows: [{ tabs: Array.from({ length: openTabs }, (_, i) => tab(900 + i, `Open ${i}`)), selected: 1 }],
    _closedWindows: [{
      title: 'Big', closedAt: 1796716650685, selected: 5,
      tabs: closedTabs.map(([n, title, pinned]) => tab(n, title, pinned))
    }]
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tab-nap-')), `session-${++sessionCount}.json`);
  fs.writeFileSync(file, JSON.stringify(session));
  return file;
}

async function launch() {
  process.env.MOZ_REMOTE_ALLOW_SYSTEM_ACCESS = '1'; // lets the test look at real tabs
  const options = new firefox.Options();
  options.addArguments('-headless');
  if (process.env.FIREFOX_BIN) options.setBinary(process.env.FIREFOX_BIN);
  options.setPreference('extensions.webextensions.uuids', JSON.stringify({ [GECKO_ID]: UUID }));
  let builder = new Builder().forBrowser(Browser.FIREFOX).setFirefoxOptions(options);
  if (process.env.GECKODRIVER) builder = builder.setFirefoxService(new firefox.ServiceBuilder(process.env.GECKODRIVER));
  const driver = await builder.build();
  await driver.installWebExtension(EXT, { permanent: false });
  return driver;
}

/** Run a script in Firefox's privileged (chrome) context, e.g. to look at the real tab bar. */
async function chrome(driver, script, ...args) {
  await driver.setContext(firefox.Context.CHROME);
  try {
    return await driver.executeScript(script, ...args);
  } finally {
    await driver.setContext(firefox.Context.CONTENT);
  }
}

/** Every browser window as a list of its real tabs. `pending` is Firefox's word for "not loaded". */
const INSPECT_TABS = `
  const out = [];
  for (const win of Services.wm.getEnumerator('navigator:browser')) {
    out.push(Array.from(win.gBrowser.tabs).map((t) => {
      let url = '';
      try { url = t.linkedBrowser.currentURI.spec; } catch (e) { url = 'ERROR ' + e; }
      return { pending: t.hasAttribute('pending'), pinned: t.pinned, label: t.label, url };
    }));
  }
  return out;`;

/** WebDriver may not navigate to moz-extension: addresses, so open the page from the privileged side. */
async function openManager(driver) {
  const before = await driver.getAllWindowHandles();
  await chrome(driver, `
    const t = gBrowser.addTab(arguments[0], { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
    gBrowser.selectedTab = t;`, MANAGER_URL);
  const handle = await waitFor(async () => (await driver.getAllWindowHandles()).find((h) => !before.includes(h)), 'the manager tab to open');
  await driver.switchTo().window(handle);
}

async function waitFor(condition, what, ms = 20000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const value = await condition();
      if (value) return value;
    } catch (e) {
      /* not ready yet */
    }
    if (Date.now() > end) throw new Error('Timed out waiting for ' + what);
    await sleep(150);
  }
}

/** Small helpers for driving the manager page like a person. */
function page(driver) {
  const $ = (sel) => driver.findElement(By.css(sel));
  const api = {
    $,
    $$: (sel) => driver.findElements(By.css(sel)),
    text: async (sel) => (await $(sel)).getText(),
    /** textContent also works inside a collapsed <details>, which getText() skips. */
    content: (sel) => driver.executeScript('return document.querySelector(arguments[0]).textContent', sel),
    isHidden: async (sel) => (await (await $(sel)).getAttribute('hidden')) !== null,
    click: async (el) => {
      const element = typeof el === 'string' ? await $(el) : el;
      await driver.executeScript("arguments[0].scrollIntoView({ block: 'center' })", element);
      await element.click();
    },
    /** Give the manager a session file and wait until it has been read. */
    async loadSession(file) {
      await driver.executeScript("document.querySelector('#file').classList.remove('visually-hidden')");
      await $('#file').sendKeys(file);
      await waitFor(async () => (await api.text('#source-note')).includes(path.basename(file)), 'the session file to be read');
    },
    async tickOnlyTheClosedWindow() {
      await api.click('#sel-none');
      for (const li of await api.$$('#windows .win')) {
        if ((await li.findElement(By.css('.win-name')).getText()).startsWith('Closed')) {
          await api.click(await li.findElement(By.css('.win-head input')));
          return;
        }
      }
      throw new Error('no closed window listed');
    },
    async restoreAndWait() {
      await driver.executeScript("document.querySelector('#result').hidden = true");
      await api.click('#restore');
      await waitFor(async () => !(await api.isHidden('#result')), 'the restore to finish', 120000);
    },
    async openSnapshotPanel() {
      if (!(await (await $('#snaps')).getAttribute('open'))) await api.click('#snaps-summary');
      await sleep(600);
    }
  };
  return api;
}

module.exports = { startServer, writeSession, launch, chrome, INSPECT_TABS, openManager, waitFor, page, sleep };
