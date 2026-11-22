import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveTerrainHelper, prepareTerrainHelperCommand } from '../src/game/terrain-helpers.ts';
import type { TerrainHelperCommand, TerrainHelperResult } from '../src/game/terrain-helpers.ts';
import { stepTerrainHelperSimulation, prepareTerrainExcavationFrame, terrainHelperPath, terrainHelperWorkRoute } from '../src/game/terrain-helper-simulation.ts';
import type { TerrainHelperRuntime } from '../src/game/terrain-helper-simulation.ts';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import { selectPlayerDigTarget } from '../src/game/terrain-player-digging.ts';
import { activeTerrainLayer, resolveTerrainColumn } from '../src/game/terrain.ts';
import { validateTerrainGame, parseTerrainGame, resolveSavedTerrain } from '../src/persistence/terrain-save.ts';
import type { TerrainGameSave } from '../src/persistence/terrain-save.ts';
import { migrateSchema26Terrain } from '../src/persistence/terrain-migration.ts';
import { parseRoom1Game } from '../src/persistence/room1-game-save.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { room1TerrainContent, room1SoilUnits } from '../src/persistence/contracts/room1-terrain-v1.ts';
import { prepareTerrainMigration, preserveTerrainSource } from '../src/persistence/terrain-recovery.ts';
import { settleDeliveries, carriedFinds } from '../src/game/storage.ts';
import { startHelperTask, workHelper } from '../src/game/helpers.ts';
import { helperPath, helperWorkRoute, createHelperSimulation } from '../src/game/helper-simulation.ts';
import { advanceMuseum, museumJourney } from '../src/game/purchases.ts';
import { digAt } from '../src/game/journey.ts';
import { travelTo } from '../src/game/world-map.ts';
import { prepareTerrainFossilCommand, resolveTerrainFossils } from '../src/game/terrain-fossils.ts';
import { createCommitter } from '../src/app/commit.ts';

