import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { selectTerrainCleanupBlock, applyTerrainCleanupBlock, resolveTerrainSiteCompletion, prepareTerrainSiteCompletion, stepTerrainSiteCompletion, ROOM1_COMPLETION_V1 } from '../src/game/terrain-site-completion.ts';
import type { TerrainCompletionResult, TerrainCleanupPop } from '../src/game/terrain-site-completion.ts';
import { createTerrainContract, createSiteTerrain, activeTerrainLayer, resolveTerrainColumn } from '../src/game/terrain.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { validateTerrainGame, parseTerrainGame, resolveSavedTerrain } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { createRoom1Game, migrateRoom1Game } from '../src/game/room1-economy.ts';
import type { Room1GameSave } from '../src/game/room1-economy.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { CLEANING_AREAS } from '../src/persistence/contracts/journey-v12.ts';
import { room1BeforeSite2 } from './helpers/walchia-fixture.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { travelTo } from '../src/game/world-map.ts';
import { settleDeliveries } from '../src/game/storage.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { prepareTerrainFossilCommand } from '../src/game/terrain-fossils.ts';
import { prepareTerrainHelperCommand } from '../src/game/terrain-helpers.ts';
import { completionPhase, stepCompletion } from '../src/game/site-completion.ts';
import { createCommitter } from '../src/app/commit.ts';

const session = 'cleanup-session', sites = ROOM1_PLAY_V1.sites;
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function migrate(old: Room1GameSave) {
  const result = migrateSchema26Terrain(old); assert.equal(result.kind, 'migrated', JSON.stringify(result));
  if (result.kind !== 'migrated') throw Error(); return result.save;
}
function pit(second = true) {
  const site = sites[second ? 1 : 0], old = second ? migrateRoom1Game(room1BeforeSite2()) : createRoom1Game(42);
  return travelTo(travelTo(old, { kind: 'site-camp', siteId: site.id }), { kind: 'site-pit', siteId: site.id });
}
function recoveredOld(second = true, full = false) {
  const old = pit(second), site = sites[second ? 1 : 0];
  return advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig,
    ...Object.fromEntries(site.cells.filter(c => full || c.discoveryId).map(c => [c.id, 1])) },
    collected: [...new Set([...old.collected, ...site.requiredDiscoveryIds])] }) as Room1GameSave;
}
function source(second = true, full = false) { return migrate(recoveredOld(second, full)); }
const guard = (s: TerrainGameSave) => ({ session, siteId: s.activeSiteId });
function command(s: TerrainGameSave) { return { ...guard(s), kind: 'advance' as const, target: resolveTerrainSiteCompletion(s)!.target! }; }
function candidate(r: TerrainCompletionResult) {
  assert.ok(r.kind === 'prepared' || r.kind === 'lifecycle-prepared', JSON.stringify(r));
  if (r.kind !== 'prepared' && r.kind !== 'lifecycle-prepared') throw Error();
  assert.equal(validateTerrainGame(r.candidate).valid, true); return r.candidate;
}
function exit(s = source(true, true)) {
  const c = resolveTerrainSiteCompletion(s)!;
  return candidate(prepareTerrainSiteCompletion(s, { ...guard(s), kind: 'exit-pit', position: c.site.interaction }, session));
}

test('cleanup: requires frozen recovery, cleaning and collection, not just exposure', () => {
  const raw = pit(), s = migrate(raw);
  assert.equal(prepareTerrainSiteCompletion(s, { ...guard(s), kind: 'begin' }, session).kind, 'rejected');
  const exposed = advanceMuseum(raw, { ...museumJourney(raw), dig: { ...raw.dig,
    ...Object.fromEntries(sites[1].cells.filter(c => c.discoveryId).map(c => [c.id, 1])) } }) as Room1GameSave;
  assert.equal(resolveTerrainSiteCompletion(migrate(exposed))!.phase, null);
  const cleaned = { ...exposed, cleaning: { 'walchia-slab': [...CLEANING_AREAS] } };
  assert.equal(resolveTerrainSiteCompletion(migrate(cleaned))!.phase, null);
});

