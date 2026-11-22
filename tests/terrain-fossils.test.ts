import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { queryTerrainFossilExposure, resolveTerrainFossils, terrainFossilExposureEffects, prepareTerrainFossilCommand } from '../src/game/terrain-fossils.ts';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { createTerrainContract, createSiteTerrain } from '../src/game/terrain.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { room1TerrainContent } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { CLEANING_AREAS } from '../src/persistence/contracts/journey-v12.ts';
import { createTerrainGame, parseTerrainGame, validateTerrainGame } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { findBurial, findIsExposed } from '../src/game/burial.ts';
import { brush, collectFossil, allSiteRecovered } from '../src/game/journey.ts';
import { advanceMuseum, museumJourney, buyPurchase, placeOwnedGroup } from '../src/game/purchases.ts';
import { settleDeliveries, brushStored, collectStored, storedFinds, carriedFinds } from '../src/game/storage.ts';
import { travelTo } from '../src/game/world-map.ts';
import { resolveTerrainRoom1 } from '../src/game/terrain-room1-adapter.ts';
import { createCommitter } from '../src/app/commit.ts';
import { room1BeforeSite2, threeRoom1Displays, recoverWalchia } from './helpers/walchia-fixture.ts';

const content = ROOM1_PLAY_V1, sites = content.sites, spine = 'eryops-spine-find';
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function migrate(s: Room1GameSave) {
  const r = migrateSchema26Terrain(s); assert.equal(r.kind, 'migrated', JSON.stringify(r));
  if (r.kind !== 'migrated') throw Error(); return r.save;
}
function pit(second = false) {
  const s = second ? migrateRoom1Game(room1BeforeSite2()) : createRoom1Game(42), siteId = sites[second ? 1 : 0].id;
  return travelTo(travelTo(s, { kind: 'site-camp', siteId }), { kind: 'site-pit', siteId });
}
function progress(s: Room1GameSave, dig: Record<string, number>) {
  return advanceMuseum(s, { ...museumJourney(s), dig: { ...s.dig, ...dig } }) as Room1GameSave;
}
function exposedFirst() {
  const id = content.discoveries[0].id, site = sites[0], b = findBurial(site, id);
  return { id, old: progress(pit(), Object.fromEntries(b.coverage.map(c => [c.cell.id, 1]))) };
}
function apply(save: TerrainGameSave, command: Parameters<typeof prepareTerrainFossilCommand>[1]) {
  const before = structuredClone(save), r = prepareTerrainFossilCommand(save, command); assert.deepEqual(save, before);
  assert.ok(r.kind === 'prepared' || r.kind === 'unchanged', JSON.stringify(r));
  if (r.kind !== 'prepared') return save;
  assert.equal(validateTerrainGame(r.candidate).valid, true); assert.ok(r.pendingDependencies.length);
  return r.candidate;
}
function fullClean(save: TerrainGameSave, id: string) {
  let s = save;
  for (const y of [0.05, 0.25, 0.45, 0.65, 0.85, 0.95]) s = apply(s, { kind: 'brush', id, from: { x: 0, y }, to: { x: 1, y } });
  assert.equal(resolveTerrainFossils(s)!.find(id)!.cleaning.readyToCollect, true); return s;
}
function lastCover() {
  const id = content.discoveries[0].id, site = sites[0], coverage = findBurial(site, id).coverage, last = coverage.at(-1)!;
  const old = progress(pit(), Object.fromEntries(coverage.map(c => [c.cell.id, c === last ? 0.5 : 1]))), save = migrate(old);
  const input = { position: { x: last.cell.x, z: last.cell.z }, moving: false, enabled: true, direction: { x: 0, z: 0 } };
  const target = selectPlayerDigTarget(save, input, 'session')!; assert.equal(target.block.columnId, last.cell.id);
  return { save, id, command: { input, target } };
}
const noEvents = { newlyVisible: [], newlyExposed: [], newlyAvailable: [] };

test('fossils: untouched finds are neither visible, exposed nor cleanable; provenance stays separate from identity', () => {
  const view = resolveTerrainFossils(createTerrainGame(42))!; assert.equal(view.finds.length, 14);
  for (const f of view.finds) { assert.equal(f.visibleInPit, false); assert.equal(f.exposure.exposed, false); assert.equal(f.canBrush, false); }
  assert.equal(view.find('trilobite-slab')!.siteId, sites[0].id);
  assert.equal(view.find('walchia-slab')!.siteId, sites[1].id);
  assert.equal(view.find(spine)!.exhibitId, 'eryops'); assert.equal(view.find('missing'), null);
});

