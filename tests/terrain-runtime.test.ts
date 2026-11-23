import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainRuntime, createTerrainRuntimeContext, stepTerrainRuntime, reconcileTerrainRuntime } from '../src/app/terrain-runtime.ts';
import { createTerrainQuerySnapshot, resolveTerrainRoom1, resolveRoom1TerrainGeometry } from '../src/game/terrain-room1-adapter.ts';
import { createTerrainGame, validateTerrainGame } from '../src/persistence/terrain-save.ts';
import { stepPlayerTerrainDigIntent, stepPlayerTerrainDigging } from '../src/game/terrain-player-digging.ts';
import { preparePlayerTerrainTransaction } from '../src/game/terrain-transactions.ts';
import { stepTerrainHelperSimulation } from '../src/game/terrain-helper-simulation.ts';
import { resolveTerrainSiteCompletion } from '../src/game/terrain-site-completion.ts';
import { isTerrainPrepared } from '../src/app/terrain-commands.ts';
import { ROOM1_PLAY_V1 } from '../src/persistence/contracts/room1-play-v1.ts';
import { museumLayout } from '../src/game/museum-layout.ts';
import { movePlayer, WALK_SPEED } from '../src/game/navigation.ts';
import { native, visitorCheckpoint, populate } from './helpers/terrain-visitor-fixture.ts';
import { harness, session, sites, pit, helper, player, recovered, delivery } from './helpers/terrain-coordinator-fixture.ts';
const input = { seconds: 0.05, direction: { x: 0, z: 0 } };