test('cleanup: beginning is derived and repeatable without an extra durable phase or animation clock', () => {
  for (const second of [false, true]) {
    const s = source(second), before = structuredClone(s), cmd = { ...guard(s), kind: 'begin' as const };
    const r = prepareTerrainSiteCompletion(s, cmd, session); assert.equal(r.kind, 'ready');
    if (r.kind === 'ready') { assert.equal(r.phase, 'cleanup'); assert.ok(r.target); }
    assert.deepEqual(r, prepareTerrainSiteCompletion(s, cmd, session)); assert.deepEqual(s, before);
    assert.equal(resolveTerrainSiteCompletion(parseTerrainGame(JSON.stringify(s)))!.phase, 'cleanup');
  }
});

test('cleanup: one block-layer only, without player reach or whole-column removal', () => {
  const s = source(), cmd = command(s), r = prepareTerrainSiteCompletion(s, cmd, session), next = candidate(r);
  assert.equal(cmd.target.expected.completedLayers, 0); assert.equal(next.terrain[s.activeSiteId].columns[cmd.target.block.columnId].completedLayers, 1);
  if (r.kind === 'prepared') { assert.equal(r.effects.actor, 'cleanup'); assert.equal(r.effects.acceptedDamage, 2); assert.equal(r.effects.completed, true); }
  for (const id of sites[1].cells.map(c => c.id).filter(id => id !== cmd.target.block.columnId))
    assert.deepEqual(next.terrain[s.activeSiteId].columns[id], s.terrain[s.activeSiteId].columns[id]);
  assert.equal(stepTerrainSiteCompletion(s, { x: 999, z: 999 }, 0.05, null, true, session).pop!.elapsed, 0.05);
});

test('cleanup: every upper block clears before any lower block, then exit is derived', () => {
  let s = source(); const seen: number[] = []; let count = 0;
  while (resolveTerrainSiteCompletion(s)!.phase === 'cleanup' && count++ < 200) {
    const c = resolveTerrainSiteCompletion(s)!, cmd = command(s), before = activeTerrainLayer(c.terrain)!;
    assert.equal(cmd.target.block.layer, before); seen.push(before);
    s = candidate(prepareTerrainSiteCompletion(s, cmd, session));
    const after = activeTerrainLayer(resolveSavedTerrain(s, s.activeSiteId)!);
    assert.ok(after === null || after >= before);
  }
  assert.ok(seen.includes(0) && seen.includes(1)); assert.deepEqual(seen, [...seen].sort());
  assert.equal(resolveTerrainSiteCompletion(s)!.phase, 'exit'); assert.ok(!s.closedSites.includes(s.activeSiteId));
});

test('cleanup: final upper block unlocks next layer without removing it in the same command', () => {
  let old = recoveredOld(); const empty = sites[1].cells.filter(c => !c.discoveryId), id = empty[0].id;
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, ...Object.fromEntries(empty.map(c => [c.id, c.id === id ? 0.25 : 0.5])) } }) as Room1GameSave;
  const s = migrate(old), r = prepareTerrainSiteCompletion(s, command(s), session), next = candidate(r);
  assert.equal(next.terrain[s.activeSiteId].columns[id].completedLayers, 1);
  assert.equal(activeTerrainLayer(resolveSavedTerrain(next, s.activeSiteId)!), 1);
  if (r.kind === 'prepared') assert.equal(r.effects.acceptedDamage, 1);
});

test('cleanup: historical uneven depth and deeper partial damage survive unrelated upper cleanup', () => {
  let old = recoveredOld(); const [a, b, c] = sites[1].cells.filter(c => !c.discoveryId);
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, [a.id]: 0.25, [b.id]: 0.75, [c.id]: 1 } }) as Room1GameSave;
  const s = migrate(old), next = candidate(prepareTerrainSiteCompletion(s, command(s), session));
  assert.deepEqual(next.terrain[s.activeSiteId].columns[a.id], { completedLayers: 1, damage: 0 });
  assert.deepEqual(next.terrain[s.activeSiteId].columns[b.id], s.terrain[s.activeSiteId].columns[b.id]);
  assert.deepEqual(next.terrain[s.activeSiteId].columns[c.id], { completedLayers: 2, damage: 0 });
});

