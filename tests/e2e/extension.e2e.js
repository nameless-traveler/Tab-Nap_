'use strict';
/*
 * Runs the real extension in a real headless Firefox and looks at the real
 * tab bar. The unit tests use a simulated Firefox; this is the check that
 * the simulation matches the browser (it found a missing permission and a
 * pinned-tab rule that the simulation had hidden).
 *
 * Run it with: npm run test:e2e   (see helpers.js for the requirements)
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, writeSession, launch, chrome, INSPECT_TABS, openManager, waitFor, page, sleep } = require('./helpers.js');

describe('Tab Nap in a real Firefox', { timeout: 300000 }, () => {
  let server;
  let driver;
  let ui;
  const tabsOf = async () => chrome(driver, INSPECT_TABS);
  const windowWith = async (count) => (await tabsOf()).find((w) => w.length === count);

  before(async () => {
    server = await startServer();
    driver = await launch();
    await openManager(driver);
    ui = page(driver);
  });

  after(async () => {
    if (driver) await driver.quit();
    if (server) await server.close();
  });

  it('starts, and the snapshot panel can talk to the background page', async () => {
    // This only works if the manifest grants the permissions the background script uses.
    await waitFor(async () => (await ui.text('#snaps-summary')).includes('(0)'), 'the snapshot list to load', 10000);
  });

  it('restores a 30-tab window: one tab loads, 29 wait, pinned tabs stay pinned, order and titles are kept', async () => {
    const closed = Array.from({ length: 30 }, (_, i) => [i + 1, `Article ${i + 1}`, i < 3]); // the first three are pinned
    await ui.loadSession(writeSession(server, closed));
    await ui.tickOnlyTheClosedWindow();
    await ui.restoreAndWait();
    await sleep(1000); // let the one loading tab reach the server

    const win = await waitFor(() => windowWith(30), 'a window with 30 tabs');
    assert.equal(win.filter((t) => !t.pending).length, 1, 'exactly one tab is loaded');
    assert.equal(server.pagesFetched(), 1, 'Firefox fetched only one of the 30 pages');
    assert.deepEqual(win.map((t, i) => t.pinned ? i : -1).filter((i) => i >= 0), [0, 1, 2], 'the first three tabs are pinned');
    assert.deepEqual(win.map((t) => t.url), closed.map(([n]) => server.url(n)), 'every address, in the original order');
    win.forEach((t, i) => {
      if (t.pending) assert.equal(t.label, `Article ${i + 1}`, 'a waiting tab shows its saved title');
    });
    assert.match(await ui.text('#result-text'), /Opened 30 tabs: 1 loading now and 29 waiting/);
  });

  it('does not open tabs that are already open, and says why', async () => {
    const closed = Array.from({ length: 30 }, (_, i) => [i + 1, `Article ${i + 1}`, i < 3]);
    await ui.loadSession(writeSession(server, closed));
    await ui.tickOnlyTheClosedWindow();
    await ui.restoreAndWait();

    assert.match(await ui.content('#skipped-reasons'), /30 × already open in Firefox/);
    assert.match(await ui.text('#result-text'), /^No tabs were opened/);
    assert.equal((await tabsOf()).filter((w) => w.length === 30).length, 1, 'no second copy of the window');
  });

  it('saves a snapshot on request, and not twice when nothing changed', async () => {
    await ui.openSnapshotPanel();
    await ui.click('#snap-now');
    await waitFor(async () => (await ui.text('#status')) === 'Snapshot saved.', 'the snapshot to be saved');
    assert.match(await ui.text('#snaps-summary'), /\(1\)/);
    await ui.click('#snap-now');
    await waitFor(async () => (await ui.text('#status')).startsWith('Nothing has changed'), 'the "nothing changed" message');
  });

  it('archives a window when it is closed, using the window list Firefox keeps', async () => {
    await chrome(driver, `
      for (const win of Services.wm.getEnumerator('navigator:browser')) {
        if (win.gBrowser.tabs.length === 30) win.close();
      }`);
    const entry = await waitFor(async () => {
      // Reopening the panel asks the background page for a fresh list.
      await driver.executeScript("document.querySelector('#snaps').open = false");
      await driver.executeScript("document.querySelector('#snaps').open = true");
      await sleep(500);
      const rows = await Promise.all((await ui.$$('#snap-list .snap')).map((r) => r.getText()));
      return rows.find((r) => r.startsWith('Closed window') && r.includes('30 tabs'));
    }, 'the closed window to appear in the archive', 15000);
    assert.ok(entry);
  });

  it('snapshot panel shows health info after a snapshot is saved', async () => {
    await ui.openSnapshotPanel();
    await waitFor(async () => {
      const t = await ui.text('#snap-health');
      return t.includes('Last snapshot') || t.includes('taken.');
    }, 'the snapshot health info to appear', 10000);
    assert.ok(await ui.text('#snap-health'), 'health box is present');
  });

  it('"Read current session" lists open windows and Firefox\'s recently closed windows', async () => {
    await ui.click('#read-live');
    await waitFor(async () => (await ui.text('#source-note')).includes('Closed windows are ticked'), 'the live session to be read');
    const rows = await Promise.all((await ui.$$('#windows .win')).map((li) => li.getText()));
    assert.ok(rows.some((r) => r.startsWith('Open window')), 'an open window is listed: ' + rows.join(' | '));
    assert.ok(rows.some((r) => r.startsWith('Closed window') && r.includes('30 tabs')), 'the closed window is listed with its tabs: ' + rows.join(' | '));
  });

  it('restores a 200-tab window with a single page load', async () => {
    const before = server.pagesFetched();
    const closed = Array.from({ length: 200 }, (_, i) => [1000 + i, `Big ${i}`, false]);
    await ui.loadSession(writeSession(server, closed));
    await ui.tickOnlyTheClosedWindow();
    await ui.restoreAndWait();
    await sleep(1000);
    const win = await waitFor(() => windowWith(200), 'a window with 200 tabs');
    assert.equal(win.filter((t) => !t.pending).length, 1);
    assert.equal(server.pagesFetched() - before, 1, 'one page load for 200 tabs');
  });
});