test('fossils: partial damage cannot produce visibility or full exposure', () => {
  const { id } = exposedFirst(), site = sites[0], b = findBurial(site, id);
  const save = migrate(progress(pit(), Object.fromEntries(b.coverage.map(c => [c.cell.id, 0.5]))));
  const f = resolveTerrainFossils(save)!.find(id)!;
  assert.equal(f.exposure.visible, false); assert.equal(f.exposure.exposed, false); assert.equal(f.cleaning.readyToCollect, false);
  assert.equal(prepareTerrainFossilCommand(save, { kind: 'collect', id }).kind, 'rejected');
});

test('fossils: multi-column partial visibility requires any first covering block but full exposure needs all', () => {
  const { id } = exposedFirst(), b = findBurial(sites[0], id); assert.ok(b.coverage.length > 1);
  const save = migrate(progress(pit(), { [b.coverage[0].cell.id]: 1 })), f = resolveTerrainFossils(save)!.find(id)!;
  assert.equal(f.exposure.partiallyVisible, true); assert.equal(f.visibleInPit, true); assert.equal(f.exposure.exposed, false);
  assert.equal(f.canBrush, false); assert.equal(f.available, false);
});

test('fossils: sloping Eryops spine preserves complete coverage across both depths', () => {
  const site = sites[1], b = findBurial(site, spine);
  let old = progress(pit(true), Object.fromEntries(site.cells.map(c => [c.id, 0.5])));
  const before = resolveTerrainFossils(migrate(old))!.find(spine)!;
  assert.equal(before.exposure.partiallyVisible, true);
  assert.deepEqual(before.exposure.coverage.map(c => [c.firstLayer, c.lastLayer]), [[0, 0], [0, 1], [1, 1]]);
  for (const c of b.coverage.filter(c => c.lastLayer === 1)) old = progress(old, { [c.cell.id]: 1 });
  const after = resolveTerrainFossils(migrate(old))!.find(spine)!;
  assert.equal(after.exposure.exposed, true); assert.equal(old.dig[b.coverage[0].cell.id], 0.5);
  for (const c of b.coverage) assert.equal(after.exposure.heightAt(c.cell.x, c.cell.z), b.heightAt(c.cell.x, c.cell.z));
});

test('fossils: synthetic multi-depth burial uses every covering column and rejects mismatched contracts', () => {
  const site = { ...sites[1], grid: { ...sites[1].grid, levels: 3, floorY: -3 * 0.7 },
    burial: { [spine]: { topLayer: 0, bottomLayer: 2, axis: 'z' as const } } };
  const c = createTerrainContract({ siteId: site.id, revision: 1, columnIds: site.cells.map(c => c.id), layerHeight: 0.7,
    baseDurability: 2, materials: { soil: { coefficient: 1 } }, layerMaterials: ['soil', 'soil', 'soil'] })!;
  const b = findBurial(site, spine), columns = Object.fromEntries(b.coverage.map(x => [x.cell.id, { completedLayers: x.lastLayer + 1, damage: 0 }]));
  assert.equal(queryTerrainFossilExposure(createSiteTerrain(c, columns)!, site, spine)!.exposed, true);
  for (const x of b.coverage) {
    const partial = { ...columns, [x.cell.id]: { completedLayers: x.lastLayer, damage: 1.999 } };
    assert.equal(queryTerrainFossilExposure(createSiteTerrain(c, partial)!, site, spine)!.exposed, false);
  }
  assert.equal(queryTerrainFossilExposure(createSiteTerrain(c, columns)!, sites[1], spine), null);
  assert.equal(queryTerrainFossilExposure(createSiteTerrain(c, columns)!, site, 'missing'), null);
});

test('fossils: migration preserves exposure, visibility, masks and provenance across all historical fixtures', () => {
  for (const raw of Object.values(fixtures)) {
    const old = parseRoom1Game(JSON.stringify(raw), 42)!; assert.ok(old);
    const save = migrate(old), view = resolveTerrainFossils(save)!; assert.ok(view);
    for (const site of sites) for (const id of site.requiredDiscoveryIds) {
      const f = view.find(id)!, b = findBurial(site, id);
      assert.equal(f.exposure.exposed, findIsExposed(old.dig, site, id));
      const visible = !old.collected.includes(id) && !old.custody[id]
        && b.coverage.some(c => (old.dig[c.cell.id] ?? 0) >= (c.firstLayer + 1) / site.grid.levels);
      assert.equal(f.visibleInPit, visible); assert.deepEqual(f.cleaning.mask, old.cleaning[id] ?? []);
      assert.equal(f.siteId, site.id); assert.deepEqual(f.custody, old.custody[id] ?? null);
    }
  }
});

