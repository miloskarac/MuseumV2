// Run against the player's canonical QA origin; never silently switch ports.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.QA_BASE_URL || 'http://127.0.0.1:5189';
assert.equal(new URL(base).origin, 'http://127.0.0.1:5189');
await mkdir('.qa/qa-fix-1b', { recursive: true });
for (const channel of ['chrome', 'msedge']) {
  const browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    window.forbidden = []; const deny = n => () => { window.forbidden.push(n); throw Error(n); };
    for (const n of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, n, { get: deny(n) });
    Object.defineProperty(navigator, 'locks', { get: deny('locks') });
  });
  const page = await context.newPage(), modules = [], errors = [], evidence = {};
  page.on('request', r => modules.push(r.url())); page.on('pageerror', e => errors.push(e.message));
  const inspect = async () => {
    const url = modules.findLast(u => /\/src\/qa\/terrain-app\.ts(?:\?|$)/.test(u));
    if (!url) return null;
    try { return await page.evaluate(async url => (await import(url)).inspectTerrainQa(), url); }
    catch (e) { if (String(e).includes('Execution context was destroyed')) return null; throw e; }
  };
  async function until(check, reason, timeout = 25000) {
    const start = Date.now(); while (Date.now() - start < timeout) { const d = await inspect(); if (check(d)) return d; await page.waitForTimeout(80); }
    throw Error(`${reason}: ${JSON.stringify(await inspect())}`);
  }
  async function tools(open) { if (await page.locator('.qa-tools').evaluate(e => e.open) !== open) await page.locator('.qa-tools>summary').click(); }
  async function fixture(id) { await tools(true); await page.selectOption('#qa-fixture', id); await page.click('#qa-start'); await until(d => d?.loadedFixture === id && d.snapshot.state === 'ready', id); await tools(false); }
  async function shot(id) { await page.screenshot({ path: `.qa/qa-fix-1b/${channel}-${id}.png` }); }
  async function walkTo(target, tolerance = .16) {
    await page.locator('#qa-scene').focus();
    const room = (await inspect()).snapshot.save.room;
    const choices = await page.evaluate(async room => {
      const { screenDirection } = await import('/src/game/navigation.ts');
      return [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]].map(([x,z]) => ({ direction: screenDirection(x,z,room),
        keys: [x < 0 ? 'KeyA' : x > 0 ? 'KeyD' : null, z < 0 ? 'KeyS' : z > 0 ? 'KeyW' : null].filter(Boolean) }));
    }, room);
    for (let i = 0; i < 140; i++) {
      const p = (await inspect()).snapshot.runtime.player.position, dx = target.x - p.x, dz = target.z - p.z;
      if (Math.hypot(dx, dz) <= tolerance) return;
      const c = choices.toSorted((a,b) => b.direction.x*dx+b.direction.z*dz-a.direction.x*dx-a.direction.z*dz)[0];
      for (const key of c.keys) await page.keyboard.down(key);
      await page.waitForTimeout(45);
      for (const key of c.keys) await page.keyboard.up(key);
    }
    throw Error(`Blocked moving to ${JSON.stringify(target)}: ${JSON.stringify((await inspect()).spatial)}`);
  }
  try {
    await page.goto(`${base}/qa-terrain.html`); await until(d => d?.snapshot.state === 'ready', 'startup');
    assert.match(await page.locator('#qa-revision').innerText(), /QA-FIX-1B.*5189/);
    evidence.build = (await inspect()).build;
    for (const id of ['first', 'rim']) {
      console.log(`${channel}: ${id} real keyboard lip and descent`);
      await fixture(id); const initial = await inspect(); await page.locator('#qa-scene').focus();
      const edge = await page.evaluate(async () => { const { ROOM1_PLAY_V1 } = await import('/src/persistence/contracts/room1-play-v1.ts'); const g = ROOM1_PLAY_V1.sites[0].grid; return g.z+g.rows*g.tileSize/2; });
      while ((await inspect()).snapshot.runtime.player.position.z > edge + .23) {
        await page.keyboard.down('KeyA'); await page.keyboard.down('KeyS'); await page.waitForTimeout(35);
        await page.keyboard.up('KeyA'); await page.keyboard.up('KeyS');
      }
      const lip = await inspect(); assert.equal(lip.spatial.support.rim, true);
      await page.waitForTimeout(2300); const held = await inspect();
      if (id === 'rim') {
        assert.deepEqual(held.snapshot.save.terrain, initial.snapshot.save.terrain);
        assert.equal(held.lastPlayerContact, null); assert.equal(held.snapshot.runtime.player.swing, null);
      } else assert.ok(held.visibleSoil < initial.visibleSoil);
      await shot(`${id}-lip`); evidence[`${id}-lip`] = { spatial: held.spatial, contact: held.lastPlayerContact };
      const ladderX = await page.evaluate(async () => (await import('/src/persistence/contracts/room1-play-v1.ts')).ROOM1_PLAY_V1.sites[0].interaction.x);
      await walkTo({ x: ladderX, z: edge + .2 }, .12); await walkTo({ x: ladderX, z: edge - 1 }, .12);
      const lowerBefore = await inspect();
      const lower = await until(d => d.visibleSoil < lowerBefore.visibleSoil && d.snapshot.runtime.player.position.y < -.5, 'supported lower digging');
      assert.equal(lower.playerY, lower.snapshot.runtime.player.position.y);
      assert.equal(lower.lastPlayerContact.spatial.support.rim, false);
      evidence[`${id}-lower`] = { spatial: lower.spatial, contact: lower.lastPlayerContact, scenePlayer: lower.scenePlayer, sceneBlade: lower.sceneBlade };
      await shot(`${id}-lower`);
      if (id === 'rim') {
        await tools(true); await page.selectOption('#qa-mode', 'fail');
        const failed = await until(d => d.snapshot.state === 'failed', 'dig failure');
        await page.waitForTimeout(200); assert.deepEqual((await inspect()).snapshot.save, failed.snapshot.save);
        await page.click('#qa-retry'); await until(d => d.snapshot.revision > failed.snapshot.revision, 'dig retry');
        assert.deepEqual((await inspect()).snapshot.save, failed.writer.pending);
      }
    }
    console.log(`${channel}: completed room, owned boots, cash earnings and actual upgrade buttons`);
    await fixture('room-complete'); await page.click('#open-upgrades');
    const poor = await inspect(); assert.equal(poor.upgrades.wallet, 11); assert.equal(poor.snapshot.save.closedSites.length, 2);
    assert.equal(poor.snapshot.save.placed.length, 14);
    for (const id of ['boots', 'shovel', 'helper-tools']) assert.equal(await page.locator(`[data-upgrade="${id}"]`).isDisabled(), true);
    assert.deepEqual(poor.upgrades.offers.map(o => o.status), ['owned', 'insufficient', 'insufficient']);
    assert.doesNotMatch(await page.locator('#upgrades-view').innerText(), /Нема преостале земље/);
    evidence.poor = poor.upgrades; await shot('upgrades-insufficient'); await page.click('#activity-close');
    // Real museum cashier service and cash collection finance the purchases.
    await walkTo({ x: 5.3, z: -.55 });
    await until(d => d.snapshot.save.pendingTicketRevenue >= 60, 'post-completion visitor income', 40000);
    await walkTo({ x: 6.85, z: -.6 }, .12);
    const funded = await until(d => d.snapshot.save.economy.coins >= 65, 'cash pickup');
    evidence.earned = { wallet: funded.snapshot.save.economy.coins, pending: funded.snapshot.save.pendingTicketRevenue };
    await page.click('#open-upgrades');
    for (const id of ['shovel','helper-tools']) assert.equal(await page.locator(`[data-upgrade="${id}"]`).isEnabled(), true);
    await shot('upgrades-affordable'); await page.click('#activity-close');
    await tools(true); await page.selectOption('#qa-mode', 'fail'); await tools(false); await page.click('#open-upgrades');
    const before = await inspect(); await page.click('[data-upgrade="shovel"]');
    const failed = await until(d => d.snapshot.state === 'failed', 'upgrade failure');
    assert.deepEqual(failed.snapshot.save, before.snapshot.save); assert.equal(failed.lastAction.operation.command.id, 'shovel');
    await page.click('#activity-retry-save');
    const bought = await until(d => d.snapshot.save.upgrades.owned.some(u => u.id === 'shovel'), 'upgrade retry');
    assert.deepEqual(bought.snapshot.save, failed.writer.pending);
    assert.equal(bought.upgrades.wallet, before.upgrades.wallet-24);
    const beforeTools = await inspect(); await page.click('[data-upgrade="helper-tools"]');
    const done = await until(d => d.snapshot.save.upgrades.owned.length === 3, 'helper tools purchase');
    assert.equal(done.upgrades.wallet, beforeTools.upgrades.wallet-30);
    assert.equal(done.lastAction.operation.command.id, 'helper-tools'); assert.equal(done.lastAction.result.kind, 'published');
    for (const id of ['boots','shovel','helper-tools']) assert.equal(await page.locator(`[data-upgrade="${id}"]`).isDisabled(), true);
    evidence.purchased = { upgrades: done.upgrades, action: done.lastAction }; await shot('upgrades-owned');
    await page.click('#activity-close'); await tools(true); await page.click('#qa-reload');
    assert.deepEqual((await inspect()).snapshot.save.upgrades, done.snapshot.save.upgrades);
    assert.equal((await inspect()).upgrades.wallet, done.upgrades.wallet);
    assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.forbidden), []);
    evidence.modules = modules.filter(u => /terrain-room1-adapter|terrain-ui\.ts|ui\/upgrades|terrain-geometry/.test(u));
    await writeFile(`.qa/qa-fix-1b/${channel}-evidence.json`, JSON.stringify(evidence,null,2));
    console.log(`PASS ${channel}: canonical 5189, both sites, lip/descent, full Room 1/boots, earned income, insufficient/owned/affordable upgrades, failed persistence/exact retry/reload, zero storage.`);
  } catch (e) { await shot('failure'); await writeFile(`.qa/qa-fix-1b/${channel}-failure.json`, JSON.stringify(await inspect(),null,2)); throw e; }
  finally { await browser.close(); }
}
