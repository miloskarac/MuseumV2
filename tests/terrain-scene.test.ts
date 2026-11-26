import './helpers/babylon-resolution.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTerrainPresentationReader } from '../src/presentation/terrain-presentation.ts';
import { createTerrainRuntime } from '../src/app/terrain-runtime.ts';
import { createTerrainQuerySnapshot } from '../src/game/terrain-room1-adapter.ts';
import { createTerrainGame } from '../src/persistence/terrain-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { native, visitorCheckpoint, populate } from './helpers/terrain-visitor-fixture.ts';
import { pit, helper, delivery, recovered, harness, player as playerCommand, session } from './helpers/terrain-coordinator-fixture.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { prepareTerrainSiteCompletion } from '../src/game/terrain-site-completion.ts';
import { prepareTerrainFossilCommand } from '../src/game/terrain-fossils.ts';
import { findBurial } from '../src/game/burial.ts';
import { createSiteTerrain, createTerrainContract } from '../src/game/terrain.ts';
import { createTerrainGeometry } from '../src/game/terrain-geometry.ts';
import { deriveTerrainColumns } from '../src/presentation/terrain-views.ts';
import type { NativeSceneFrame } from '../src/presentation/terrain-scene.ts';

const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js');
const { Scene } = await import('@babylonjs/core/scene.js');
const { StandardMaterial } = await import('@babylonjs/core/Materials/standardMaterial.js');
const { TransformNode } = await import('@babylonjs/core/Meshes/transformNode.js');
const { createNativeTerrainScene } = await import('../src/presentation/terrain-scene.ts');
const { shapes } = await import('../src/presentation/shapes.ts');
const { buildNativeTerrainSurface, drawNativeCleaning } = await import('../src/presentation/terrain-scene-excavation.ts');
const { buildDigAnimation, buildDigVisual } = await import('../src/presentation/dig-animation.ts');
const { buildOutdoors, buildOutdoorVisual } = await import('../src/presentation/outdoors.ts');
const { buildStorageBox, buildStorageVisual } = await import('../src/presentation/storage.ts');
const { buildHelper, buildNativeHelperVisual } = await import('../src/presentation/helper.ts');
const { storageAnchor, storageApproach } = await import('../src/content/storage.ts');
const { SITE_PLOTS } = await import('../src/content/journey.ts');
const { mapSite } = await import('../src/content/world-map.ts');

