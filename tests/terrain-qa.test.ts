import './helpers/babylon-resolution.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createQaTerrainFixture, QA_FIXTURES } from '../src/qa/terrain-fixtures.ts';
import { createQaMemoryWriter } from '../src/qa/terrain-memory.ts';
import { createQaTerrainController } from '../src/qa/terrain-controller.ts';
import { validateTerrainGame, sameTerrainSaveValue } from '../src/persistence/terrain-save.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { resolveTerrainFossils } from '../src/game/terrain-fossils.ts';
const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js');
const { MeshBuilder } = await import('@babylonjs/core/Meshes/meshBuilder.js');
const { createNativeTerrainScene } = await import('../src/presentation/terrain-scene.ts');
const { inspectQaHelperMesh } = await import('../src/qa/terrain-helper-visibility.ts');
function rig(fixture: Parameters<typeof createQaTerrainFixture>[0] = 'first') {
  const engine = new NullEngine(), scene = createNativeTerrainScene(engine, { labels: false, shadows: false });
  const app = createQaTerrainController(scene, fixture);
  return { app, scene, dispose() { app.dispose(); engine.dispose(); } };
}
function step(r: ReturnType<typeof rig>, count: number, x = 0, z = 0) {
  for (let i = 0; i < count; i++) r.app.step({ seconds: .05, direction: { x, z } });
}
const visibleSoil = (r: ReturnType<typeof rig>) => r.scene.scene!.meshes.filter(m => m.name.startsWith('native-soil:') && m.isEnabled()).length;
function strike(r: ReturnType<typeof rig>, columnIndex = 0) {
  const s = r.app.snapshot(), site = ROOM1_PLAY_V1.sites.find(sit => sit.id === s.save!.activeSiteId)!;
  const cell = site.cells[columnIndex], input = { position: { x: cell.x, z: cell.z }, direction: { x: 0, z: 0 }, moving: false, enabled: true };
  const target = selectPlayerDigTarget(s.save!, input, s.session)!;
  assert.ok(target); return { family: 'player' as const, command: { input, target } };
}

test('QA: native synthetic fixtures validate and preserve historical contracts, manifests and depths', () => {
  for (const { id } of QA_FIXTURES) {
    const s = createQaTerrainFixture(id); assert.equal(validateTerrainGame(s).valid, true);
    assert.equal(s.version, 27); assert.equal('dig' in s, false);
    assert.equal(s.economy.sites['courtyard-dig'].levels, 1);
    if (id === 'steps' || id === 'helper') {
      assert.equal(s.economy.sites['eryops-dig'].levels, 2);
      assert.ok(s.closedSites.includes('courtyard-dig'));
      assert.ok(s.museum.owned.some(o => o.id === 'stand-eryops'));
    }
  }
  assert.throws(() => createQaTerrainFixture('future' as any));
});

test('QA: separate DEV entry and production source isolation', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('qa-terrain.html'), /src\/qa\/terrain-entry.ts/);
  assert.match(read('src/qa/terrain-entry.ts'), /if \(import.meta.env.DEV\)/);
  for (const name of readdirSync(new URL('../src/qa/', import.meta.url)).filter(n => n.endsWith('.ts'))) {
    const source = read(`src/qa/${name}`);
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|navigator\.locks|terrain-migration|createSaveSession|createCommitter|app\/prototype|persistence\/save['"]/);
  }
  assert.doesNotMatch(read('src/main.ts'), /qa|terrain/);
  assert.match(read('src/app/prototype.ts'), /loadRoom1Game/);
  assert.match(read('src/game/room1-economy.ts'), /version: 26/);
});

test('QA: coordinator publication updates real scene only after persistence; retry is identical and effects deduplicate', () => {
  const r = rig(); try {
    const before = r.app.snapshot(), n = visibleSoil(r), effects = r.app.inspect().effects;
    r.app.writer.setMode('fail'); r.app.send(strike(r));
    const candidate = r.app.writer.inspect().pending;
    assert.equal(r.app.snapshot().state, 'failed'); assert.equal(r.app.snapshot().save, before.save);
    step(r, 50, 1, 0); assert.equal(r.app.snapshot().runtime, before.runtime); assert.equal(visibleSoil(r), n);
    assert.equal(r.app.inspect().effects, effects);
    r.app.retry(); assert.equal(r.app.writer.inspect().pending, candidate);
    r.app.writer.setMode('success'); r.app.retry();
    assert.equal(r.app.snapshot().state, 'ready'); assert.ok(sameTerrainSaveValue(r.app.snapshot().save, candidate));
    assert.equal(r.app.inspect().effects, effects + 1); assert.equal(visibleSoil(r), n);
    r.app.refresh(); r.app.retry(); assert.equal(r.app.inspect().effects, effects + 1);
    r.app.send(strike(r)); assert.equal(visibleSoil(r), n - 1);
  } finally { r.dispose(); }
});