test('runtime: cached snapshots are isolated, deeply frozen and retain stable query/geometry identities', () => {
  const source = native(pit()), s = createTerrainQuerySnapshot(source)!;
  assert.equal(Object.isFrozen(source), false); assert.ok(Object.isFrozen(s.terrain));
  assert.equal(resolveTerrainRoom1(s), resolveTerrainRoom1(s)); assert.equal(resolveRoom1TerrainGeometry(s), resolveRoom1TerrainGeometry(s));
  source.economy.coins = 999; assert.equal(resolveTerrainRoom1(source), null); assert.ok(resolveTerrainRoom1(s));
  const shallow = Object.freeze({ ...s, economy: { ...s.economy, coins: 999 } }); assert.equal(resolveTerrainRoom1(shallow), null);
  assert.equal(createTerrainQuerySnapshot({ ...s, version: 28 }), null);
  const next = createTerrainQuerySnapshot(s)!; assert.notEqual(next, s); assert.notEqual(resolveRoom1TerrainGeometry(next), resolveRoom1TerrainGeometry(s));
});
test('runtime: swing intent changes only its clock; legacy contact API and transaction results are preserved', () => {
  const s = createTerrainQuerySnapshot(native(pit()))!, cmd = player(s); if (cmd.family !== 'player') throw Error();
  const old = structuredClone(s), swing = { target: cmd.command.target, elapsed: 0.70, contacted: false };
  const intent = stepPlayerTerrainDigIntent(s, cmd.command.input, 0.05, swing, session);
  assert.deepEqual(intent.target, cmd.command.target); assert.deepEqual(s, old);
  const legacy = stepPlayerTerrainDigging(s, cmd.command.input, 0.05, swing, session);
  const result = preparePlayerTerrainTransaction(s, { input: cmd.command.input, target: intent.target! }, session);
  assert.equal(legacy.contact?.kind, 'applied'); assert.equal(result.kind, 'prepared'); assert.deepEqual(intent.swing, legacy.swing);
  if (legacy.contact?.kind === 'applied' && result.kind === 'prepared') assert.deepEqual(result.candidate.terrain[s.activeSiteId].columns, legacy.contact.state.columns);
});
test('runtime: player contact beats due helper completion in the same frame without speculative helper work', () => {
  const s = createTerrainQuerySnapshot(helper(true))!, cmd = player(s); if (cmd.family !== 'player') throw Error();
  const r = structuredClone(createTerrainRuntime(s, session)), cell = sites[1].cells[0];
  r.player.position = { x: cell.x, z: cell.z, y: 0.04 }; r.player.swing = { target: cmd.command.target, elapsed: 0.70, contacted: false };
  r.helper = { session, siteId: s.activeSiteId, taskId: s.helpers.owned[0].task!.id, deliveryKey: '', path: [], workPoint: { x: cell.x, z: cell.z }, pickupTime: 0,
    pose: { x: cell.x, z: cell.z, direction: { x: 0, z: -1 }, moving: false, swing: null } };
  assert.equal(stepTerrainHelperSimulation(s, r.helper, 0.05, true, session).transaction.kind, 'prepared');
  const before = structuredClone(r), step = stepTerrainRuntime(s, r, input);
  assert.equal(step.family, 'player'); assert.equal(step.result.kind, 'prepared'); assert.deepEqual(r, before); assert.deepEqual(step.runtime.helper, r.helper);
  if (step.result.kind === 'prepared' && 'actor' in step.result.effects) {
    assert.equal(step.result.effects.actor, 'player'); assert.equal(step.result.effects.acceptedDamage, 1);
    assert.equal(step.result.candidate.helpers.owned[0].task, null); assert.equal(step.result.candidate.economy.coins, s.economy.coins);
  }
});
test('runtime: stale player contact cancels only the swing and never falls through to helper completion', () => {
  const s = createTerrainQuerySnapshot(helper(true))!, cmd = player(s); if (cmd.family !== 'player') throw Error();
  const r = structuredClone(createTerrainRuntime(s, session)), cell = sites[1].cells[0];
  r.player.position = { x: cell.x, z: cell.z, y: 0.04 };
  r.player.swing = { target: { ...cmd.command.target, expected: { completedLayers: 0, damage: 1 } }, elapsed: 0.70, contacted: false };
  const step = stepTerrainRuntime(s, r, input); assert.equal(step.family, 'player'); assert.equal(step.result.kind, 'rejected');
  assert.equal(step.runtime.player.swing, null); assert.equal(step.runtime.helper, null); assert.deepEqual(s.helpers, helper(true).helpers);
});
test('runtime: lifecycle pacing has priority over ordinary digging and helper work', () => {
  const s = createTerrainQuerySnapshot(recovered())!, r = createTerrainRuntime(s, session), before = structuredClone(s);
  const step = stepTerrainRuntime(s, r, input); assert.equal(step.family, 'completion'); assert.equal(step.result.kind, 'unchanged');
  assert.equal(step.runtime.cleanup!.elapsed, 0.05); assert.equal(step.runtime.player.swing, null); assert.deepEqual(s, before);
  const h = harness(s); for (let i = 0; i < 6; i++) assert.equal(h.c.step(input).kind, 'transient');
  h.writer.control.automatic = false; const previous = h.c.snapshot(); assert.equal(h.c.step(input).kind, 'pending');
  assert.equal(h.c.snapshot().runtime, previous.runtime); assert.equal(h.c.snapshot().save, previous.save);
  h.writer.control.fail = true; h.c.retry(); h.writer.control.fail = false; h.writer.complete();
  assert.equal(h.events.length, 1); assert.equal(h.c.snapshot().runtime.cleanup, null);
  assert.equal(h.c.step({ ...input, seconds: 100 }).kind, 'transient'); assert.equal(h.c.snapshot().runtime.cleanup!.elapsed, 0.05);
});
test('runtime: exit movement is transient until ladder transition, then spawn is withheld for persistence', () => {
  const h = harness(recovered(true), true), before = h.c.snapshot();
  // Restored pit spawn already reaches the ladder; next frame proposes exit.
  assert.equal(h.c.step(input).kind, 'pending'); assert.equal(h.c.snapshot().save.room, 'excavation'); assert.equal(h.c.snapshot().runtime, before.runtime);
  h.writer.complete(); assert.equal(h.c.snapshot().save.room, 'outdoors');
  const c = resolveTerrainSiteCompletion(h.c.snapshot().save)!;
  assert.deepEqual({ x: h.c.snapshot().runtime.player.position.x, z: h.c.snapshot().runtime.player.position.z }, c.entrance);
  assert.equal(h.events[0].result.kind, 'lifecycle-prepared');
  for (let i = 0; i < 20 && !h.c.snapshot().save.closedSites.includes(c.site.id); i++) h.c.step(input);
  assert.ok(h.c.snapshot().save.closedSites.includes(c.site.id)); assert.equal(h.events.length, 2);
});
test('runtime: ordinary movement matches schema-26 museum collision and upgraded walk rate', () => {
  for (const displays of [0, 1, 2, 3, 4]) {
    const old = visitorCheckpoint(displays), s = createTerrainQuerySnapshot(native(old))!, context = createTerrainRuntimeContext(s);
    let runtime = createTerrainRuntime(s, session), position = runtime.player.position; const layout = museumLayout(old);
    assert.deepEqual(context.obstacles.map(x => JSON.stringify(x)).sort(), layout.obstacles.map(x => JSON.stringify(x)).sort()); assert.deepEqual(context.bounds, layout.bounds);
    for (let i = 0; i < 20; i++) {
      const direction = { x: -1, z: 0 }, expected = movePlayer(position, direction, 0.05, 'museum', layout.obstacles, layout.bounds, WALK_SPEED * context.view.effects.walk);
      const step = stepTerrainRuntime(s, runtime, { seconds: 0.05, direction }, context); assert.equal(step.result.kind, 'unchanged'); runtime = step.runtime;
      assert.equal(runtime.player.position.x, expected.x); assert.equal(runtime.player.position.z, expected.z); position = runtime.player.position;
    }
  }
});
test('runtime: actual player swing candidate and contact animation wait together on the committer', () => {
  const h = harness(native(pit())), cell = sites[0].cells[0];
  // Walk through the ladder corridor, then across the pit; moving disables contact.
  const walk = (target: { x: number; z: number }) => {
    for (let i = 0; i < 150; i++) {
      const p = h.c.snapshot().runtime.player.position, d = Math.hypot(target.x - p.x, target.z - p.z); if (d < 0.03) return;
      h.c.step({ seconds: Math.min(0.05, d / WALK_SPEED), direction: { x: (target.x - p.x) / d, z: (target.z - p.z) / d } });
    }
    assert.fail('walk did not reach target');
  };
  const geometry = resolveRoom1TerrainGeometry(h.c.snapshot().save)!.geometry;
  walk({ x: geometry.ladderX, z: cell.z }); walk(cell);
  h.writer.control.automatic = false;
  for (let i = 0; i < 20 && h.c.snapshot().state !== 'pending'; i++) h.c.step(input);
  assert.equal(h.c.snapshot().state, 'pending'); const held = h.c.snapshot(); assert.equal(held.runtime.player.swing!.contacted, false);
  h.c.step(input); assert.equal(h.c.snapshot().runtime, held.runtime); h.writer.complete();
  assert.equal(h.c.snapshot().runtime.player.swing!.contacted, true); assert.equal(h.events.length, 1);
  assert.equal(validateTerrainGame(h.c.snapshot().save).valid, true);
});
test('runtime: visitor service clock, payment and cash movement are proposed together', () => {
  const s = createTerrainQuerySnapshot(native(populate(0, 1)))!, r = structuredClone(createTerrainRuntime(s, session));
  r.player.position = { ...ROOM1_PLAY_V1.cashier, y: 0.04 }; r.visitors.service = 0.95;
  const step = stepTerrainRuntime(s, r, input); assert.equal(step.family, 'visitor'); assert.equal(step.result.kind, 'prepared');
  assert.equal(r.visitors.service, 0.95); assert.equal(step.runtime.visitors.service, 0);
  if (!isTerrainPrepared(step.result)) throw Error();
  const published = reconcileTerrainRuntime(s, step.result.candidate, step.runtime, step.result);
  assert.equal(published.visitors.actors[0].pose.paid, true); assert.equal(r.visitors.actors[0].pose.paid, false);
});
test('runtime: visitor arrival through coordinator withholds arrival clock reset on failure', () => {
  const h = harness(native(visitorCheckpoint()));
  for (let i = 0; i < 239; i++) assert.equal(h.c.step(input).kind, 'transient');
  h.writer.control.fail = true; const previous = h.c.snapshot();
  assert.equal(h.c.step(input).kind, 'failed'); assert.equal(h.c.snapshot().runtime, previous.runtime); assert.equal(h.c.snapshot().save, previous.save);
  h.writer.control.fail = false; assert.equal(h.c.retry().kind, 'published'); assert.equal(h.events.length, 1);
  assert.equal(h.c.snapshot().save.visitors.visits.length, 1); assert.equal(h.c.snapshot().runtime.visitors.arrival, 0);
});
test('runtime: geometry changes invalidate helper routes without discarding unrelated private task progress', () => {
  const s = createTerrainQuerySnapshot(helper())!, runtime = structuredClone(createTerrainRuntime(s, session)), cell = sites[1].cells[0];
  runtime.helper = { session, siteId: s.activeSiteId, taskId: s.helpers.owned[0].task!.id, deliveryKey: '', path: [{ x: cell.x, z: cell.z }],
    workPoint: { x: cell.x, z: cell.z }, pickupTime: 0, pose: { x: cell.x, z: cell.z, direction: { x: 0, z: -1 }, moving: true, swing: null } };
  const op = player(s, sites[1].cells[2]); if (op.family !== 'player') throw Error();
  const result = preparePlayerTerrainTransaction(s, op.command, session); assert.equal(result.kind, 'prepared'); if (result.kind !== 'prepared') throw Error();
  const after = reconcileTerrainRuntime(s, result.candidate, runtime, result);
  assert.equal(after.helper!.taskId, 0); assert.deepEqual(after.helper!.path, []); assert.deepEqual(result.candidate.helpers.owned[0].task, s.helpers.owned[0].task);
  assert.equal(runtime.helper!.taskId, s.helpers.owned[0].task!.id);
});
test('runtime: helper carrying/pickup pose is transient; original-site deposit is a gated candidate', () => {
  const s = createTerrainQuerySnapshot(delivery())!, r = createTerrainRuntime(s, session);
  let step = stepTerrainRuntime(s, r, { seconds: 0.05, direction: { x: 1, z: 0 } });
  assert.equal(step.result.kind, 'unchanged'); assert.ok(step.runtime.helper!.pose.carrying); assert.ok(step.runtime.helper!.pickupTime > 0);
  for (let i = 0; i < 200 && !isTerrainPrepared(step.result); i++) step = stepTerrainRuntime(s, step.runtime, { seconds: 0.05, direction: { x: 0, z: 1 } });
  assert.equal(step.family, 'helper'); assert.equal(step.result.kind, 'helper-prepared');
  if (isTerrainPrepared(step.result)) assert.ok(Object.values(step.result.candidate.custody).every(c => c.location === 'storage'));
  assert.ok(Object.values(s.custody).some(c => c.location === 'delivery'));
});
test('runtime: invalid frame input neither advances clocks nor mutates data', () => {
  const s = createTerrainQuerySnapshot(createTerrainGame(42))!, r = createTerrainRuntime(s, session);
  for (const bad of [{ seconds: NaN, direction: { x: 0, z: 0 } }, { seconds: -1, direction: { x: 0, z: 0 } },
    { seconds: 0.05, direction: { x: 2, z: 0 } }]) {
    const step = stepTerrainRuntime(s, r, bad); assert.equal(step.result.kind, 'rejected'); assert.equal(step.runtime, r);
  }
});