function frame(save = createTerrainGame(42), revision = 0): NativeSceneFrame {
  const snapshot = createTerrainQuerySnapshot(save)!;
  const result = createTerrainPresentationReader().read({ save: snapshot, runtime: createTerrainRuntime(snapshot, session),
    session, generation: 1, revision, state: 'ready', paused: false, restorationRequired: false });
  assert.equal(result.kind, 'ready'); if (result.kind !== 'ready') throw Error(); return result;
}
function rig(f = frame()) {
  const engine = new NullEngine({ renderWidth: 1440, renderHeight: 1000, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  const other = new Scene(engine), adapter = createNativeTerrainScene(engine, { labels: false, shadows: false });
  assert.equal(adapter.scene, null); assert.equal(adapter.applyPublished(f).kind, 'applied');
  return { engine, other, adapter, dispose() { adapter.dispose(); assert.equal(other.isDisposed, false); other.dispose(); engine.dispose(); } };
}
const soil = (scene: InstanceType<typeof Scene>) => scene.meshes.filter(m => m.name.startsWith('native-soil:'));
const enabled = (scene: InstanceType<typeof Scene>, name: string) => scene.getMeshByName(name)!.isEnabled();
const geometry = (scene: InstanceType<typeof Scene>) => scene.meshes.map(m => ({ name: m.name,
  positions: m.getVerticesData('position'), indices: m.getIndices(), position: m.position.asArray(), scaling: m.scaling.asArray(),
  rotation: m.rotation.asArray(), enabled: m.isEnabled() }));

test('native scene: schema-26 helper geometry, carrying and movement remain compatible', () => {
  const old = pit(true), f = frame(native(old));
  const engine = new NullEngine(), legacy = new Scene(engine), current = new Scene(engine);
  try {
    const material = (scene: InstanceType<typeof Scene>) => (name: string) => new StandardMaterial(name, scene);
    const a = buildHelper(legacy, shapes(legacy, () => {}), material(legacy));
    const b = buildNativeHelperVisual(current, shapes(current, () => {}), material(current));
    const pose = { x: -2, z: 3, direction: { x: 0, z: -1 }, moving: true, swing: null, carrying: true };
    a(pose, museumJourney(old), .05); b.update(pose, f.view.playerAt(pose).support!.height, .05, null);
    assert.deepEqual(geometry(current), geometry(legacy));
    assert.deepEqual(current.getTransformNodeByName('digging-helper')!.position.asArray(), legacy.getTransformNodeByName('digging-helper')!.position.asArray());
  } finally { legacy.dispose(); current.dispose(); engine.dispose(); }
});

test('native scene: starts independently with complete museum, locked doorway and all four reusable displays', () => {
  const r = rig(frame(native(visitorCheckpoint(4))));
  try {
    const s = r.adapter.scene!;
    for (const id of ['dimetrodon', 'trilobite', 'eryops', 'walchia']) assert.equal(s.getTransformNodeByName(`native-stand:${id}`)!.isEnabled(), true);
    for (const name of ['floor-foundation', 'future-room-closed', 'cashier-desk', 'entrance-lintel', 'player-outline', 'slab-name']) assert.ok(s.getMeshByName(name));
    assert.equal(soil(s).length, 0); assert.equal(s.getTransformNodeByName('native-player')!.position.y, 0.04);
    assert.equal(enabled(s, 'native-confirmed-effect'), false); r.adapter.render();
    assert.equal(r.adapter.project({ x: 0, y: 1, z: 0 })!.visible, true);
    assert.equal(r.adapter.project({ x: NaN, y: 1, z: 0 }), null);
  } finally { r.dispose(); }
});

test('native scene: purchased stand update reuses scene, models and interaction meshes', () => {
  const h = harness(), reader = createTerrainPresentationReader();
  const first = reader.read(h.c.snapshot()) as NativeSceneFrame, r = rig(first), scene = r.adapter.scene!;
  try {
    const stand = scene.getTransformNodeByName('native-stand:dimetrodon')!, marker = scene.getMeshByName('purchase-marker-stand-dimetrodon')!, count = scene.meshes.length;
    assert.equal(stand.isEnabled(), false); assert.equal(marker.isEnabled(), true);
    h.send({ family: 'museum', command: { kind: 'buy-stand', id: 'stand-dimetrodon' } });
    assert.equal(r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame).kind, 'applied');
    assert.equal(r.adapter.scene, scene); assert.equal(scene.meshes.length, count);
    assert.equal(stand.isEnabled(), true); assert.equal(marker.isEnabled(), false);
    assert.equal(scene.getMeshByName('skull')?.isEnabled() ?? false, false);
  } finally { r.dispose(); }
});

for (const second of [false, true]) test(`native scene: ${second ? 'two' : 'one'}-layer pit and stable block identities`, () => {
  const f = frame(native(pit(second))), r = rig(f);
  try {
    const s = r.adapter.scene!, site = f.view.sites.find(x => x.id === f.view.location.activeSiteId)!;
    assert.equal(soil(s).length, site.cells.length * site.terrain!.depth.layerCount);
    assert.ok(s.getMeshByName('pit-ladder-rail')); assert.equal(s.getMeshByName('pit-earth-bottom')!.position.y, site.terrain!.depth.floorY - 0.06);
    assert.ok(s.getMeshByName('fossil-storage-box')); const before = [...soil(s)], count = s.meshes.length;
    for (let i = 0; i < 5; i++) r.adapter.applyRuntime(f.transient!, f.publication, 0.05);
    assert.deepEqual(soil(s), before); assert.equal(s.meshes.length, count); r.adapter.render();
  } finally { r.dispose(); }
});

test('native scene: partial damage dents only the top block; durable removal disables that exact layer', () => {
  const h = harness(native(pit(true))), reader = createTerrainPresentationReader(), r = rig(reader.read(h.c.snapshot()) as NativeSceneFrame);
  try {
    const s = r.adapter.scene!, first = soil(s)[0], lower = soil(s)[1], identity = first.uniqueId;
    h.send(playerCommand(h.c.snapshot().save!)); r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
    assert.equal(first.uniqueId, identity); assert.equal(first.isEnabled(), true); assert.equal(first.scaling.y, 0.9);
    assert.equal(lower.scaling.y, 1); assert.equal(lower.isEnabled(), true);
    h.send(playerCommand(h.c.snapshot().save!)); r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
    assert.equal(first.isEnabled(), false); assert.equal(lower.isEnabled(), true); assert.equal(lower.scaling.y, 1);
    assert.equal(first.uniqueId, identity);
  } finally { r.dispose(); }
});

test('native scene: exact runtime Y drives descent and remains on the lower step after published updates', () => {
  const f = frame(native(pit(true))), r = rig(f);
  try {
    const t = structuredClone(f.transient!) as any, player = r.adapter.scene!.getTransformNodeByName('native-player')!;
    t.player.position = { x: 0, z: 0, y: -0.66 }; t.player.moving = true; t.player.direction = { x: 1, z: 0 };
    assert.equal(r.adapter.applyRuntime(t, f.publication, 0.05).kind, 'applied'); assert.equal(player.position.y, -0.66);
    const next = { ...f, transient: t, publication: { ...f.publication, revision: 1 } };
    r.adapter.applyPublished(next); assert.equal(player.position.y, -0.66);
    assert.equal(player.position.x, 0); assert.equal(r.adapter.scene!.getTransformNodeByName('player-body')!.rotation.y, Math.PI / 2);
    assert.equal(r.adapter.applyRuntime(t, f.publication, 0.05).kind, 'rejected');
    assert.equal(player.position.y, -0.66);
  } finally { r.dispose(); }
});

test('native scene: fossil burial, cleaning and custody update existing profile meshes', () => {
  const old = pit(), site = ROOM1_PLAY_V1.sites[0], id = site.requiredDiscoveryIds[0], burial = findBurial(site, id);
  const r = rig(frame(native(old)));
  try {
    const mesh = r.adapter.scene!.getMeshByName(`native-find:${id}:0`)!; assert.equal(mesh.isEnabled(), false);
    let save = structuredClone(native(advanceMuseum(old, { ...museumJourney(old), dig: Object.fromEntries(burial.coverage.map(c => [c.cell.id, 1])) }) as Room1GameSave));
    save.cleaning[id] = [0, 1, 2]; r.adapter.applyPublished(frame(save, 1));
    assert.equal(mesh.isEnabled(), true); assert.equal(mesh.metadata.status, 'cleaning'); assert.equal(mesh.metadata.cleaningProgress, 3 / 336);
    save.cleaning[id] = Array.from({ length: 336 }, (_, i) => i);
    const collected = prepareTerrainFossilCommand(save, { kind: 'collect', id }); assert.equal(collected.kind, 'prepared');
    if (collected.kind !== 'prepared') throw Error(); r.adapter.applyPublished(frame(collected.candidate, 2));
    assert.equal(mesh.isEnabled(), false); assert.equal(mesh.metadata.status, 'collected');
  } finally { r.dispose(); }
});

test('native scene: cleaning artwork reuses profiles and full-tray mask without writing progress', () => {
  const f = frame(), find = f.view.fossils.finds[0], calls: string[] = [];
  const context = new Proxy({}, { get: (_t, key) => (..._args: unknown[]) => { calls.push(String(key)); }, set: () => true }) as CanvasRenderingContext2D;
  assert.equal(drawNativeCleaning(context, 720, 420, find, f.view.fossils.cleaning), true);
  assert.equal(calls.filter(c => c === 'fillRect').length, 337); assert.ok(calls.includes('lineTo'));
  assert.equal(find.cleaning.progress, 0);
  calls.length = 0; drawNativeCleaning(context, 720, 420, { ...find, collected: true }, f.view.fossils.cleaning);
  assert.equal(calls.filter(c => c === 'fillRect').length, 1);
});

test('native scene: helper uses native support, durable carrying and ignores speculative delivery', () => {
  const source = delivery(), f = frame(source), r = rig(f);
  try {
    const t = structuredClone(f.transient!) as any, h = f.view.helpers[0], cell = f.view.sites.find(s => s.id === h.siteId)!.cells[0];
    t.helpers = [{ id: h.id, taskId: null, pose: { x: cell.x, z: cell.z, direction: { x: 0, z: 1 }, moving: true, swing: null, carrying: true } }];
    r.adapter.applyRuntime(t, f.publication, 0.05);
    const root = r.adapter.scene!.getTransformNodeByName('digging-helper')!;
    assert.equal(root.position.y, f.view.playerAt(cell).support!.height);
    assert.equal(root.isEnabled(), true); assert.equal(r.adapter.scene!.getTransformNodeByName('helper-fossil-parcel')!.isEnabled(), true);
    const settled = prepareTerrainFossilCommand(source, { kind: 'settle-deliveries', reason: 'restore' });
    assert.equal(settled.kind, 'prepared'); if (settled.kind !== 'prepared') throw Error();
    const next = frame(settled.candidate, 1); r.adapter.applyPublished({ ...next, transient: t });
    assert.equal(r.adapter.scene!.getTransformNodeByName('helper-fossil-parcel')!.isEnabled(), false);
    assert.equal(next.view.storage.findIds.length > 0, true);
  } finally { r.dispose(); }
});

test('native scene: paused/retired helper tasks do not render a stale work strike', () => {
  const f = frame(helper()), r = rig(f);
  try {
    const t = structuredClone(f.transient!) as any, h = f.view.helpers[0];
    t.helpers = [{ id: h.id, taskId: h.task!.id, pose: { x: 0, z: 0, direction: { x: 0, z: 1 }, moving: false,
      swing: { cellId: h.task!.target.columnId, elapsed: 0.8 }, carrying: false } }];
    r.adapter.applyRuntime(t, f.publication, 0);
    assert.equal(r.adapter.scene!.getTransformNodeByName('dig-rig')!.isEnabled(), h.phase === 'digging');
  } finally { r.dispose(); }
});

test('native scene: cleanup disables one block-layer only, never an entire column stack speculatively', () => {
  const save = recovered(false), f = frame(save), r = rig(f);
  try {
    const before = soil(r.adapter.scene!).filter(m => m.isEnabled()).length;
    const target = f.view.completion.target!;
    const t = { ...f.transient!, cleanup: { session, target, elapsed: 0.31 } };
    r.adapter.applyRuntime(t, f.publication, 0.05); assert.equal(soil(r.adapter.scene!).filter(m => m.isEnabled()).length, before);
    const result = prepareTerrainSiteCompletion(save, { kind: 'advance', session, siteId: save.activeSiteId, target }, session);
    assert.equal(result.kind, 'prepared'); if (result.kind !== 'prepared') throw Error();
    r.adapter.applyPublished(frame(result.candidate, 1));
    assert.equal(soil(r.adapter.scene!).filter(m => m.isEnabled()).length, before - 1);
  } finally { r.dispose(); }
});

test('native scene: camp/pit/museum switching disposes only owned scenes and preserves closed camps', () => {
  const h = harness(native(pit())), reader = createTerrainPresentationReader(), r = rig(reader.read(h.c.snapshot()) as NativeSceneFrame);
  try {
    let previous = r.adapter.scene!;
    for (const destination of [{ kind: 'site-camp', siteId: 'courtyard-dig' }, { kind: 'hub' }, { kind: 'site-camp', siteId: 'courtyard-dig' }, { kind: 'site-pit', siteId: 'courtyard-dig' }] as const) {
      h.send({ family: 'travel', command: { kind: 'travel', destination } });
      r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
      assert.equal(previous.isDisposed, true); assert.equal(r.other.isDisposed, false); previous = r.adapter.scene!;
      if (destination.kind === 'site-camp') assert.ok(previous.getMeshByName('plot-courtyard-dig'));
    }
  } finally { r.dispose(); }
});

test('native scene: failed writes leave terrain and effects unchanged; confirmed publication plays once', () => {
  const h = harness(native(pit())), reader = createTerrainPresentationReader(), r = rig(reader.read(h.c.snapshot()) as NativeSceneFrame);
  try {
    const tile = soil(r.adapter.scene!)[0], effect = r.adapter.scene!.getMeshByName('native-confirmed-effect')!;
    h.writer.control.fail = true; h.send(playerCommand(h.c.snapshot().save!));
    r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
    assert.equal(tile.scaling.y, 1); assert.equal(effect.isEnabled(), false); assert.equal(h.events.length, 0);
    h.writer.control.fail = false; h.c.retry(); const event = h.events.at(-1)!;
    assert.equal(r.adapter.consumeConfirmed(event).kind, 'rejected');
    r.adapter.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
    assert.equal(tile.scaling.y, 0.9); assert.equal(effect.isEnabled(), false);
    assert.equal(r.adapter.consumeConfirmed(event).kind, 'applied'); assert.equal(effect.isEnabled(), true);
    assert.equal(r.adapter.consumeConfirmed(event).kind, 'unchanged');
    const rebuilt = createNativeTerrainScene(r.engine, { labels: false, shadows: false });
    rebuilt.applyPublished(reader.read(h.c.snapshot()) as NativeSceneFrame);
    assert.equal(rebuilt.consumeConfirmed(event).kind, 'unchanged'); assert.equal(enabled(rebuilt.scene!, 'native-confirmed-effect'), false);
    rebuilt.dispose();
  } finally { r.dispose(); }
});

test('native scene: visitors and cash render published accounting only', () => {
  const f = frame(native(populate(2, 2))), r = rig(f);
  try {
    const s = r.adapter.scene!;
    assert.equal(s.transformNodes.filter(n => n.name.startsWith('visitor-') && /^visitor-\d+$/.test(n.name)).length, 4);
    assert.equal(s.meshes.filter(m => m.name === 'ticket-banknote' && m.isEnabled()).length, Math.min(20, f.view.visitors.pendingRevenue));
  } finally { r.dispose(); }
});

test('native scene: unsupported contracts and stale publications leave owned resources untouched', () => {
  const f = frame(), r = rig(f), s = r.adapter.scene!;
  try {
    assert.equal(r.adapter.applyPublished({ ...f, view: { ...f.view, contract: { id: 'future', revision: 2 } } }).kind, 'rejected');
    assert.equal(r.adapter.scene, s);
    r.adapter.applyPublished({ ...f, publication: { ...f.publication, revision: 2 } });
    assert.equal(r.adapter.applyPublished(f).kind, 'rejected');
    r.adapter.dispose(); assert.equal(s.isDisposed, true); assert.equal(r.adapter.scene, null);
    assert.equal(r.adapter.applyPublished(f).kind, 'rejected'); r.adapter.dispose(); assert.equal(r.other.isDisposed, false);
  } finally { r.dispose(); }
});

test('native terrain mesh seam has no maximum layer count', () => {
  const engine = new NullEngine(), scene = new Scene(engine), shape = shapes(scene, () => {});
  try {
    const contract = createTerrainContract({ siteId: 'synthetic', revision: 3, columnIds: ['a'], layerHeight: 0.7, baseDurability: 2,
      materials: { soil: { coefficient: 1 } }, layerMaterials: Array(10).fill('soil') })!;
    const cells = [{ id: 'a', x: 0, z: 0, row: 0, column: 0, discoveryId: null }], grid = { x: 0, z: 0, columns: 1, rows: 1, tileSize: 2, levels: 10, floorY: -7 };
    const geometry = createTerrainGeometry(createSiteTerrain(contract)!, { id: 'synthetic', grid, cells, interaction: { x: 0, z: 2 } }, 'flat')!;
    const surface = buildNativeTerrainSurface(shape, name => new StandardMaterial(name, scene), { id: 'synthetic', cells, grid, terrain: deriveTerrainColumns(geometry) });
    assert.equal(surface.meshes.size, 10); assert.equal(surface.meshes.get('synthetic/a/9')!.position.y, -6.65);
  } finally { scene.dispose(); engine.dispose(); }
});

test('schema-26 wrappers: storage and camp geometry match explicit visual inputs', () => {
  const engine = new NullEngine();
  for (const name of ['storage', 'outdoors']) {
    const a = new Scene(engine), b = new Scene(engine), state = pit();
    state.room = 'outdoors';
    const material = (scene: InstanceType<typeof Scene>) => (n: string) => new StandardMaterial(n, scene);
    try {
      if (name === 'storage') {
        buildStorageBox(shapes(a, () => {}), material(a), state);
        buildStorageVisual(shapes(b, () => {}), material(b), storageAnchor(state), storageApproach(state));
      } else {
        const palette = (s: InstanceType<typeof Scene>) => Object.fromEntries(['cream', 'teal', 'tealDark', 'brass', 'wood'].map(n => [n, new StandardMaterial(n, s)])) as any;
        buildOutdoors(shapes(a, () => {}), material(a), palette(a), state.activeSiteId)(state);
        buildOutdoorVisual(shapes(b, () => {}), material(b), palette(b), SITE_PLOTS.filter(p => p.id === state.activeSiteId), mapSite(state.activeSiteId))([state.activeSiteId]);
      }
      assert.deepEqual(geometry(a), geometry(b));
    } finally { a.dispose(); b.dispose(); }
  }
  engine.dispose();
});

test('schema-26 wrapper: dig visual preserves legacy pose and impact geometry', () => {
  const engine = new NullEngine(), a = new Scene(engine), b = new Scene(engine);
  const build = (scene: InstanceType<typeof Scene>) => {
    const root = new TransformNode('root', scene), body = new TransformNode('body', scene), torso = new TransformNode('torso', scene);
    const mats = Object.fromEntries(['wood', 'metal', 'shirt', 'skin', 'soil'].map(n => [n, new StandardMaterial(n, scene)])) as any;
    return { root, body, torso, mats, shape: shapes(scene, () => {}) };
  };
  try {
    const aa = build(a), bb = build(b), old = pit(), cell = ROOM1_PLAY_V1.sites[0].cells[0];
    const legacy = buildDigAnimation(a, aa.shape, aa.root, aa.body, aa.torso, [], aa.mats);
    const visual = buildDigVisual(b, bb.shape, bb.root, bb.body, bb.torso, [], bb.mats);
    for (const elapsed of [0.1, 0.4, 0.72, 0.9, 1]) {
      legacy({ cellId: cell.id, elapsed }, old);
      visual({ id: cell.id, elapsed, x: cell.x, z: cell.z, surfaceY: 0, soilColor: '#dec091', impact: true });
      assert.deepEqual(geometry(a), geometry(b)); assert.deepEqual(aa.body.rotation.asArray(), bb.body.rotation.asArray());
    }
  } finally { a.dispose(); b.dispose(); engine.dispose(); }
});

test('native renderer never projects historical state or enters production startup', () => {
  for (const file of ['terrain-scene.ts', 'terrain-scene-excavation.ts']) {
    const source = readFileSync(new URL(`../src/presentation/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /JourneyState|museumJourney|localStorage|sessionStorage|groundHeight|tileDepth|tileSurface/);
  }
  assert.doesNotMatch(readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8'), /terrain-scene/);
});