test('QA: delayed completion freezes poses, while session replacement cancels old candidate', () => {
  const r = rig(); try {
    const before = r.app.snapshot(); r.app.writer.setMode('delay'); r.app.send(strike(r));
    step(r, 30, 0, -1); assert.equal(r.app.snapshot().runtime, before.runtime);
    assert.equal(r.app.snapshot().state, 'pending'); r.app.complete(); assert.equal(r.app.snapshot().state, 'ready');
    r.app.writer.setMode('delay'); r.app.send(strike(r)); const old = r.app.writer.inspect().pending;
    r.app.reset('first'); const fresh = r.app.snapshot(); r.app.complete();
    assert.notEqual(fresh.session, before.session); assert.equal(r.app.snapshot().save, fresh.save);
    assert.ok(!sameTerrainSaveValue(fresh.save, old)); assert.equal(r.app.writer.inspect().pending, null);
  } finally { r.dispose(); }
});

test('QA: native movement, stationary automatic digging and physical descent use the runtime', () => {
  const r = rig(); try {
    const before = r.app.snapshot(), n = visibleSoil(r);
    step(r, 15, 0, -1); const moved = r.app.snapshot();
    assert.ok(moved.runtime!.player.position.z < before.runtime!.player.position.z);
    assert.equal(moved.save, before.save); assert.equal(moved.runtime!.player.swing, null);
    step(r, 90); assert.ok(visibleSoil(r) < n); assert.ok(r.app.snapshot().runtime!.player.position.y < .04);
    assert.equal(r.scene.scene!.getTransformNodeByName('native-player')!.position.y, r.app.snapshot().runtime!.player.position.y);
  } finally { r.dispose(); }
});

test('QA: stepped support descends while globally blocked deeper blocks remain intact', () => {
  const r = rig('steps'); try {
    step(r, 10, 0, -1); assert.ok(r.app.snapshot().runtime!.player.position.y < -.5);
    const s = r.app.snapshot(), cell = ROOM1_PLAY_V1.sites[1].cells.find(c => c.row === 7 && c.column === 3)!;
    const input = { position: { x: cell.x, z: cell.z }, direction: { x: 0, z: 0 }, moving: false, enabled: true };
    const legal = selectPlayerDigTarget(s.save!, input, s.session);
    assert.ok(!legal || legal.block.layer === 0);
    r.app.send({ family: 'player', command: { input, target: { ...legal, session: s.session,
      block: { siteId: s.save!.activeSiteId, contractRevision: 1, columnId: cell.id, layer: 1 }, expected: { completedLayers: 1, damage: 0 } } as any } });
    assert.equal(r.app.snapshot().save, s.save); assert.equal(r.app.writer.inspect().pending, null);
    assert.equal((r.app.inspect().last as any).kind, 'rejected');
  } finally { r.dispose(); }
});

test('QA: exposed fossil cleaning and collection are native durable commands with failure-safe visibility', () => {
  const r = rig('exposed'); try {
    const find = resolveTerrainFossils(r.app.snapshot().save)!.finds.find(f => f.canBrush)!;
    assert.ok(find); assert.ok(r.scene.scene!.meshes.some(m => m.metadata?.discoveryId === find.id && m.isEnabled()));
    assert.equal(r.app.activity('cleaning'), true); const pose = r.app.snapshot().runtime!.player;
    for (let y = 0; y <= 14; y++) r.app.send({ family: 'fossil', command: { kind: 'brush', id: find.id, from: { x: 0, y: y / 14 }, to: { x: 1, y: y / 14 } } });
    assert.equal(resolveTerrainFossils(r.app.snapshot().save)!.find(find.id)!.canCollect, true);
    step(r, 10, 1, 0); assert.deepEqual(r.app.snapshot().runtime!.player, pose);
    r.app.writer.setMode('fail'); r.app.send({ family: 'fossil', command: { kind: 'collect', id: find.id } });
    assert.equal(r.app.snapshot().save!.collected.includes(find.id), false);
    assert.ok(r.scene.scene!.meshes.some(m => m.metadata?.discoveryId === find.id && m.isEnabled()));
    r.app.writer.setMode('success'); r.app.retry(); assert.ok(r.app.snapshot().save!.collected.includes(find.id));
    assert.equal(r.scene.scene!.meshes.some(m => m.metadata?.discoveryId === find.id && m.isEnabled()), false);
  } finally { r.dispose(); }
});

