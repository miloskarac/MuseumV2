// Normal Vite entry, real shared UI callbacks, ephemeral Chrome profile.
// No mutable application test hook and no browser storage/lock access.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: process.env.QA_BROWSER || 'chrome', headless: true });
const evidence = [];
await mkdir('.qa', { recursive: true });
try {
  for (const [width, height] of [[1440, 1000], [980, 700]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(() => {
      window.qaForbidden = [];
      const deny = name => () => { window.qaForbidden.push(name); throw Error(name); };
      for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: deny(name) });
      Object.defineProperty(navigator, 'locks', { get: deny('locks') });
    });
    const page = await context.newPage(), errors = [], consoleErrors = [], modules = [];
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push({ text: m.text(), url: m.location().url }); });
    page.on('request', r => modules.push(r.url()));
    const inspect = async () => {
      const url = modules.findLast(u => /\/src\/qa\/terrain-app\.ts(?:\?|$)/.test(u));
      if (!url) return null;
      try { return await page.evaluate(async url => (await import(url)).inspectTerrainQa(), url); }
      catch (error) { if (String(error).includes('Execution context was destroyed')) return null; throw error; }
    };
    async function until(check, reason, timeout = 20000) {
      const start = Date.now();
      while (Date.now() - start < timeout) { const d = await inspect(); if (check(d)) return d; await page.waitForTimeout(80); }
      throw Error(`${reason}: ${JSON.stringify({ diagnostics: await inspect(), errors, consoleErrors })}`);
    }
    async function tools(open) { const d = page.locator('.qa-tools'); if (await d.evaluate(e => e.open) !== open) await d.locator('summary').first().click(); }
    async function fixture(id) { await tools(true); await page.selectOption('#qa-fixture', id); await page.click('#qa-start'); await until(d => d.loadedFixture === id && d.snapshot.state === 'ready', id); await tools(false); }
    async function mode(value) { await tools(true); await page.selectOption('#qa-mode', value); await tools(false); }
    async function close() { await page.click('#activity-close'); }
    async function mapTravel(id) { await page.click('#open-map'); await page.click(`[data-travel="${id}"]`); await until(d => d.snapshot.save.room === (id === 'hub' ? 'museum' : 'outdoors'), `travel ${id}`); }
    async function screenshot(name) { await page.screenshot({ path: `.qa/c4c3-${width}-${name}.png` }); }
    async function buyStand(id) {
      await page.click(`[data-purchase="stand-${id}"]`); await page.click('#buy-purchase');
      await until(d => d.snapshot.save.museum.owned.some(o => o.id === `stand-${id}`), 'stand'); await close();
    }
    async function assemble(id) {
      await page.locator(`[data-exhibit="${id}"]`).focus(); await page.keyboard.press('Enter');
      await page.waitForTimeout(150);
      const ids = await page.locator('#assembly-view [data-group]:visible').evaluateAll(nodes => nodes.map(n => n.dataset.group));
      assert.ok(ids.length, id);
      await screenshot(`assembly-${id}`);
      for (const part of ids) {
        await page.click(`[data-group="${part}"]`);
        await page.locator(`[data-target="${part}"]`).focus(); await page.keyboard.press('Enter');
        await until(d => d.snapshot.save.placed.includes(part), `place ${part}`);
      }
      await close();
    }
    async function collectAll() {
      const initial = await inspect(), site = initial.snapshot.save.activeSiteId;
      while (await page.locator('#clean-button').isVisible()) {
        await page.click('#clean-button');
        const box = await page.locator('#cleaning-canvas').boundingBox();
        for (let row = 0; row < 14; row += 2) {
          await page.mouse.move(box.x + 5, box.y + (row + .5) / 14 * box.height); await page.mouse.down();
          await page.mouse.move(box.x + box.width - 5, box.y + (row + .5) / 14 * box.height, { steps: 10 }); await page.mouse.up();
        }
        assert.equal(await page.locator('#collect-fossil').isEnabled(), true);
        await screenshot('cleaning'); await page.click('#collect-fossil');
        await page.waitForTimeout(180);
      }
      await until(d => d.snapshot.save.closedSites.includes(site), 'native automatic closure', 25000);
      assert.equal((await inspect()).snapshot.save.room, 'outdoors');
    }
    async function walkTo(target, tolerance = .23) {
      await page.locator('#qa-scene').focus();
      const directions = await page.evaluate(async () => {
        const { screenDirection } = await import('/src/game/navigation.ts');
        return [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].map(([x,z]) => ({
          direction: screenDirection(x,z,'museum'), keys: [x < 0 ? 'KeyA' : x > 0 ? 'KeyD' : null,z < 0 ? 'KeyS' : z > 0 ? 'KeyW' : null].filter(Boolean),
        }));
      });
      for (let i = 0; i < 100; i++) {
        const p = (await inspect()).snapshot.runtime.player.position, dx = target.x-p.x, dz = target.z-p.z;
        if (Math.hypot(dx,dz) <= tolerance) return;
        const choice = directions.toSorted((a,b) => (b.direction.x*dx+b.direction.z*dz)-(a.direction.x*dx+a.direction.z*dz))[0];
        for (const key of choice.keys) await page.keyboard.down(key);
        await page.waitForTimeout(65);
        for (const key of choice.keys) await page.keyboard.up(key);
      }
      throw Error(`Movement blocked: ${JSON.stringify({ target, player: (await inspect()).snapshot.runtime.player })}`);
    }
    try {
      console.log(`${width}: fresh museum and failed purchase`);
      await page.goto(`${process.env.QA_BASE_URL || 'http://127.0.0.1:5189'}/qa-terrain.html`);
      await until(d => d?.snapshot.state === 'ready', 'initial');
      assert.equal((await inspect()).loadedFixture, 'museum');
      await screenshot('museum');
      const payment = await page.evaluate(async () => (await import('/src/persistence/contracts/room1-play-v1.ts')).ROOM1_PLAY_V1.spots[0]);
      await walkTo(payment);
      await until(d => d.snapshot.save.payments.partial['stand-dimetrodon'] > 0, 'proximity partial payment');
      await page.click('#bag-button');
      const partial = (await inspect()).snapshot.save;
      assert.ok(partial.payments.partial['stand-dimetrodon'] < 12);
      assert.equal(partial.economy.coins + partial.payments.partial['stand-dimetrodon'], 20);
      await close(); await fixture('museum');
      await mode('delay'); await page.click('[data-purchase="stand-dimetrodon"]'); await page.click('#buy-purchase');
      const delayed = await until(d => d.snapshot.state === 'pending', 'delayed purchase');
      assert.equal(await page.locator('#coin-count').textContent(), '20');
      await page.click('#qa-clean-complete'); assert.deepEqual((await inspect()).snapshot.save, delayed.writer.pending);
      await close(); await fixture('museum');
      await mode('fail'); await page.click('[data-purchase="stand-dimetrodon"]');
      const before = await inspect(); await page.click('#buy-purchase');
      const failed = await until(d => d.snapshot.state === 'failed', 'failed purchase');
      assert.deepEqual(failed.snapshot.save, before.snapshot.save); assert.equal(failed.effects, before.effects);
      assert.equal(await page.locator('#coin-count').textContent(), '20');
      await page.click('#activity-retry-save');
      assert.deepEqual((await inspect()).snapshot.save, failed.writer.pending);
      assert.equal(await page.locator('#coin-count').textContent(), '8'); await close();
      await mapTravel('courtyard-dig'); await page.click('#enter-native-pit');
      await until(d => d.snapshot.save.room === 'excavation', 'pit');
      await mapTravel('hub');
      // Existing valid fixture: first-site terrain is already removed. All
      // cleaning, collection, assembly and purchases below use real UI actions.
      console.log(`${width}: shared cleaning and first displays`);
      await fixture('exposed'); await collectAll(); await mapTravel('hub');
      await buyStand('dimetrodon'); await assemble('dimetrodon');
      await buyStand('trilobite'); await assemble('trilobite');
      await page.click('#bag-button'); assert.equal(await page.locator('#bag-list li').count(), 0); await close();
      // Stand at the real cashier. Admission and pickup are runtime commands.
      await walkTo({x:5.3,z:-.55});
      const cashBefore = (await inspect()).snapshot.save.economy.coins;
      await until(d => d.snapshot.save.pendingTicketRevenue > 0, 'visitor admission', 35000);
      assert.equal((await inspect()).snapshot.save.economy.coins, cashBefore);
      await screenshot('cashier');
      const cash = await page.evaluate(async () => (await import('/src/game/terrain-visitor-layout.ts')).ROOM1_VISITOR_LAYOUT_V1.cash);
      await walkTo({x:cash.x,z:cash.z+1}, .15);
      await until(d => d.snapshot.save.economy.coins > cashBefore, 'cash pickup');
      console.log(`${width}: helper purchase, assignment and visible work`);
      await fixture('progression');
      await page.click('#open-map');
      assert.equal(await page.locator('[data-map-site]:visible').count(), 2);
      const siteWallet = (await inspect()).snapshot.save.economy.coins;
      await page.click('[data-site-buy="eryops-dig"]');
      await until(d => d.snapshot.save.world.owned.some(s => s.id === 'eryops-dig'), 'Site 2 purchase');
      assert.equal((await inspect()).snapshot.save.economy.coins, siteWallet - 20);
      await screenshot('map'); await close();
      await page.click('#open-helper'); await page.click('#hire-helper');
      await until(d => d.snapshot.save.helpers.owned.length === 1, 'hire');
      await page.click('[data-helper-site="eryops-dig"]');
      await until(d => d.snapshot.save.helpers.owned[0].siteId === 'eryops-dig', 'assign'); await close();
      await page.click('#open-upgrades'); await page.click('[data-upgrade="boots"]');
      await until(d => d.snapshot.save.upgrades.owned.some(o => o.id === 'boots'), 'upgrade'); await screenshot('upgrades'); await close();
      await mapTravel('eryops-dig'); await page.click('#enter-native-pit');
      const helper = await until(d => d.helperMesh?.enabled && d.helperMesh.unobstructedSamples > 0, 'visible purchased helper');
      await until(d => d.snapshot.runtime.helper && Math.hypot(d.helperMesh.position.x-helper.helperMesh.position.x,d.helperMesh.position.z-helper.helperMesh.position.z) > .2, 'helper movement');
      const soil = (await inspect()).visibleSoil;
      await until(d => d.visibleSoil < soil, 'helper native work', 30000); await screenshot('purchased-helper');
      evidence.push({width,helper:(await inspect()).helperMesh});
      console.log(`${width}: final fossil displays and Room 1 completion`);
      await fixture('second-exposed'); await collectAll(); await mapTravel('hub');
      await assemble('eryops'); await buyStand('walchia'); await assemble('walchia');
      const expectedParts = await page.evaluate(async () => (await import('/src/persistence/contracts/room1-play-v1.ts')).ROOM1_PLAY_V1.parts.length);
      assert.equal((await inspect()).snapshot.save.placed.length, expectedParts);
      assert.equal(await page.locator('#room-completion').isVisible(), true); await screenshot('complete');
      await tools(true); const complete = await inspect(); await page.click('#qa-reload');
      assert.deepEqual((await inspect()).snapshot.save.placed, complete.snapshot.save.placed);
      await tools(false); assert.equal(await page.locator('#room-completion').isVisible(), false);
      assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaForbidden), []);
      assert.ok(consoleErrors.every(e => e.url.endsWith('/favicon.ico') && e.text.includes('404')), JSON.stringify(consoleErrors));
      assert.ok(!modules.some(u => /\/src\/(main\.ts|app\/prototype|persistence\/(session|terrain-migration))/.test(u)));
      await page.reload(); await until(d => d?.snapshot.state === 'ready', 'refresh'); assert.equal((await inspect()).snapshot.save.economy.coins, 20);
    } catch (error) {
      await screenshot('failure'); throw error;
    } finally { await context.close(); }
  }
  await writeFile('.qa/c4c3-browser-evidence.json', JSON.stringify(evidence,null,2));
  console.log('PASS: native UI flows at both viewports; fixture-assisted fossil completion, real helper purchase/assignment, visitor admission/cash, failure/retry and reset; no storage or locks.');
} finally { await browser.close(); }