test('fossils: migrated exposed finds without masks remain available without rediscovery on reload', () => {
  const { old, id } = exposedFirst(), save = migrate(old), restored = parseTerrainGame(JSON.stringify(save))!;
  const f = resolveTerrainFossils(restored)!.find(id)!;
  assert.equal(f.available, true); assert.deepEqual(f.cleaning.mask, []); assert.equal(f.canBrush, true);
  assert.deepEqual(terrainFossilExposureEffects(save, restored), noEvents);
  assert.equal(Object.hasOwn(restored, 'exposed'), false); assert.deepEqual(restored, save);
});

test('fossils: partial brush strokes match schema 26 exactly and duplicate strokes are idempotent', () => {
  const { old, id } = exposedFirst(), save = migrate(old), from = { x: 0.15, y: 0.25 }, to = { x: 0.55, y: 0.45 };
  const next = apply(save, { kind: 'brush', id, from, to });
  const legacy = brush(museumJourney(old), from, to, id);
  assert.deepEqual(next.cleaning, legacy.cleaning); assert.ok(next.cleaning[id].length > 0 && next.cleaning[id].length < CLEANING_AREAS.length);
  assert.equal(prepareTerrainFossilCommand(next, { kind: 'brush', id, from, to }).kind, 'unchanged');
  assert.deepEqual(parseTerrainGame(JSON.stringify(next))!.cleaning, next.cleaning);
});

test('fossils: forgiving completion threshold preserves ready state until explicit collection', () => {
  const { old, id } = exposedFirst(), save = fullClean(migrate(old), id);
  let legacy = museumJourney(old);
  for (const y of [0.05, 0.25, 0.45, 0.65, 0.85, 0.95]) legacy = brush(legacy, { x: 0, y }, { x: 1, y }, id);
  assert.deepEqual(save.cleaning, legacy.cleaning); assert.equal(save.collected.includes(id), false);
  const f = resolveTerrainFossils(save)!.find(id)!; assert.equal(f.cleaning.readyToCollect, true); assert.equal(f.canCollect, true);
  assert.equal(prepareTerrainFossilCommand(save, { kind: 'brush', id, from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }).kind, 'unchanged');
});

test('fossils: explicit collection preserves ownership and removes only its cleaning/custody entry', () => {
  const { old, id } = exposedFirst(), clean = fullClean(migrate(old), id), collected = apply(clean, { kind: 'collect', id });
  const legacy = collectFossil({ ...museumJourney(old), cleaning: { [id]: [...CLEANING_AREAS] } }, id);
  assert.deepEqual(collected.collected, legacy.collected); assert.equal(collected.cleaning[id], undefined);
  const f = resolveTerrainFossils(collected)!.find(id)!;
  assert.equal(f.collected, true); assert.equal(f.visibleInPit, false); assert.equal(f.canCollect, false); assert.equal(f.available, false);
  assert.equal(prepareTerrainFossilCommand(collected, { kind: 'collect', id }).kind, 'unchanged');
  assert.deepEqual(collected.economy, clean.economy); assert.deepEqual(collected.helpers, clean.helpers);
});

test('fossils: delivery remains hidden and cannot be cleaned or collected before explicit settlement', () => {
  const old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!, save = migrate(old), view = resolveTerrainFossils(save)!;
  assert.deepEqual(view.carried().map(f => f.id), carriedFinds(old)); assert.ok(view.carried().length);
  for (const f of view.carried()) {
    assert.equal(f.visibleInPit, false); assert.equal(f.available, false); assert.equal(f.canBrush, false);
    assert.equal(prepareTerrainFossilCommand(save, { kind: 'collect', id: f.id }).kind, 'rejected');
  }
  assert.deepEqual(save.custody, old.custody);
});