test('cleanup: zero and positive manifest outcomes settle exactly once and never regenerate', () => {
  let s = source(); const outcomes = new Set<number>();
  for (let i = 0; outcomes.size < 2 && i < 100; i++) {
    const cmd = command(s), before = structuredClone(s), r = prepareTerrainSiteCompletion(s, cmd, session), next = candidate(r);
    assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
    const reward = r.effects.reward; outcomes.add(reward.outcome);
    assert.equal(next.economy.coins - s.economy.coins, reward.outcome);
    assert.equal(next.economy.sites[s.activeSiteId].claimed.includes(reward.id), reward.outcome > 0);
    assert.deepEqual(next.economy.sites[s.activeSiteId].outcomes, s.economy.sites[s.activeSiteId].outcomes);
    assert.equal(prepareTerrainSiteCompletion(next, cmd, session).kind, 'rejected'); assert.deepEqual(s, before); s = next;
  }
  assert.deepEqual([...outcomes].sort(), [0, 1]);
});

test('cleanup: exact deterministic target, schema, session and site guards reject without mutation', () => {
  const s = source(), before = structuredClone(s), cmd = command(s);
  for (const bad of [{ ...cmd, session: 'old' }, { ...cmd, siteId: sites[0].id },
    { ...cmd, target: { ...cmd.target, expected: { ...cmd.target.expected, damage: 1 } } },
    { ...cmd, target: { ...cmd.target, block: { ...cmd.target.block, layer: 1 } } },
    { ...cmd, target: { ...cmd.target, block: { ...cmd.target.block, columnId: sites[1].cells[1].id } } }])
    assert.equal(prepareTerrainSiteCompletion(s, bad, session).kind, 'rejected');
  assert.equal(prepareTerrainSiteCompletion({ ...s, version: 28 }, cmd, session).kind, 'invalid-source');
  assert.deepEqual(s, before);
});

test('cleanup: museum, camp with remaining terrain, unowned and closed sites cannot clean', () => {
  const s = source();
  for (const bad of [
    { ...s, room: 'museum', world: { ...s.world, location: { kind: 'hub' } } },
    { ...s, room: 'outdoors', world: { ...s.world, location: { kind: 'site-camp', siteId: s.activeSiteId } } },
    { ...s, world: { ...s.world, owned: [] } },
  ]) assert.ok(['rejected', 'invalid-source'].includes(prepareTerrainSiteCompletion(bad, command(s), session).kind));
  const outside = exit(), closed = candidate(prepareTerrainSiteCompletion(outside,
    { ...guard(outside), kind: 'close', position: resolveTerrainSiteCompletion(outside)!.front }, session));
  assert.equal(prepareTerrainSiteCompletion(closed, { ...guard(closed), kind: 'begin' }, session).kind, 'rejected');
});

function finalCollection() {
  let old = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig,
    ...Object.fromEntries(sites[1].cells.filter(c => c.discoveryId).map(c => [c.id, 1])) },
    collected: [...new Set([...old.collected, ...sites[1].requiredDiscoveryIds.filter(id => id !== 'walchia-slab')])],
    cleaning: { 'walchia-slab': [...CLEANING_AREAS] } }) as Room1GameSave;
  old = { ...old, custody: {} }; old = workHelper(startHelperTask(old, sites[1].cells[0].id), sites[1].cells[0], 0.05);
  assert.ok(old.helpers.owned[0].task); return migrate(old);
}

test('cleanup: final collection atomically retires private helper work before cleanup becomes valid', () => {
  const s = finalCollection(), before = structuredClone(s), h = s.helpers.owned[0];
  const r = prepareTerrainFossilCommand(s, { kind: 'collect', id: 'walchia-slab' });
  assert.equal(r.kind, 'prepared', JSON.stringify(r)); if (r.kind !== 'prepared') throw Error();
  assert.equal(validateTerrainGame(r.candidate).valid, true); assert.equal(resolveTerrainSiteCompletion(r.candidate)!.phase, 'cleanup');
  assert.deepEqual(r.effects.retiredHelperTasks, [{ helperId: h.id, taskId: h.task!.id, privateWork: h.task!.work, reason: 'site-recovered' }]);
  assert.equal(r.candidate.helpers.owned[0].task, null); assert.equal(r.candidate.helpers.owned[0].paid, h.paid);
  assert.equal(r.candidate.helpers.owned[0].siteId, h.siteId); assert.equal(r.candidate.helpers.nextTask, s.helpers.nextTask);
  assert.deepEqual(r.candidate.terrain, s.terrain); assert.deepEqual(r.candidate.economy, s.economy); assert.deepEqual(s, before);
  assert.equal(prepareTerrainHelperCommand(r.candidate, { session, expected: h, kind: 'work', position: sites[1].cells[0], seconds: 0.05 }, session).kind, 'rejected');
  const step = candidate(prepareTerrainSiteCompletion(r.candidate, command(r.candidate), session)); assert.deepEqual(step.helpers, r.candidate.helpers);
});

