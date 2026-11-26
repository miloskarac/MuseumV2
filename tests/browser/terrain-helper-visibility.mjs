// Start Vite normally on 5189. QA_BROWSER=chrome (default) or msedge.
// PLAYWRIGHT_MODULE may point to an existing external installation.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const channel = process.env.QA_BROWSER || 'chrome';
const browser = await chromium.launch({ channel, headless: true });
const evidence = [];
await mkdir('.qa', { recursive: true });
try {
  for (const [width, height, deviceScaleFactor] of [[1440, 1000, 1], [980, 700, 2]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
    await context.addInitScript(() => {
      window.qaErrors = []; window.qaForbidden = [];
      window.addEventListener('error', e => window.qaErrors.push(e.message));
      const deny = name => () => { window.qaForbidden.push(name); throw Error(name); };
      for (const key of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, key, { get: deny(key) });
      Object.defineProperty(navigator, 'locks', { get: deny('locks') });
    });
    const page = await context.newPage(), errors = [], consoleErrors = [], modules = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push({ message: m.text(), url: m.location().url }); });
    page.on('request', r => modules.push(r.url()));
    const inspect = async () => {
      // Vite may stamp the entry's import after an edit. Inspect that exact
      // instance; importing an unstamped URL creates an unrelated empty module.
      const appUrl = modules.find(url => /\/src\/qa\/terrain-app\.ts(?:\?|$)/.test(url));
      if (!appUrl) return null;
      let timer;
      try { return await Promise.race([
        page.evaluate(async url => (await import(url)).inspectTerrainQa(), appUrl),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error('QA diagnostics timed out')), 10000); }),
      ]); } finally { clearTimeout(timer); }
    };
    async function until(check, reason) {
      const start = Date.now();
      while (Date.now() - start < 20000) { const d = await inspect(); if (check(d)) return d; await page.waitForTimeout(60); }
      throw Error(`${reason}: ${JSON.stringify({ diagnostics: await inspect(), errors, consoleErrors })}`);
    }
    async function capture(stage) {
      await page.locator('.qa-tools').evaluate(e => { e.open = false; });
      const d = await inspect(), mesh = d.helperMesh;
      assert.equal(d.selectedFixture, 'helper'); assert.equal(d.loadedFixture, 'helper');
      assert.equal(d.snapshot.save.helpers.owned[0].siteId, 'eryops-dig');
      assert.equal(d.snapshot.save.helpers.owned[0].paid, 60);
      assert.equal(d.presentationHelpers[0].id, 'helper-1'); assert.equal(d.transientHelpers[0].id, 'helper-1');
      assert.ok(mesh && mesh.enabled && !mesh.disposed && mesh.meshCount > 0);
      assert.ok(mesh.inFrame && mesh.unobstructedSamples > 0, JSON.stringify(mesh));
      assert.equal(mesh.position.x, d.snapshot.runtime.helper.pose.x); assert.equal(mesh.position.z, d.snapshot.runtime.helper.pose.z);
      assert.ok(mesh.samples.some(p => p.inFrame && p.unobstructed));
      assert.equal(await page.locator('#qa-helper-anchor').isVisible(), true);
      const canvas = await page.locator('#qa-scene').boundingBox();
      for (const sample of mesh.samples.filter(s => s.unobstructed)) {
        const x = sample.x / mesh.renderSize.width * canvas.width + canvas.x;
        const y = sample.y / mesh.renderSize.height * canvas.height + canvas.y;
        // Catch HTML panels/labels concealing the sampled model as well as 3D occlusion.
        assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, { x, y }), 'qa-scene');
      }
      evidence.push({ channel, width, height, deviceScaleFactor, stage, session: d.snapshot.session, mesh });
      await page.screenshot({ path: `.qa/helper-visible-${channel}-${width}-${stage}.png` });
      await page.locator('.qa-tools').evaluate(e => { e.open = true; });
      return d;
    }
    try {
      console.log(`${channel} ${width}: loading default QA entry`);
      await page.goto(`${process.env.QA_BASE_URL || 'http://127.0.0.1:5189'}/qa-terrain.html`);
      const initial = await until(d => d?.snapshot.state === 'ready', 'default');
      assert.equal(initial.loadedFixture, 'museum'); assert.equal(initial.snapshot.save.helpers.owned.length, 0);
      assert.equal(initial.helperMesh, null);
      await page.locator('.qa-tools > summary').click();
      // Use physical keyboard selection and the real button, never a renderer/fixture shortcut.
      await page.locator('#qa-fixture').focus(); await page.keyboard.press('End'); await page.keyboard.press('Tab');
      assert.equal(await page.locator('#qa-fixture').inputValue(), 'helper');
      assert.equal((await inspect()).loadedFixture, 'museum');
      await page.getByRole('button', { name: 'Нова проба', exact: true }).click();
      console.log(`${channel} ${width}: selected helper through UI`);
      const immediate = await capture('immediate');
      await until(d => Math.hypot(d.helperMesh.position.x - immediate.helperMesh.position.x,
        d.helperMesh.position.z - immediate.helperMesh.position.z) > .2, 'visible helper movement');
      const moving = await capture('moving'); assert.equal(moving.helperMesh.nodeId, immediate.helperMesh.nodeId);
      await page.locator('#qa-scene').focus(); await page.keyboard.down('KeyD'); await page.waitForTimeout(450); await page.keyboard.up('KeyD');
      const away = await capture('away'); assert.notDeepEqual(away.snapshot.runtime.player.position, moving.snapshot.runtime.player.position);
      await page.click('#qa-pause'); const paused = await capture('paused'); await page.waitForTimeout(180);
      assert.deepEqual((await inspect()).snapshot.runtime, paused.snapshot.runtime);
      await page.click('#qa-pause'); await page.waitForTimeout(120); await capture('resumed');
      await page.selectOption('#qa-mode', 'fail');
      const failed = await until(d => d.snapshot.state === 'failed', 'failed helper write');
      await capture('failed'); await page.waitForTimeout(180);
      assert.deepEqual((await inspect()).snapshot.save, failed.snapshot.save); assert.equal((await inspect()).effects, failed.effects);
      await page.click('#qa-retry'); await until(d => d.snapshot.state === 'ready', 'retry'); await capture('retried');
      assert.equal((await inspect()).helperMesh.nodeId, immediate.helperMesh.nodeId);
      await page.click('#qa-camp'); await until(d => d.snapshot.save.room === 'outdoors', 'camp');
      assert.equal((await inspect()).helperMesh, null);
      await page.click('#qa-pit'); await until(d => !!d.snapshot.runtime.helper, 'returned helper');
      const returned = await capture('returned'); assert.notEqual(returned.helperMesh.sceneId, immediate.helperMesh.sceneId);
      await page.click('#qa-start'); await capture('restarted');
      assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaErrors), []);
      assert.deepEqual(await page.evaluate(() => window.qaForbidden), []);
      assert.ok(consoleErrors.every(e => e.url.endsWith('/favicon.ico') && e.message.includes('404')), JSON.stringify(consoleErrors));
      assert.ok(!modules.some(url => /\/src\/(main\.ts|app\/prototype|persistence\/(session|terrain-migration))/.test(url)));
    } finally { await context.close(); }
  }
  await writeFile(`.qa/helper-visibility-${channel}.json`, JSON.stringify(evidence, null, 2));
  console.log(`PASS ${channel}: actual selector/button workflow, model ray visibility, screen bounds, movement, pause/resume, failure/retry, travel and replacement at both viewports.`);
} finally { await browser.close(); }