test('QA: helper native scheduler produces validated durable work and freezes during pending writes', () => {
  const r = rig('helper'); try {
    const n = visibleSoil(r); step(r, 260);
    assert.ok(r.app.snapshot().runtime!.helper); assert.ok(visibleSoil(r) < n);
    assert.equal(validateTerrainGame(r.app.snapshot().save).valid, true);
    r.app.writer.setMode('delay'); step(r, 10);
    assert.equal(r.app.snapshot().state, 'pending'); const before = r.app.snapshot();
    step(r, 40, 0, -1); assert.equal(r.app.snapshot().save, before.save); assert.equal(r.app.snapshot().runtime, before.runtime);
    r.app.complete(); assert.equal(r.app.snapshot().state, 'ready');
  } finally { r.dispose(); }
});

test('QA: reload retains committed save and seeds effect cursor; disposal cancels delayed write and scene', () => {
  const r = rig(); try {
    r.app.send(strike(r)); const committed = r.app.snapshot().save, oldScene = r.scene.scene!;
    r.app.reload(); assert.ok(sameTerrainSaveValue(r.app.snapshot().save, committed)); assert.equal(oldScene.isDisposed, true);
    assert.equal(r.scene.scene!.getMeshByName('native-confirmed-effect')!.isEnabled(), false);
    r.app.writer.setMode('delay'); r.app.send(strike(r)); const scene = r.scene.scene!;
    r.app.dispose(); assert.equal(scene.isDisposed, true); assert.equal(r.app.writer.inspect().pending, null);
    assert.equal(r.app.writer.complete(), 'blocked'); r.app.dispose();
  } finally { r.dispose(); }
});

test('QA: memory port cancels work on block and does not retain mutable reads', () => {
  const w = createQaMemoryWriter(), s = createQaTerrainFixture('first'); let published = 0;
  w.port.enable(); w.setMode('delay'); w.port.commit(s, () => published++); w.port.block(); w.complete();
  assert.equal(published, 0); assert.equal(w.read(), null);
  w.port.enable(); w.port.commit(s, () => published++); const read = w.read()!; read.economy.coins = -1;
  assert.equal(w.read()!.economy.coins, s.economy.coins); assert.equal(published, 1); w.port.dispose();
});

test('QA: final collection publishes before automatic lifecycle exit and closure', () => {
  const r = rig('exposed'); try {
    const finds = resolveTerrainFossils(r.app.snapshot().save)!.finds.filter(f => f.canBrush);
    for (const [index, find] of finds.entries()) {
      r.app.activity('cleaning');
      for (let y = 0; y <= 14; y += 2) r.app.send({ family: 'fossil', command: { kind: 'brush', id: find.id, from: { x: 0, y: y / 14 }, to: { x: 1, y: y / 14 } } });
      if (index === finds.length - 1) r.app.writer.setMode('delay');
      r.app.send({ family: 'fossil', command: { kind: 'collect', id: find.id } });
    }
    const before = r.app.snapshot(); assert.equal(before.state, 'pending'); step(r, 100, 1, 0);
    assert.equal(r.app.snapshot().save, before.save); assert.equal(r.app.snapshot().runtime, before.runtime);
    r.app.complete(); step(r, 180, 1, 0);
    assert.equal(r.app.snapshot().save!.room, 'outdoors');
    assert.ok(r.app.snapshot().save!.closedSites.includes('courtyard-dig'));
    assert.equal(validateTerrainGame(r.app.snapshot().save).valid, true);
  } finally { r.dispose(); }
});