test('cleanup: corrupt recovered task is blocked rather than silently repaired; unresolved custody prevents entry', () => {
  const s = finalCollection(), bad = structuredClone(s); delete bad.cleaning['walchia-slab']; bad.collected.push('walchia-slab');
  assert.equal(prepareTerrainSiteCompletion(bad, { ...guard(bad), kind: 'begin' }, session).kind, 'invalid-source');
  const delivering = migrate(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const before = structuredClone(delivering.custody);
  assert.equal(prepareTerrainSiteCompletion(delivering, { ...guard(delivering), kind: 'begin' }, session).kind, 'rejected');
  assert.deepEqual(delivering.custody, before);
  const corrupt = source(); corrupt.custody['walchia-slab'] = { siteId: corrupt.activeSiteId, location: 'delivery', helperId: 'helper-1' };
  assert.equal(prepareTerrainSiteCompletion(corrupt, { ...guard(corrupt), kind: 'begin' }, session).kind, 'invalid-source');
});

test('cleanup: pacing retains 0.32 seconds per block, pauses and discards excess frame time', () => {
  const s = source(); let pop: TerrainCleanupPop | null = null;
  for (let i = 0; i < 6; i++) { const r = stepTerrainSiteCompletion(s, sites[1].interaction, 99, pop, true, session); pop = r.pop; assert.equal(r.transaction.kind, 'unchanged'); }
  assert.ok(pop); assert.equal(stepTerrainSiteCompletion(s, sites[1].interaction, 99, pop, false, session).pop, pop);
  const r = stepTerrainSiteCompletion(s, sites[1].interaction, 99, pop, true, session);
  assert.equal(r.pop, null); assert.equal(r.transaction.kind, 'prepared');
  const next = candidate(r.transaction); assert.equal(stepTerrainSiteCompletion(next, sites[1].interaction, 99, null, true, session).pop!.elapsed, 0.05);
  for (const seconds of [-1, NaN, Infinity]) assert.equal(stepTerrainSiteCompletion(s, sites[1].interaction, seconds, pop, true, session).transaction.kind, 'unchanged');
});

test('cleanup: interrupted/reloaded cleanup resumes at exact next block, stale pop/session restarts its clock', () => {
  const s = source(), cmd = command(s), next = candidate(prepareTerrainSiteCompletion(s, cmd, session));
  const loaded = parseTerrainGame(JSON.stringify(next))!;
  assert.deepEqual(resolveTerrainSiteCompletion(loaded)!.target, resolveTerrainSiteCompletion(next)!.target);
  assert.equal(prepareTerrainSiteCompletion(loaded, cmd, session).kind, 'rejected');
  const stale = { session, target: cmd.target, elapsed: 0.3 };
  assert.equal(stepTerrainSiteCompletion(loaded, sites[1].interaction, 0.05, stale, true, session).pop!.elapsed, 0.05);
  assert.equal(stepTerrainSiteCompletion(s, sites[1].interaction, 0.05, stale, true, 'reset').pop!.elapsed, 0.05);
});

test('cleanup: exits require exhaustion, ladder arrival, then camp front; premature/replayed closure fails', () => {
  const incomplete = source(), full = source(true, true), c = resolveTerrainSiteCompletion(full)!;
  assert.equal(prepareTerrainSiteCompletion(incomplete, { ...guard(incomplete), kind: 'exit-pit', position: c.site.interaction }, session).kind, 'rejected');
  assert.equal(prepareTerrainSiteCompletion(full, { ...guard(full), kind: 'close', position: c.front }, session).kind, 'rejected');
  assert.equal(prepareTerrainSiteCompletion(full, { ...guard(full), kind: 'exit-pit', position: c.site.cells[0] }, session).kind, 'rejected');
  const outside = exit(full); assert.equal(outside.room, 'outdoors'); assert.deepEqual(outside.world.location, { kind: 'site-camp', siteId: full.activeSiteId });
  assert.ok(!outside.closedSites.includes(full.activeSiteId));
  assert.equal(prepareTerrainSiteCompletion(outside, { ...guard(outside), kind: 'close', position: c.entrance }, session).kind, 'rejected');
  const cmd = { ...guard(outside), kind: 'close' as const, position: c.front }, closed = candidate(prepareTerrainSiteCompletion(outside, cmd, session));
  assert.ok(closed.closedSites.includes(full.activeSiteId)); assert.equal(prepareTerrainSiteCompletion(closed, cmd, session).kind, 'rejected');
  assert.deepEqual(parseTerrainGame(JSON.stringify(closed)), closed);
});

test('cleanup: ladder and outdoor exit motion matches historical cadence and closes only after emerging', () => {
  for (const second of [false, true]) {
    let old = museumJourney(recoveredOld(second, true)), s = source(second, true), p = { x: sites[second ? 1 : 0].grid.x, z: sites[second ? 1 : 0].grid.z }, oldP = { ...p };
    let emerged = false;
    for (let i = 0; i < 250 && !s.closedSites.includes(s.activeSiteId); i++) {
      const historical = stepCompletion(old, oldP, 0.05, null, true), native = stepTerrainSiteCompletion(s, p, 0.05, null, true, session);
      old = historical.state; oldP = historical.position; p = native.position;
      if (native.transaction.kind === 'lifecycle-prepared') s = candidate(native.transaction);
      assert.deepEqual(p, oldP); assert.equal(s.room, old.room);
      if (s.room === 'outdoors' && !s.closedSites.includes(s.activeSiteId)) emerged = true;
    }
    assert.equal(emerged, true); assert.ok(s.closedSites.includes(s.activeSiteId));
  }
});

test('cleanup: reload outdoors resumes exit without reopening terrain or skipping the front', () => {
  let s = parseTerrainGame(JSON.stringify(exit()))!, p = resolveTerrainSiteCompletion(s)!.entrance;
  const terrain = structuredClone(s.terrain), economy = structuredClone(s.economy);
  for (let i = 0; i < 30 && !s.closedSites.includes(s.activeSiteId); i++) {
    const step = stepTerrainSiteCompletion(s, p, 0.05, null, true, session); p = step.position;
    if (step.transaction.kind === 'lifecycle-prepared') s = candidate(step.transaction);
  }
  assert.ok(s.closedSites.includes(s.activeSiteId)); assert.deepEqual(s.terrain, terrain); assert.deepEqual(s.economy, economy);
});

test('cleanup: failed removal, exit and closure retain exact candidate and publish effects only once after retry', () => {
  const cleanup = source(), full = source(true, true), outside = exit(full);
  const cases = [[cleanup, prepareTerrainSiteCompletion(cleanup, command(cleanup), session)],
    [full, prepareTerrainSiteCompletion(full, { ...guard(full), kind: 'exit-pit', position: sites[1].interaction }, session)],
    [outside, prepareTerrainSiteCompletion(outside, { ...guard(outside), kind: 'close', position: resolveTerrainSiteCompletion(outside)!.front }, session)]] as const;
  for (const [s, result] of cases) {
    const next = candidate(result); let raw = JSON.stringify(s), live = s, failed = true, published = 0; const writes: string[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_key, value) { writes.push(value); if (failed) throw Error('quota'); raw = value; } }, () => {}, { set: () => 0, clear() {} });
    writer.enable(); assert.equal(writer.commit(next, saved => { live = saved; published++; }), 'failed');
    assert.equal(live, s); assert.equal(published, 0); assert.equal(writer.canMutate(), false);
    assert.equal(writer.flush(), 'failed'); failed = false; assert.equal(writer.flush(), 'saved');
    assert.deepEqual(live, next); assert.equal(published, 1); assert.equal(new Set(writes).size, 1);
    assert.equal(writer.flush(), 'idle'); assert.deepEqual(parseTerrainGame(raw), next); writer.dispose();
  }
});