const session = 'helpers-session', site = ROOM1_PLAY_V1.sites[1], first = ROOM1_PLAY_V1.sites[0];
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/save-compatibility.json', import.meta.url), 'utf8'));
function oldBase(upgraded = true) {
  let s = settleDeliveries(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  if (!upgraded) s = { ...s, economy: { ...s.economy, coins: s.economy.coins + 30 },
    upgrades: { ...s.upgrades, owned: s.upgrades.owned.filter(u => u.id !== 'helper-tools') } };
  assert.ok(parseRoom1Game(JSON.stringify(s), 42)); return s;
}
function migrate(old = oldBase()) {
  const r = migrateSchema26Terrain(old); assert.equal(r.kind, 'migrated', JSON.stringify(r)); if (r.kind !== 'migrated') throw Error(); return r.save;
}
const guard = (s: TerrainGameSave) => ({ session, expected: structuredClone(s.helpers.owned[0]) });
function candidate(r: TerrainHelperResult) {
  assert.ok(r.kind === 'prepared' || r.kind === 'helper-prepared', JSON.stringify(r));
  if (r.kind !== 'prepared' && r.kind !== 'helper-prepared') throw Error();
  assert.equal(validateTerrainGame(r.candidate).valid, true); return r.candidate;
}
function start(save = migrate(), columnId = site.cells[0].id) {
  const terrain = resolveSavedTerrain(save, site.id)!;
  return candidate(prepareTerrainHelperCommand(save, { ...guard(save), kind: 'start', nextTask: save.helpers.nextTask,
    target: { siteId: site.id, contractRevision: 1, columnId, layer: activeTerrainLayer(terrain)! },
    expectedColumn: resolveTerrainColumn(terrain, columnId)! }, session));
}
function workCommand(s: TerrainGameSave, seconds = 0.05): TerrainHelperCommand {
  const c = site.cells.find(c => c.id === s.helpers.owned[0].task!.target.columnId)!;
  return { ...guard(s), kind: 'work', seconds, position: { x: c.x, z: c.z } };
}
function nearlyDone(s = start()) {
  const result = structuredClone(s); result.helpers.owned[0].task!.work = result.helpers.owned[0].task!.required - 0.01;
  assert.equal(validateTerrainGame(result).valid, true); return result;
}
function playerCommand(s: TerrainGameSave, id = s.helpers.owned[0].task!.target.columnId) {
  const cell = site.cells.find(c => c.id === id)!, input = { position: { x: cell.x, z: cell.z }, moving: false, enabled: true, direction: { x: 0, z: 0 } };
  const target = selectPlayerDigTarget(s, input, session)!; assert.ok(target); assert.equal(target.block.columnId, id); return { input, target };
}

test('native helper: start preserves ownership/assignment and advances one task counter', () => {
  const save = migrate(), original = structuredClone(save), next = start(save), h = next.helpers.owned[0];
  assert.equal(h.paid, 60); assert.equal(h.siteId, site.id); assert.equal(h.phase, 'paused');
  assert.equal(h.task!.id, save.helpers.nextTask); assert.equal(next.helpers.nextTask, save.helpers.nextTask + 1);
  assert.equal(h.task!.required, 6); assert.equal(h.task!.work, 0); assert.deepEqual(save, original);
  assert.deepEqual(next.economy, save.economy); assert.deepEqual(next.terrain, save.terrain);
});

test('native helper: private work and upgrades match historical accumulation without terrain damage', () => {
  for (const upgraded of [false, true]) {
    let old = startHelperTask(oldBase(upgraded), site.cells[0].id), save = start(migrate(oldBase(upgraded)));
    for (let i = 0; i < 12; i++) {
      old = workHelper(old, site.cells[0], 0.05); save = candidate(prepareTerrainHelperCommand(save, workCommand(save), session));
      assert.equal(save.helpers.owned[0].task!.work, old.helpers.owned[0].task!.work);
    }
    assert.equal(save.helpers.owned[0].task!.work, upgraded ? 0.75 : 0.6);
    assert.deepEqual(save.terrain, migrate(oldBase(upgraded)).terrain);
    assert.deepEqual(save.economy, old.economy);
  }
});

test('native helper: compatibility is half power per 1.5 seconds, six base seconds per intact block', () => {
  let s = start(migrate(oldBase(false)));
  for (let i = 0; i < 119; i++) s = candidate(prepareTerrainHelperCommand(s, workCommand(s), session));
  assert.ok(s.helpers.owned[0].task); const r = prepareTerrainHelperCommand(s, workCommand(s), session);
  assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  assert.equal(r.effects.acceptedDamage, 2); assert.equal(r.effects.completed, true); assert.equal(r.candidate.helpers.owned[0].task, null);
  assert.equal(r.effects.helperTasks[0].reason, 'completed');
});

test('native helper: completion settles the historical reward once and discards excess time', () => {
  const base = migrate(), contract = room1TerrainContent(site.id)!;
  const unit = room1SoilUnits(contract).find(u => u.layer === 1 && base.economy.sites[site.id].outcomes[u.id] === 1
    && resolveTerrainColumn(resolveSavedTerrain(base, site.id)!, u.columnId)!.completedLayers === 1)!;
  const s = nearlyDone(start(base, unit.columnId)), before = structuredClone(s), cmd = workCommand(s, 1000);
  const r = prepareTerrainHelperCommand(s, cmd, session); assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  assert.equal(r.effects.reward.id, unit.id); assert.equal(r.effects.reward.credited, 1);
  assert.equal(r.candidate.economy.coins, s.economy.coins + 1); assert.deepEqual(s, before);
  for (const cell of site.cells.filter(c => c.id !== unit.columnId)) assert.deepEqual(r.candidate.terrain[site.id].columns[cell.id], s.terrain[site.id].columns[cell.id]);
  assert.equal(prepareTerrainHelperCommand(r.candidate, cmd, session).kind, 'rejected');
  assert.equal(prepareTerrainHelperCommand(parseTerrainGame(JSON.stringify(r.candidate)), cmd, session).kind, 'rejected');
});

test('native helper: global layer lock rejects a deeper target without mutation', () => {
  const base = migrate(), c = resolveTerrainHelper(base)!, cleared = site.cells.find(x => resolveTerrainColumn(c.terrain, x.id)!.completedLayers === 2)!;
  const original = structuredClone(base);
  const r = prepareTerrainHelperCommand(base, { ...guard(base), kind: 'start', nextTask: base.helpers.nextTask,
    target: { siteId: site.id, contractRevision: 1, columnId: cleared.id, layer: 2 }, expectedColumn: { completedLayers: 2, damage: 0 } }, session);
  assert.equal(r.kind, 'rejected'); assert.deepEqual(base, original);
});

test('contention: player priority atomically cancels only the changed task and never credits private work', () => {
  const s = nearlyDone(), original = structuredClone(s), stale = workCommand(s), p = playerCommand(s);
  const frame = prepareTerrainExcavationFrame(s, p, null, 0.05, true, session), next = candidate(frame.transaction);
  assert.equal(frame.transaction.kind, 'prepared'); if (frame.transaction.kind !== 'prepared') throw Error();
  assert.equal(frame.transaction.effects.actor, 'player'); assert.equal(frame.transaction.effects.acceptedDamage, 1);
  assert.equal(frame.transaction.effects.helperTasks[0].privateWork, s.helpers.owned[0].task!.work);
  assert.equal(next.helpers.owned[0].task, null); assert.equal(next.helpers.owned[0].siteId, site.id);
  assert.equal(next.helpers.nextTask, s.helpers.nextTask); assert.deepEqual(next.economy, s.economy);
  assert.equal(prepareTerrainHelperCommand(next, stale, session).kind, 'rejected'); assert.deepEqual(s, original);
  const restarted = start(next, p.target.block.columnId); assert.equal(restarted.helpers.owned[0].task!.required, 3);
});

test('contention: an unrelated player strike preserves private task, phase and assignment', () => {
  const s = nearlyDone(), id = site.cells.find(c => c.id !== s.helpers.owned[0].task!.target.columnId
    && resolveTerrainHelper(s)!.eligible(c.id))!.id;
  const r = preparePlayerTerrainTransaction(s, playerCommand(s, id), session), next = candidate(r);
  assert.deepEqual(next.helpers, s.helpers); if (r.kind === 'prepared') assert.deepEqual(r.effects.helperTasks, []);
});

test('contention: invalid player targets cannot cancel helper work and disabled frames cannot dig', () => {
  const s = nearlyDone(), p = playerCommand(s), original = structuredClone(s);
  assert.equal(preparePlayerTerrainTransaction(s, p, 'wrong-session').kind, 'rejected');
  const r = prepareTerrainExcavationFrame(s, p, null, 0.05, false, session).transaction;
  assert.ok(r.kind === 'helper-prepared' || r.kind === 'unchanged'); assert.deepEqual(s, original);
  if (r.kind === 'helper-prepared') assert.deepEqual(r.candidate.terrain, s.terrain);
});

test('contention: last active-layer block advances eligibility and retires its old task explicitly', () => {
  let old = oldBase(); const target = site.cells[0];
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig,
    ...Object.fromEntries(site.cells.map(c => [c.id, c.id === target.id ? 0.75 : 1])) } }) as typeof old;
  const s = start(migrate(old), target.id), stale = workCommand(s), r = preparePlayerTerrainTransaction(s, playerCommand(s), session);
  const next = candidate(r); assert.equal(activeTerrainLayer(resolveSavedTerrain(next, site.id)!), null);
  if (r.kind === 'prepared') assert.equal(r.effects.helperTasks[0].reason, 'layer-advanced');
  assert.equal(prepareTerrainHelperCommand(next, stale, session).kind, 'rejected');
});

