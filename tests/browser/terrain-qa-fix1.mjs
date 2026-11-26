// Actual isolated application: real controls and keyboard, no save injection.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addInitScript(() => {
  window.forbidden = []; const deny = n => () => { window.forbidden.push(n); throw Error(n); };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: deny(name) });
  Object.defineProperty(navigator, 'locks', { get: deny('locks') });
});
const page = await context.newPage(), modules = [], errors = [], evidence = {};
page.on('request', r => modules.push(r.url())); page.on('pageerror', e => errors.push(e.message));
const inspect = () => page.evaluate(async url => (await import(url)).inspectTerrainQa(),
  modules.findLast(u => /\/src\/qa\/terrain-app\.ts(?:\?|$)/.test(u)));
async function until(check, reason, timeout = 20000) {
  const start = Date.now(); while (Date.now() - start < timeout) {
    const d = await inspect(); if (check(d)) return d; await page.waitForTimeout(100);
  }
  throw Error(`${reason}: ${JSON.stringify(await inspect())}`);
}
async function tools(open) { if (await page.locator('.qa-tools').evaluate(e => e.open) !== open) await page.locator('.qa-tools>summary').click(); }
async function fixture(id) {
  await tools(true); await page.selectOption('#qa-fixture', id); await page.click('#qa-start');
  await until(d => d?.loadedFixture === id && d.snapshot.state === 'ready', id); await tools(false);
}
async function moveTo(target) {
  await page.locator('#qa-scene').focus();
  for (let i = 0; i < 180; i++) {
    const d = await inspect(), p = d.snapshot.runtime.player.position;
    const dx = target.x - p.x, dz = target.z - p.z, distance = Math.hypot(dx, dz);
    if (distance < .12) return;
    const key = await page.evaluate(async ({ dx, dz, room }) => {
      const { screenDirection } = await import('/src/game/navigation.ts');
      return [['KeyD', 1, 0], ['KeyA', -1, 0], ['KeyW', 0, 1], ['KeyS', 0, -1]].map(([key, x, z]) => {
        const v = screenDirection(x, z, room); return { key, dot: v.x * dx + v.z * dz };
      }).sort((a, b) => b.dot - a.dot)[0].key;
    }, { dx, dz, room: d.snapshot.save.room });
    await page.keyboard.down(key); await page.waitForTimeout(Math.min(60, distance / 3.4 * 650)); await page.keyboard.up(key);
  }
  throw Error(`Movement blocked: ${JSON.stringify({ target, spatial: (await inspect()).spatial })}`);
}
async function shot(name) { await page.screenshot({ path: `.qa/qa-fix-1/${name}-after.png` }); }
try {
  await mkdir('.qa/qa-fix-1', { recursive: true });
  await page.goto(`${process.env.QA_BASE_URL || 'http://127.0.0.1:5189'}/qa-terrain.html`);
  await until(d => d?.snapshot.state === 'ready', 'startup');
  await fixture('rim'); const before = await inspect(); await page.waitForTimeout(2500);
  const rim = await inspect(); assert.deepEqual(rim.snapshot.save, before.snapshot.save);
  assert.equal(rim.spatial.support.rim, true); assert.equal(rim.snapshot.runtime.player.swing, null);
  await shot('rim'); evidence.rim = rim.spatial;
  const target = await page.evaluate(async () => {
    const { ROOM1_PLAY_V1 } = await import('/src/persistence/contracts/room1-play-v1.ts');
    const s = ROOM1_PLAY_V1.sites[1]; return { x: s.interaction.x, z: s.grid.z + s.grid.rows * s.grid.tileSize / 2 - .9 };
  });
  await moveTo(target);
  const dug = await until(d => d.visibleSoil < before.visibleSoil && d.playerY < -.5, 'lower-level auto digging');
  assert.equal(dug.playerY, dug.snapshot.runtime.player.position.y); evidence.lower = dug.spatial; await shot('lower');
  await tools(true); await page.selectOption('#qa-mode', 'fail');
  const failed = await until(d => d.snapshot.state === 'failed', 'contact failed write');
  await page.waitForTimeout(300); assert.deepEqual((await inspect()).snapshot.save, failed.snapshot.save);
  await page.click('#qa-retry'); await until(d => d.snapshot.revision > failed.snapshot.revision, 'exact contact retry');
  assert.deepEqual((await inspect()).snapshot.save, failed.writer.pending);

  for (const id of ['first', 'steps']) {
    await fixture(id); await tools(true); await page.click('#qa-camp'); await tools(false);
    await moveTo({ x: 2.7, z: -4.3 }); await moveTo({ x: 4.5, z: -4.2 }); await moveTo({ x: 4.5, z: -2.5 });
    const camp = await inspect(); assert.ok(camp.snapshot.runtime.player.position.z > -2.7);
    assert.equal(camp.spatial.obstacles.length, 1); evidence[id] = { spatial: camp.spatial, plots: camp.scenePlots }; await shot(`${id}-collision`);
  }
  await fixture('closed'); await page.click('#open-upgrades');
  for (const id of ['boots', 'shovel', 'helper-tools']) assert.equal(await page.locator(`[data-upgrade="${id}"]`).isEnabled(), true);
  evidence.upgrades = await page.locator('#upgrades-view').innerText(); await shot('upgrades');
  await page.click('#activity-close'); await tools(true); await page.selectOption('#qa-mode', 'fail'); await tools(false);
  const purchaseBefore = await inspect(); await page.click('#open-upgrades'); await page.click('[data-upgrade="helper-tools"]');
  const purchaseFailed = await until(d => d.snapshot.state === 'failed', 'upgrade failure');
  assert.deepEqual(purchaseFailed.snapshot.save, purchaseBefore.snapshot.save);
  // Shared failure modal's retry runs the existing QA exact-retry path.
  await page.click('#activity-retry-save');
  const purchased = await until(d => d.snapshot.save.upgrades.owned.some(u => u.id === 'helper-tools'), 'upgrade retry');
  assert.deepEqual(purchased.snapshot.save, purchaseFailed.writer.pending);
  assert.equal(purchased.snapshot.save.economy.coins, purchaseBefore.snapshot.save.economy.coins - 30);
  if (await page.locator('#activity-close').isVisible()) await page.click('#activity-close');
  await page.click('#open-upgrades'); assert.equal(await page.locator('[data-upgrade="helper-tools"]').isDisabled(), true);
  for (const id of ['boots', 'shovel']) assert.equal(await page.locator(`[data-upgrade="${id}"]`).isDisabled(), true);
  assert.match(await page.locator('#upgrades-view').innerText(), /новчић/);
  await page.click('#activity-close'); await tools(true); await page.click('#qa-reload');
  assert.equal((await inspect()).snapshot.save.upgrades.owned.filter(u => u.id === 'helper-tools').length, 1);
  evidence.purchased = { coins: purchased.snapshot.save.economy.coins, receipts: purchased.snapshot.save.upgrades.owned };
  assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.forbidden), []);
  await writeFile('.qa/qa-fix-1/browser-after.json', JSON.stringify(evidence, null, 2));
  console.log('PASS: Chrome 1440x1000; rim stays unchanged, keyboard descent and lower digging, exact contact retry, both camp crossings, all upgrades after closure, failed purchase/retry/reload, ownership and insufficient funds; zero storage/lock access.');
} finally { await browser.close(); }