test('fossils: explicit delivery recovery matches historical settlement without helper or accounting changes', () => {
  const old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!, save = migrate(old);
  const result = apply(save, { kind: 'settle-deliveries', reason: 'restore' });
  assert.deepEqual(result.custody, settleDeliveries(old).custody); assert.deepEqual(result.helpers, save.helpers);
  assert.deepEqual(result.economy, save.economy); assert.deepEqual(result.cleaning, save.cleaning);
  assert.equal(prepareTerrainFossilCommand(result, { kind: 'settle-deliveries', reason: 'restore' }).kind, 'unchanged');
  assert.deepEqual(terrainFossilExposureEffects(save, result), noEvents);
});

test('fossils: storage cleaning and collection match schema 26 and never create a second copy', () => {
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  let save = migrate(old), id = storedFinds(old)[0]; assert.ok(id);
  assert.equal(resolveTerrainFossils(save)!.find(id)!.access, 'storage');
  for (const y of [0.05, 0.25, 0.45, 0.65, 0.85, 0.95]) {
    const from = { x: 0, y }, to = { x: 1, y }; old = brushStored(old, id, from, to); save = apply(save, { kind: 'brush', id, from, to });
    assert.deepEqual(save.cleaning, old.cleaning);
  }
  old = collectStored(old, id); save = apply(save, { kind: 'collect', id });
  assert.deepEqual(save.collected, old.collected); assert.deepEqual(save.custody, old.custody);
  assert.equal(resolveTerrainFossils(save)!.find(id)!.visibleInPit, false);
  assert.equal(save.collected.filter(f => f === id).length, 1);
});

test('fossils: switching sites preserves identity/provenance and blocks remote storage access', () => {
  const old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!), id = storedFinds(old)[0];
  const other = travelTo(old, { kind: 'site-camp', siteId: sites[0].id }), save = migrate(other), view = resolveTerrainFossils(save)!;
  assert.equal(view.find(id)!.siteId, sites[1].id); assert.equal(view.find(id)!.canBrush, false);
  assert.equal(view.stored().length, 0); assert.ok(view.stored(sites[1].id).some(f => f.id === id));
  assert.deepEqual(save.custody, old.custody); assert.deepEqual(save.collected, old.collected);
});

test('fossils: displayed finds stay owned and hidden; four exhibits still define Room 1 completion', () => {
  let old = buyPurchase(recoverWalchia(threeRoom1Displays()), 'stand-walchia');
  old = advanceMuseum(old, placeOwnedGroup(old, 'walchia', 'walchia-whole', 'walchia-whole')) as Room1GameSave;
  const save = migrate(old), view = resolveTerrainFossils(save)!;
  for (const f of view.finds) { assert.equal(f.visibleInPit, false); assert.equal(f.canCollect, false); assert.equal(f.placedPartIds.length, f.partIds.length); }
  assert.equal(resolveTerrainRoom1(save)!.progress.room1Complete, true);
  assert.equal(resolveTerrainRoom1(migrate(threeRoom1Displays()))!.progress.room1Complete, false);
  for (const site of sites) assert.equal(resolveTerrainRoom1(save)!.allRecovered(site.id), allSiteRecovered(museumJourney(old), site));
  assert.deepEqual(terrainFossilExposureEffects(save, parseTerrainGame(JSON.stringify(save))), noEvents);
});

test('fossils: last covering block and fossil exposure use the same complete terrain candidate', () => {
  const { save, id, command } = lastCover(), r = preparePlayerTerrainTransaction(save, command, 'session');
  assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  assert.equal(resolveTerrainFossils(save)!.find(id)!.exposure.exposed, false);
  assert.equal(resolveTerrainFossils(r.candidate)!.find(id)!.exposure.exposed, true);
  assert.ok(r.effects.fossils.newlyExposed.some(f => f.id === id && f.siteId === sites[0].id));
  assert.ok(r.effects.fossils.newlyAvailable.some(f => f.id === id));
  assert.deepEqual(r.effects.fossils, terrainFossilExposureEffects(save, r.candidate));
  assert.deepEqual(r.candidate.cleaning, save.cleaning); assert.deepEqual(r.candidate.custody, save.custody);
});

test('fossils: rejected and replayed terrain commands contain no exposure effects', () => {
  const { save, command } = lastCover(), before = structuredClone(save);
  assert.equal(preparePlayerTerrainTransaction(save, command, 'wrong').kind, 'rejected');
  const r = preparePlayerTerrainTransaction(save, command, 'session'); if (r.kind !== 'prepared') throw Error();
  const replay = preparePlayerTerrainTransaction(r.candidate, command, 'session');
  assert.equal(replay.kind, 'rejected'); assert.equal('effects' in replay, false); assert.deepEqual(save, before);
});