test('native helper: duplicate helpers are rejected under the frozen one-helper contract', () => {
  const s = start(), bad = structuredClone(s); bad.helpers.owned.push(structuredClone(bad.helpers.owned[0]));
  const original = structuredClone(bad); assert.equal(prepareTerrainHelperCommand(bad, workCommand(s), session).kind, 'invalid-source');
  assert.equal(preparePlayerTerrainTransaction(bad, playerCommand(s), session).kind, 'invalid-source'); assert.deepEqual(bad, original);
});

test('native helper: paused historical work and counters resume without migration normalization or refund', () => {
  let old = startHelperTask(oldBase(), site.cells[0].id); old = workHelper(old, site.cells[0], 0.05);
  const s = migrate(old), h = s.helpers.owned[0]; assert.equal(h.phase, 'paused');
  assert.equal(h.task!.id, old.helpers.owned[0].task!.id); assert.equal(h.task!.work, old.helpers.owned[0].task!.work);
  assert.equal(s.helpers.nextTask, old.helpers.nextTask);
  const next = candidate(prepareTerrainHelperCommand(s, workCommand(s), session)); assert.equal(next.helpers.owned[0].task!.work, h.task!.work + 0.0625);
});

test('native helper: stale historical tasks still require explicit recovery approval', () => {
  const old = startHelperTask(oldBase(), site.cells[0].id);
  const stale = advanceMuseum(old, digAt(museumJourney(old), site.cells[0])) as typeof old;
  const raw = JSON.stringify(stale), snapshot = preserveTerrainSource('qa', raw);
  const prepared = prepareTerrainMigration(snapshot); assert.equal(prepared.kind, 'recovery-available');
  assert.notEqual(migrateSchema26Terrain(stale).kind, 'migrated'); assert.equal(JSON.stringify(stale), raw);
  const bad = migrate(old); bad.helpers.owned[0].task!.start.damage = 1;
  assert.equal(prepareTerrainHelperCommand(bad, workCommand(bad), session).kind, 'invalid-source');
});