test('cleanup: purchases, fossil ownership, custody, upgrades and museum progression survive cleanup and closure', () => {
  const s = source(), next = candidate(prepareTerrainSiteCompletion(s, command(s), session));
  for (const key of ['museum', 'collected', 'cleaning', 'custody', 'helpers', 'placed', 'upgrades', 'visitors', 'payments', 'rooms', 'purchaseHistory', 'expansionCredit'] as const)
    assert.deepEqual(next[key], s[key]);
  if (prepareTerrainSiteCompletion(s, command(s), session).kind !== 'prepared') throw Error();
  const outside = exit(), closed = candidate(prepareTerrainSiteCompletion(outside, { ...guard(outside), kind: 'close', position: resolveTerrainSiteCompletion(outside)!.front }, session));
  const { closedSites: _a, ...a } = outside, { closedSites: _b, ...b } = closed; assert.deepEqual(a, b);
});

test('cleanup: historical schema-26 whole-column reader/command behavior stays separate and unchanged', () => {
  const old = recoveredOld(), before = JSON.stringify(old), s = migrate(old), cmd = command(s), cellId = cmd.target.block.columnId;
  const historical = stepCompletion(museumJourney(old), sites[1].interaction, 0.05, { cellId, elapsed: 0.3 }, true);
  assert.equal(historical.state.dig[cellId], 1);
  const next = candidate(prepareTerrainSiteCompletion(s, cmd, session)); assert.equal(next.terrain[s.activeSiteId].columns[cellId].completedLayers, 1);
  assert.equal(parseRoom1Game(before, 42)!.version, 26); assert.equal(JSON.stringify(old), before);
  assert.equal(completionPhase(museumJourney(old)), 'cleanup');
});