test('QA: helper view, live mesh and unobstructed screen samples survive updates, pause, retry and travel', () => {
  const r = rig(); try {
    r.scene.render(); assert.equal(inspectQaHelperMesh(r.scene.scene)!.enabled, false);
    r.app.reset('helper'); const before = r.app.refresh(); assert.equal(before.kind, 'ready');
    if (before.kind !== 'ready') throw Error();
    assert.equal(before.view.helpers[0].siteId, 'eryops-dig'); assert.equal(before.view.helpers[0].paid, 60);
    assert.equal(before.transient!.helpers.length, 0); // Await native initialization; don't fabricate a pose.
    step(r, 1); r.scene.render();
    const mesh = inspectQaHelperMesh(r.scene.scene)!;
    assert.equal(mesh.enabled, true); assert.ok(mesh.meshCount > 0); assert.equal(mesh.inFrame, true);
    // The historical ladder spawn initially overlaps the player. Enabled and
    // in-frame is distinct from unobstructed; movement must reveal the model.
    const root = r.scene.scene!.getTransformNodeByName('digging-helper')!;
    step(r, 8, 1, 0); r.scene.render(); const moved = inspectQaHelperMesh(r.scene.scene)!;
    assert.equal(moved.nodeId, mesh.nodeId); assert.equal(root.isDisposed(), false);
    assert.notDeepEqual(moved.position, mesh.position); assert.ok(moved.unobstructedSamples > 0);
    const pose = r.app.snapshot().runtime!.helper!.pose;
    assert.equal(moved.position.x, pose.x); assert.equal(moved.position.z, pose.z);
    r.app.pause(true); step(r, 8); r.scene.render();
    assert.deepEqual(inspectQaHelperMesh(r.scene.scene)!.position, moved.position);
    assert.equal(root.isEnabled(), true); r.app.pause(false);
    r.app.writer.setMode('fail'); r.app.send(strike(r)); const failed = r.app.snapshot();
    step(r, 10); r.scene.render(); assert.equal(r.app.snapshot().runtime, failed.runtime);
    assert.equal(root.isEnabled(), true); r.app.writer.setMode('success'); r.app.retry(); r.scene.render();
    assert.equal(root.isEnabled(), true); assert.equal(root.isDisposed(), false);
    r.app.send({ family: 'travel', command: { kind: 'travel', destination: { kind: 'site-camp', siteId: 'eryops-dig' } } });
    assert.equal(root.isDisposed(), true); assert.equal(inspectQaHelperMesh(r.scene.scene), null);
    r.app.send({ family: 'travel', command: { kind: 'travel', destination: { kind: 'site-pit', siteId: 'eryops-dig' } } });
    step(r, 2); r.scene.render(); const returned = inspectQaHelperMesh(r.scene.scene)!;
    assert.equal(returned.enabled, true); assert.notEqual(returned.nodeId, mesh.nodeId); assert.ok(returned.unobstructedSamples > 0);
    r.app.reload(); step(r, 2); r.scene.render(); assert.ok(inspectQaHelperMesh(r.scene.scene)!.unobstructedSamples > 0);
  } finally { r.dispose(); }
});

test('QA: visibility diagnostics distinguish disabled, off-camera and obstructed geometry', () => {
  const r = rig('helper'); try {
    step(r, 5); r.scene.render(); const root = r.scene.scene!.getTransformNodeByName('digging-helper')!;
    root.setEnabled(false); assert.equal(inspectQaHelperMesh(r.scene.scene)!.enabled, false);
    assert.equal(inspectQaHelperMesh(r.scene.scene)!.unobstructedSamples, 0);
    root.setEnabled(true); root.position.x = 1000; r.scene.render(); assert.equal(inspectQaHelperMesh(r.scene.scene)!.inFrame, false);
    root.position.x = r.app.snapshot().runtime!.helper!.pose.x;
    const scene = r.scene.scene!, blocker = MeshBuilder.CreateBox('qa-occluder', { size: 12 }, scene);
    blocker.position.copyFrom(scene.activeCamera!.position.add(root.position).scale(.5));
    r.scene.render(); assert.equal(inspectQaHelperMesh(scene)!.unobstructedSamples, 0);
    // A disabled mesh cannot pass merely because helper ownership/runtime is valid.
    assert.equal(r.app.snapshot().save!.helpers.owned.length, 1);
  } finally { r.dispose(); }
});