test('native helper: frame work replay, long frames and out-of-reach pauses preserve private progress', () => {
  const s = start(), cmd = workCommand(s, 100), next = candidate(prepareTerrainHelperCommand(s, cmd, session));
  assert.equal(next.helpers.owned[0].task!.work, 0.0625);
  assert.equal(prepareTerrainHelperCommand(next, cmd, session).kind, 'rejected');
  const paused = candidate(prepareTerrainHelperCommand(next, { ...workCommand(next), position: site.interaction }, session));
  assert.equal(paused.helpers.owned[0].phase, 'paused'); assert.equal(paused.helpers.owned[0].task!.work, 0.0625);
});

test('native helper: assignments cancel private work and settle deliveries without changing ownership', () => {
  const s = nearlyDone(), r = prepareTerrainHelperCommand(s, { ...guard(s), kind: 'assign', siteId: first.id }, session), next = candidate(r);
  assert.equal(next.helpers.owned[0].siteId, first.id); assert.equal(next.helpers.owned[0].task, null); assert.equal(next.helpers.owned[0].paid, 60);
  assert.deepEqual(next.economy, s.economy); assert.deepEqual(next.terrain, s.terrain);
  const delivering = migrate(parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!);
  const assigned = candidate(prepareTerrainHelperCommand(delivering, { ...guard(delivering), kind: 'assign', siteId: null }, session));
  assert.ok(Object.values(assigned.custody).every(c => c.location === 'storage')); assert.equal(assigned.helpers.owned[0].siteId, null);
  assert.deepEqual(assigned.collected, delivering.collected);
});

test('native helper: leaving a site preserves work paused; switching sites never runs remote work', () => {
  const s = candidate(prepareTerrainHelperCommand(start(), workCommand(start()), session));
  const departed = candidate(prepareTerrainHelperCommand(s, { ...guard(s), kind: 'depart' }, session));
  assert.equal(departed.helpers.owned[0].phase, 'paused'); assert.deepEqual(departed.helpers.owned[0].task, s.helpers.owned[0].task);
  const away = { ...departed, activeSiteId: first.id, room: 'outdoors' as const,
    world: { ...departed.world, location: { kind: 'site-camp' as const, siteId: first.id } } };
  assert.equal(validateTerrainGame(away).valid, true);
  assert.equal(prepareTerrainHelperCommand(away, workCommand(away), session).kind, 'rejected');
  assert.equal(stepTerrainHelperSimulation(away, null, 0.05, true, session).runtime, null);
});

function lastWalchia() {
  let old = oldBase(); const cells = site.cells.filter(c => c.discoveryId === 'walchia-slab');
  old = advanceMuseum(old, { ...museumJourney(old), dig: { ...old.dig, ...Object.fromEntries(cells.map((c, i) => [c.id, i ? 1 : 0.5])) } }) as typeof old;
  return nearlyDone(start(migrate(old), cells[0].id));
}

test('native helper: final fossil exposure creates one delivery in the same terrain/reward candidate', () => {
  const s = lastWalchia(), cmd = workCommand(s), r = prepareTerrainHelperCommand(s, cmd, session), next = candidate(r);
  assert.equal(r.kind, 'prepared'); if (r.kind !== 'prepared') throw Error();
  assert.deepEqual(next.custody['walchia-slab'], { siteId: site.id, location: 'delivery', helperId: 'helper-1' });
  assert.ok(r.effects.deliveryClaims.includes('walchia-slab')); assert.equal(next.helpers.owned[0].task, null);
  assert.ok(r.effects.fossils.newlyExposed.some(f => f.id === 'walchia-slab'));
  assert.ok(!r.effects.fossils.newlyAvailable.some(f => f.id === 'walchia-slab'));
  assert.equal(resolveTerrainFossils(next)!.find('walchia-slab')!.visibleInPit, false);
  assert.equal(prepareTerrainHelperCommand(next, cmd, session).kind, 'rejected');
});