test('cleanup: synthetic nine-layer contracts preserve global ordering, partial damage and one block per step', () => {
  const contract = createTerrainContract({ siteId: 'deep-test', revision: 1, columnIds: ['a', 'b', 'c'], layerHeight: 0.7,
    baseDurability: 2, materials: { soil: { coefficient: 1 }, rock: { coefficient: 2.2 } }, layerMaterials: Array.from({ length: 9 }, (_, i) => i < 4 ? 'soil' : 'rock') })!;
  let terrain = createSiteTerrain(contract, { a: { completedLayers: 0, damage: 1 }, b: { completedLayers: 3, damage: 0.5 } })!;
  let count = 0, lastLayer = 0;
  while (selectTerrainCleanupBlock(terrain)) {
    const selected = selectTerrainCleanupBlock(terrain)!, hit = applyTerrainCleanupBlock(terrain, selected)!;
    assert.ok(selected.block.layer >= lastLayer); lastLayer = selected.block.layer;
    assert.equal(hit.state.columns[selected.block.columnId].completedLayers, selected.expected.completedLayers + 1);
    assert.equal(applyTerrainCleanupBlock(hit.state, selected), null);
    for (const id of contract.columnIds.filter(id => id !== selected.block.columnId)) assert.deepEqual(resolveTerrainColumn(hit.state, id), resolveTerrainColumn(terrain, id));
    terrain = hit.state; count++;
  }
  assert.equal(count, 24); assert.equal(lastLayer, 8); assert.equal(activeTerrainLayer(terrain), null);
  assert.equal(ROOM1_COMPLETION_V1.cleanupSeconds, 0.32);
});

test('cleanup: preparing animation and lifecycle candidates never mutates or freezes caller inputs', () => {
  const s = source(), before = structuredClone(s), position = { x: 0, z: 0 };
  const first = stepTerrainSiteCompletion(s, position, 0.05, null, true, session);
  assert.equal(Object.isFrozen(position), false); assert.equal(Object.isFrozen(s), false);
  const pop = structuredClone(first.pop!); stepTerrainSiteCompletion(s, position, 0.05, pop, true, session);
  assert.equal(Object.isFrozen(pop), false); assert.deepEqual(s, before);
  const cmd = command(s); prepareTerrainSiteCompletion(s, cmd, session);
  assert.equal(Object.isFrozen(cmd), false); assert.deepEqual(s, before);
});

test('cleanup: final collection and helper retirement remain unpublished together on failed persistence', () => {
  const s = finalCollection(), r = prepareTerrainFossilCommand(s, { kind: 'collect', id: 'walchia-slab' });
  assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  let live = s, failure = true, effects = 0, raw = JSON.stringify(s);
  const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_key, value) { if (failure) throw Error('quota'); raw = value; } }, () => {}, { set: () => 0, clear() {} });
  writer.enable(); assert.equal(writer.commit(r.candidate, saved => { live = saved; effects += r.effects.retiredHelperTasks.length; }), 'failed');
  assert.equal(live, s); assert.ok(live.helpers.owned[0].task); assert.equal(effects, 0);
  failure = false; assert.equal(writer.flush(), 'saved'); assert.equal(live.helpers.owned[0].task, null);
  assert.equal(effects, 1); assert.equal(resolveTerrainSiteCompletion(live)!.phase, 'cleanup');
  assert.equal(prepareTerrainFossilCommand(live, { kind: 'collect', id: 'walchia-slab' }).kind, 'unchanged'); writer.dispose();
});