test('fossils: failed persistence never publishes an exposure; retry publishes the candidate effects once', () => {
  const { save, command } = lastCover(), transaction = preparePlayerTerrainTransaction(save, command, 'session');
  if (transaction.kind !== 'prepared') throw Error();
  let raw = JSON.stringify(save), fail = true, published = 0, live = save;
  const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_key, value) { if (fail) throw Error('quota'); raw = value; } }, () => {},
    { set: () => 0, clear() {} }); writer.enable();
  assert.equal(writer.commit(transaction.candidate, s => { live = s; published += transaction.effects.fossils.newlyAvailable.length; }), 'failed');
  assert.equal(live, save); assert.equal(published, 0); assert.deepEqual(JSON.parse(raw), save);
  fail = false; assert.equal(writer.flush(), 'saved'); assert.equal(published, transaction.effects.fossils.newlyAvailable.length);
  assert.ok(published > 0); const count = published; assert.equal(writer.flush(), 'idle'); assert.equal(published, count);
  assert.deepEqual(terrainFossilExposureEffects(live, parseTerrainGame(raw)), noEvents); writer.dispose();
});

test('fossils: unknown content, wrong provenance and invalid commands fail closed without mutation', () => {
  const { old, id } = exposedFirst(), source = migrate(old);
  const unknown = { ...source, gameplayContract: { id: 'future', revision: 1 } }, before = structuredClone(unknown);
  assert.equal(resolveTerrainFossils(unknown), null); assert.equal(prepareTerrainFossilCommand(unknown, { kind: 'collect', id }).kind, 'invalid-source');
  assert.deepEqual(unknown, before);
  assert.equal(resolveTerrainFossils({ ...source, version: 28 }), null);
  assert.equal(prepareTerrainFossilCommand(source, { kind: 'brush', id, from: { x: NaN, y: 0 }, to: { x: 1, y: 0 } }).kind, 'rejected');
  assert.equal(prepareTerrainFossilCommand(source, { kind: 'collect', id: 'unknown' }).kind, 'rejected');
  assert.equal(prepareTerrainFossilCommand(source, { kind: 'settle-deliveries', reason: 'restore', helperId: 'unknown' }).kind, 'rejected');
  const bad = migrate(settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!));
  const stored = Object.keys(bad.custody)[0]; bad.custody[stored].siteId = sites[0].id;
  assert.equal(resolveTerrainFossils(bad), null);
});

test('fossils: cleaning candidates preserve unrelated terrain/economy/helper/museum progress', () => {
  const { old, id } = exposedFirst(), save = migrate(old), next = fullClean(save, id);
  const { cleaning: _a, ...a } = save, { cleaning: _b, ...b } = next; assert.deepEqual(a, b);
  const collected = apply(next, { kind: 'collect', id });
  for (const key of ['terrain', 'economy', 'helpers', 'museum', 'upgrades', 'visitors', 'purchaseHistory', 'placed', 'closedSites'] as const)
    assert.deepEqual(collected[key], save[key]);
});

test('fossils: terrain transitions preserve previously cleaned masks and do not rediscover that fossil', () => {
  const { old, id } = exposedFirst(), save = apply(migrate(old), { kind: 'brush', id, from: { x: 0, y: 0.3 }, to: { x: 1, y: 0.3 } });
  const site = sites[0], other = site.cells.find(c => !save.terrain[site.id].columns[c.id])!;
  const input = { position: { x: other.x, z: other.z }, moving: false, enabled: true, direction: { x: 0, z: 0 } };
  const target = selectPlayerDigTarget(save, input, 'session')!, r = preparePlayerTerrainTransaction(save, { input, target }, 'session');
  assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  assert.deepEqual(r.candidate.cleaning, save.cleaning); assert.ok(!r.effects.fossils.newlyExposed.some(f => f.id === id));
});

test('fossils: frozen Room 1 burial coverage agrees with native persisted thresholds for every discovery', () => {
  for (const site of sites) {
    const contract = room1TerrainContent(site.id)!;
    for (const f of contract.finds) {
      const b = findBurial(site, f.discoveryId);
      assert.deepEqual(f.coverage.map(c => [c.columnId, c.completedLayers]), b.coverage.map(c => [c.cell.id, c.lastLayer + 1]));
    }
  }
});