test('native helper: excavation and delivery are mutually exclusive; deposit needs original site and arrival', () => {
  const s = candidate(prepareTerrainHelperCommand(lastWalchia(), workCommand(lastWalchia()), session)), c = resolveTerrainHelper(s)!;
  const attempt = prepareTerrainHelperCommand(s, { ...guard(s), kind: 'start', nextTask: s.helpers.nextTask,
    target: { siteId: site.id, contractRevision: 1, columnId: site.cells[0].id, layer: 1 }, expectedColumn: { completedLayers: 1, damage: 0 } }, session);
  assert.equal(attempt.kind, 'rejected');
  assert.equal(prepareTerrainHelperCommand(s, { ...guard(s), kind: 'deposit', position: site.cells[0], deliveryIds: c.carried }, session).kind, 'rejected');
  const deposited = candidate(prepareTerrainHelperCommand(s, { ...guard(s), kind: 'deposit', position: c.storage, deliveryIds: c.carried }, session));
  assert.equal(deposited.custody['walchia-slab'].location, 'storage'); assert.deepEqual(deposited.helpers, s.helpers);
  assert.equal(prepareTerrainHelperCommand(deposited, { ...guard(deposited), kind: 'deposit', position: c.storage, deliveryIds: c.carried }, session).kind, 'rejected');
});

test('native helper: interrupted delivery recovery remains explicit and idempotent', () => {
  const s = candidate(prepareTerrainHelperCommand(lastWalchia(), workCommand(lastWalchia()), session)), loaded = parseTerrainGame(JSON.stringify(s))!;
  assert.equal(loaded.custody['walchia-slab'].location, 'delivery');
  const recovered = prepareTerrainFossilCommand(loaded, { kind: 'settle-deliveries', reason: 'restore' });
  assert.equal(recovered.kind, 'prepared'); if (recovered.kind !== 'prepared') throw Error();
  assert.equal(recovered.candidate.custody['walchia-slab'].location, 'storage');
  assert.deepEqual(recovered.candidate.economy, s.economy); assert.deepEqual(recovered.candidate.terrain, s.terrain);
  assert.equal(prepareTerrainFossilCommand(recovered.candidate, { kind: 'settle-deliveries', reason: 'restore' }).kind, 'unchanged');
});

test('native helper: closed/wrong sites, unknown ownership and stale sessions are rejected', () => {
  const s = start(), original = structuredClone(s);
  assert.equal(prepareTerrainHelperCommand(s, workCommand(s), 'reset-session').kind, 'rejected');
  assert.equal(prepareTerrainHelperCommand(s, { ...guard(s), kind: 'assign', siteId: 'unknown' }, session).kind, 'rejected');
  const closed = migrate(travelTo(oldBase(), { kind: 'site-camp', siteId: first.id }));
  assert.equal(prepareTerrainHelperCommand(closed, { ...workCommand(s), expected: closed.helpers.owned[0] }, session).kind, 'rejected');
  const bad = structuredClone(s); bad.helpers.owned[0].paid = 0;
  assert.equal(prepareTerrainHelperCommand(bad, workCommand(s), session).kind, 'invalid-source'); assert.deepEqual(s, original);
});

