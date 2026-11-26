// Run against `npm run dev -- --host 127.0.0.1 --port 5189`.
// Uses an installed Playwright supplied by the caller; no package installation.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.addInitScript(() => {
  window.qaForbiddenAccess = [];
  window.qaBrowserErrors = [];
  window.addEventListener('error', event => window.qaBrowserErrors.push(event.message));
  const deny = name => () => { window.qaForbiddenAccess.push(name); throw Error(`Forbidden QA access: ${name}`); };
  for (const method of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) Storage.prototype[method] = deny(`Storage.${method}`);
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: deny(name) });
  Object.defineProperty(navigator, 'locks', { get: deny('locks') });
});
const page = await context.newPage(), errors = [], modules = [];
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => modules.push(r.url()));
const base = process.env.QA_BASE_URL || 'http://127.0.0.1:5189';
const inspect = () => {
  const appUrl = modules.find(url => /\/src\/qa\/terrain-app\.ts(?:\?|$)/.test(url));
  return appUrl ? page.evaluate(async url => (await import(url)).inspectTerrainQa(), appUrl) : Promise.resolve(null);
};
async function until(check, message, ms = 15000) {
  const start = Date.now();
  while (Date.now() - start < ms) { const value = await inspect(); if (check(value)) return value; await page.waitForTimeout(100); }
  throw Error(`${message}: ${JSON.stringify(await inspect())}`);
}
async function fixture(id) { await page.selectOption('#qa-fixture', id); await page.click('#qa-start'); await until(s => s?.snapshot.state === 'ready', 'fixture'); }
async function downPit() {
  await page.locator('#qa-scene').focus();
  // Screen-relative WASD, as a player would steer through the ladder opening.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('KeyS'); await page.keyboard.down('KeyA'); await page.waitForTimeout(160);
    await page.keyboard.up('KeyA'); await page.waitForTimeout(95); await page.keyboard.up('KeyS');
  }
}
try {
  await mkdir('.qa', { recursive: true });
  await page.goto(`${base}/qa-terrain.html`);
  await until(s => s?.snapshot.state === 'ready', 'initialization');
  await page.locator('.qa-tools > summary').click(); await fixture('first');
  await page.screenshot({ path: '.qa/c4c2b-first-before.png' });
  const before = await inspect(); await downPit();
  const moved = await inspect(); assert.ok(moved.snapshot.runtime.player.position.z < before.snapshot.runtime.player.position.z);
  const dug = await until(s => s.visibleSoil < before.visibleSoil, 'stationary auto-dig');
  assert.equal(dug.playerY, dug.snapshot.runtime.player.position.y);
  await page.screenshot({ path: '.qa/c4c2b-first-after.png' });
  await page.selectOption('#qa-mode', 'fail');
  const failed = await until(s => s.snapshot.state === 'failed', 'failed write');
  await page.waitForTimeout(650); const frozen = await inspect();
  assert.deepEqual(frozen.snapshot.runtime, failed.snapshot.runtime); assert.deepEqual(frozen.snapshot.save, failed.snapshot.save);
  assert.equal(frozen.effects, failed.effects); const candidate = frozen.writer.pending;
  await page.click('#qa-retry');
  const retried = await until(s => s.snapshot.revision > failed.snapshot.revision, 'retry');
  assert.deepEqual(retried.snapshot.save, candidate);
  await page.click('#qa-pause'); const effects = (await inspect()).effects;
  await page.waitForTimeout(200); assert.equal((await inspect()).effects, effects);
  await page.click('#qa-reload'); assert.equal((await inspect()).snapshot.save.version, 27);

  await fixture('steps'); await downPit();
  const steps = await until(s => s.playerY < -.5, 'physical descent');
  assert.equal(steps.playerY, steps.snapshot.runtime.player.position.y);
  await page.click('#qa-pause'); await page.screenshot({ path: '.qa/c4c2b-steps-1440.png' });
  await page.setViewportSize({ width: 980, height: 700 }); await page.waitForTimeout(200);
  await page.screenshot({ path: '.qa/c4c2b-steps-980.png' });
  assert.ok(await page.locator('#qa-scene').isVisible()); assert.ok(await page.locator('#qa-start').isVisible());

  await fixture('exposed');
  const found = await inspect(); assert.ok(found.visibleFinds.length);
  await page.locator('#qa-finds button:enabled').first().click();
  const selected = await page.locator('#qa-finds button:enabled').first().getAttribute('data-find');
  const box = await page.locator('#cleaning-canvas').boundingBox();
  for (let row = 0; row < 14; row += 2) {
    await page.mouse.move(box.x + 2, box.y + (row + .5) / 14 * box.height); await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + (row + .5) / 14 * box.height, { steps: 8 }); await page.mouse.up();
  }
  await page.screenshot({ path: '.qa/c4c2b-cleaning-980.png' });
  assert.equal(await page.locator('#collect-fossil').isEnabled(), true);
  await page.click('#collect-fossil'); await until(s => s.snapshot.save.collected.includes(selected), 'collect');
  assert.equal(await page.locator('.journey-dialog').isVisible(), false);

  await page.setViewportSize({ width: 1440, height: 1000 }); await fixture('helper');
  const helperBefore = await inspect();
  await until(s => !!s.snapshot.runtime.helper && s.visibleSoil < helperBefore.visibleSoil, 'helper work', 30000);
  await page.selectOption('#qa-mode', 'delay');
  const delayed = await until(s => s.snapshot.state === 'pending', 'delayed helper');
  await page.waitForTimeout(250); assert.deepEqual((await inspect()).snapshot.runtime, delayed.snapshot.runtime);
  await page.screenshot({ path: '.qa/c4c2b-helper-pending.png' });
  await page.click('#qa-complete'); await until(s => s.snapshot.revision > delayed.snapshot.revision, 'delayed completion');
  await page.selectOption('#qa-mode', 'delay'); await until(s => s.snapshot.state === 'pending', 'replacement setup');
  const oldSession = (await inspect()).snapshot.session; await fixture('first');
  const replaced = await inspect(); assert.notEqual(replaced.snapshot.session, oldSession); assert.equal(replaced.writer.pending, null);
  await page.click('#qa-camp'); await until(s => s.snapshot.save.room === 'outdoors', 'camp');
  await page.click('#qa-pit'); await until(s => s.snapshot.save.room === 'excavation', 'pit');
  assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaForbiddenAccess), []);
  assert.deepEqual(await page.evaluate(() => window.qaBrowserErrors), []);
  assert.equal(modules.some(url => /\/src\/(main\.ts|app\/prototype|persistence\/(session|terrain-migration))/.test(url)), false);
  await page.reload(); await until(s => s?.snapshot.state === 'ready', 'page reload');
  assert.equal((await inspect()).snapshot.save.economy.coins, 20);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => window.qaBrowserErrors), []);
  console.log('PASS: Edge 1440x1000 and 980x700; real keyboard, auto-dig, depth, cleaning/collection, helper, failed/delayed writes, retry, reset, travel, reload; zero storage/lock access.');
} finally { await context.close(); await browser.close(); }