test('native helper: failed completion or player contention publishes nothing until exact retry succeeds', () => {
  for (const player of [false, true]) {
    const s = lastWalchia(), original = structuredClone(s), r = player ? preparePlayerTerrainTransaction(s, playerCommand(s), session)
      : prepareTerrainHelperCommand(s, workCommand(s), session);
    const proposed = candidate(r); let raw = JSON.stringify(s), live = s, fail = true, publications = 0;
    const writes: string[] = [];
    const writer = createCommitter<TerrainGameSave>({ getItem: () => raw, removeItem() {}, setItem(_key, v) { writes.push(v); if (fail) throw Error('quota'); raw = v; } }, () => {},
      { set: () => 0, clear() {} }); writer.enable();
    assert.equal(writer.commit(proposed, saved => { live = saved; publications++; }), 'failed');
    assert.deepEqual(live, original); assert.equal(publications, 0); assert.equal(writer.canMutate(), false);
    assert.equal(writer.flush(), 'failed'); fail = false; assert.equal(writer.flush(), 'saved');
    assert.equal(publications, 1); assert.deepEqual(live, proposed); assert.deepEqual(parseTerrainGame(raw), proposed);
    assert.equal(new Set(writes).size, 1); assert.equal(writer.flush(), 'idle'); assert.equal(publications, 1); writer.dispose();
  }
});

test('native helper: routes and movement retain historical wall clearance, speed and arrival-only work', () => {
  const old = oldBase(), s = migrate(old), c = resolveTerrainHelper(s)!;
  for (const cell of site.cells.filter(x => c.eligible(x.id)).slice(0, 6)) {
    assert.deepEqual(terrainHelperPath(c, site.interaction, cell), helperPath(old, site.interaction, cell).map(p => ({ x: p.x, z: p.z })));
    assert.deepEqual(terrainHelperWorkRoute(c, site.interaction, cell.id), helperWorkRoute(old, site.interaction, cell.id));
  }
  let legacy = old, native = s, runtime: TerrainHelperRuntime | null = null; const sim = createHelperSimulation();
  for (let i = 0; i < 80; i++) {
    legacy = sim.step(legacy, 0.05, true);
    const next = stepTerrainHelperSimulation(native, runtime, 0.05, true, session); runtime = next.runtime;
    if (next.transaction.kind === 'prepared' || next.transaction.kind === 'helper-prepared') native = candidate(next.transaction);
    assert.ok(runtime); assert.equal(runtime.pose.x, sim.pose()!.x); assert.equal(runtime.pose.z, sim.pose()!.z);
    assert.equal(native.helpers.owned[0].task?.work, legacy.helpers.owned[0].task?.work);
  }
});

test('native helper: delivery simulation preserves pickup delay, speed, route and storage destination', () => {
  let old = parseRoom1Game(JSON.stringify(fixtures.managed21), 42)!, native = migrate(old), runtime: TerrainHelperRuntime | null = null;
  const sim = createHelperSimulation(); let deposited = false;
  for (let i = 0; i < 150 && !deposited; i++) {
    old = sim.step(old, 0.05, true);
    const r = stepTerrainHelperSimulation(native, runtime, 0.05, true, session); runtime = r.runtime;
    if (r.transaction.kind === 'prepared' || r.transaction.kind === 'helper-prepared') native = candidate(r.transaction);
    assert.equal(runtime!.pose.x, sim.pose()!.x); assert.equal(runtime!.pose.z, sim.pose()!.z);
    assert.equal(runtime!.pose.pickup, sim.pose()!.pickup); assert.deepEqual(native.custody, old.custody);
    assert.equal(native.helpers.owned[0].task, null); deposited = carriedFinds(old).length === 0;
  }
  assert.equal(deposited, true);
});

test('native helper: disabled simulation and session reset cannot apply elapsed/offline work', () => {
  const s = start(), firstStep = stepTerrainHelperSimulation(s, null, 0.05, true, session);
  const disabled = stepTerrainHelperSimulation(s, firstStep.runtime, 9999, false, session);
  assert.equal(disabled.transaction.kind, 'unchanged'); assert.equal(disabled.runtime!.pose.moving, false);
  const reset = stepTerrainHelperSimulation(s, firstStep.runtime, 0.05, true, 'new-session');
  assert.equal(reset.runtime!.session, 'new-session'); assert.equal(s.helpers.owned[0].task!.work, 0);
});

test('native helper: unrelated museum, fossil masks, upgrades, receipts and visitor accounting survive completion', () => {
  const s = nearlyDone(), next = candidate(prepareTerrainHelperCommand(s, workCommand(s), session));
  for (const key of ['museum', 'collected', 'cleaning', 'placed', 'upgrades', 'visitors', 'purchaseHistory', 'payments', 'rooms', 'expansionCredit'] as const)
    assert.deepEqual(next[key], s[key]);
  assert.deepEqual(next.economy.sites[first.id], s.economy.sites[first.id]);
});
